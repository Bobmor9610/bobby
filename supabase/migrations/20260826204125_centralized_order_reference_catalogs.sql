-- Central order-intake catalogs and explicit source semantics.

create table if not exists public.operational_regions (
  code text primary key check (code ~ '^[a-z0-9][a-z0-9_:-]{0,63}$'),
  name_ar text not null check (btrim(name_ar) <> ''),
  name_en text not null check (btrim(name_en) <> ''),
  aliases text[] not null default '{}',
  is_active boolean not null default true,
  sort_order integer not null default 0,
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.operational_cities (
  code text primary key check (code ~ '^[a-z0-9][a-z0-9_:-]{0,63}$'),
  region_code text references public.operational_regions(code) on update cascade on delete restrict,
  name_ar text not null check (btrim(name_ar) <> ''),
  name_en text not null check (btrim(name_en) <> ''),
  aliases text[] not null default '{}',
  is_active boolean not null default true,
  sort_order integer not null default 0,
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.order_sources (
  code text primary key check (code ~ '^[a-z0-9][a-z0-9_:-]{0,63}$'),
  name_ar text not null check (btrim(name_ar) <> ''),
  name_en text not null check (btrim(name_en) <> ''),
  aliases text[] not null default '{}',
  is_active boolean not null default true,
  sort_order integer not null default 0,
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.order_intake_channels (
  code text primary key check (code ~ '^[a-z0-9][a-z0-9_:-]{0,63}$'),
  name_ar text not null check (btrim(name_ar) <> ''),
  name_en text not null check (btrim(name_en) <> ''),
  aliases text[] not null default '{}',
  is_active boolean not null default true,
  sort_order integer not null default 0,
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.order_import_methods (
  code text primary key check (code ~ '^[a-z0-9][a-z0-9_:-]{0,63}$'),
  name_ar text not null check (btrim(name_ar) <> ''),
  name_en text not null check (btrim(name_en) <> ''),
  aliases text[] not null default '{}',
  is_active boolean not null default true,
  sort_order integer not null default 0,
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.operational_regions (code, name_ar, name_en, sort_order) values
  ('riyadh', 'منطقة الرياض', 'Riyadh Region', 10),
  ('makkah', 'منطقة مكة المكرمة', 'Makkah Region', 20),
  ('madinah', 'منطقة المدينة المنورة', 'Madinah Region', 30),
  ('eastern', 'المنطقة الشرقية', 'Eastern Region', 40),
  ('qassim', 'منطقة القصيم', 'Qassim Region', 50),
  ('asir', 'منطقة عسير', 'Asir Region', 60),
  ('tabuk', 'منطقة تبوك', 'Tabuk Region', 70),
  ('hail', 'منطقة حائل', 'Hail Region', 80),
  ('northern_borders', 'منطقة الحدود الشمالية', 'Northern Borders Region', 90),
  ('jazan', 'منطقة جازان', 'Jazan Region', 100),
  ('najran', 'منطقة نجران', 'Najran Region', 110),
  ('baha', 'منطقة الباحة', 'Al Bahah Region', 120),
  ('jawf', 'منطقة الجوف', 'Al Jawf Region', 130)
on conflict (code) do update set name_ar = excluded.name_ar, name_en = excluded.name_en, sort_order = excluded.sort_order;

insert into public.operational_cities (code, region_code, name_ar, name_en, aliases, sort_order) values
  ('riyadh', 'riyadh', 'الرياض', 'Riyadh', array['الرياض','riyadh'], 10),
  ('diriyah', 'riyadh', 'الدرعية', 'Diriyah', array['الدرعيه','diriyah'], 11),
  ('kharj', 'riyadh', 'الخرج', 'Al Kharj', array['الخرج','kharj','al kharj'], 12),
  ('dawadmi', 'riyadh', 'الدوادمي', 'Al Dawadmi', array['الدوادمي','dawadmi'], 13),
  ('majmaah', 'riyadh', 'المجمعة', 'Al Majmaah', array['المجمعة','majmaah'], 14),
  ('zulfi', 'riyadh', 'الزلفي', 'Az Zulfi', array['الزلفي','zulfi'], 15),
  ('shaqra', 'riyadh', 'شقراء', 'Shaqra', array['شقراء','shaqra'], 16),
  ('wadi_ad_dawasir', 'riyadh', 'وادي الدواسر', 'Wadi Ad Dawasir', array['وادي الدواسر'], 17),
  ('aflaj', 'riyadh', 'الأفلاج', 'Al Aflaj', array['الافلاج','الأفلاج'], 18),
  ('quwayiyah', 'riyadh', 'القويعية', 'Al Quwayiyah', array['القويعية','القويعيه'], 19),
  ('muzahimiyah', 'riyadh', 'المزاحمية', 'Al Muzahimiyah', array['المزاحمية','المزاحميه'], 19),
  ('hotat_bani_tamim', 'riyadh', 'حوطة بني تميم', 'Hotat Bani Tamim', array['حوطة بني تميم','حوطه بني تميم'], 19),
  ('huraymila', 'riyadh', 'حريملاء', 'Huraymila', array['حريملاء'], 19),
  ('rumah', 'riyadh', 'رماح', 'Rumah', array['رماح'], 19),
  ('makkah', 'makkah', 'مكة المكرمة', 'Makkah', array['مكة','مكه','makkah','mecca'], 20),
  ('jeddah', 'makkah', 'جدة', 'Jeddah', array['جده','jeddah'], 21),
  ('taif', 'makkah', 'الطائف', 'Taif', array['الطايف','taif'], 22),
  ('rabigh', 'makkah', 'رابغ', 'Rabigh', array['رابغ','rabigh'], 23),
  ('qunfudhah', 'makkah', 'القنفذة', 'Al Qunfudhah', array['القنفذة','القنفذه'], 24),
  ('lith', 'makkah', 'الليث', 'Al Lith', array['الليث','lith'], 25),
  ('jumum', 'makkah', 'الجموم', 'Al Jumum', array['الجموم'], 26),
  ('bahrah', 'makkah', 'بحرة', 'Bahrah', array['بحرة','بحره'], 27),
  ('khulays', 'makkah', 'خليص', 'Khulays', array['خليص'], 28),
  ('turbah', 'makkah', 'تربة', 'Turbah', array['تربة','تربه'], 29),
  ('ranyah', 'makkah', 'رنية', 'Ranyah', array['رنية','رنيه'], 29),
  ('madinah', 'madinah', 'المدينة المنورة', 'Madinah', array['المدينة','المدينه','madinah','medina'], 30),
  ('yanbu', 'madinah', 'ينبع', 'Yanbu', array['ينبع','yanbu'], 31),
  ('badr', 'madinah', 'بدر', 'Badr', array['بدر','badr'], 32),
  ('khaybar', 'madinah', 'خيبر', 'Khaybar', array['خيبر','khaybar'], 33),
  ('ula', 'madinah', 'العلا', 'Al Ula', array['العلا','al ula'], 34),
  ('mahd_adh_dhahab', 'madinah', 'مهد الذهب', 'Mahd Adh Dhahab', array['مهد الذهب'], 35),
  ('ais', 'madinah', 'العيص', 'Al Ais', array['العيص'], 36),
  ('dammam', 'eastern', 'الدمام', 'Dammam', array['الدمام','dammam'], 40),
  ('khobar', 'eastern', 'الخبر', 'Al Khobar', array['الخبر','khobar'], 41),
  ('dhahran', 'eastern', 'الظهران', 'Dhahran', array['الظهران','dhahran'], 42),
  ('ahsa', 'eastern', 'الأحساء', 'Al Ahsa', array['الاحساء','الأحساء','الهفوف','المبرز','ahsa','hofuf'], 43),
  ('jubail', 'eastern', 'الجبيل', 'Jubail', array['الجبيل','jubail'], 44),
  ('qatif', 'eastern', 'القطيف', 'Qatif', array['القطيف','qatif'], 45),
  ('ras_tanura', 'eastern', 'رأس تنورة', 'Ras Tanura', array['راس تنورة','رأس تنوره'], 46),
  ('khafji', 'eastern', 'الخفجي', 'Al Khafji', array['الخفجي','khafji'], 47),
  ('hafr_al_batin', 'eastern', 'حفر الباطن', 'Hafar Al Batin', array['حفر الباطن','hafr al batin'], 48),
  ('abqaiq', 'eastern', 'بقيق', 'Abqaiq', array['بقيق','abqaiq'], 49),
  ('nairiyah', 'eastern', 'النعيرية', 'An Nairiyah', array['النعيرية','النعيريه'], 49),
  ('qaryat_al_ulya', 'eastern', 'قرية العليا', 'Qaryat Al Ulya', array['قرية العليا','قريه العليا'], 49),
  ('saihat', 'eastern', 'سيهات', 'Saihat', array['سيهات'], 49),
  ('safwa', 'eastern', 'صفوى', 'Safwa', array['صفوى'], 49),
  ('buraidah', 'qassim', 'بريدة', 'Buraidah', array['بريده','buraydah','buraidah'], 50),
  ('qassim', 'qassim', 'القصيم', 'Qassim', array['القصيم','qassim'], 49),
  ('unayzah', 'qassim', 'عنيزة', 'Unaizah', array['عنيزه','unaizah'], 51),
  ('rass', 'qassim', 'الرس', 'Ar Rass', array['الرس','rass'], 52),
  ('bukayriyah', 'qassim', 'البكيرية', 'Al Bukayriyah', array['البكيرية','البكيريه'], 53),
  ('badayea', 'qassim', 'البدائع', 'Al Badayea', array['البدائع'], 54),
  ('midhnab', 'qassim', 'المذنب', 'Al Midhnab', array['المذنب'], 55),
  ('riyadh_al_khabra', 'qassim', 'رياض الخبراء', 'Riyadh Al Khabra', array['رياض الخبراء'], 56),
  ('abha', 'asir', 'أبها', 'Abha', array['ابها','أبها','abha'], 60),
  ('khamis_mushait', 'asir', 'خميس مشيط', 'Khamis Mushait', array['خميس مشيط'], 61),
  ('mahayel_asir', 'asir', 'محايل عسير', 'Mahayel Asir', array['محايل','محايل عسير'], 62),
  ('bisha', 'asir', 'بيشة', 'Bisha', array['بيشه','bisha'], 63),
  ('ahad_rafidah', 'asir', 'أحد رفيدة', 'Ahad Rafidah', array['احد رفيدة','أحد رفيدة'], 64),
  ('sarat_abidah', 'asir', 'سراة عبيدة', 'Sarat Abidah', array['سراة عبيدة','سراه عبيده'], 65),
  ('namas', 'asir', 'النماص', 'An Namas', array['النماص'], 66),
  ('tanumah', 'asir', 'تنومة', 'Tanumah', array['تنومة','تنومه'], 67),
  ('dhahran_al_janub', 'asir', 'ظهران الجنوب', 'Dhahran Al Janub', array['ظهران الجنوب'], 68),
  ('tabuk', 'tabuk', 'تبوك', 'Tabuk', array['تبوك','tabuk'], 70),
  ('duba', 'tabuk', 'ضباء', 'Duba', array['ضباء','ضبا','duba'], 71),
  ('wajh', 'tabuk', 'الوجه', 'Al Wajh', array['الوجه','wajh'], 72),
  ('umluj', 'tabuk', 'أملج', 'Umluj', array['أملج','املج','umluj'], 73),
  ('tayma', 'tabuk', 'تيماء', 'Tayma', array['تيماء'], 74),
  ('haql', 'tabuk', 'حقل', 'Haql', array['حقل'], 75),
  ('hail', 'hail', 'حائل', 'Hail', array['حايل','hail'], 80),
  ('baqaa', 'hail', 'بقعاء', 'Baqaa', array['بقعاء'], 81),
  ('ghazalah', 'hail', 'الغزالة', 'Al Ghazalah', array['الغزالة','الغزاله'], 82),
  ('arar', 'northern_borders', 'عرعر', 'Arar', array['عرعر','arar'], 90),
  ('rafha', 'northern_borders', 'رفحاء', 'Rafha', array['رفحاء','rafha'], 91),
  ('turaif', 'northern_borders', 'طريف', 'Turaif', array['طريف','turaif'], 92),
  ('jazan', 'jazan', 'جازان', 'Jazan', array['جيزان','jizan','jazan'], 100),
  ('samtah', 'jazan', 'صامطة', 'Samtah', array['صامطة','صامطه'], 101),
  ('sabya', 'jazan', 'صبيا', 'Sabya', array['صبيا','sabya'], 102),
  ('abu_arish', 'jazan', 'أبو عريش', 'Abu Arish', array['ابو عريش','أبو عريش'], 103),
  ('baysh', 'jazan', 'بيش', 'Baysh', array['بيش'], 104),
  ('farasan', 'jazan', 'فرسان', 'Farasan', array['فرسان'], 105),
  ('dayer', 'jazan', 'الداير', 'Ad Dayer', array['الداير'], 106),
  ('najran', 'najran', 'نجران', 'Najran', array['نجران','najran'], 110),
  ('sharurah', 'najran', 'شرورة', 'Sharurah', array['شرورة','شروره'], 111),
  ('hubuna', 'najran', 'حبونا', 'Hubuna', array['حبونا'], 112),
  ('badr_al_janub', 'najran', 'بدر الجنوب', 'Badr Al Janub', array['بدر الجنوب'], 113),
  ('yadamah', 'najran', 'يدمة', 'Yadamah', array['يدمة','يدمه'], 114),
  ('baha', 'baha', 'الباحة', 'Al Bahah', array['الباحه','الباحة','baha'], 120),
  ('baljurashi', 'baha', 'بلجرشي', 'Baljurashi', array['بلجرشي','baljurashi'], 121),
  ('mandaq', 'baha', 'المندق', 'Al Mandaq', array['المندق'], 122),
  ('mikhwah', 'baha', 'المخواة', 'Al Mikhwah', array['المخواة','المخواه'], 123),
  ('qilwah', 'baha', 'قلوة', 'Qilwah', array['قلوة','قلوه'], 124),
  ('sakaka', 'jawf', 'سكاكا', 'Sakaka', array['سكاكا','sakaka'], 130),
  ('qurayyat', 'jawf', 'القريات', 'Al Qurayyat', array['القريات','qurayyat'], 131),
  ('dumat_al_jandal', 'jawf', 'دومة الجندل', 'Dumat Al Jandal', array['دومة الجندل','دومه الجندل'], 132),
  ('tabarjal', 'jawf', 'طبرجل', 'Tabarjal', array['طبرجل'], 133)
on conflict (code) do update set region_code = excluded.region_code, name_ar = excluded.name_ar,
  name_en = excluded.name_en, aliases = excluded.aliases, sort_order = excluded.sort_order;

insert into public.order_sources (code, name_ar, name_en, aliases, sort_order) values
  ('customer_service', 'خدمة العملاء', 'Customer service', array['customer service','خدمة العملاء','manual'], 10),
  ('zamil', 'الزامل', 'Zamil', array['الزامل','zamil'], 20),
  ('other_company', 'شركة أخرى', 'Other company', array['other company','شركة أخرى'], 30),
  ('project', 'مشروع', 'Project', array['project','مشروع'], 40),
  ('legacy_other', 'مصدر قديم آخر', 'Other legacy source', array['other','unknown'], 90)
on conflict (code) do update set name_ar = excluded.name_ar, name_en = excluded.name_en,
  aliases = excluded.aliases, sort_order = excluded.sort_order;

insert into public.order_intake_channels (code, name_ar, name_en, aliases, sort_order) values
  ('phone', 'اتصال هاتفي', 'Phone', array['call','phone'], 10),
  ('whatsapp', 'واتساب', 'WhatsApp', array['whatsapp'], 20),
  ('showroom', 'المعرض', 'Showroom', array['branch','showroom'], 30),
  ('web_form', 'نموذج إلكتروني', 'Web form', array['web','form'], 40),
  ('provider_api', 'واجهة مزود', 'Provider API', array['api','provider'], 50),
  ('excel_upload', 'رفع إكسل', 'Excel upload', array['excel','xlsx'], 60),
  ('android_app', 'تطبيق أندرويد', 'Android app', array['android'], 70),
  ('desktop_app', 'تطبيق سطح المكتب', 'Desktop app', array['desktop'], 80),
  ('unknown', 'غير محدد', 'Unknown', array['legacy'], 90)
on conflict (code) do update set name_ar = excluded.name_ar, name_en = excluded.name_en,
  aliases = excluded.aliases, sort_order = excluded.sort_order;

insert into public.order_import_methods (code, name_ar, name_en, aliases, sort_order) values
  ('manual', 'إدخال يدوي', 'Manual entry', array['manual'], 10),
  ('excel', 'استيراد إكسل', 'Excel import', array['excel','xlsx'], 20),
  ('provider_sync', 'مزامنة مزود', 'Provider sync', array['provider','api'], 30),
  ('android_sync', 'مزامنة أندرويد', 'Android sync', array['android'], 40),
  ('desktop_sync', 'مزامنة سطح المكتب', 'Desktop sync', array['desktop'], 50),
  ('project_import', 'استيراد مشروع', 'Project import', array['project'], 60),
  ('legacy', 'بيانات قديمة', 'Legacy data', array['legacy'], 90)
on conflict (code) do update set name_ar = excluded.name_ar, name_en = excluded.name_en,
  aliases = excluded.aliases, sort_order = excluded.sort_order;

alter table public.service_orders
  add column if not exists city_code text,
  add column if not exists order_source_code text,
  add column if not exists intake_channel_code text,
  add column if not exists import_method_code text;

alter table public.service_order_archives
  add column if not exists provider_id text not null default '',
  add column if not exists import_source text not null default '',
  add column if not exists city_code text,
  add column if not exists order_source_code text,
  add column if not exists intake_channel_code text,
  add column if not exists import_method_code text;

update public.service_orders so
set city_code = city.code
from public.operational_cities city
where so.city_code is null
  and (
    lower(btrim(so.city)) = lower(city.name_en)
    or btrim(so.city) = city.name_ar
    or exists (select 1 from unnest(city.aliases) alias where lower(btrim(so.city)) = lower(btrim(alias)))
  );

update public.service_orders
set order_source_code = case
  when lower(coalesce(source, '')) like '%zamil%' or source like '%الزامل%' or nullif(btrim(provider_id), '') is not null then 'zamil'
  when lower(coalesce(source, '')) in ('customer_service','customer service','phone','whatsapp','showroom','manual') then 'customer_service'
  when lower(coalesce(source, '')) like 'other_company:%' then 'other_company'
  when lower(coalesce(source, '')) like '%project%' then 'project'
  else 'legacy_other'
end
where order_source_code is null;

update public.service_orders
set intake_channel_code = case
  when lower(coalesce(source, '')) = 'phone' then 'phone'
  when lower(coalesce(source, '')) = 'whatsapp' then 'whatsapp'
  when lower(coalesce(source, '')) = 'showroom' then 'showroom'
  when nullif(btrim(provider_id), '') is not null or lower(coalesce(source, '')) like '%zamil%' then 'provider_api'
  when lower(coalesce(import_source, '')) like '%excel%' then 'excel_upload'
  when lower(coalesce(import_source, '')) like '%android%' then 'android_app'
  when lower(coalesce(import_source, '')) like '%desktop%' then 'desktop_app'
  else 'unknown'
end
where intake_channel_code is null;

update public.service_orders
set import_method_code = case
  when lower(coalesce(import_source, '')) like '%excel%' then 'excel'
  when lower(coalesce(import_source, '')) like '%android%' then 'android_sync'
  when lower(coalesce(import_source, '')) like '%desktop%' then 'desktop_sync'
  when nullif(btrim(provider_id), '') is not null or lower(coalesce(source, '')) like '%zamil%' then 'provider_sync'
  when lower(coalesce(import_source, '')) like '%project%' then 'project_import'
  when lower(coalesce(import_source, '')) in ('manual','customer_service','customer service') then 'manual'
  else 'legacy'
end
where import_method_code is null;

update public.service_order_archives archive
set city_code = city.code
from public.operational_cities city
where archive.city_code is null
  and (
    lower(btrim(archive.city)) = lower(city.name_en)
    or btrim(archive.city) = city.name_ar
    or exists (select 1 from unnest(city.aliases) alias where lower(btrim(archive.city)) = lower(btrim(alias)))
  );

update public.service_order_archives
set
  order_source_code = coalesce(order_source_code, case
    when lower(coalesce(source, '')) like '%zamil%' or source like '%الزامل%' or nullif(btrim(provider_id), '') is not null then 'zamil'
    when lower(coalesce(source, '')) in ('customer_service','customer service','phone','whatsapp','showroom','manual') then 'customer_service'
    when lower(coalesce(source, '')) like 'other_company:%' then 'other_company'
    when lower(coalesce(source, '')) like '%project%' then 'project'
    else 'legacy_other' end),
  intake_channel_code = coalesce(intake_channel_code, case
    when lower(coalesce(source, '')) = 'phone' then 'phone'
    when lower(coalesce(source, '')) = 'whatsapp' then 'whatsapp'
    when lower(coalesce(source, '')) = 'showroom' then 'showroom'
    when nullif(btrim(provider_id), '') is not null or lower(coalesce(source, '')) like '%zamil%' then 'provider_api'
    when lower(coalesce(import_source, '')) like '%excel%' then 'excel_upload'
    else 'unknown' end),
  import_method_code = coalesce(import_method_code, case
    when lower(coalesce(import_source, '')) like '%excel%' then 'excel'
    when lower(coalesce(import_source, '')) like '%android%' then 'android_sync'
    when lower(coalesce(import_source, '')) like '%desktop%' then 'desktop_sync'
    when nullif(btrim(provider_id), '') is not null or lower(coalesce(source, '')) like '%zamil%' then 'provider_sync'
    when lower(coalesce(import_source, '')) like '%project%' then 'project_import'
    when lower(coalesce(import_source, '')) in ('manual','customer_service','customer service') then 'manual'
    else 'legacy' end);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'service_orders_city_code_fkey') then
    alter table public.service_orders add constraint service_orders_city_code_fkey foreign key (city_code)
      references public.operational_cities(code) on update cascade on delete restrict not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'service_orders_order_source_code_fkey') then
    alter table public.service_orders add constraint service_orders_order_source_code_fkey foreign key (order_source_code)
      references public.order_sources(code) on update cascade on delete restrict not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'service_orders_intake_channel_code_fkey') then
    alter table public.service_orders add constraint service_orders_intake_channel_code_fkey foreign key (intake_channel_code)
      references public.order_intake_channels(code) on update cascade on delete restrict not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'service_orders_import_method_code_fkey') then
    alter table public.service_orders add constraint service_orders_import_method_code_fkey foreign key (import_method_code)
      references public.order_import_methods(code) on update cascade on delete restrict not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'service_order_archives_city_code_fkey') then
    alter table public.service_order_archives add constraint service_order_archives_city_code_fkey foreign key (city_code)
      references public.operational_cities(code) on update cascade on delete restrict not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'service_order_archives_order_source_code_fkey') then
    alter table public.service_order_archives add constraint service_order_archives_order_source_code_fkey foreign key (order_source_code)
      references public.order_sources(code) on update cascade on delete restrict not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'service_order_archives_intake_channel_code_fkey') then
    alter table public.service_order_archives add constraint service_order_archives_intake_channel_code_fkey foreign key (intake_channel_code)
      references public.order_intake_channels(code) on update cascade on delete restrict not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'service_order_archives_import_method_code_fkey') then
    alter table public.service_order_archives add constraint service_order_archives_import_method_code_fkey foreign key (import_method_code)
      references public.order_import_methods(code) on update cascade on delete restrict not valid;
  end if;
end $$;

alter table public.service_orders validate constraint service_orders_city_code_fkey;
alter table public.service_orders validate constraint service_orders_order_source_code_fkey;
alter table public.service_orders validate constraint service_orders_intake_channel_code_fkey;
alter table public.service_orders validate constraint service_orders_import_method_code_fkey;
alter table public.service_order_archives validate constraint service_order_archives_city_code_fkey;
alter table public.service_order_archives validate constraint service_order_archives_order_source_code_fkey;
alter table public.service_order_archives validate constraint service_order_archives_intake_channel_code_fkey;
alter table public.service_order_archives validate constraint service_order_archives_import_method_code_fkey;

create index if not exists idx_service_orders_city_code_task_date
  on public.service_orders(city_code, scheduled_date, id);
create index if not exists idx_service_orders_source_code_task_date
  on public.service_orders(order_source_code, scheduled_date, id);

create or replace function public.preserve_archived_order_reference_codes()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  source_codes record;
begin
  select order_row.city_code, order_row.order_source_code, order_row.intake_channel_code, order_row.import_method_code
  into source_codes
  from public.service_orders order_row
  where order_row.id = new.original_order_id;
  if found then
    new.city_code := coalesce(new.city_code, source_codes.city_code);
    new.order_source_code := coalesce(new.order_source_code, source_codes.order_source_code);
    new.intake_channel_code := coalesce(new.intake_channel_code, source_codes.intake_channel_code);
    new.import_method_code := coalesce(new.import_method_code, source_codes.import_method_code);
  end if;
  return new;
end;
$$;

create or replace function public.restore_archived_order_reference_codes()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  update public.service_orders order_row
  set city_code = archive.city_code,
      order_source_code = archive.order_source_code,
      intake_channel_code = archive.intake_channel_code,
      import_method_code = archive.import_method_code
  from public.service_order_archives archive
  where archive.original_order_id = new.id and order_row.id = new.id;
  return new;
end;
$$;

drop trigger if exists trg_preserve_archived_order_reference_codes on public.service_order_archives;
create trigger trg_preserve_archived_order_reference_codes
before insert on public.service_order_archives
for each row execute function public.preserve_archived_order_reference_codes();

drop trigger if exists trg_restore_archived_order_reference_codes on public.service_orders;
create trigger trg_restore_archived_order_reference_codes
after insert on public.service_orders
for each row execute function public.restore_archived_order_reference_codes();

create table if not exists public.reference_catalog_audit_events (
  id bigint generated by default as identity primary key,
  catalog_name text not null,
  record_code text not null,
  action text not null check (action in ('insert','update','delete')),
  before_data jsonb,
  after_data jsonb,
  actor_user_id text,
  actor_role text not null default current_user,
  occurred_at timestamptz not null default now()
);

create or replace function public.audit_reference_catalog_change()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  old_data jsonb;
  new_data jsonb;
  changed_code text;
begin
  old_data := case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) else null end;
  new_data := case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) else null end;
  changed_code := coalesce(new_data->>'code', old_data->>'code', '');
  insert into public.reference_catalog_audit_events
    (catalog_name, record_code, action, before_data, after_data, actor_user_id, actor_role)
  values
    (tg_table_name, changed_code, lower(tg_op), old_data, new_data,
     nullif(current_setting('request.jwt.claim.sub', true), ''), current_user);
  return coalesce(new, old);
end;
$$;

do $$
declare
  catalog_table text;
begin
  foreach catalog_table in array array['operational_regions','operational_cities','order_sources','order_intake_channels','order_import_methods']
  loop
    execute format('drop trigger if exists %I on public.%I', 'audit_' || catalog_table, catalog_table);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.audit_reference_catalog_change()',
      'audit_' || catalog_table, catalog_table);
    execute format('drop trigger if exists %I on public.%I', catalog_table || '_set_updated_at', catalog_table);
    execute format('create trigger %I before update on public.%I for each row execute function public.set_updated_at()',
      catalog_table || '_set_updated_at', catalog_table);
  end loop;
end $$;

alter table public.operational_regions enable row level security;
alter table public.operational_cities enable row level security;
alter table public.order_sources enable row level security;
alter table public.order_intake_channels enable row level security;
alter table public.order_import_methods enable row level security;
alter table public.reference_catalog_audit_events enable row level security;

revoke all on table public.operational_regions, public.operational_cities, public.order_sources,
  public.order_intake_channels, public.order_import_methods, public.reference_catalog_audit_events
  from public, anon, authenticated;
grant select, insert, update, delete on table public.operational_regions, public.operational_cities, public.order_sources,
  public.order_intake_channels, public.order_import_methods to service_role;
grant select, insert on table public.reference_catalog_audit_events to service_role;
grant usage, select on sequence public.reference_catalog_audit_events_id_seq to service_role;

revoke all on function public.audit_reference_catalog_change() from public, anon, authenticated;
grant execute on function public.audit_reference_catalog_change() to service_role;
revoke all on function public.preserve_archived_order_reference_codes() from public, anon, authenticated;
grant execute on function public.preserve_archived_order_reference_codes() to service_role;
revoke all on function public.restore_archived_order_reference_codes() from public, anon, authenticated;
grant execute on function public.restore_archived_order_reference_codes() to service_role;
