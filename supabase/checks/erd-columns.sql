-- Read-only: columns, primary keys, foreign keys and unique columns of the tables in the SOS escalation ERD.
with t as (select unnest(array['persons','person_relationships','child_emergency_contacts','sos_alerts',
  'sos_notification_attempts','sos_call_attempts','smartwatch_devices','child_mobile_devices']) as tn)
select c.table_name, c.column_name, c.data_type, c.is_nullable,
 coalesce((select 'PK' from information_schema.table_constraints tc
   join information_schema.key_column_usage k on k.constraint_name = tc.constraint_name and k.table_name = tc.table_name
   where tc.table_schema = 'public' and tc.constraint_type = 'PRIMARY KEY' and tc.table_name = c.table_name
     and k.column_name = c.column_name limit 1), '') as pk,
 coalesce((select ccu.table_name from information_schema.table_constraints tc
   join information_schema.key_column_usage k on k.constraint_name = tc.constraint_name and k.table_name = tc.table_name
   join information_schema.constraint_column_usage ccu on ccu.constraint_name = tc.constraint_name
   where tc.table_schema = 'public' and tc.constraint_type = 'FOREIGN KEY' and tc.table_name = c.table_name
     and k.column_name = c.column_name limit 1), '') as fk,
 coalesce((select 'UQ' from information_schema.table_constraints tc
   join information_schema.key_column_usage k on k.constraint_name = tc.constraint_name and k.table_name = tc.table_name
   where tc.table_schema = 'public' and tc.constraint_type = 'UNIQUE' and tc.table_name = c.table_name
     and k.column_name = c.column_name limit 1), '') as uq
from information_schema.columns c join t on t.tn = c.table_name
where c.table_schema = 'public'
order by c.table_name, c.ordinal_position;
