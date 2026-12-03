-- Fix: the watch could not read its auto-dial numbers (2026-12-03).
--
-- Every watch request also sends p_battery_percent, p_network_type and
-- p_device_model (see the watch API contract in AGENTS.md). The function
-- get_watch_emergency_numbers from 20261203_sos_escalation_autodial.sql only
-- took p_watch_id and p_device_token, so PostgREST answered 404 PGRST202 and
-- the watch never got the guardian's number or the emergency contacts (seen in
-- the real watch's log at 18:10-18:12). This replaces it with the same
-- function plus the three optional parameters.
--
-- Run once in the Supabase SQL Editor. Safe to run again.

begin;

do $$
begin
  if to_regprocedure('public.emergency_numbers_for_child(uuid)') is null then
    raise exception 'Run 20261203_sos_escalation_autodial.sql first; nothing was changed.';
  end if;
end;
$$;

drop function if exists public.get_watch_emergency_numbers(text, text);

create or replace function public.get_watch_emergency_numbers(
  p_watch_id text,
  p_device_token text,
  p_battery_percent integer default null,
  p_network_type text default null,
  p_device_model text default null
)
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

revoke all on function public.get_watch_emergency_numbers(text, text, integer, text, text) from public;
grant execute on function public.get_watch_emergency_numbers(text, text, integer, text, text) to anon, authenticated;

commit;
