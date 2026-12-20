-- read-only: current definitions of the functions the CASE-132 / "Near:" fixes touch
select p.proname, pg_get_function_identity_arguments(p.oid) as args, pg_get_functiondef(p.oid) as def
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname in ('record_watch_location', 'record_watch_location_v2', 'record_child_phone_location', 'record_child_phone_location_v2');
