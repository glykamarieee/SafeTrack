-- Free plan: up to two (2) child profiles per guardian (2026-12-03).
--
-- Requirement "Multiple Child Profile Management with Individual Child
-- Monitoring": a free account can register and monitor at most two children.
-- Adding a third active child is refused with HINT 'child_limit'; the app then
-- shows the subscription notice.
--
-- Enforced by a trigger on person_relationships (the guardian-child link that
-- register_my_child creates), so register_my_child itself is not changed and
-- the whole registration is rolled back when the limit is reached. Only active
-- links to active children count; soft-deleted children free a slot. Existing
-- accounts that already have more children (unit-test accounts) keep them;
-- only new links are checked.
--
-- Run once in the Supabase SQL Editor. One transaction with preflight checks.
-- Safe to run again.

begin;

do $$
begin
  if to_regclass('public.person_relationships') is null or to_regclass('public.persons') is null then
    raise exception 'Preflight failed: person_relationships or persons is missing; nothing was changed.';
  end if;
end;
$$;

create or replace function public.guardian_child_limit()
returns int
language sql
immutable
as $$ select 2 $$;

comment on function public.guardian_child_limit() is
  'Child profiles a guardian may have on the free plan (2).';

create or replace function public.enforce_free_plan_child_limit()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_count int;
begin
  if not coalesce(new.is_active, true) then
    return new;
  end if;
  -- Only a new active link (insert, or re-activating an old one) is checked.
  if tg_op = 'UPDATE' and coalesce(old.is_active, false) then
    return new;
  end if;

  select count(*) into v_count
  from public.person_relationships r
  join public.persons c on c.id = r.child_person_id and c.is_active
  where r.guardian_person_id = new.guardian_person_id
    and r.is_active
    and r.child_person_id <> new.child_person_id;

  if v_count >= public.guardian_child_limit() then
    raise exception 'The free plan supports up to % child profiles. Upgrade your plan to add more children.', public.guardian_child_limit()
      using errcode = 'P0001', hint = 'child_limit';
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_free_plan_child_limit() from public, anon, authenticated;

drop trigger if exists person_relationships_child_limit on public.person_relationships;
create trigger person_relationships_child_limit
  before insert or update of is_active on public.person_relationships
  for each row execute function public.enforce_free_plan_child_limit();

commit;
