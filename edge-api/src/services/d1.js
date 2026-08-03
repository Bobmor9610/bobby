export function createD1DatabaseAdapter(env = {}) {
  const db = env.DB;
  if (!db) {
    throw new Error("D1 DB binding is required for the current database adapter.");
  }

  const first = (sql, bindings = []) => db.prepare(sql).bind(...bindings).first();
  const all = (sql, bindings = []) => db.prepare(sql).bind(...bindings).all();

  return {
    provider: "d1",
    settings: {
      getFooterSettingsRow: () =>
        first(
          `SELECT id, about_text, useful_links_json, customer_service_links_json, social_links_json, copyright_text
           FROM footer_settings
           WHERE id = 1`
        ),
      getHomeSettingsRow: () =>
        first(
          `SELECT
             hero_kicker,
             hero_title,
             hero_subtitle,
             primary_button_text,
             primary_button_url,
             secondary_button_text,
             secondary_button_url,
             stats_json
           FROM home_settings
           WHERE id = 1`
        ),
      getAssignmentSettingsRow: () =>
        first("SELECT settings_json, updated_at FROM assignment_settings WHERE id = 1"),
      upsertAssignmentSettingsRow: ({ settingsJson }) =>
        db.prepare(
          `INSERT INTO assignment_settings (id, settings_json, updated_at)
           VALUES (1, ?, CURRENT_TIMESTAMP)
           ON CONFLICT(id) DO UPDATE SET settings_json = excluded.settings_json, updated_at = CURRENT_TIMESTAMP`
        )
          .bind(String(settingsJson || "{}"))
          .run(),
    },
    operations: {
      listEndOfDaySnapshotRows: ({ operationalDate = "", limit = 20 } = {}) =>
        all(
          `SELECT
             id, operational_date, title, summary_json, technician_rows_json, city_rows_json,
             status_rows_json, attention_orders_json, orders_json, created_by_user_id,
             created_by_role, created_by_email, created_at
           FROM operations_day_snapshots
           WHERE operational_date = ?
           ORDER BY id DESC
           LIMIT ?`,
          [String(operationalDate || "").slice(0, 10), Math.max(1, Math.min(50, Number(limit) || 20))]
        ),
      createEndOfDaySnapshotRow: (snapshot = {}) =>
        db.prepare(
          `INSERT INTO operations_day_snapshots (
             operational_date, title, summary_json, technician_rows_json, city_rows_json,
             status_rows_json, attention_orders_json, orders_json, created_by_user_id,
             created_by_role, created_by_email, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
           RETURNING id, operational_date, title, summary_json, technician_rows_json, city_rows_json,
             status_rows_json, attention_orders_json, orders_json, created_by_user_id,
             created_by_role, created_by_email, created_at`
        )
          .bind(
            snapshot.operationalDate,
            snapshot.title,
            snapshot.summaryJson,
            snapshot.technicianRowsJson,
            snapshot.cityRowsJson,
            snapshot.statusRowsJson,
            snapshot.attentionOrdersJson,
            snapshot.ordersJson,
            Number(snapshot.createdByUserId || 0) || null,
            snapshot.createdByRole,
            snapshot.createdByEmail
          )
          .first(),
      listDashboardServiceOrderRows: () =>
        all(
          `SELECT
             o.id, o.customer_name, o.request_number, o.phone, o.secondary_phone, o.whatsapp_phone, o.district, o.city, o.address,
             o.address_text, o.landmark, o.map_link, o.ac_type, o.service_category,
             o.standard_duration_minutes, o.work_started_at, o.completion_note, o.delay_reason, o.delay_note,
             o.work_type, o.ac_count, o.status, o.priority, o.delivery_type, o.preferred_date, o.preferred_time, o.scheduled_date, o.scheduled_time,
             o.coordination_note, o.source, o.notes, o.customer_action, o.reschedule_reason, o.cancellation_reason, o.canceled_at,
             o.completed_at, o.approval_status,
             o.proof_status, o.approved_at, o.approved_by, o.client_signature, o.zamil_closure_status, o.zamil_close_requested_at,
             o.zamil_otp_code, o.zamil_otp_submitted_at, o.zamil_closed_at, o.suspension_reason, o.suspension_note,
             o.suspended_at, o.exception_status, o.audit_log_json, o.copper_meters, o.base_included, o.extras_total,
             o.service_items_json, o.provider_id, o.import_source, o.external_order_id, o.external_work_order_id,
             o.zamil_status, o.return_phase, o.return_started_at, o.return_deadline, o.return_source,
             o.created_at, o.updated_at,
             t.id AS technician_id, t.name AS technician_name, t.user_id AS technician_user_id
           FROM service_orders o
           LEFT JOIN technicians t ON t.id = o.technician_id
           ORDER BY o.id DESC`
        ),
      getOperationsSummaryRow: () =>
        first(
          `SELECT
             SUM(CASE WHEN status = 'canceled' THEN 0 ELSE 1 END) AS total_orders,
             SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending_orders,
             SUM(CASE WHEN status IN ('scheduled', 'in_transit') THEN 1 ELSE 0 END) AS active_orders,
             SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed_orders,
             SUM(CASE WHEN status = 'in_transit' THEN 1 ELSE 0 END) AS in_transit_orders,
             SUM(CASE WHEN status = 'canceled' THEN 1 ELSE 0 END) AS canceled_orders,
             SUM(CASE WHEN status = 'return_request' AND return_phase = 'open' THEN 1 ELSE 0 END) AS return_request_orders,
             SUM(CASE WHEN status = 'return_request' AND return_phase = 'open' AND return_deadline != '' AND return_deadline < datetime('now') THEN 1 ELSE 0 END) AS return_overdue_orders,
             SUM(CASE WHEN status IN ('canceled', 'completed') THEN 0 ELSE COALESCE(ac_count, 0) END) AS total_devices
           FROM service_orders`
        ),
      listTechnicianRows: () =>
        all(
          `SELECT
             t.id,
             t.user_id,
             t.name,
             t.phone,
             t.zone,
             t.coverage_json,
             t.status,
             COALESCE(t.notes, '') AS notes,
             COALESCE(t.excel_technician_code, '') AS excel_technician_code,
             u.email
           FROM technicians t
           LEFT JOIN users u ON u.id = t.user_id
           ORDER BY t.id ASC`
        ),
      listServiceTimeStandardRows: () =>
        all(
          `SELECT standard_key, label, ar_label, duration_minutes, sort_order
           FROM service_time_standards
           ORDER BY sort_order ASC, standard_key ASC`
        ),
      listInternalAreaClusterRows: () =>
        all(
          `SELECT city, district, area_key, label, ar_label, sort_order
           FROM internal_area_clusters
           ORDER BY sort_order ASC, label ASC, city ASC, district ASC`
        ),
      listServiceOrderPhotoRows: (orderIds = []) => {
        const ids = orderIds.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0);
        if (!ids.length) {
          return { results: [] };
        }

        const placeholders = ids.map(() => "?").join(", ");
        return all(
          `SELECT id, order_id, image_name, image_url, uploaded_by_user_id, created_at
           FROM service_order_photos
           WHERE order_id IN (${placeholders})
           ORDER BY id DESC`,
          ids
        );
      },
    },
    notifications: {
      listRowsForUser: ({ userId, role, sinceId = 0 } = {}) => {
        const normalizedUserId = Number(userId || 0);
        const normalizedSinceId = Number(sinceId || 0);
        return normalizedSinceId > 0
          ? all(
              `SELECT id, title, body, kind, related_order_id, is_read, created_at
               FROM notifications
               WHERE user_id = ? AND (target_role = '' OR target_role = ?) AND id > ?
               ORDER BY id DESC
               LIMIT 40`,
              [normalizedUserId, role, normalizedSinceId]
            )
          : all(
              `SELECT id, title, body, kind, related_order_id, is_read, created_at
               FROM notifications
               WHERE user_id = ? AND (target_role = '' OR target_role = ?)
               ORDER BY id DESC
               LIMIT 40`,
              [normalizedUserId, role]
            );
      },
      getUnreadCountForUser: ({ userId, role } = {}) =>
        first(
          `SELECT COUNT(*) AS unread_count
           FROM notifications
           WHERE user_id = ? AND is_read = 0 AND (target_role = '' OR target_role = ?)`,
          [Number(userId || 0), role]
        ),
      markReadForUser: ({ notificationId, userId, role } = {}) =>
        db.prepare(
          `UPDATE notifications
           SET is_read = 1
           WHERE id = ? AND user_id = ? AND (target_role = '' OR target_role = ?)`
        ).bind(Number(notificationId || 0), Number(userId || 0), role).run(),
      markAllReadForUser: ({ userId, role } = {}) =>
        db.prepare(
          `UPDATE notifications
           SET is_read = 1
           WHERE user_id = ? AND (target_role = '' OR target_role = ?)`
        ).bind(Number(userId || 0), role).run(),
      upsertFcmDeviceToken: ({ token, userId, role, installationId } = {}) =>
        db.prepare(
          `INSERT INTO fcm_device_tokens
             (token, user_id, workspace_role, installation_id, platform, enabled, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'android', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
           ON CONFLICT(token) DO UPDATE SET
             user_id = excluded.user_id,
             workspace_role = excluded.workspace_role,
             installation_id = excluded.installation_id,
             platform = 'android',
             enabled = 1,
             updated_at = CURRENT_TIMESTAMP`
        ).bind(token, Number(userId || 0), role, installationId).run(),
      listFcmDeviceTokensForUser: ({ userId, role } = {}) =>
        all(
          `SELECT token FROM fcm_device_tokens
           WHERE user_id = ? AND enabled = 1
             AND (? = '' OR workspace_role = '' OR workspace_role = ?)`,
          [Number(userId || 0), role, role]
        ),
      disableFcmDeviceToken: ({ token } = {}) =>
        db.prepare(
          `UPDATE fcm_device_tokens SET enabled = 0, updated_at = CURRENT_TIMESTAMP WHERE token = ?`
        ).bind(token).run(),
    },
  };
}
