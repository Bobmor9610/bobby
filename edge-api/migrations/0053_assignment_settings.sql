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
