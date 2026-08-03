UPDATE technicians
SET excel_technician_code = 'R-A,BUR-A,QAS-A,D-A,KH-A,Q-A,DH-A'
WHERE LOWER(TRIM(name)) = 'ali'
   OR user_id IN (SELECT id FROM users WHERE LOWER(TRIM(email)) = 'ali@tarkeebpro.internal');

UPDATE technicians
SET excel_technician_code = 'R-R,H-R,J-R,D-R,KH-R,BUR-R,QAS-R'
WHERE LOWER(TRIM(name)) = 'rashid'
   OR user_id IN (SELECT id FROM users WHERE LOWER(TRIM(email)) = 'rashid@tarkeebpro.internal');

UPDATE technicians
SET excel_technician_code = 'J-W,MAK-W,MED-W,YAN-W'
WHERE LOWER(TRIM(name)) = 'waseem'
   OR user_id IN (SELECT id FROM users WHERE LOWER(TRIM(email)) = 'waseem@tarkeebpro.internal');

UPDATE technicians
SET excel_technician_code = 'D-GL,KH-GL,Q-GL'
WHERE LOWER(TRIM(name)) = 'ghulam'
   OR user_id IN (SELECT id FROM users WHERE LOWER(TRIM(email)) = 'ghulam@tarkeebpro.internal');

UPDATE technicians
SET excel_technician_code = 'D-SH,KH-SH,Q-SH'
WHERE LOWER(TRIM(name)) IN ('shazbad', 'shahzad', 'shazad')
   OR user_id IN (
     SELECT id FROM users
     WHERE LOWER(TRIM(email)) IN ('shazbad@tarkeebpro.internal', 'shahzad@tarkeebpro.internal', 'shazad@tarkeebpro.internal')
   );

UPDATE technicians
SET excel_technician_code = 'D-M,KH-M,Q-M'
WHERE LOWER(TRIM(name)) = 'mohsen'
   OR LOWER(TRIM(name)) = 'mohsin'
   OR user_id IN (
     SELECT id FROM users
     WHERE LOWER(TRIM(email)) IN ('mohsen@tarkeebpro.internal', 'mohsin@tarkeebpro.internal')
   );

UPDATE technicians
SET excel_technician_code = 'Q-S,D-S,KH-S'
WHERE LOWER(TRIM(name)) = 'sajed'
   OR user_id IN (SELECT id FROM users WHERE LOWER(TRIM(email)) = 'sajed@tarkeebpro.internal');
