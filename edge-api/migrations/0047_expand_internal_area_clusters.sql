INSERT INTO internal_area_clusters (city, district, area_key, label, ar_label, sort_order)
VALUES
  ('Dammam', 'Al Faisaliyah', 'zone-a', 'Zone A', 'المنطقة أ', 1),
  ('Dammam', 'Al Adamah', 'zone-a', 'Zone A', 'المنطقة أ', 1),
  ('Dammam', 'Al Anud', 'zone-b', 'Zone B', 'المنطقة ب', 2),
  ('Dammam', 'Al Rawdah', 'zone-b', 'Zone B', 'المنطقة ب', 2),
  ('Khobar', 'Al Khobar Al Shamaliyah', 'khobar-north', 'Khobar North', 'شمال الخبر', 3),
  ('Khobar', 'Al Khobar Al Janubiyah', 'khobar-south', 'Khobar South', 'جنوب الخبر', 4),
  ('Khobar', 'Al Ulaya', 'khobar-north', 'Khobar North', 'شمال الخبر', 3),
  ('Riyadh', 'Al Malqa', 'riyadh-north-1', 'North Riyadh 1', 'شمال الرياض 1', 3),
  ('Riyadh', 'Al Narjis', 'riyadh-north-1', 'North Riyadh 1', 'شمال الرياض 1', 3),
  ('Riyadh', 'Al Sahafa', 'riyadh-north-2', 'North Riyadh 2', 'شمال الرياض 2', 4),
  ('Riyadh', 'Al Nada', 'riyadh-north-2', 'North Riyadh 2', 'شمال الرياض 2', 4)
ON CONFLICT(city, district) DO UPDATE SET
  area_key = excluded.area_key,
  label = excluded.label,
  ar_label = excluded.ar_label,
  sort_order = excluded.sort_order,
  updated_at = CURRENT_TIMESTAMP;
