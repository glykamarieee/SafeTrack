-- SOS escalation + auto-dial (panel comments, 2026-12-03).
--
-- 1. Emergency contacts per child (child_emergency_contacts): a name, a phone
--    number to call, and optionally the email of another SafeTrack guardian
--    account (the "secondary guardian") who then also gets the escalated push.
-- 2. Escalation: when an active SOS reaches 10 re-alerts without being
--    acknowledged (the primary guardian ignored the first alert and 10
--    re-alerts, about 20 minutes), the alert is marked escalated:
--      - every secondary guardian with a SafeTrack account gets an SOS push
--        (SOS channel, always sent) with the child's location,
--      - the primary guardian gets an "SOS escalated" push,
--      - the admin dashboard lists it (sos_alerts.escalated_at),
--      - the child's watch/phone sees `escalated` and auto-dials the first
--        emergency contact number (see get_*_emergency_numbers).
--    It is done in a trigger, so the sos-realert edge function is unchanged.
-- 3. Auto-dial numbers for the devices: get_watch_emergency_numbers and
--    get_child_phone_emergency_numbers return the guardian's phone number, the
--    emergency contacts and whether the child's active SOS is escalated.
-- 4. set_my_phone_number: the guardian saves the number the child's device calls.
--
-- Run once in the Supabase SQL Editor. One transaction with preflight checks:
-- if anything does not match, nothing is changed. Safe to run again.

begin;

do $$
begin
  if to_regclass('public.sos_alerts') is null
     or to_regclass('public.persons') is null
     or to_regclass('public.person_relationships') is null
     or to_regclass('public.smartwatch_devices') is null
     or to_regclass('public.child_mobile_devices') is null
     or to_regclass('public.roles') is null
     or to_regclass('public.person_roles') is null then
    raise exception 'Preflight failed: a required table is missing; nothing was changed.';
  end if;
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'persons' and column_name = 'phone_number') then
    raise exception 'Preflight failed: persons.phone_number is missing; nothing was changed.';
  end if;
  if to_regprocedure('public.send_guardian_push(uuid, text, text, jsonb)') is null
     or to_regprocedure('public.is_guardian_of(uuid)') is null
     or to_regprocedure('public.is_safetrack_admin()') is null
     or to_regprocedure('public.get_child_phone_state(uuid, text)') is null then
    raise exception 'Preflight failed: send_guardian_push, is_guardian_of, is_safetrack_admin or get_child_phone_state is missing; nothing was changed.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 1. Emergency contacts
-- ---------------------------------------------------------------------------
create table if not exists public.child_emergency_contacts (
  id uuid primary key default gen_random_uuid(),
  child_id uuid not null references public.persons(id),
  guardian_id uuid not null references public.persons(id),
  full_name text not null,
  phone_number text,
  relationship text,
  contact_person_id uuid references public.persons(id),
  priority smallint not null default 1,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint child_emergency_contacts_name_check check (length(btrim(full_name)) >= 2),
  constraint child_emergency_contacts_phone_check check (phone_number is null or phone_number ~ '^\+?[0-9]{7,15}$'),
  constraint child_emergency_contacts_reach_check check (phone_number is not null or contact_person_id is not null),
  constraint child_emergency_contacts_priority_check check (priority between 1 and 99)
);

comment on table public.child_emergency_contacts is
  'Who an unanswered SOS escalates to: phone number (auto-dialled by the child''s device) and/or a secondary SafeTrack guardian account (push).';

create index if not exists child_emergency_contacts_child_idx
  on public.child_emergency_contacts (child_id, priority) where is_active;

alter table public.child_emergency_contacts enable row level security;

drop policy if exists child_emergency_contacts_select on public.child_emergency_contacts;
create policy child_emergency_contacts_select on public.child_emergency_contacts
  for select using (public.is_guardian_of(child_id) or public.is_safetrack_admin());

-- ---------------------------------------------------------------------------
-- 2. Escalation columns on sos_alerts
-- ---------------------------------------------------------------------------
alter table public.sos_alerts add column if not exists escalated_at timestamptz;
alter table public.sos_alerts add column if not exists escalated_to jsonb;

comment on column public.sos_alerts.escalated_at is
  'Set when the SOS reached 10 unacknowledged re-alerts and was sent to the emergency contacts and the admin dashboard.';

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function public.primary_guardian_of(p_child_id uuid)
returns uuid
language sql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
  select r.guardian_person_id
  from public.person_relationships r
  where r.child_person_id = p_child_id and r.is_active
  order by r.is_primary desc, r.created_at
  limit 1;
$$;
revoke all on function public.primary_guardian_of(uuid) from public, anon, authenticated;

create or replace function public.emergency_numbers_for_child(p_child_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_guardian uuid := public.primary_guardian_of(p_child_id);
  v_result jsonb;
begin
  select jsonb_build_object(
    'guardianName', g.full_name,
    'guardianPhone', nullif(btrim(coalesce(g.phone_number, '')), ''),
    'contacts', coalesce((
      select jsonb_agg(jsonb_build_object(
               'name', c.full_name,
               'phone', coalesce(c.phone_number, nullif(btrim(coalesce(cp.phone_number, '')), '')),
               'relationship', c.relationship)
             order by c.priority, c.created_at)
      from public.child_emergency_contacts c
      left join public.persons cp on cp.id = c.contact_person_id
      where c.child_id = p_child_id and c.is_active
    ), '[]'::jsonb),
    'activeSos', (
      select jsonb_build_object('id', a.id, 'escalated', a.escalated_at is not null,
                                'escalatedAt', a.escalated_at, 'realertCount', a.realert_count)
      from public.sos_alerts a
      where a.child_id = p_child_id and a.status = 'active'
      order by a.triggered_at desc
      limit 1
    )
  )
  into v_result
  from (select 1) one
  left join public.persons g on g.id = v_guardian;
  return v_result;
end;
$$;
revoke all on function public.emergency_numbers_for_child(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Guardian functions
-- ---------------------------------------------------------------------------
create or replace function public.set_my_phone_number(p_phone_number text)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_phone text := nullif(regexp_replace(btrim(coalesce(p_phone_number, '')), '[\s\-()]', '', 'g'), '');
begin
  if auth.uid() is null then
    raise exception 'Sign in first.' using errcode = '28000';
  end if;
  if v_phone is not null and v_phone !~ '^\+?[0-9]{7,15}$' then
    raise exception 'Enter a valid phone number, for example 09171234567 or +639171234567.'
      using errcode = '22023', hint = 'invalid_phone';
  end if;
  update public.persons set phone_number = v_phone, updated_at = now() where id = auth.uid();
  return jsonb_build_object('ok', true, 'phoneNumber', v_phone);
end;
$$;
revoke all on function public.set_my_phone_number(text) from public, anon;
grant execute on function public.set_my_phone_number(text) to authenticated;

create or replace function public.list_my_child_emergency_contacts(p_child_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
begin
  if not public.is_guardian_of(p_child_id) then
    raise exception 'You can only see your own child''s contacts.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', c.id,
             'fullName', c.full_name,
             'phoneNumber', c.phone_number,
             'relationship', c.relationship,
             'priority', c.priority,
             'hasSafeTrackAccount', c.contact_person_id is not null,
             'safeTrackEmail', cp.email)
           order by c.priority, c.created_at)
    from public.child_emergency_contacts c
    left join public.persons cp on cp.id = c.contact_person_id
    where c.child_id = p_child_id and c.is_active
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.list_my_child_emergency_contacts(uuid) from public, anon;
grant execute on function public.list_my_child_emergency_contacts(uuid) to authenticated;

create or replace function public.add_my_child_emergency_contact(
  p_child_id uuid,
  p_full_name text,
  p_phone_number text default null,
  p_relationship text default null,
  p_safetrack_email text default null
)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_phone text := nullif(regexp_replace(btrim(coalesce(p_phone_number, '')), '[\s\-()]', '', 'g'), '');
  v_email text := nullif(lower(btrim(coalesce(p_safetrack_email, ''))), '');
  v_person uuid;
  v_count int;
  v_id uuid;
begin
  if not public.is_guardian_of(p_child_id) then
    raise exception 'You can only add contacts for your own child.' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_full_name, ''))) < 2 then
    raise exception 'Enter the contact''s name.' using errcode = '22023', hint = 'name_required';
  end if;
  if v_phone is not null and v_phone !~ '^\+?[0-9]{7,15}$' then
    raise exception 'Enter a valid phone number, for example 09171234567 or +639171234567.'
      using errcode = '22023', hint = 'invalid_phone';
  end if;
  if v_phone is null and v_email is null then
    raise exception 'Add a phone number, a SafeTrack email, or both.' using errcode = '22023', hint = 'contact_unreachable';
  end if;

  if v_email is not null then
    select p.id into v_person
    from public.persons p
    join public.person_roles pr on pr.person_id = p.id and coalesce(pr.is_active, true)
    join public.roles r on r.id = pr.role_id and r.role_code = 'GUARDIAN'
    where lower(p.email) = v_email and p.is_active and p.auth_user_id is not null
    limit 1;
    if v_person is null then
      raise exception 'No SafeTrack guardian account uses that email. Ask them to register first, or add only a phone number.'
        using errcode = 'P0002', hint = 'contact_not_found';
    end if;
    if v_person = auth.uid() then
      raise exception 'You already receive this child''s SOS alerts. Add another person.'
        using errcode = '22023', hint = 'contact_is_self';
    end if;
  end if;

  select count(*) into v_count from public.child_emergency_contacts c where c.child_id = p_child_id and c.is_active;
  if v_count >= 5 then
    raise exception 'A child can have up to 5 emergency contacts.' using errcode = '22023', hint = 'contact_limit';
  end if;

  insert into public.child_emergency_contacts (child_id, guardian_id, full_name, phone_number, relationship, contact_person_id, priority)
  values (p_child_id, auth.uid(), btrim(p_full_name), v_phone, nullif(btrim(coalesce(p_relationship, '')), ''), v_person, least(v_count + 1, 99))
  returning id into v_id;

  return jsonb_build_object('ok', true, 'id', v_id, 'hasSafeTrackAccount', v_person is not null);
end;
$$;
revoke all on function public.add_my_child_emergency_contact(uuid, text, text, text, text) from public, anon;
grant execute on function public.add_my_child_emergency_contact(uuid, text, text, text, text) to authenticated;

create or replace function public.remove_my_child_emergency_contact(p_contact_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_child uuid;
begin
  select c.child_id into v_child from public.child_emergency_contacts c where c.id = p_contact_id and c.is_active;
  if v_child is null or not public.is_guardian_of(v_child) then
    raise exception 'Contact not found.' using errcode = 'P0002', hint = 'contact_not_found';
  end if;
  update public.child_emergency_contacts set is_active = false, updated_at = now() where id = p_contact_id;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.remove_my_child_emergency_contact(uuid) from public, anon;
grant execute on function public.remove_my_child_emergency_contact(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Escalation trigger
-- ---------------------------------------------------------------------------
create or replace function public.escalate_unanswered_sos()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
begin
  -- 10 re-alerts after the first alert, none acknowledged (about 20 minutes).
  if new.status = 'active'
     and new.escalated_at is null
     and coalesce(new.realert_count, 0) >= 10
     and coalesce(old.realert_count, 0) < 10 then
    new.escalated_at := now();
    new.escalated_to := coalesce((
      select jsonb_agg(jsonb_build_object('name', c.full_name, 'phone', c.phone_number,
                                          'pushed', c.contact_person_id is not null)
             order by c.priority, c.created_at)
      from public.child_emergency_contacts c
      where c.child_id = new.child_id and c.is_active
    ), '[]'::jsonb);
  end if;
  return new;
end;
$$;
revoke all on function public.escalate_unanswered_sos() from public, anon, authenticated;

create or replace function public.notify_sos_escalation()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_child text;
  v_guardian_name text;
  v_guardian_phone text;
  v_where text;
  v_contact record;
  v_names text;
begin
  if new.escalated_at is null or old.escalated_at is not null then
    return null;
  end if;

  select coalesce(p.full_name, 'A child') into v_child from public.persons p where p.id = new.child_id;
  select g.full_name, nullif(btrim(coalesce(g.phone_number, '')), '')
    into v_guardian_name, v_guardian_phone
  from public.persons g where g.id = new.guardian_id;

  v_where := case
    when new.latitude is not null and new.longitude is not null
      then ' Last location: ' || round(new.latitude::numeric, 5) || ', ' || round(new.longitude::numeric, 5) || '.'
    else ''
  end;

  for v_contact in
    select c.contact_person_id
    from public.child_emergency_contacts c
    where c.child_id = new.child_id and c.is_active and c.contact_person_id is not null
  loop
    perform public.send_guardian_push(
      v_contact.contact_person_id,
      'ESCALATED SOS: ' || coalesce(v_child, 'A child') || ' needs help',
      coalesce(v_child, 'A child') || '''s SOS has not been answered by ' || coalesce(v_guardian_name, 'the guardian')
        || ' for about 20 minutes.' || v_where
        || case when v_guardian_phone is not null then ' Guardian: ' || v_guardian_phone || '.' else '' end,
      jsonb_build_object('type', 'sos', 'escalated', true, 'sos_alert_id', new.id, 'child_id', new.child_id,
                         'latitude', new.latitude, 'longitude', new.longitude)
    );
  end loop;

  select string_agg(x->>'name', ', ') into v_names from jsonb_array_elements(coalesce(new.escalated_to, '[]'::jsonb)) x;

  if new.guardian_id is not null then
    perform public.send_guardian_push(
      new.guardian_id,
      'SOS escalated: ' || coalesce(v_child, 'your child'),
      'No one acknowledged the SOS, so it was sent to '
        || coalesce(nullif(v_names, ''), 'the administrator') || ' and the administrator. Open SafeTrack to respond.',
      jsonb_build_object('type', 'sos_realert', 'escalated', true, 'sos_alert_id', new.id, 'child_id', new.child_id)
    );
  end if;

  return null;
end;
$$;
revoke all on function public.notify_sos_escalation() from public, anon, authenticated;

drop trigger if exists sos_alerts_escalate on public.sos_alerts;
create trigger sos_alerts_escalate
  before update of realert_count on public.sos_alerts
  for each row execute function public.escalate_unanswered_sos();

drop trigger if exists sos_alerts_notify_escalation on public.sos_alerts;
-- After update of realert_count (not of escalated_at): a column trigger only
-- fires for columns in the UPDATE's SET list, and escalated_at is set by the
-- before trigger above. notify_sos_escalation() checks old/new escalated_at.
create trigger sos_alerts_notify_escalation
  after update of realert_count on public.sos_alerts
  for each row execute function public.notify_sos_escalation();

-- ---------------------------------------------------------------------------
-- 5. Numbers for the child's devices (auto-dial)
-- ---------------------------------------------------------------------------
create or replace function public.get_watch_emergency_numbers(p_watch_id text, p_device_token text)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_device public.smartwatch_devices%rowtype;
begin
  select * into v_device from public.smartwatch_devices d
  where d.watch_id = upper(btrim(coalesce(p_watch_id, '')));
  if not found
     or not coalesce(v_device.is_active, false)
     or v_device.child_id is null
     or coalesce(v_device.device_token_hash, '') = ''
     or v_device.device_token_hash <> encode(sha256(convert_to(btrim(coalesce(p_device_token, '')), 'UTF8')), 'hex') then
    raise exception 'This watch is no longer connected to SafeTrack.' using errcode = '28000', hint = 'device_unlinked';
  end if;
  return jsonb_build_object('ok', true) || public.emergency_numbers_for_child(v_device.child_id);
end;
$$;
revoke all on function public.get_watch_emergency_numbers(text, text) from public;
grant execute on function public.get_watch_emergency_numbers(text, text) to anon, authenticated;

create or replace function public.get_child_phone_emergency_numbers(p_child_id uuid, p_device_token text)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
begin
  -- Same device check as push_child_phone_live: get_child_phone_state raises
  -- 28000 / device_unlinked for an invalid or revoked token.
  execute format(
    'select public.get_child_phone_state(p_child_id => %L, p_device_token => %L)',
    p_child_id, p_device_token
  );
  return jsonb_build_object('ok', true) || public.emergency_numbers_for_child(p_child_id);
end;
$$;
revoke all on function public.get_child_phone_emergency_numbers(uuid, text) from public;
grant execute on function public.get_child_phone_emergency_numbers(uuid, text) to anon, authenticated;

commit;
