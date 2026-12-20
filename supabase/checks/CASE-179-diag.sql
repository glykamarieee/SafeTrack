-- read-only: is the "Near:" step in the live push function, and is the City Hall spot's address known?
select position('Near: ' in pg_get_functiondef('public.send_guardian_push'::regproc)) > 0 as has_near,
       (select label from public.location_places where cell = public.location_cell(10.31646, 123.96523)) as city_hall_label,
       (select count(*) from public.location_places) as cached_places;
