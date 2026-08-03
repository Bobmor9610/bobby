update public.technicians
set excel_technician_code = 'R-A,BUR-A,QAS-A,D-A,KH-A,Q-A,DH-A'
where lower(trim(name)) = 'ali'
   or user_id in (select id from public.users where lower(trim(email)) = 'ali@tarkeebpro.internal');

update public.technicians
set excel_technician_code = 'R-R,H-R,J-R,D-R,KH-R,BUR-R,QAS-R'
where lower(trim(name)) = 'rashid'
   or user_id in (select id from public.users where lower(trim(email)) = 'rashid@tarkeebpro.internal');

update public.technicians
set excel_technician_code = 'J-W,MAK-W,MED-W,YAN-W'
where lower(trim(name)) = 'waseem'
   or user_id in (select id from public.users where lower(trim(email)) = 'waseem@tarkeebpro.internal');

update public.technicians
set excel_technician_code = 'D-GL,KH-GL,Q-GL'
where lower(trim(name)) = 'ghulam'
   or user_id in (select id from public.users where lower(trim(email)) = 'ghulam@tarkeebpro.internal');

update public.technicians
set excel_technician_code = 'D-SH,KH-SH,Q-SH'
where lower(trim(name)) in ('shazbad', 'shahzad', 'shazad')
   or user_id in (
     select id from public.users
     where lower(trim(email)) in ('shazbad@tarkeebpro.internal', 'shahzad@tarkeebpro.internal', 'shazad@tarkeebpro.internal')
   );

update public.technicians
set excel_technician_code = 'D-M,KH-M,Q-M'
where lower(trim(name)) in ('mohsen', 'mohsin')
   or user_id in (
     select id from public.users
     where lower(trim(email)) in ('mohsen@tarkeebpro.internal', 'mohsin@tarkeebpro.internal')
   );

update public.technicians
set excel_technician_code = 'Q-S,D-S,KH-S'
where lower(trim(name)) = 'sajed'
   or user_id in (select id from public.users where lower(trim(email)) = 'sajed@tarkeebpro.internal');
