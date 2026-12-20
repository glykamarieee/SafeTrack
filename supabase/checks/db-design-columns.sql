-- Read-only: every column of every public table (except the November 2 backup table), with its type,
-- nullability, primary key, foreign key target and single-column unique constraint or index.
select c.relname as table_name, a.attname as column_name, format_type(a.atttypid, a.atttypmod) as data_type,
  t.typname as udt, not a.attnotnull as nullable, a.attnum as pos,
  exists (select 1 from pg_constraint k where k.conrelid = c.oid and k.contype = 'p' and a.attnum = any(k.conkey)) as pk,
  (select ft.relname from pg_constraint k join pg_class ft on ft.oid = k.confrelid
     where k.conrelid = c.oid and k.contype = 'f' and k.conkey = array[a.attnum] limit 1) as fk,
  (select fn.nspname from pg_constraint k join pg_class ft on ft.oid = k.confrelid join pg_namespace fn on fn.oid = ft.relnamespace
     where k.conrelid = c.oid and k.contype = 'f' and k.conkey = array[a.attnum] limit 1) as fk_schema,
  exists (select 1 from pg_index i where i.indrelid = c.oid and i.indisunique and not i.indisprimary
     and i.indnatts = 1 and i.indkey[0] = a.attnum and i.indpred is null) as uq,
  pg_get_expr(d.adbin, d.adrelid) as default_value
from pg_class c join pg_namespace n on n.oid = c.relnamespace
join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
join pg_type t on t.oid = a.atttypid
left join pg_attrdef d on d.adrelid = c.oid and d.adnum = a.attnum
where n.nspname = 'public' and c.relkind = 'r' and c.relname <> 'geofence_events_removed_ai_notices'
order by c.relname, a.attnum;
