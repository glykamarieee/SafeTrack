-- Post-defense follow-up (panel comments, 2026-12-05). Closes the gaps found while revising the use cases:
--   1. A secondary authorized guardian (an emergency contact with a SafeTrack account) can now open and
--      acknowledge an escalated SOS: list_my_escalated_sos(), acknowledge_escalated_sos().
--   2. Every automatic call is recorded: table sos_call_attempts, written by the child phone
--      (record_child_phone_call_attempt) and the smartwatch (record_watch_call_attempt).
--   3. Every SOS notification attempt is recorded: table sos_notification_attempts, filled by a trigger for
--      the first SOS push, each re-alert and each escalation recipient.
--   4. The AI scan can review children tracked only by the child phone: child_mobile_devices.last_ai_review_at.
--
-- Run once in the Supabase SQL Editor. Safe to run again. One transaction: a failure changes nothing.

begin;

do $$
begin
  if to_regclass('public.child_emergency_contacts') is null
     or to_regprocedure('public.emergency_numbers_for_child(uuid)') is null then
    raise exception 'Run 20261203_sos_escalation_autodial.sql first; nothing was changed.';
  end if;
  if to_regprocedure('public.send_guardian_push(uuid, text, text, jsonb)') is null then
    raise exception 'send_guardian_push(uuid, text, text, jsonb) is missing; nothing was changed.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------------------------- 4. AI phone review
alter table public.child_mobile_devices add column if not exists last_ai_review_at timestamptz;

-- ---------------------------------------------------------------------------------------------- 2. call log
create table if not exists public.sos_call_attempts (
  id uuid primary key default gen_random_uuid(),
  sos_alert_id uuid references public.sos_alerts(id) on delete restrict,
  child_id uuid not null references public.persons(id) on delete restrict,
  device_type text not null check (device_type in ('mobile', 'smartwatch')),
  target text not null check (target in ('guardian', 'emergency_contact')),
  number_dialed text,
  outcome text not null check (outcome in ('placed', 'dialer_opened', 'no_number', 'no_line', 'failed')),
  attempted_at timestamptz not null default now()
);
create index if not exists sos_call_attempts_sos_idx on public.sos_call_attempts (sos_alert_id, attempted_at);
create index if not exists sos_call_attempts_child_idx on public.sos_call_attempts (child_id, attempted_at desc);
alter table public.sos_call_attempts enable row level security;
drop policy if exists sos_call_attempts_guardian_read on public.sos_call_attempts;
create policy sos_call_attempts_guardian_read on public.sos_call_attempts
  for select to authenticated using (public.is_guardian_of(child_id) or public.is_safetrack_admin());

create or replace function public.record_call_attempt_row(
  p_child_id uuid, p_device_type text, p_sos_alert_id uuid, p_number text, p_target text, p_outcome text
) returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_id uuid;
  v_number text := nullif(regexp_replace(coalesce(p_number, ''), '[^0-9+]', '', 'g'), '');
begin
  if p_sos_alert_id is not null and not exists (
    select 1 from public.sos_alerts s where s.id = p_sos_alert_id and s.child_id = p_child_id
  ) then
    raise exception 'SOS alert not found for this child.' using errcode = 'P0002', hint = 'sos_not_found';
  end if;
  insert into public.sos_call_attempts (sos_alert_id, child_id, device_type, target, number_dialed, outcome)
  values (p_sos_alert_id, p_child_id, p_device_type, coalesce(p_target, 'guardian'), v_number, coalesce(p_outcome, 'placed'))
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.record_call_attempt_row(uuid, text, uuid, text, text, text) from public, anon, authenticated;

create or replace function public.record_child_phone_call_attempt(
  p_child_id uuid, p_device_token text, p_sos_alert_id uuid default null, p_number text default null,
  p_target text default 'guardian', p_outcome text default 'placed'
) returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
begin
  -- Same device check as the other child-phone functions (28000 / device_unlinked when invalid).
  execute format('select public.get_child_phone_state(p_child_id => %L, p_device_token => %L)', p_child_id, p_device_token);
  return public.record_call_attempt_row(p_child_id, 'mobile', p_sos_alert_id, p_number, p_target, p_outcome);
end;
$$;
revoke all on function public.record_child_phone_call_attempt(uuid, text, uuid, text, text, text) from public;
grant execute on function public.record_child_phone_call_attempt(uuid, text, uuid, text, text, text) to anon, authenticated;

create or replace function public.record_watch_call_attempt(
  p_watch_id text, p_device_token text, p_sos_alert_id uuid default null, p_number text default null,
  p_target text default 'guardian', p_outcome text default 'placed',
  p_battery_percent integer default null, p_network_type text default null, p_device_model text default null
) returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_device public.smartwatch_devices%rowtype;
begin
  select * into v_device from public.smartwatch_devices d where d.watch_id = upper(btrim(coalesce(p_watch_id, '')));
  if not found
     or not coalesce(v_device.is_active, false)
     or v_device.child_id is null
     or coalesce(v_device.device_token_hash, '') = ''
     or v_device.device_token_hash <> encode(sha256(convert_to(btrim(coalesce(p_device_token, '')), 'UTF8')), 'hex') then
    raise exception 'This watch is no longer connected to SafeTrack.' using errcode = '28000', hint = 'device_unlinked';
  end if;
  return public.record_call_attempt_row(v_device.child_id, 'smartwatch', p_sos_alert_id, p_number, p_target, p_outcome);
end;
$$;
revoke all on function public.record_watch_call_attempt(text, text, uuid, text, text, text, integer, text, text) from public;
grant execute on function public.record_watch_call_attempt(text, text, uuid, text, text, text, integer, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------------------------- 3. notification attempts
create table if not exists public.sos_notification_attempts (
  id uuid primary key default gen_random_uuid(),
  sos_alert_id uuid not null references public.sos_alerts(id) on delete restrict,
  child_id uuid not null references public.persons(id) on delete restrict,
  kind text not null check (kind in ('sos', 'realert', 'escalation')),
  attempt_no integer not null default 0,
  recipient_person_id uuid references public.persons(id) on delete restrict,
  recipient_name text,
  recipient_phone text,
  channel text not null check (channel in ('push', 'call')),
  status text not null default 'requested' check (status in ('requested', 'queued')),
  created_at timestamptz not null default now()
);
create index if not exists sos_notification_attempts_sos_idx on public.sos_notification_attempts (sos_alert_id, created_at);
alter table public.sos_notification_attempts enable row level security;
drop policy if exists sos_notification_attempts_guardian_read on public.sos_notification_attempts;
create policy sos_notification_attempts_guardian_read on public.sos_notification_attempts
  for select to authenticated using (public.is_guardian_of(child_id) or public.is_safetrack_admin());

create or replace function public.log_sos_notification_attempts()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_item jsonb;
begin
  if tg_op = 'INSERT' then
    insert into public.sos_notification_attempts (sos_alert_id, child_id, kind, attempt_no, recipient_person_id, channel)
    values (new.id, new.child_id, 'sos', 0, new.guardian_id, 'push');
    return new;
  end if;
  if coalesce(new.realert_count, 0) > coalesce(old.realert_count, 0) then
    insert into public.sos_notification_attempts (sos_alert_id, child_id, kind, attempt_no, recipient_person_id, channel)
    values (new.id, new.child_id, 'realert', new.realert_count, new.guardian_id, 'push');
  end if;
  if old.escalated_at is null and new.escalated_at is not null then
    for v_item in select * from jsonb_array_elements(coalesce(new.escalated_to, '[]'::jsonb)) loop
      insert into public.sos_notification_attempts
        (sos_alert_id, child_id, kind, attempt_no, recipient_name, recipient_phone, channel, status)
      values (new.id, new.child_id, 'escalation', new.realert_count, v_item ->> 'name', v_item ->> 'phone',
              case when coalesce((v_item ->> 'pushed')::boolean, false) then 'push' else 'call' end,
              case when coalesce((v_item ->> 'pushed')::boolean, false) then 'requested' else 'queued' end);
    end loop;
  end if;
  return new;
end;
$$;
drop trigger if exists sos_alerts_log_notification_attempts on public.sos_alerts;
create trigger sos_alerts_log_notification_attempts
  after insert or update of realert_count on public.sos_alerts
  for each row execute function public.log_sos_notification_attempts();

-- ---------------------------------------------------------------------------------------------- 1. secondary guardian
create or replace function public.is_escalation_contact_of(p_child_id uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
  select exists (
    select 1 from public.child_emergency_contacts c
    where c.child_id = p_child_id and c.contact_person_id = auth.uid() and c.is_active
  );
$$;
revoke all on function public.is_escalation_contact_of(uuid) from public, anon;
grant execute on function public.is_escalation_contact_of(uuid) to authenticated;

create or replace function public.list_my_escalated_sos()
returns jsonb
language sql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', s.id, 'childId', s.child_id, 'childName', ch.full_name,
           'guardianName', g.full_name, 'guardianPhone', g.phone_number,
           'latitude', s.latitude, 'longitude', s.longitude, 'triggeredAt', s.triggered_at,
           'escalatedAt', s.escalated_at, 'realertCount', s.realert_count)
         order by s.escalated_at desc), '[]'::jsonb)
  from public.sos_alerts s
  join public.persons ch on ch.id = s.child_id
  left join public.persons g on g.id = s.guardian_id
  where s.status = 'active' and s.escalated_at is not null and public.is_escalation_contact_of(s.child_id);
$$;
revoke all on function public.list_my_escalated_sos() from public, anon;
grant execute on function public.list_my_escalated_sos() to authenticated;

create or replace function public.acknowledge_escalated_sos(p_alert_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_sos public.sos_alerts%rowtype;
  v_me text;
  v_child text;
begin
  select * into v_sos from public.sos_alerts where id = p_alert_id for update;
  if not found or v_sos.escalated_at is null or not public.is_escalation_contact_of(v_sos.child_id) then
    raise exception 'SOS alert not found.' using errcode = 'P0002', hint = 'sos_not_found';
  end if;
  if v_sos.status <> 'active' then
    return jsonb_build_object('ok', true, 'alreadyHandled', true, 'status', v_sos.status);
  end if;
  update public.sos_alerts
     set status = 'acknowledged', acknowledged_at = now(), acknowledged_by_person_id = auth.uid(), updated_at = now()
   where id = p_alert_id;
  select full_name into v_me from public.persons where id = auth.uid();
  select full_name into v_child from public.persons where id = v_sos.child_id;
  if v_sos.guardian_id is not null then
    perform public.send_guardian_push(
      v_sos.guardian_id,
      'SOS acknowledged by ' || coalesce(v_me, 'an emergency contact'),
      coalesce(v_child, 'Your child') || '''s escalated SOS was acknowledged by ' || coalesce(v_me, 'an emergency contact') || '.',
      jsonb_build_object('type', 'sos_realert', 'sos_alert_id', v_sos.id, 'child_id', v_sos.child_id, 'acknowledged', true));
  end if;
  return jsonb_build_object('ok', true, 'alreadyHandled', false, 'status', 'acknowledged');
end;
$$;
revoke all on function public.acknowledge_escalated_sos(uuid) from public, anon;
grant execute on function public.acknowledge_escalated_sos(uuid) to authenticated;

-- The primary Guardian sees who acknowledged (name only) on the SOS card.
create or replace function public.sos_acknowledger_name(p_alert_id uuid)
returns text
language sql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
  select p.full_name from public.sos_alerts s join public.persons p on p.id = s.acknowledged_by_person_id
  where s.id = p_alert_id and (public.is_guardian_of(s.child_id) or public.is_safetrack_admin());
$$;
revoke all on function public.sos_acknowledger_name(uuid) from public, anon;
grant execute on function public.sos_acknowledger_name(uuid) to authenticated;

commit;
