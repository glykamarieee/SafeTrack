-- read-only: the safe zones of the guardian who owns "Home 2" (centre and radius)
select g.name, g.latitude, g.longitude, g.radius_meters
from public.geofences g
where g.guardian_id = (select guardian_id from public.geofences where name = 'Home 2' limit 1)
order by g.name;
