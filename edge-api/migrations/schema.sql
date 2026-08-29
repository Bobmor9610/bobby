PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  status TEXT NOT NULL DEFAULT 'active',
  session_version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
CREATE INDEX IF NOT EXISTS idx_users_status_session_version ON users(status, session_version);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_type TEXT NOT NULL,
  actor_user_id INTEGER,
  actor_name TEXT NOT NULL DEFAULT '',
  actor_email TEXT NOT NULL DEFAULT '',
  actor_role TEXT NOT NULL DEFAULT '',
  target_type TEXT NOT NULL DEFAULT '',
  target_id TEXT NOT NULL DEFAULT '',
  target_label TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL DEFAULT '',
  before_json TEXT NOT NULL DEFAULT '{}',
  after_json TEXT NOT NULL DEFAULT '{}',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  ip_address TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(actor_user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_event_type ON audit_logs(event_type);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_user_id ON audit_logs(actor_user_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_target_type_id ON audit_logs(target_type, target_id);

CREATE TABLE IF NOT EXISTS user_workspace_roles (
  user_id INTEGER NOT NULL,
  role TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, role),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_user_workspace_roles_role ON user_workspace_roles(role);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_user_id INTEGER,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'device',
  city TEXT NOT NULL DEFAULT 'Riyadh',
  price_per_day REAL NOT NULL DEFAULT 0,
  rating REAL NOT NULL DEFAULT 0,
  image_url TEXT,
  quantity INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_products_category ON products(category);
CREATE INDEX IF NOT EXISTS idx_products_city ON products(city);

CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  product_id INTEGER NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  total_price REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_bookings_user_id ON bookings(user_id);
CREATE INDEX IF NOT EXISTS idx_bookings_product_id ON bookings(product_id);
CREATE INDEX IF NOT EXISTS idx_bookings_status ON bookings(status);

CREATE TABLE IF NOT EXISTS footer_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  about_text TEXT NOT NULL DEFAULT 'TrkeebPro منصة موثوقة لإدارة طلبات التركيب والفنيين بسهولة واحترافية، مع تجربة استخدام مرنة ودعم سريع للعملاء.',
  useful_links_json TEXT NOT NULL DEFAULT '[]',
  customer_service_links_json TEXT NOT NULL DEFAULT '[]',
  social_links_json TEXT NOT NULL DEFAULT '[]',
  copyright_text TEXT NOT NULL DEFAULT 'جميع الحقوق محفوظة لكميل',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO footer_settings (
  id,
  about_text,
  useful_links_json,
  customer_service_links_json,
  social_links_json,
  copyright_text
)
VALUES (
  1,
  'خدمة عملاء احترافية لتنظيم التواصل والمتابعة والتحكم في البرامج المربوطة بهدوء ووضوح.',
  '[{"label":"Home","url":"/"},{"label":"Login","url":"/login"}]',
  '[{"label":"Support","url":"tel:0558232644"},{"label":"WhatsApp","url":"https://wa.me/966558232644"},{"label":"Call us","url":"tel:0558232644"}]',
  '[{"platform":"whatsapp","url":"https://wa.me/966558232644"}]',
  '© 2026 Professional Customer Care'
)
ON CONFLICT(id) DO NOTHING;

CREATE TABLE IF NOT EXISTS home_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  hero_kicker TEXT NOT NULL DEFAULT 'خدمة عملاء احترافية',
  hero_title TEXT NOT NULL DEFAULT 'خدمة عملاء احترافية تنمو مع كل تجربة',
  hero_subtitle TEXT NOT NULL DEFAULT 'Live Learn Grow | Dream Plan Do | Progress over perfection',
  primary_button_text TEXT NOT NULL DEFAULT 'ابدأ التواصل',
  primary_button_url TEXT NOT NULL DEFAULT '#contact',
  secondary_button_text TEXT NOT NULL DEFAULT 'تواصل عبر واتساب',
  secondary_button_url TEXT NOT NULL DEFAULT 'https://wa.me/966558232644',
  stats_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO home_settings (
  id,
  hero_kicker,
  hero_title,
  hero_subtitle,
  primary_button_text,
  primary_button_url,
  secondary_button_text,
  secondary_button_url,
  stats_json
)
VALUES (
  1,
  'خدمة عملاء احترافية',
  'خدمة عملاء احترافية تنمو مع كل تجربة',
  'Live Learn Grow | Dream Plan Do | Progress over perfection',
  'ابدأ التواصل',
  '#contact',
  'تواصل عبر واتساب',
  'https://wa.me/966558232644',
  '{"contentVersion":3,"heroNote":"نحوّل المتابعة اليومية إلى تجربة هادئة وواضحة: نفهم احتياج العميل، نرتب الأولويات، وننفذ الخطوة التالية بثقة.","heroHighlights":["Live Learn Grow","Dream Plan Do","Progress over perfection"],"stats":[{"value":"Live","label":"حضور يومي قريب من العميل"},{"value":"Learn","label":"تعلم مستمر من كل محادثة"},{"value":"Grow","label":"تحسين واضح في التجربة"}],"aboutTitle":"من نحن","aboutText":"نحن مساحة خدمة عملاء احترافية تجمع الهدوء، التنظيم، والمتابعة الدقيقة. هدفنا أن يشعر العميل أن طلبه مفهوم، وأن الفريق يعرف الخطوة التالية دون ارتباك.","servicesTitle":"ما نقدمه","services":["استقبال وتنظيم طلبات العملاء","متابعة الحالات من البداية إلى الإغلاق","توحيد التواصل بين الإدارة ومدير العمليات","إدارة البرامج والأجهزة المربوطة","تقارير واضحة للتقدم اليومي","تحسين مستمر للتجربة"],"featuresTitle":"منهجيتنا","features":["Live • Learn • Grow","Dream • Plan • Do","Progress over perfection","وضوح في المتابعة","تحكم موحد"],"galleryTitle":"هوية ملهمة للعمل الهادئ","galleryImages":[],"testimonialsTitle":"رسائلنا","testimonials":["كل محادثة فرصة للتعلم والنمو.","التقدم المستمر أهم من انتظار الكمال."],"contactTitle":"تواصل معنا","phone":"0558232644","whatsappNumber":"0558232644","coverageText":"خدمة رقمية وتنظيم تشغيلي","hoursText":"متابعة مرنة حسب احتياج العمل"}'
)
ON CONFLICT(id) DO NOTHING;

CREATE TABLE IF NOT EXISTS assignment_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  settings_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO assignment_settings (id, settings_json)
VALUES (
  1,
  '{"enabled":false,"mode":"excel_code","dateRange":"today_tomorrow","respectAreaAvailability":true,"respectDailyCapacity":true,"allowOverCapacityFallback":false,"reviewUncertainMatches":true,"strictness":"balanced","priorityOrder":["exact_district","nearby_cluster","city_coverage","remaining_capacity","lowest_load"],"updatedAt":""}'
)
ON CONFLICT(id) DO NOTHING;

CREATE TABLE IF NOT EXISTS technicians (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL UNIQUE,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  zone TEXT NOT NULL,
  coverage_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'available',
  notes TEXT NOT NULL DEFAULT '',
  excel_technician_code TEXT NOT NULL DEFAULT '',
  manager_technician_id INTEGER,
  team_role TEXT NOT NULL DEFAULT 'manager' CHECK (team_role IN ('manager', 'member')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (manager_technician_id) REFERENCES technicians(id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_technicians_status ON technicians(status);
CREATE INDEX IF NOT EXISTS idx_technicians_manager_status ON technicians(manager_technician_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_technicians_excel_technician_code
  ON technicians(excel_technician_code)
  WHERE TRIM(excel_technician_code) != '';

CREATE TABLE IF NOT EXISTS service_time_standards (
  standard_key TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  ar_label TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL DEFAULT 60,
  sort_order INTEGER NOT NULL DEFAULT 1
);

INSERT INTO service_time_standards (standard_key, label, ar_label, duration_minutes, sort_order)
VALUES
  ('split_installation', 'Wall split installation', 'تركيب مكيف سبليت جداري', 120, 1),
  ('cassette_installation', 'Cassette AC installation', 'تركيب مكيف كاسيت', 180, 2),
  ('preventive_maintenance', 'Preventive maintenance', 'صيانة وقائية', 45, 3)
ON CONFLICT(standard_key) DO UPDATE SET
  label = excluded.label,
  ar_label = excluded.ar_label,
  duration_minutes = excluded.duration_minutes,
  sort_order = excluded.sort_order;

CREATE TABLE IF NOT EXISTS internal_area_clusters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  city TEXT NOT NULL,
  district TEXT NOT NULL,
  area_key TEXT NOT NULL,
  label TEXT NOT NULL,
  ar_label TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(city, district)
);

INSERT INTO internal_area_clusters (city, district, area_key, label, ar_label, sort_order)
VALUES
  ('Dammam', 'Al Shatea', 'zone-a', 'Zone A', 'المنطقة أ', 1),
  ('Dammam', 'Al Zuhour', 'zone-a', 'Zone A', 'المنطقة أ', 1),
  ('Dammam', 'Al Fakhriyah', 'zone-b', 'Zone B', 'المنطقة ب', 2),
  ('Riyadh', 'Al Yasmin', 'riyadh-north-1', 'North Riyadh 1', 'شمال الرياض 1', 3)
ON CONFLICT(city, district) DO UPDATE SET
  area_key = excluded.area_key,
  label = excluded.label,
  ar_label = excluded.ar_label,
  sort_order = excluded.sort_order,
  updated_at = CURRENT_TIMESTAMP;

CREATE TABLE IF NOT EXISTS service_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_name TEXT NOT NULL,
  request_number TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL,
  secondary_phone TEXT NOT NULL DEFAULT '',
  whatsapp_phone TEXT NOT NULL DEFAULT '',
  district TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL,
  address_text TEXT NOT NULL DEFAULT '',
  landmark TEXT NOT NULL DEFAULT '',
  map_link TEXT NOT NULL DEFAULT '',
  ac_type TEXT NOT NULL,
  service_category TEXT NOT NULL DEFAULT 'split_installation',
  standard_duration_minutes INTEGER NOT NULL DEFAULT 120,
  work_started_at TEXT,
  completion_note TEXT NOT NULL DEFAULT '',
  delay_reason TEXT NOT NULL DEFAULT '',
  delay_note TEXT NOT NULL DEFAULT '',
  work_type TEXT NOT NULL DEFAULT '',
  ac_count INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'pending',
  priority TEXT NOT NULL DEFAULT 'normal',
  delivery_type TEXT NOT NULL DEFAULT 'none',
  preferred_date TEXT NOT NULL DEFAULT '',
  preferred_time TEXT NOT NULL DEFAULT '',
  scheduled_date TEXT NOT NULL,
  scheduled_time TEXT NOT NULL DEFAULT '',
  coordination_note TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'manual',
  closure_policy TEXT NOT NULL DEFAULT 'provider_otp' CHECK (closure_policy IN ('provider_otp', 'internal_direct')),
  provider_id TEXT NOT NULL DEFAULT '',
  import_source TEXT NOT NULL DEFAULT '',
  external_order_id TEXT NOT NULL DEFAULT '',
  external_work_order_id TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  customer_action TEXT NOT NULL DEFAULT 'none',
  reschedule_reason TEXT NOT NULL DEFAULT '',
  cancellation_reason TEXT NOT NULL DEFAULT '',
  canceled_at TEXT,
  completed_at TEXT,
  approval_status TEXT NOT NULL DEFAULT 'pending',
  proof_status TEXT NOT NULL DEFAULT 'pending_review',
  approved_at TEXT,
  approved_by TEXT NOT NULL DEFAULT '',
  client_signature TEXT NOT NULL DEFAULT '',
  zamil_closure_status TEXT NOT NULL DEFAULT 'idle',
  zamil_close_requested_at TEXT,
  zamil_otp_code TEXT NOT NULL DEFAULT '',
  zamil_otp_submitted_at TEXT,
  zamil_closed_at TEXT,
  suspension_reason TEXT NOT NULL DEFAULT '',
  suspension_note TEXT NOT NULL DEFAULT '',
  suspended_at TEXT,
  exception_status TEXT NOT NULL DEFAULT 'none',
  audit_log_json TEXT NOT NULL DEFAULT '[]',
  technician_id INTEGER,
  warehouse_received_at TEXT,
  warehouse_received_by_user_id INTEGER,
  copper_meters REAL NOT NULL DEFAULT 0,
  base_included INTEGER NOT NULL DEFAULT 0,
  extras_total REAL NOT NULL DEFAULT 0,
  service_items_json TEXT NOT NULL DEFAULT '[]',
  zamil_status TEXT NOT NULL DEFAULT '',
  return_phase TEXT NOT NULL DEFAULT 'none',
  return_started_at TEXT NOT NULL DEFAULT '',
  return_deadline TEXT NOT NULL DEFAULT '',
  return_source TEXT NOT NULL DEFAULT '',
  created_by_user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (technician_id) REFERENCES technicians(id) ON DELETE SET NULL,
  FOREIGN KEY (warehouse_received_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_service_orders_status ON service_orders(status);
CREATE INDEX IF NOT EXISTS idx_service_orders_technician_id ON service_orders(technician_id);
CREATE INDEX IF NOT EXISTS idx_service_orders_scheduled_date ON service_orders(scheduled_date);
CREATE INDEX IF NOT EXISTS idx_service_orders_city ON service_orders(city);
CREATE INDEX IF NOT EXISTS idx_service_orders_warehouse_receipt ON service_orders(technician_id, warehouse_received_at);
CREATE INDEX IF NOT EXISTS idx_service_orders_request_number ON service_orders(request_number);
CREATE INDEX IF NOT EXISTS idx_service_orders_provider_id ON service_orders(provider_id);
CREATE INDEX IF NOT EXISTS idx_service_orders_external_order_id ON service_orders(external_order_id);
CREATE INDEX IF NOT EXISTS idx_service_orders_provider_external_order_id
  ON service_orders(provider_id, external_order_id);
CREATE INDEX IF NOT EXISTS idx_service_orders_provider_external_work_order_id
  ON service_orders(provider_id, external_work_order_id);
CREATE INDEX IF NOT EXISTS idx_service_orders_return_phase ON service_orders(return_phase);
CREATE INDEX IF NOT EXISTS idx_service_orders_return_deadline ON service_orders(return_deadline);
CREATE INDEX IF NOT EXISTS idx_service_orders_open_return_deadline
  ON service_orders(return_deadline)
  WHERE return_phase = 'open';
CREATE INDEX IF NOT EXISTS idx_service_orders_external_work_order_id ON service_orders(external_work_order_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_service_orders_request_number_normalized
  ON service_orders(LOWER(TRIM(request_number))) WHERE TRIM(request_number) != '';
CREATE UNIQUE INDEX IF NOT EXISTS uq_service_orders_external_order_id_normalized
  ON service_orders(LOWER(TRIM(external_order_id))) WHERE TRIM(external_order_id) != '';
CREATE UNIQUE INDEX IF NOT EXISTS uq_service_orders_external_work_order_id_normalized
  ON service_orders(LOWER(TRIM(external_work_order_id))) WHERE TRIM(external_work_order_id) != '';
CREATE INDEX IF NOT EXISTS idx_service_orders_updated_at ON service_orders(updated_at);
CREATE INDEX IF NOT EXISTS idx_service_orders_status_scheduled_date ON service_orders(status, scheduled_date);
CREATE INDEX IF NOT EXISTS idx_service_orders_status_task_date_id
  ON service_orders(
    status,
    COALESCE(NULLIF(scheduled_date, ''), NULLIF(preferred_date, ''), DATE(created_at)),
    id
  );
CREATE INDEX IF NOT EXISTS idx_service_orders_task_date_id
  ON service_orders(
    COALESCE(NULLIF(scheduled_date, ''), NULLIF(preferred_date, ''), DATE(created_at)),
    id
  );
CREATE INDEX IF NOT EXISTS idx_service_orders_technician_status_task_date
  ON service_orders(
    technician_id,
    status,
    COALESCE(NULLIF(scheduled_date, ''), NULLIF(preferred_date, ''), DATE(created_at))
  );
CREATE INDEX IF NOT EXISTS idx_service_orders_source_task_date
  ON service_orders(
    source,
    COALESCE(NULLIF(scheduled_date, ''), NULLIF(preferred_date, ''), DATE(created_at))
  );

CREATE TABLE IF NOT EXISTS service_order_archives (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  original_order_id INTEGER NOT NULL,
  customer_name TEXT NOT NULL,
  request_number TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL,
  secondary_phone TEXT NOT NULL DEFAULT '',
  whatsapp_phone TEXT NOT NULL DEFAULT '',
  district TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL,
  address_text TEXT NOT NULL DEFAULT '',
  landmark TEXT NOT NULL DEFAULT '',
  map_link TEXT NOT NULL DEFAULT '',
  ac_type TEXT NOT NULL,
  service_category TEXT NOT NULL DEFAULT 'split_installation',
  standard_duration_minutes INTEGER NOT NULL DEFAULT 120,
  work_started_at TEXT,
  completion_note TEXT NOT NULL DEFAULT '',
  delay_reason TEXT NOT NULL DEFAULT '',
  delay_note TEXT NOT NULL DEFAULT '',
  work_type TEXT NOT NULL DEFAULT '',
  ac_count INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'completed',
  priority TEXT NOT NULL DEFAULT 'normal',
  delivery_type TEXT NOT NULL DEFAULT 'none',
  preferred_date TEXT NOT NULL DEFAULT '',
  preferred_time TEXT NOT NULL DEFAULT '',
  scheduled_date TEXT NOT NULL DEFAULT '',
  scheduled_time TEXT NOT NULL DEFAULT '',
  coordination_note TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'manual',
  closure_policy TEXT NOT NULL DEFAULT 'provider_otp' CHECK (closure_policy IN ('provider_otp', 'internal_direct')),
  provider_id TEXT NOT NULL DEFAULT '',
  import_source TEXT NOT NULL DEFAULT '',
  external_order_id TEXT NOT NULL DEFAULT '',
  external_work_order_id TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  customer_action TEXT NOT NULL DEFAULT 'none',
  reschedule_reason TEXT NOT NULL DEFAULT '',
  cancellation_reason TEXT NOT NULL DEFAULT '',
  canceled_at TEXT,
  completed_at TEXT,
  approval_status TEXT NOT NULL DEFAULT 'pending',
  proof_status TEXT NOT NULL DEFAULT 'pending_review',
  approved_at TEXT,
  approved_by TEXT NOT NULL DEFAULT '',
  client_signature TEXT NOT NULL DEFAULT '',
  zamil_closure_status TEXT NOT NULL DEFAULT 'idle',
  zamil_close_requested_at TEXT,
  zamil_otp_code TEXT NOT NULL DEFAULT '',
  zamil_otp_submitted_at TEXT,
  zamil_closed_at TEXT,
  suspension_reason TEXT NOT NULL DEFAULT '',
  suspension_note TEXT NOT NULL DEFAULT '',
  suspended_at TEXT,
  exception_status TEXT NOT NULL DEFAULT 'none',
  audit_log_json TEXT NOT NULL DEFAULT '[]',
  technician_id INTEGER,
  copper_meters REAL NOT NULL DEFAULT 0,
  base_included INTEGER NOT NULL DEFAULT 0,
  extras_total REAL NOT NULL DEFAULT 0,
  service_items_json TEXT NOT NULL DEFAULT '[]',
  created_by_user_id INTEGER,
  zamil_status TEXT NOT NULL DEFAULT '',
  return_phase TEXT NOT NULL DEFAULT 'none',
  return_started_at TEXT NOT NULL DEFAULT '',
  return_deadline TEXT NOT NULL DEFAULT '',
  return_source TEXT NOT NULL DEFAULT '',
  original_created_at TEXT,
  original_updated_at TEXT,
  archived_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  archive_reason TEXT NOT NULL DEFAULT 'completed_import'
);

CREATE INDEX IF NOT EXISTS idx_service_order_archives_original_order_id
  ON service_order_archives(original_order_id);
CREATE INDEX IF NOT EXISTS idx_service_order_archives_request_number
  ON service_order_archives(request_number);
CREATE INDEX IF NOT EXISTS idx_service_order_archives_archived_at
  ON service_order_archives(archived_at);
CREATE INDEX IF NOT EXISTS idx_service_order_archives_external_order_id
  ON service_order_archives(external_order_id);
CREATE INDEX IF NOT EXISTS idx_service_order_archives_external_work_order_id
  ON service_order_archives(external_work_order_id);

CREATE TABLE IF NOT EXISTS service_order_photos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL,
  image_name TEXT NOT NULL,
  image_url TEXT NOT NULL,
  uploaded_by_user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (order_id) REFERENCES service_orders(id) ON DELETE CASCADE,
  FOREIGN KEY (uploaded_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_service_order_photos_order_id ON service_order_photos(order_id);

-- Recreate notifications to keep the local bootstrap compatible with older dev databases
-- that were created before `target_role` existed.
DROP TABLE IF EXISTS notifications;

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'info',
  related_order_id INTEGER,
  target_role TEXT NOT NULL DEFAULT '',
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (related_order_id) REFERENCES service_orders(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_id ON notifications(user_id);
CREATE INDEX IF NOT EXISTS idx_notifications_is_read ON notifications(is_read);
CREATE INDEX IF NOT EXISTS idx_notifications_target_role ON notifications(target_role);
CREATE INDEX IF NOT EXISTS idx_notifications_user_role_id ON notifications(user_id, target_role, id);
CREATE INDEX IF NOT EXISTS idx_notifications_user_role_read ON notifications(user_id, target_role, is_read);

CREATE TABLE IF NOT EXISTS import_jobs (
  id TEXT PRIMARY KEY,
  file_name TEXT NOT NULL DEFAULT 'Excel',
  status TEXT NOT NULL DEFAULT 'pending',
  orders_json TEXT NOT NULL DEFAULT '[]',
  total_rows INTEGER NOT NULL DEFAULT 0,
  processed_rows INTEGER NOT NULL DEFAULT 0,
  imported_count INTEGER NOT NULL DEFAULT 0,
  created_count INTEGER NOT NULL DEFAULT 0,
  updated_count INTEGER NOT NULL DEFAULT 0,
  archived_count INTEGER NOT NULL DEFAULT 0,
  restored_count INTEGER NOT NULL DEFAULT 0,
  unchanged_count INTEGER NOT NULL DEFAULT 0,
  skipped_count INTEGER NOT NULL DEFAULT 0,
  skipped_orders_json TEXT NOT NULL DEFAULT '[]',
  last_error TEXT NOT NULL DEFAULT '',
  created_by_user_id INTEGER,
  created_by_role TEXT NOT NULL DEFAULT '',
  started_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_import_jobs_status ON import_jobs(status);
CREATE INDEX IF NOT EXISTS idx_import_jobs_created_by_user_id ON import_jobs(created_by_user_id);

CREATE TABLE IF NOT EXISTS import_previews (
  id TEXT PRIMARY KEY,
  file_name TEXT NOT NULL DEFAULT 'Excel',
  orders_json TEXT NOT NULL DEFAULT '[]',
  created_by_user_id INTEGER,
  created_by_role TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_import_previews_created_by_user_id ON import_previews(created_by_user_id);

CREATE TABLE IF NOT EXISTS import_job_chunks (
  job_id TEXT NOT NULL,
  chunk_index INTEGER NOT NULL,
  row_count INTEGER NOT NULL DEFAULT 0,
  orders_json TEXT NOT NULL DEFAULT '[]',
  processed_at TEXT,
  processing_at TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (job_id, chunk_index),
  FOREIGN KEY (job_id) REFERENCES import_jobs(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_import_job_chunks_job_id_processed_at
  ON import_job_chunks(job_id, processed_at, chunk_index);

CREATE TABLE IF NOT EXISTS operations_day_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  operational_date TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  summary_json TEXT NOT NULL DEFAULT '{}',
  technician_rows_json TEXT NOT NULL DEFAULT '[]',
  city_rows_json TEXT NOT NULL DEFAULT '[]',
  status_rows_json TEXT NOT NULL DEFAULT '[]',
  attention_orders_json TEXT NOT NULL DEFAULT '[]',
  orders_json TEXT NOT NULL DEFAULT '[]',
  created_by_user_id INTEGER,
  created_by_role TEXT NOT NULL DEFAULT '',
  created_by_email TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_operations_day_snapshots_date_created
  ON operations_day_snapshots (operational_date, created_at DESC);

CREATE TABLE IF NOT EXISTS kumeeltech_app_control (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled INTEGER NOT NULL DEFAULT 1,
  message TEXT NOT NULL DEFAULT 'تم إيقاف التطبيق مؤقتاً من الإدارة.',
  min_version_name TEXT NOT NULL DEFAULT '',
  min_version_code INTEGER NOT NULL DEFAULT 0,
  weekly_check_interval_days INTEGER NOT NULL DEFAULT 7,
  updated_by_email TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO kumeeltech_app_control (id, enabled, message, weekly_check_interval_days)
VALUES (1, 1, 'تم إيقاف التطبيق مؤقتاً من الإدارة.', 7)
ON CONFLICT(id) DO NOTHING;

CREATE TABLE IF NOT EXISTS kumeeltech_app_devices (
  device_id TEXT PRIMARY KEY,
  allowed INTEGER NOT NULL DEFAULT 1,
  user_label TEXT NOT NULL DEFAULT '',
  app_version_name TEXT NOT NULL DEFAULT '',
  app_version_code INTEGER NOT NULL DEFAULT 0,
  package_name TEXT NOT NULL DEFAULT '',
  platform TEXT NOT NULL DEFAULT 'android',
  manufacturer TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  android_sdk INTEGER NOT NULL DEFAULT 0,
  first_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_ip TEXT NOT NULL DEFAULT '',
  last_user_agent TEXT NOT NULL DEFAULT '',
  updated_by_email TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_kumeeltech_app_devices_last_seen
  ON kumeeltech_app_devices(last_seen_at DESC);

CREATE INDEX IF NOT EXISTS idx_kumeeltech_app_devices_allowed
  ON kumeeltech_app_devices(allowed, last_seen_at DESC);

INSERT INTO users (name, email, password_hash, role, status)
VALUES
  ('كميل', 'komeil9610@gmail.com', '23118504ff7de15318e18d14dcee48457b5f9e3d8b6a1f7ecce579726a8c449a', 'admin', 'active'),
  ('مدير العمليات', 'kumeelalnahab@gmail.com', '8ee203584d62b70119e28b84475895c84801fa9ab53a7dab94776834925a6081', 'operations_manager', 'active'),
  ('رافع الإكسل', 'excel.upload@tarkeebpro.internal', 'e8cad7e8fcb949ba9d0d9d909acd410f03cc5d3d8abfa3fda20e9f80dcdcbbe3', 'excel_uploader', 'active')
ON CONFLICT(email) DO UPDATE SET
  name = excluded.name,
  password_hash = excluded.password_hash,
  role = excluded.role,
  status = excluded.status;

DELETE FROM user_workspace_roles
WHERE user_id = (SELECT id FROM users WHERE email = 'komeil9610@gmail.com')
  AND role != 'admin';

DELETE FROM user_workspace_roles
WHERE user_id = (SELECT id FROM users WHERE email = 'kumeelalnahab@gmail.com')
  AND role != 'operations_manager';

DELETE FROM user_workspace_roles
WHERE user_id = (SELECT id FROM users WHERE email = 'excel.upload@tarkeebpro.internal')
  AND role != 'excel_uploader';

INSERT INTO user_workspace_roles (user_id, role)
SELECT id, 'admin'
FROM users
WHERE email = 'komeil9610@gmail.com'
ON CONFLICT(user_id, role) DO NOTHING;

INSERT INTO user_workspace_roles (user_id, role)
SELECT id, 'operations_manager'
FROM users
WHERE email = 'kumeelalnahab@gmail.com'
ON CONFLICT(user_id, role) DO NOTHING;

INSERT INTO user_workspace_roles (user_id, role)
SELECT id, 'excel_uploader'
FROM users
WHERE email = 'excel.upload@tarkeebpro.internal'
ON CONFLICT(user_id, role) DO NOTHING;

-- Push Notification Subscriptions
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_id INTEGER,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS fcm_device_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL,
  workspace_role TEXT NOT NULL DEFAULT '',
  installation_id TEXT NOT NULL DEFAULT '',
  platform TEXT NOT NULL DEFAULT 'android',
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_fcm_device_tokens_user_role
  ON fcm_device_tokens(user_id, workspace_role, enabled);

-- Managed password rotation, atomic warehouse receipt, and expanded regional
-- team summary. Canonical deployment history remains in supabase/migrations.
alter table public.users
  add column if not exists must_change_password boolean not null default true,
  add column if not exists password_changed_at timestamptz;

-- Legacy application-only identities cannot use the Supabase password-change
-- endpoint. Managed Supabase identities are rotated once after this release.
update public.users
set must_change_password = (
  auth_user_id is not null
  and lower(email) not like 'e2e.%@staging.kumeelalnahab.com'
)
where must_change_password is distinct from (
  auth_user_id is not null
  and lower(email) not like 'e2e.%@staging.kumeelalnahab.com'
);

comment on column public.users.must_change_password is
  'When true, the authenticated account is restricted to session, logout, refresh, and password-change routes.';

comment on column public.users.password_changed_at is
  'Last successful completion of the application-managed Supabase password-change flow.';

create or replace function public.complete_user_password_change(
  p_user_id bigint,
  p_auth_user_id uuid
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  updated_user public.users%rowtype;
begin
  update public.users
  set must_change_password = false,
      password_changed_at = clock_timestamp(),
      session_version = greatest(1, coalesce(session_version, 1)) + 1
  where id = p_user_id
    and auth_user_id = p_auth_user_id
    and status = 'active'
  returning * into updated_user;

  if updated_user.id is null then
    raise exception 'Active managed user not found' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'userId', updated_user.id,
    'mustChangePassword', updated_user.must_change_password,
    'passwordChangedAt', updated_user.password_changed_at,
    'sessionVersion', updated_user.session_version
  );
end
$$;

revoke all on function public.complete_user_password_change(bigint, uuid)
  from public, anon, authenticated;
grant execute on function public.complete_user_password_change(bigint, uuid)
  to service_role;

create or replace function public.require_user_password_change(
  p_user_id bigint,
  p_auth_user_id uuid
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  update public.users
  set must_change_password = true,
      password_changed_at = null,
      session_version = greatest(1, coalesce(session_version, 1)) + 1
  where id = p_user_id
    and auth_user_id = p_auth_user_id
    and status = 'active';

  if not found then
    raise exception 'Active managed user not found' using errcode = 'P0002';
  end if;
end
$$;

revoke all on function public.require_user_password_change(bigint, uuid)
  from public, anon, authenticated;
grant execute on function public.require_user_password_change(bigint, uuid)
  to service_role;

create or replace function public.set_service_order_warehouse_receipt(
  p_order_id bigint,
  p_manager_user_id bigint,
  p_received boolean
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  manager_row public.technicians%rowtype;
  order_row public.service_orders%rowtype;
  changed_at timestamptz := clock_timestamp();
  previous_received boolean;
begin
  if p_received is null then
    raise exception 'received must be a boolean' using errcode = '22023';
  end if;

  select technician.* into manager_row
  from public.technicians technician
  where technician.user_id = p_manager_user_id
    and technician.team_role = 'manager'
    and technician.manager_technician_id is null
    and technician.status <> 'inactive';

  if manager_row.id is null then
    raise exception 'Regional technician manager access required' using errcode = '42501';
  end if;

  select service_order.* into order_row
  from public.service_orders service_order
  where service_order.id = p_order_id
  for update;

  if order_row.id is null then
    raise exception 'Order not found' using errcode = 'P0002';
  end if;

  if order_row.technician_id is null or not exists (
    select 1
    from public.technicians scoped
    where scoped.id = order_row.technician_id
      and scoped.status <> 'inactive'
      and (
        scoped.id = manager_row.id
        or (
          scoped.team_role = 'member'
          and scoped.manager_technician_id = manager_row.id
        )
      )
  ) then
    raise exception 'Order access denied' using errcode = '42501';
  end if;

  if order_row.status in ('completed', 'canceled', 'cancelled') then
    raise exception 'Closed orders cannot change warehouse receipt' using errcode = '55000';
  end if;

  previous_received := order_row.warehouse_received_at is not null;
  if previous_received = p_received then
    return jsonb_build_object(
      'orderId', order_row.id,
      'changed', false,
      'received', previous_received
    );
  end if;

  update public.service_orders
  set warehouse_received_at = case when p_received then changed_at else null end,
      warehouse_received_by_user_id = case when p_received then p_manager_user_id else null end,
      audit_log_json = coalesce(audit_log_json, '[]'::jsonb) || jsonb_build_array(
        jsonb_build_object(
          'type', 'warehouse_receipt',
          'actor', 'technician_manager',
          'actorUserId', p_manager_user_id,
          'received', p_received,
          'message', case
            when p_received then 'أكد مدير الفنيين استلام الطلب من المستودع'
            else 'ألغى مدير الفنيين تأكيد استلام الطلب من المستودع'
          end,
          'createdAt', changed_at
        )
      ),
      updated_at = changed_at
  where id = order_row.id;

  return jsonb_build_object(
    'orderId', order_row.id,
    'changed', true,
    'previousReceived', previous_received,
    'received', p_received,
    'changedAt', changed_at
  );
end
$$;

revoke all on function public.set_service_order_warehouse_receipt(bigint, bigint, boolean)
  from public, anon, authenticated;
grant execute on function public.set_service_order_warehouse_receipt(bigint, bigint, boolean)
  to service_role;

drop function if exists public.get_technician_manager_team_summary(bigint);

create function public.get_technician_manager_team_summary(p_manager_user_id bigint)
returns table (
  technician_id bigint,
  user_id bigint,
  technician_name text,
  technician_status text,
  team_role text,
  email text,
  phone text,
  notes text,
  coverage_json jsonb,
  active_order_count bigint,
  follow_up_order_count bigint,
  project_site_count bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  with manager_row as (
    select t.id, t.user_id
    from public.technicians t
    where t.user_id = p_manager_user_id
      and t.team_role = 'manager'
      and t.manager_technician_id is null
      and t.status <> 'inactive'
  ),
  team_rows as (
    select
      t.id,
      t.user_id,
      t.name,
      t.status,
      t.team_role,
      u.email,
      t.phone,
      t.notes,
      coalesce(t.coverage_json::jsonb, '[]'::jsonb) as coverage_json
    from public.technicians t
    join public.users u on u.id = t.user_id and u.status = 'active'
    join manager_row m
      on t.id = m.id
      or (t.team_role = 'member' and t.manager_technician_id = m.id)
    where t.status <> 'inactive'
  ),
  order_counts as (
    select
      so.technician_id,
      count(*) filter (where so.status not in ('completed', 'canceled', 'cancelled')) as active_order_count,
      count(*) filter (where
        so.status in ('suspended', 'rescheduled', 'in_transit', 'delayed', 'return', 'return_request')
        or so.return_phase = 'open'
        or so.zamil_closure_status in ('requested', 'otp_submitted')
        or so.exception_status not in ('', 'none', 'closed', 'resolved')
      ) as follow_up_order_count
    from public.service_orders so
    join team_rows tr on tr.id = so.technician_id
    group by so.technician_id
  ),
  project_counts as (
    select
      pse.assigned_user_id as user_id,
      count(*) as project_site_count
    from public.project_site_executions pse
    join team_rows tr on tr.user_id = pse.assigned_user_id
    where pse.stage <> 'closed'
    group by pse.assigned_user_id
  )
  select
    tr.id,
    tr.user_id,
    tr.name,
    tr.status,
    tr.team_role,
    tr.email,
    tr.phone,
    tr.notes,
    tr.coverage_json,
    coalesce(oc.active_order_count, 0),
    coalesce(oc.follow_up_order_count, 0),
    coalesce(pc.project_site_count, 0)
  from team_rows tr
  left join order_counts oc on oc.technician_id = tr.id
  left join project_counts pc on pc.user_id = tr.user_id
  order by case when tr.id = (select id from manager_row) then 0 else 1 end, tr.name, tr.id
$$;

revoke all on function public.get_technician_manager_team_summary(bigint)
  from public, anon, authenticated;
grant execute on function public.get_technician_manager_team_summary(bigint)
  to service_role;

CREATE TABLE IF NOT EXISTS system_authority_grants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  authority TEXT NOT NULL CHECK (authority = 'system_owner'),
  granted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  granted_by_user_id INTEGER,
  grant_reason TEXT NOT NULL CHECK (length(trim(grant_reason)) BETWEEN 10 AND 500),
  revoked_at TEXT,
  revoked_by_user_id INTEGER,
  revocation_reason TEXT,
  CONSTRAINT system_authority_revocation_consistent CHECK (
    (revoked_at IS NULL AND revoked_by_user_id IS NULL AND revocation_reason IS NULL)
    OR
    (revoked_at IS NOT NULL AND revocation_reason IS NOT NULL
      AND length(trim(revocation_reason)) BETWEEN 10 AND 500)
  ),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT,
  FOREIGN KEY (granted_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (revoked_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS system_authority_one_active_owner_idx
  ON system_authority_grants (authority)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS system_authority_user_history_idx
  ON system_authority_grants (user_id, granted_at DESC, id DESC);
