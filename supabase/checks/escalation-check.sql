-- Read-only check after running 20261203_sos_escalation_autodial.sql.
-- Every row should say "ok".
select 'table child_emergency_contacts' as item,
       case when to_regclass('public.child_emergency_contacts') is not null then 'ok' else 'MISSING' end as status
union all
select 'column sos_alerts.escalated_at',
       case when exists (select 1 from information_schema.columns where table_schema='public' and table_name='sos_alerts' and column_name='escalated_at') then 'ok' else 'MISSING' end
union all
select 'trigger sos_alerts_escalate',
       case when exists (select 1 from pg_trigger where tgname='sos_alerts_escalate') then 'ok' else 'MISSING' end
union all
select 'trigger sos_alerts_notify_escalation',
       case when exists (select 1 from pg_trigger where tgname='sos_alerts_notify_escalation') then 'ok' else 'MISSING' end
union all
select 'function ' || f,
       case when to_regprocedure(f) is not null then 'ok' else 'MISSING' end
from unnest(array[
  'public.set_my_phone_number(text)',
  'public.list_my_child_emergency_contacts(uuid)',
  'public.add_my_child_emergency_contact(uuid,text,text,text,text)',
  'public.remove_my_child_emergency_contact(uuid)',
  'public.get_watch_emergency_numbers(text,text)',
  'public.get_child_phone_emergency_numbers(uuid,text)'
]) as f;
