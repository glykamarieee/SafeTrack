-- read-only: functions that call send_guardian_push, and the data they pass
select p.proname,
       substring(pg_get_functiondef(p.oid) from position('send_guardian_push(' in pg_get_functiondef(p.oid)) for 420) as call_site
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.prokind = 'f' and p.proname <> 'send_guardian_push'
  and position('send_guardian_push(' in pg_get_functiondef(p.oid)) > 0;
