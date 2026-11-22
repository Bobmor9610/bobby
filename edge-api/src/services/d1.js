export function createD1DatabaseAdapter(env = {}) {
  const db = env.DB;
  if (!db) {
    throw new Error("D1 DB binding is required for the current database adapter.");
  }

  const first = (sql, bindings = []) => db.prepare(sql).bind(...bindings).first();
  const all = (sql, bindings = []) => db.prepare(sql).bind(...bindings).all();
  const serviceOrderColumns = new Set([
    "customer_name", "request_number", "phone", "secondary_phone", "whatsapp_phone", "district", "city",
    "address", "address_text", "landmark", "map_link", "ac_type", "service_category",
    "standard_duration_minutes", "work_started_at", "completion_note", "delay_reason", "delay_note",
    "work_type", "ac_count", "status", "priority", "delivery_type", "preferred_date", "preferred_time",
    "scheduled_date", "scheduled_time", "coordination_note", "source", "closure_policy", "notes", "customer_action",
    "reschedule_reason", "cancellation_reason", "canceled_at", "completed_at", "approval_status",
    "proof_status", "approved_at", "approved_by", "client_signature", "zamil_closure_status",
    "zamil_close_requested_at", "zamil_otp_code", "zamil_otp_submitted_at", "zamil_closed_at",
    "suspension_reason", "suspension_note", "suspended_at", "exception_status", "audit_log_json",
    "copper_meters", "base_included", "extras_total", "service_items_json", "provider_id", "import_source",
    "external_order_id", "external_work_order_id", "zamil_status", "return_phase", "return_started_at",
    "return_deadline", "return_source", "technician_id", "created_by_user_id", "updated_at",
  ]);
  const serviceOrderSelect = `
    SELECT o.*, t.name AS technician_name, t.user_id AS technician_user_id
    FROM service_orders o
    LEFT JOIN technicians t ON t.id = o.technician_id`;
  const archiveOrderColumns = [
    "customer_name", "request_number", "phone", "secondary_phone", "whatsapp_phone", "district", "city",
    "address", "address_text", "landmark", "map_link", "ac_type", "service_category",
    "standard_duration_minutes", "work_started_at", "completion_note", "delay_reason", "delay_note",
    "work_type", "ac_count", "status", "priority", "delivery_type", "preferred_date", "preferred_time",
    "scheduled_date", "scheduled_time", "coordination_note", "source", "closure_policy", "notes", "customer_action",
    "reschedule_reason", "cancellation_reason", "canceled_at", "completed_at", "approval_status", "proof_status",
    "approved_at", "approved_by", "client_signature", "zamil_closure_status", "zamil_close_requested_at",
    "zamil_otp_code", "zamil_otp_submitted_at", "zamil_closed_at", "suspension_reason", "suspension_note",
    "suspended_at", "exception_status", "audit_log_json", "technician_id", "copper_meters", "base_included",
    "extras_total", "service_items_json", "created_by_user_id", "provider_id", "import_source",
    "external_order_id", "external_work_order_id", "zamil_status", "return_phase", "return_started_at",
    "return_deadline", "return_source",
  ];

  const normalizeReferenceValues = (values = []) => Array.from(new Set(
    (Array.isArray(values) ? values : [values])
      .map((value) => String(value || "").trim())
      .filter(Boolean)
  )).slice(0, 500);

  const listReferenceRows = (table, references = [], excludeOrderId = null) => {
    const normalized = normalizeReferenceValues(references);
    if (!normalized.length) return { results: [] };
    const fields = ["request_number", "external_order_id", "external_work_order_id"];
    const placeholders = normalized.map(() => "LOWER(TRIM(?))").join(", ");
    const predicate = fields.map((field) => `LOWER(TRIM(${field})) IN (${placeholders})`).join(" OR ");
    const exclude = table === "service_orders" && Number(excludeOrderId) > 0 ? " AND id != ?" : "";
    const bindings = fields.flatMap(() => normalized);
    if (exclude) bindings.push(Number(excludeOrderId));
    return all(
      `SELECT id, ${table === "service_order_archives" ? "original_order_id, " : ""}customer_name,
              request_number, external_order_id, external_work_order_id, notes
       FROM ${table} WHERE (${predicate})${exclude} ORDER BY id DESC LIMIT 1000`,
      bindings
    );
  };

  const normalizeServiceOrderChanges = (values = {}) => Object.fromEntries(
    Object.entries(values).filter(([column, value]) => serviceOrderColumns.has(column) && value !== undefined)
  );

  const updateServiceOrderRow = async (id, values = {}, options = {}) => {
    const changes = normalizeServiceOrderChanges(values);
    if (!Object.keys(changes).length) return first(`${serviceOrderSelect} WHERE o.id = ?`, [Number(id)]);
    if (!Object.prototype.hasOwnProperty.call(changes, "updated_at")) {
      changes.updated_at = new Date().toISOString();
    }
    const columns = Object.keys(changes);
    let condition = options.onlyIfUnassigned ? " AND technician_id IS NULL" : "";
    const conditionBindings = [];
    if (options.closureClaim) {
      const statuses = options.closureClaim.statuses || [];
      condition += ` AND zamil_closure_status IN (${statuses.map(() => "?").join(", ")})`
        + " AND (zamil_close_requested_at IS NULL OR zamil_close_requested_at < ?)";
      conditionBindings.push(...statuses, options.closureClaim.requestedBefore);
    }
    const result = await db.prepare(
      `UPDATE service_orders SET ${columns.map((column) => `${column} = ?`).join(", ")} WHERE id = ?${condition}`
    ).bind(...columns.map((column) => changes[column]), Number(id), ...conditionBindings).run();
    if ((options.onlyIfUnassigned || options.closureClaim) && Number(result?.meta?.changes || 0) === 0) return null;
    return first(`${serviceOrderSelect} WHERE o.id = ?`, [Number(id)]);
  };

  const createServiceOrderRow = async (values = {}) => {
    const row = normalizeServiceOrderChanges(values);
    if (!Object.prototype.hasOwnProperty.call(row, "updated_at")) row.updated_at = new Date().toISOString();
    const columns = Object.keys(row);
    if (!columns.length) throw new Error("Service order values are required.");
    const result = await db.prepare(
      `INSERT INTO service_orders (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`
    ).bind(...columns.map((column) => row[column])).run();
    const id = Number(result?.meta?.last_row_id || 0);
    return { id, row: id ? await first(`${serviceOrderSelect} WHERE o.id = ?`, [id]) : null };
  };

  return {
    provider: "d1",
    systemAuthority: {
      getActiveGrantForUser: (userId, authority) => first(
        `SELECT id, user_id, authority, granted_at
         FROM system_authority_grants
         WHERE user_id = ? AND authority = ? AND revoked_at IS NULL
         LIMIT 1`,
        [Number(userId), String(authority)]
      ),
    },
    identity: {
      getLegacyUserByEmail: async (email) => {
        try {
          return await first(
            "SELECT id, name, email, password_hash, role, status, COALESCE(session_version, 1) AS session_version FROM users WHERE email = ?",
            [String(email || "")]
          );
        } catch (error) {
          if (!/session_version/i.test(String(error?.message || error || ""))) throw error;
          return first(
            "SELECT id, name, email, password_hash, role, status FROM users WHERE email = ?",
            [String(email || "")]
          );
        }
      },
      getManagedUserById: async (userId) => {
        try {
          return await first(
            "SELECT id, name, email, password_hash, role, status, auth_user_id, COALESCE(session_version, 1) AS session_version FROM users WHERE id = ?",
            [Number(userId || 0)]
          );
        } catch (error) {
          if (!/session_version|auth_user_id/i.test(String(error?.message || error || ""))) throw error;
          return first(
            "SELECT id, name, email, password_hash, role, status FROM users WHERE id = ?",
            [Number(userId || 0)]
          );
        }
      },
      findUserByEmail: (email, excludeUserId = 0) => Number(excludeUserId)
        ? first("SELECT id FROM users WHERE email = ? AND id != ?", [String(email || "").trim().toLowerCase(), Number(excludeUserId)])
        : first("SELECT id FROM users WHERE email = ?", [String(email || "").trim().toLowerCase()]),
      listWorkspaceRoles: async (userId) => {
        try {
          return await all(
            "SELECT role FROM user_workspace_roles WHERE user_id = ? ORDER BY role ASC",
            [Number(userId || 0)]
          );
        } catch (error) {
          if (!/user_workspace_roles|no such table/i.test(String(error?.message || error || ""))) throw error;
          return { results: [] };
        }
      },
      replaceWorkspaceRoles: async (userId, roles = []) => {
        const normalizedUserId = Number(userId || 0);
        const normalizedRoles = Array.from(new Set(
          (Array.isArray(roles) ? roles : []).map((role) => String(role || "").trim()).filter(Boolean)
        ));
        try {
          await db.batch([
            db.prepare("DELETE FROM user_workspace_roles WHERE user_id = ?").bind(normalizedUserId),
            ...normalizedRoles.map((role) => db.prepare(
              "INSERT INTO user_workspace_roles (user_id, role) VALUES (?, ?)"
            ).bind(normalizedUserId, role)),
          ]);
        } catch (error) {
          if (!/user_workspace_roles|no such table/i.test(String(error?.message || error || ""))) throw error;
        }
      },
      updateManagedProfile: async ({ id, name, passwordHash = "", role, status, workspaceRoles } = {}) => {
        const normalizedId = Number(id || 0);
        let includeSessionVersion = true;
        let includeWorkspaceRoles = Array.isArray(workspaceRoles);
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const passwordSql = passwordHash ? ", password_hash = ?" : "";
          const sessionSql = includeSessionVersion
            ? ", session_version = COALESCE(session_version, 1) + 1"
            : "";
          const updateBindings = [String(name || "")];
          if (passwordHash) updateBindings.push(String(passwordHash));
          updateBindings.push(String(role || ""), String(status || ""), normalizedId);
          const statements = [db.prepare(
            `UPDATE users SET name = ?${passwordSql}, role = ?, status = ?${sessionSql} WHERE id = ?`
          ).bind(...updateBindings)];
          if (includeWorkspaceRoles) {
            const normalizedRoles = Array.from(new Set(
              workspaceRoles.map((item) => String(item || "").trim()).filter(Boolean)
            ));
            statements.push(
              db.prepare("DELETE FROM user_workspace_roles WHERE user_id = ?").bind(normalizedId),
              ...normalizedRoles.map((item) => db.prepare(
                "INSERT INTO user_workspace_roles (user_id, role) VALUES (?, ?)"
              ).bind(normalizedId, item))
            );
          }
          try {
            await db.batch(statements);
            if (includeSessionVersion) {
              return first("SELECT id, COALESCE(session_version, 1) AS session_version FROM users WHERE id = ?", [normalizedId]);
            }
            const updated = await first("SELECT id FROM users WHERE id = ?", [normalizedId]);
            return updated ? { ...updated, session_version: 1 } : null;
          } catch (error) {
            const message = String(error?.message || error || "");
            if (includeSessionVersion && /session_version/i.test(message)) {
              includeSessionVersion = false;
              continue;
            }
            if (includeWorkspaceRoles && /user_workspace_roles|no such table/i.test(message)) {
              includeWorkspaceRoles = false;
              continue;
            }
            throw error;
          }
        }
        throw new Error("Unable to update managed user profile");
      },
      deleteManagedUser: (userId) =>
        db.prepare("DELETE FROM users WHERE id = ?").bind(Number(userId || 0)).run(),
      getTechnicianAccountById: (technicianId) => first(
        `SELECT
           t.id, t.user_id, t.name, t.phone, t.zone, t.coverage_json, t.status,
           COALESCE(t.notes, '') AS notes,
           COALESCE(t.excel_technician_code, '') AS excel_technician_code,
           t.manager_technician_id, t.team_role,
           u.email, u.password_hash, u.role, u.status AS user_status,
           u.auth_user_id, COALESCE(u.session_version, 1) AS session_version
         FROM technicians t
         JOIN users u ON u.id = t.user_id
         WHERE t.id = ?`,
        [Number(technicianId || 0)]
      ),
      findTechnicianCodeCandidates: async (_code, excludeTechnicianId = 0) => all(
        Number(excludeTechnicianId)
          ? "SELECT id, excel_technician_code FROM technicians WHERE id != ?"
          : "SELECT id, excel_technician_code FROM technicians",
        Number(excludeTechnicianId) ? [Number(excludeTechnicianId)] : []
      ),
      getTechnicianChild: (managerTechnicianId) => first(
        "SELECT id FROM technicians WHERE manager_technician_id = ? LIMIT 1",
        [Number(managerTechnicianId || 0)]
      ),
      getActiveTechnicianOrder: (technicianId) => first(
        "SELECT id FROM service_orders WHERE technician_id = ? AND status IN ('pending', 'scheduled', 'in_transit') LIMIT 1",
        [Number(technicianId || 0)]
      ),
      createManagedTechnicianAccount: async (input = {}) => {
        const email = String(input.email || "").trim().toLowerCase();
        const authUserId = String(input.authUserId || "").trim();
        const userInsert = authUserId
          ? db.prepare(
            "INSERT INTO users (name, email, password_hash, role, status, auth_user_id) VALUES (?, ?, ?, ?, ?, ?)"
          ).bind(input.name, email, input.passwordHash, input.role, input.userStatus, authUserId)
          : db.prepare(
            "INSERT INTO users (name, email, password_hash, role, status) VALUES (?, ?, ?, ?, ?)"
          ).bind(input.name, email, input.passwordHash, input.role, input.userStatus);
        const roles = Array.from(new Set(Array.isArray(input.workspaceRoles) ? input.workspaceRoles : ["technician"]));
        await db.batch([
          userInsert,
          ...roles.map((role) => db.prepare(
            "INSERT INTO user_workspace_roles (user_id, role) SELECT id, ? FROM users WHERE email = ?"
          ).bind(role, email)),
          db.prepare(
            `INSERT INTO technicians (
               user_id, name, phone, zone, coverage_json, status, notes,
               excel_technician_code, manager_technician_id, team_role
             )
             SELECT id, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM users WHERE email = ?`
          ).bind(
            input.name, input.phone, input.zone, JSON.stringify(input.coverageKeys || []),
            input.technicianStatus, input.notes, input.excelTechnicianCode,
            Number(input.managerTechnicianId || 0) || null, input.teamRole, email
          ),
        ]);
        const user = await first("SELECT id FROM users WHERE email = ?", [email]);
        const technician = user ? await first("SELECT id FROM technicians WHERE user_id = ?", [Number(user.id)]) : null;
        return user ? { user_id: Number(user.id), technician_id: Number(technician?.id || 0) || null } : null;
      },
      updateManagedTechnicianAccount: async (input = {}) => {
        const userId = Number(input.userId || 0);
        const roles = Array.from(new Set(Array.isArray(input.workspaceRoles) ? input.workspaceRoles : ["technician"]));
        const passwordSql = input.passwordHash ? ", password_hash = ?" : "";
        const bindings = [input.name, String(input.email || "").trim().toLowerCase()];
        if (input.passwordHash) bindings.push(input.passwordHash);
        bindings.push(input.role, input.userStatus, userId);
        const statements = [
          db.prepare(
            `UPDATE users SET name = ?, email = ?${passwordSql}, role = ?, status = ?, session_version = COALESCE(session_version, 1) + 1 WHERE id = ?`
          ).bind(...bindings),
          db.prepare("DELETE FROM user_workspace_roles WHERE user_id = ?").bind(userId),
          ...roles.map((role) => db.prepare(
            "INSERT INTO user_workspace_roles (user_id, role) VALUES (?, ?)"
          ).bind(userId, role)),
        ];
        if (input.removeTechnician) {
          statements.push(db.prepare("DELETE FROM technicians WHERE user_id = ?").bind(userId));
        } else {
          statements.push(db.prepare(
            `INSERT INTO technicians (
               user_id, name, phone, zone, coverage_json, status, notes,
               excel_technician_code, manager_technician_id, team_role
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(user_id) DO UPDATE SET
               name = excluded.name, phone = excluded.phone, zone = excluded.zone,
               coverage_json = excluded.coverage_json, status = excluded.status,
               notes = excluded.notes, excel_technician_code = excluded.excel_technician_code,
               manager_technician_id = excluded.manager_technician_id, team_role = excluded.team_role`
          ).bind(
            userId, input.name, input.phone, input.zone, JSON.stringify(input.coverageKeys || []),
            input.technicianStatus, input.notes, input.excelTechnicianCode,
            Number(input.managerTechnicianId || 0) || null, input.teamRole
          ));
        }
        await db.batch(statements);
        const user = await first("SELECT id, COALESCE(session_version, 1) AS session_version FROM users WHERE id = ?", [userId]);
        const technician = input.removeTechnician
          ? null
          : await first("SELECT id FROM technicians WHERE user_id = ?", [userId]);
        return user ? {
          user_id: userId,
          technician_id: Number(technician?.id || 0) || null,
          session_version: Number(user.session_version || 1),
        } : null;
      },
      getTechnicianByUserId: async (userId) => {
        try {
          return await first(
            `SELECT
               id, user_id, name, phone, zone, coverage_json, status,
               COALESCE(notes, '') AS notes,
               COALESCE(excel_technician_code, '') AS excel_technician_code,
               manager_technician_id, team_role
             FROM technicians WHERE user_id = ?`,
            [Number(userId || 0)]
          );
        } catch (error) {
          if (!/manager_technician_id|team_role/i.test(String(error?.message || error || ""))) throw error;
          return first(
            `SELECT
               id, user_id, name, phone, zone, coverage_json, status,
               COALESCE(notes, '') AS notes,
               COALESCE(excel_technician_code, '') AS excel_technician_code
             FROM technicians WHERE user_id = ?`,
            [Number(userId || 0)]
          );
        }
      },
    },
    imports: {
      getJobById: (jobId) => first("SELECT * FROM import_jobs WHERE id = ?", [String(jobId || "")]),
      getLatestActiveZamilJob: () => first(
        `SELECT * FROM import_jobs
         WHERE file_name LIKE 'zamil-source-sync-%' AND status IN ('pending', 'processing')
         ORDER BY created_at DESC LIMIT 1`
      ),
      getPreviewById: (previewId) => first(
        "SELECT id, file_name, orders_json, created_by_user_id, created_by_role FROM import_previews WHERE id = ?",
        [String(previewId || "")]
      ),
      getChunkProgress: (jobId) => first(
        `SELECT
           COUNT(*) AS total_chunks,
           SUM(CASE WHEN processed_at IS NOT NULL THEN 1 ELSE 0 END) AS processed_chunks,
           SUM(CASE WHEN processed_at IS NULL THEN 1 ELSE 0 END) AS pending_chunks,
           SUM(CASE WHEN processed_at IS NULL AND processing_at IS NOT NULL THEN 1 ELSE 0 END) AS claimed_chunks,
           MAX(COALESCE(attempt_count, 0)) AS max_attempts,
           MIN(CASE WHEN processed_at IS NULL THEN chunk_index ELSE NULL END) AS next_pending_chunk,
           MAX(CASE WHEN processed_at IS NULL THEN last_error ELSE NULL END) AS last_error
         FROM import_job_chunks WHERE job_id = ?`,
        [String(jobId || "")]
      ),
      createPreview: ({ id, fileName, orders, createdByUserId, createdByRole } = {}) =>
        db.prepare(
          `INSERT INTO import_previews (
             id, file_name, orders_json, created_by_user_id, created_by_role, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`
        ).bind(
          String(id || ""),
          String(fileName || "Excel"),
          JSON.stringify(Array.isArray(orders) ? orders : []),
          Number(createdByUserId || 0) || null,
          String(createdByRole || "")
        ).run(),
      createJob: async ({ job = {}, chunks = [], previewId = "" } = {}) => {
        const statements = [
          db.prepare(
            `INSERT INTO import_jobs (
               id, file_name, status, orders_json, total_rows, processed_rows,
               imported_count, created_count, updated_count, archived_count, restored_count, unchanged_count, skipped_count,
               skipped_orders_json, last_error, created_by_user_id, created_by_role, created_at, updated_at
             ) VALUES (?, ?, 'pending', ?, ?, 0, 0, 0, 0, 0, 0, 0, 0, '[]', '', ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`
          ).bind(
            String(job.id || ""),
            String(job.file_name || "Excel"),
            "[]",
            Number(job.total_rows || 0),
            Number(job.created_by_user_id || 0) || null,
            String(job.created_by_role || "")
          ),
          ...chunks.map((chunk) => db.prepare(
            `INSERT INTO import_job_chunks (
               job_id, chunk_index, row_count, orders_json, created_at
             ) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)`
          ).bind(
            String(chunk.job_id || ""),
            Number(chunk.chunk_index || 0),
            Number(chunk.row_count || 0),
            JSON.stringify(Array.isArray(chunk.orders_json) ? chunk.orders_json : [])
          )),
        ];
        if (previewId) {
          statements.push(db.prepare("DELETE FROM import_previews WHERE id = ?").bind(String(previewId)));
        }
        await db.batch(statements);
        return first("SELECT * FROM import_jobs WHERE id = ?", [String(job.id || "")]);
      },
      claimChunk: async ({ jobId, staleBefore, claimToken } = {}) => {
        const normalizedJobId = String(jobId || "");
        const job = await first("SELECT * FROM import_jobs WHERE id = ?", [normalizedJobId]);
        if (!job) return { outcome: "not_found" };
        if (["completed", "failed"].includes(String(job.status || ""))) {
          return { outcome: "terminal", job };
        }
        const candidate = await first(
          `SELECT chunk_index FROM import_job_chunks
           WHERE job_id = ? AND processed_at IS NULL
             AND (processing_at IS NULL OR processing_at < ?)
           ORDER BY chunk_index LIMIT 1`,
          [normalizedJobId, staleBefore]
        );
        if (!candidate) {
          const pending = await first(
            "SELECT chunk_index FROM import_job_chunks WHERE job_id = ? AND processed_at IS NULL LIMIT 1",
            [normalizedJobId]
          );
          if (pending) return { outcome: "busy", job };
          await db.prepare(
            "UPDATE import_jobs SET status = 'completed', completed_at = COALESCE(completed_at, CURRENT_TIMESTAMP), updated_at = CURRENT_TIMESTAMP WHERE id = ?"
          ).bind(normalizedJobId).run();
          return { outcome: "completed", job: await first("SELECT * FROM import_jobs WHERE id = ?", [normalizedJobId]) };
        }
        await db.prepare(
          `UPDATE import_job_chunks
           SET processing_at = ?, attempt_count = attempt_count + 1, last_error = ''
           WHERE job_id = ? AND chunk_index = ? AND processed_at IS NULL
             AND (processing_at IS NULL OR processing_at < ?)`
        ).bind(claimToken, normalizedJobId, Number(candidate.chunk_index), staleBefore).run();
        const chunk = await first(
          `SELECT chunk_index, row_count, orders_json, attempt_count, processing_at
           FROM import_job_chunks WHERE job_id = ? AND chunk_index = ? AND processing_at = ?`,
          [normalizedJobId, Number(candidate.chunk_index), claimToken]
        );
        if (!chunk) return { outcome: "busy", job };
        await db.prepare(
          "UPDATE import_jobs SET status = 'processing', started_at = COALESCE(started_at, CURRENT_TIMESTAMP), last_error = '', updated_at = CURRENT_TIMESTAMP WHERE id = ?"
        ).bind(normalizedJobId).run();
        return {
          outcome: "claimed",
          chunk,
          job: await first("SELECT * FROM import_jobs WHERE id = ?", [normalizedJobId]),
        };
      },
      completeChunk: async ({ jobId, chunkIndex, claimToken, processedCount, remainingOrders, report = {} } = {}) => {
        const normalizedJobId = String(jobId || "");
        const normalizedIndex = Number(chunkIndex || 0);
        const claimed = await first(
          `SELECT chunk_index FROM import_job_chunks
           WHERE job_id = ? AND chunk_index = ? AND processed_at IS NULL AND processing_at = ?`,
          [normalizedJobId, normalizedIndex, claimToken]
        );
        if (!claimed) return { outcome: "claim_lost" };
        const remaining = Array.isArray(remainingOrders) ? remainingOrders : [];
        const skippedOrders = Array.isArray(report.skippedOrders) ? report.skippedOrders : [];
        const chunkStatement = remaining.length
          ? db.prepare(
            "UPDATE import_job_chunks SET orders_json = ?, row_count = ?, processing_at = NULL, last_error = '' WHERE job_id = ? AND chunk_index = ? AND processing_at = ?"
          ).bind(JSON.stringify(remaining), remaining.length, normalizedJobId, normalizedIndex, claimToken)
          : db.prepare(
            "UPDATE import_job_chunks SET orders_json = '[]', row_count = 0, processed_at = CURRENT_TIMESTAMP, processing_at = NULL, last_error = '' WHERE job_id = ? AND chunk_index = ? AND processing_at = ?"
          ).bind(normalizedJobId, normalizedIndex, claimToken);
        const jobStatement = db.prepare(
          `UPDATE import_jobs SET
             processed_rows = MIN(total_rows, processed_rows + ?),
             imported_count = imported_count + ?, created_count = created_count + ?, updated_count = updated_count + ?,
             archived_count = archived_count + ?, restored_count = restored_count + ?, unchanged_count = unchanged_count + ?,
             skipped_count = skipped_count + ?,
             skipped_orders_json = (SELECT json_group_array(value) FROM (
               SELECT value FROM json_each(COALESCE(skipped_orders_json, '[]'))
               UNION ALL SELECT value FROM json_each(?)
             )),
             status = CASE WHEN NOT EXISTS (
               SELECT 1 FROM import_job_chunks WHERE job_id = ? AND processed_at IS NULL
             ) THEN 'completed' ELSE 'processing' END,
             completed_at = CASE WHEN NOT EXISTS (
               SELECT 1 FROM import_job_chunks WHERE job_id = ? AND processed_at IS NULL
             ) THEN COALESCE(completed_at, CURRENT_TIMESTAMP) ELSE completed_at END,
             last_error = '', updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`
        ).bind(
          Number(processedCount || 0), Number(report.importedCount || 0), Number(report.createdCount || 0),
          Number(report.updatedCount || 0), Number(report.archivedCount || 0), Number(report.restoredCount || 0),
          Number(report.unchangedCount || 0), Number(report.skippedCount || 0), JSON.stringify(skippedOrders),
          normalizedJobId, normalizedJobId, normalizedJobId
        );
        await db.batch([chunkStatement, jobStatement]);
        return { outcome: "completed", job: await first("SELECT * FROM import_jobs WHERE id = ?", [normalizedJobId]) };
      },
      failChunk: async ({ jobId, chunkIndex, claimToken, error, maxAttempts } = {}) => {
        const normalizedJobId = String(jobId || "");
        const chunk = await first(
          `SELECT attempt_count FROM import_job_chunks
           WHERE job_id = ? AND chunk_index = ? AND processed_at IS NULL AND processing_at = ?`,
          [normalizedJobId, Number(chunkIndex || 0), claimToken]
        );
        if (!chunk) return { outcome: "claim_lost" };
        const attempts = Number(chunk.attempt_count || 1);
        const exhausted = attempts >= Math.max(1, Number(maxAttempts || 3));
        const message = String(error || "Import job failed").slice(0, 1000);
        await db.batch([
          db.prepare(
            "UPDATE import_job_chunks SET processing_at = NULL, last_error = ? WHERE job_id = ? AND chunk_index = ? AND processing_at = ?"
          ).bind(message, normalizedJobId, Number(chunkIndex || 0), claimToken),
          db.prepare(
            "UPDATE import_jobs SET status = ?, last_error = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?"
          ).bind(exhausted ? "failed" : "processing", message, normalizedJobId),
        ]);
        return {
          outcome: exhausted ? "failed" : "retry",
          attempts,
          job: await first("SELECT * FROM import_jobs WHERE id = ?", [normalizedJobId]),
        };
      },
    },
    serviceOrders: {
      getById: (id) => first(`${serviceOrderSelect} WHERE o.id = ?`, [Number(id)]),
      updateById: updateServiceOrderRow,
      listClosureMonitorRows: ({ limit = 200 } = {}) => all(
        `${serviceOrderSelect}
         WHERE o.zamil_closure_status IN ('requested', 'otp_submitted')
           AND o.status NOT IN ('canceled', 'cancelled')
         ORDER BY o.zamil_close_requested_at ASC, o.id ASC
         LIMIT ?`,
        [Math.max(1, Math.min(500, Number(limit) || 200))]
      ),
      create: createServiceOrderRow,
      listReferenceRows: ({ references = [], excludeOrderId = null } = {}) =>
        listReferenceRows("service_orders", references, excludeOrderId),
      listByIds: (ids = []) => {
        const normalized = ids.map(Number).filter((id) => Number.isInteger(id) && id > 0);
        if (!normalized.length) return { results: [] };
        return all(`${serviceOrderSelect} WHERE o.id IN (${normalized.map(() => "?").join(", ")}) ORDER BY o.id DESC`, normalized);
      },
      listByFieldValues: ({ field = "", values = [], providerId = "" } = {}) => {
        const safeField = ["external_order_id", "external_work_order_id", "request_number"].includes(field)
          ? field
          : "request_number";
        const normalized = values.map((value) => String(value || "").trim()).filter(Boolean);
        if (!normalized.length) return { results: [] };
        const providerClause = providerId ? " AND o.provider_id = ?" : "";
        return all(
          `${serviceOrderSelect} WHERE o.${safeField} IN (${normalized.map(() => "?").join(", ")})${providerClause} ORDER BY o.id DESC`,
          providerId ? [...normalized, providerId] : normalized
        );
      },
      findByReference: ({ reference = "", matchBy = "soId" } = {}) => {
        const normalized = String(reference || "").trim();
        if (!normalized) return null;
        const compact = normalized.replace(/\s+/g, "").replace(/\.0$/, "");
        const workOrder = ["woid", "wo_id"].includes(String(matchBy || "").toLowerCase());
        if (workOrder) {
          return first(
            `${serviceOrderSelect}
             WHERE o.external_work_order_id = ? OR o.request_number = ?
                OR REPLACE(REPLACE(TRIM(o.request_number), ' ', ''), '.0', '') = ? OR o.notes LIKE ?
             ORDER BY o.id DESC LIMIT 1`,
            [normalized, normalized, compact, `%${compact}%`]
          );
        }
        return first(
          `${serviceOrderSelect}
           WHERE o.request_number = ? OR o.external_order_id = ?
              OR REPLACE(REPLACE(TRIM(o.request_number), ' ', ''), '.0', '') = ?
              OR REPLACE(REPLACE(TRIM(o.external_order_id), ' ', ''), '.0', '') = ? OR o.notes LIKE ?
           ORDER BY o.id DESC LIMIT 1`,
          [normalized, normalized, compact, compact, `%${compact}%`]
        );
      },
      listMessages: async (orderId) => {
        try {
          const page = await all(
            `SELECT id, order_id, body, kind, visibility, actor_user_id, actor_name, actor_role, created_at
             FROM order_messages
             WHERE order_id = ?
             ORDER BY created_at DESC, id DESC
             LIMIT 200`,
            [Number(orderId || 0)]
          );
          return { ...page, results: [...page.results].reverse() };
        } catch (error) {
          if (!/order_messages|no such table/i.test(String(error?.message || error || ""))) throw error;
          return { results: [] };
        }
      },
      appendInternalMessage: async (input = {}) => {
        const orderId = Number(input.orderId || 0);
        const messageBody = String(input.body || "").trim();
        const actorUserId = Number(input.actorUserId || 0) || null;
        const actorName = String(input.actorName || "System").trim().slice(0, 300);
        const actorRole = String(input.actorRole || "").trim().slice(0, 80);
        const auditEntry = JSON.stringify(input.auditEntry && typeof input.auditEntry === "object" ? input.auditEntry : {});
        const results = await db.batch([
          db.prepare(
            `INSERT INTO order_messages (
               order_id, body, kind, visibility, actor_user_id, actor_name, actor_role, metadata_json
             ) VALUES (?, ?, 'note', 'internal', ?, ?, ?, '{}')`
          ).bind(orderId, messageBody, actorUserId, actorName, actorRole),
          db.prepare(
            `UPDATE service_orders
             SET audit_log_json = json_insert(
               CASE WHEN json_valid(COALESCE(audit_log_json, '[]')) THEN COALESCE(audit_log_json, '[]') ELSE '[]' END,
               '$[#]', json(?)
             ), updated_at = CURRENT_TIMESTAMP
             WHERE id = ?`
          ).bind(auditEntry, orderId),
        ]);
        const messageId = Number(results?.[0]?.meta?.last_row_id || 0);
        return messageId
          ? first(
              `SELECT id, order_id, body, kind, visibility, actor_user_id, actor_name, actor_role, created_at
               FROM order_messages WHERE id = ?`,
              [messageId]
            )
          : null;
      },
      getTechnicianById: (id) => first(
        "SELECT id, user_id, name, phone, zone, coverage_json, status, notes, excel_technician_code, manager_technician_id, team_role FROM technicians WHERE id = ?",
        [Number(id)]
      ),
      findTechnician: ({ code = "", name = "" } = {}) => first(
        `SELECT id, user_id, name FROM technicians
         WHERE excel_technician_code = ? OR name = ? OR name LIKE ? OR excel_technician_code LIKE ?
         ORDER BY CASE WHEN excel_technician_code = ? THEN 0 WHEN name = ? THEN 1 ELSE 2 END, id DESC LIMIT 1`,
        [code, name, `%${name}%`, `%${code}%`, code, name]
      ),
      createPhoto: async (photo = {}) => {
        const result = await db.prepare(
          "INSERT INTO service_order_photos (order_id, image_name, image_url, uploaded_by_user_id) VALUES (?, ?, ?, ?)"
        ).bind(Number(photo.orderId), photo.imageName, photo.imageUrl, Number(photo.uploadedByUserId)).run();
        return { id: Number(result?.meta?.last_row_id || 0) || null };
      },
      getPhoto: (photoId) => first(
        `SELECT p.id, p.order_id, p.image_name, p.image_url, p.created_at,
                t.user_id AS technician_user_id
         FROM service_order_photos p
         LEFT JOIN service_orders o ON o.id = p.order_id
         LEFT JOIN technicians t ON t.id = o.technician_id
         WHERE p.id = ? LIMIT 1`,
        [Number(photoId)]
      ),
    },
    orderArchives: {
      getById: (archiveId) => first(
        "SELECT * FROM service_order_archives WHERE id = ?",
        [Number(archiveId || 0)]
      ),
      listReferenceRows: async ({ references = [] } = {}) => {
        try {
          return await listReferenceRows("service_order_archives", references);
        } catch (error) {
          if (!/external_order_id|external_work_order_id|no such column/i.test(String(error?.message || error || ""))) {
            throw error;
          }
          const normalized = normalizeReferenceValues(references);
          if (!normalized.length) return { results: [] };
          const placeholders = normalized.map(() => "LOWER(TRIM(?))").join(", ");
          const notePredicates = normalized.map(() => "LOWER(notes) LIKE LOWER(?)").join(" OR ");
          return all(
            `SELECT id, original_order_id, customer_name, request_number, notes
             FROM service_order_archives
             WHERE LOWER(TRIM(request_number)) IN (${placeholders}) OR ${notePredicates}
             ORDER BY id DESC LIMIT 1000`,
            [...normalized, ...normalized.map((value) => `%${value}%`)]
          );
        }
      },
      restoreById: async (archiveId) => {
        const normalizedArchiveId = Number(archiveId || 0);
        if (!Number.isInteger(normalizedArchiveId) || normalizedArchiveId <= 0) {
          return { outcome: "not_found" };
        }
        const archived = await first(
          "SELECT id, original_order_id FROM service_order_archives WHERE id = ?",
          [normalizedArchiveId]
        );
        const originalOrderId = Number(archived?.original_order_id || 0);
        if (!originalOrderId) return { outcome: "not_found" };
        const selectColumns = archiveOrderColumns.map((column) => {
          if (column === "status") return "'pending'";
          if (column === "canceled_at" || column === "completed_at") return "NULL";
          return column;
        });
        await db.batch([
          db.prepare(
            `INSERT INTO service_orders (id, ${archiveOrderColumns.join(", ")}, created_at, updated_at)
             SELECT original_order_id, ${selectColumns.join(", ")}, original_created_at, CURRENT_TIMESTAMP
             FROM service_order_archives WHERE id = ?`
          ).bind(normalizedArchiveId),
          db.prepare("DELETE FROM service_order_archives WHERE id = ?").bind(normalizedArchiveId),
        ]);
        return { outcome: "restored", order_id: originalOrderId };
      },
    },
    orderControl: {
      applyCommand: async () => ({
        outcome: "rejected",
        code: "ORDER_CONTROL_SUPABASE_REQUIRED",
      }),
    },
    settings: {
      getFooterSettingsRow: () =>
        first(
          `SELECT id, about_text, useful_links_json, customer_service_links_json, social_links_json, copyright_text, updated_at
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
             stats_json,
             updated_at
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
      insertContentSettingsRowIfAbsent: async ({ table, values }) => {
        if (!["home_settings", "footer_settings"].includes(table)) throw new Error("Unsupported content settings table");
        const columns = Object.keys(values);
        const result = await db.prepare(
          `INSERT INTO ${table} (id, ${columns.join(", ")}, updated_at) VALUES (1, ${columns.map(() => "?").join(", ")}, CURRENT_TIMESTAMP)
           ON CONFLICT(id) DO NOTHING`
        )
          .bind(...columns.map((column) => (typeof values[column] === "string" ? values[column] : JSON.stringify(values[column]))))
          .run();
        return Number(result?.meta?.changes || 0) > 0 ? { id: 1 } : null;
      },
      updateContentSettingsRowIfCurrent: async ({ table, values, expectedUpdatedAt }) => {
        if (!["home_settings", "footer_settings"].includes(table)) throw new Error("Unsupported content settings table");
        const columns = Object.keys(values);
        const result = await db.prepare(
          `UPDATE ${table} SET ${columns.map((column) => `${column} = ?`).join(", ")}, updated_at = CURRENT_TIMESTAMP
           WHERE id = 1 AND updated_at = ?`
        )
          .bind(...columns.map((column) => (typeof values[column] === "string" ? values[column] : JSON.stringify(values[column]))), String(expectedUpdatedAt || ""))
          .run();
        return Number(result?.meta?.changes || 0) > 0 ? { id: 1 } : null;
      },
      updateAssignmentSettingsRowIfCurrent: async ({ settingsJson, expectedUpdatedAt }) => {
        const result = await db.prepare(
          `UPDATE assignment_settings SET settings_json = ?, updated_at = CURRENT_TIMESTAMP
           WHERE id = 1 AND updated_at = ?`
        )
          .bind(String(settingsJson || "{}"), String(expectedUpdatedAt || ""))
          .run();
        return Number(result?.meta?.changes || 0) > 0 ? { id: 1 } : null;
      },
    },
    operations: {
      replaceOrdersForDate: async ({ date, retainedRequestNumbers = [] } = {}) => {
        const normalizedDate = String(date || "").slice(0, 10);
        const retained = new Set(normalizeReferenceValues(retainedRequestNumbers));
        const { results = [] } = await all(
          `SELECT id, request_number FROM service_orders
           WHERE COALESCE(NULLIF(scheduled_date, ''), NULLIF(preferred_date, ''), DATE(created_at)) = ?`,
          [normalizedDate]
        );
        const staleIds = results
          .filter((row) => !retained.has(String(row.request_number || "").trim()))
          .map((row) => Number(row.id))
          .filter((id) => Number.isInteger(id) && id > 0);
        for (let offset = 0; offset < staleIds.length; offset += 100) {
          const ids = staleIds.slice(offset, offset + 100);
          const placeholders = ids.map(() => "?").join(", ");
          await db.batch([
            db.prepare(`DELETE FROM service_order_photos WHERE order_id IN (${placeholders})`).bind(...ids),
            db.prepare(`DELETE FROM notifications WHERE related_order_id IN (${placeholders})`).bind(...ids),
            db.prepare(`DELETE FROM service_order_archives WHERE original_order_id IN (${placeholders})`).bind(...ids),
            db.prepare(`DELETE FROM service_orders WHERE id IN (${placeholders})`).bind(...ids),
          ]);
        }
        return {
          date: normalizedDate,
          retained_count: retained.size,
          removed_count: staleIds.length,
        };
      },
      listAssignmentCandidateRows: ({ assignmentState = "unassigned", dateFrom, dateTo, limit = 500 } = {}) => {
        const normalizedState = String(assignmentState || "unassigned");
        const assignmentClause = normalizedState === "assigned"
          ? "technician_id IS NOT NULL"
          : normalizedState === "any"
            ? "1 = 1"
            : "technician_id IS NULL";
        return all(
          `SELECT * FROM service_orders
           WHERE ${assignmentClause}
             AND status NOT IN ('completed', 'canceled')
             AND COALESCE(NULLIF(scheduled_date, ''), NULLIF(preferred_date, ''), DATE(created_at)) BETWEEN ? AND ?
           ORDER BY id ASC
           LIMIT ?`,
          [
            String(dateFrom || "").slice(0, 10),
            String(dateTo || dateFrom || "").slice(0, 10),
            Math.max(1, Math.min(501, Number(limit) || 500)),
          ]
        );
      },
      applyAutoAssignmentBatch: async ({ assignments = [], reviews = [], actor = {}, requestContext = {} } = {}) => {
        const appliedAssignments = [];
        const appliedReviews = [];
        const skipped = [];
        for (const item of assignments) {
          const result = await db.prepare(
            `UPDATE service_orders
             SET technician_id = ?,
                 audit_log_json = json_insert(COALESCE(NULLIF(audit_log_json, ''), '[]'), '$[#]', json(?)),
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = ? AND technician_id IS NULL AND status NOT IN ('completed', 'canceled')`
          ).bind(Number(item.technicianId), JSON.stringify(item.auditEntry || {}), Number(item.orderId)).run();
          if (Number(result?.meta?.changes || result?.changes || 0) < 1) {
            skipped.push({ orderId: Number(item.orderId), operation: "assignment", reason: "already_assigned_or_inactive" });
            continue;
          }
          await db.prepare(
            `INSERT INTO audit_logs (
               event_type, actor_user_id, actor_name, actor_email, actor_role,
               target_type, target_id, target_label, action, before_json, after_json,
               metadata_json, ip_address, user_agent
             ) VALUES (?, ?, ?, ?, ?, 'service_order', ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            item.eventType || "technician_assignment",
            Number(actor.id || actor.sub || 0) || null,
            String(actor.name || ""), String(actor.email || ""), String(actor.role || ""),
            String(item.orderId), String(item.requestNumber || item.orderId), item.action || "auto_assigned_technician",
            JSON.stringify({ technicianId: null }),
            JSON.stringify({ technicianId: Number(item.technicianId), technicianName: String(item.technicianName || "") }),
            JSON.stringify(item.metadata || {}), String(requestContext.ipAddress || ""), String(requestContext.userAgent || "")
          ).run();
          let notificationId = null;
          if (Number(item.notification?.userId || 0) > 0) {
            const notificationResult = await db.prepare(
              `INSERT INTO notifications (user_id, title, body, kind, related_order_id, is_read, target_role)
               VALUES (?, ?, ?, ?, ?, 0, ?)`
            ).bind(
              Number(item.notification.userId), String(item.notification.title || ""), String(item.notification.body || ""),
              String(item.notification.kind || "assignment"), Number(item.orderId),
              String(item.notification.targetRole || "technician")
            ).run();
            notificationId = Number(notificationResult?.meta?.last_row_id || 0) || null;
          }
          appliedAssignments.push({
            orderId: Number(item.orderId), technicianId: Number(item.technicianId), source: String(item.source || ""),
            notificationId, notification: item.notification || null,
          });
        }
        for (const item of reviews) {
          const result = await db.prepare(
            `UPDATE service_orders
             SET audit_log_json = json_insert(COALESCE(NULLIF(audit_log_json, ''), '[]'), '$[#]', json(?)),
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = ? AND technician_id IS NULL AND status NOT IN ('completed', 'canceled')`
          ).bind(JSON.stringify({ ...(item.auditEntry || {}), reviewFingerprint: item.reviewFingerprint }), Number(item.orderId)).run();
          if (Number(result?.meta?.changes || result?.changes || 0) < 1) {
            skipped.push({ orderId: Number(item.orderId), operation: "review", reason: "already_assigned_or_inactive" });
          } else {
            await db.prepare(
              `INSERT INTO audit_logs (
                 event_type, actor_user_id, actor_name, actor_email, actor_role,
                 target_type, target_id, target_label, action, before_json, after_json,
                 metadata_json, ip_address, user_agent
               ) VALUES (?, ?, ?, ?, ?, 'service_order', ?, ?, 'auto_assignment_review', ?, ?, ?, ?, ?)`
            ).bind(
              item.eventType || "technician_assignment", Number(actor.id || actor.sub || 0) || null,
              String(actor.name || ""), String(actor.email || ""), String(actor.role || ""),
              String(item.orderId), String(item.requestNumber || item.orderId),
              JSON.stringify({ technicianId: null }),
              JSON.stringify({ technicianId: null, reviewReason: String(item.reviewReason || "") }),
              JSON.stringify({ ...(item.metadata || {}), reviewFingerprint: item.reviewFingerprint }),
              String(requestContext.ipAddress || ""), String(requestContext.userAgent || "")
            ).run();
            appliedReviews.push({ orderId: Number(item.orderId), reviewFingerprint: item.reviewFingerprint });
          }
        }
        return { assignments: appliedAssignments, reviews: appliedReviews, skipped };
      },
      applyAutoUnassignmentBatch: async ({ unassignments = [], actor = {}, requestContext = {} } = {}) => {
        const applied = [];
        const skipped = [];
        for (const item of unassignments) {
          const result = await db.prepare(
            `UPDATE service_orders
             SET technician_id = NULL,
                 audit_log_json = json_insert(COALESCE(NULLIF(audit_log_json, ''), '[]'), '$[#]', json(?)),
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = ? AND technician_id = ? AND status NOT IN ('completed', 'canceled')`
          ).bind(JSON.stringify(item.auditEntry || {}), Number(item.orderId), Number(item.expectedTechnicianId)).run();
          if (Number(result?.meta?.changes || result?.changes || 0) < 1) {
            skipped.push({ orderId: Number(item.orderId), operation: "unassignment", reason: "state_changed_or_not_automatic" });
            continue;
          }
          await db.prepare(
            `INSERT INTO audit_logs (
               event_type, actor_user_id, actor_name, actor_email, actor_role,
               target_type, target_id, target_label, action, before_json, after_json,
               metadata_json, ip_address, user_agent
             ) VALUES (?, ?, ?, ?, ?, 'service_order', ?, ?, 'auto_unassigned_technician', ?, ?, ?, ?, ?)`
          ).bind(
            item.eventType || "technician_assignment", Number(actor.id || actor.sub || 0) || null,
            String(actor.name || ""), String(actor.email || ""), String(actor.role || ""),
            String(item.orderId), String(item.requestNumber || item.orderId),
            JSON.stringify({ technicianId: Number(item.expectedTechnicianId) }), JSON.stringify({ technicianId: null }),
            JSON.stringify(item.metadata || {}), String(requestContext.ipAddress || ""), String(requestContext.userAgent || "")
          ).run();
          applied.push({ orderId: Number(item.orderId), previousTechnicianId: Number(item.expectedTechnicianId) });
        }
        return { unassignments: applied, skipped };
      },
      applyManualOrderAssignment: async ({
        orderId, expectedTechnicianId = null, technicianId = null, auditEntry = {}, actor = {}, requestContext = {}, notifications = [],
      } = {}) => {
        const current = await first("SELECT id, technician_id, status FROM service_orders WHERE id = ?", [Number(orderId)]);
        if (!current) return { outcome: "not_found" };
        if (["completed", "canceled"].includes(String(current.status || ""))) return { outcome: "inactive" };
        if (Number(current.technician_id || 0) !== Number(expectedTechnicianId || 0)) {
          return { outcome: "state_changed", currentTechnicianId: current.technician_id || null };
        }
        if (technicianId && !(await first("SELECT id FROM technicians WHERE id = ?", [Number(technicianId)]))) {
          return { outcome: "technician_not_found" };
        }
        const result = await db.prepare(
          `UPDATE service_orders
           SET technician_id = ?,
               audit_log_json = json_insert(COALESCE(NULLIF(audit_log_json, ''), '[]'), '$[#]', json(?)),
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND COALESCE(technician_id, 0) = ? AND status NOT IN ('completed', 'canceled')`
        ).bind(
          technicianId ? Number(technicianId) : null, JSON.stringify(auditEntry || {}), Number(orderId), Number(expectedTechnicianId || 0)
        ).run();
        if (Number(result?.meta?.changes || result?.changes || 0) < 1) return { outcome: "state_changed" };
        await db.prepare(
          `INSERT INTO audit_logs (
             event_type, actor_user_id, actor_name, actor_email, actor_role,
             target_type, target_id, target_label, action, before_json, after_json,
             metadata_json, ip_address, user_agent
           ) VALUES ('technician_assignment', ?, ?, ?, ?, 'service_order', ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          Number(actor.id || actor.sub || 0) || null, String(actor.name || ""), String(actor.email || ""), String(actor.role || ""),
          String(orderId), String(auditEntry.requestNumber || orderId), technicianId ? "assigned_technician" : "unassigned_technician",
          JSON.stringify({ technicianId: expectedTechnicianId || null }), JSON.stringify({ technicianId: technicianId || null }),
          JSON.stringify({ source: "manual", reason: auditEntry.reason || "", automaticLimitsOverride: Boolean(auditEntry.automaticLimitsOverride) }), String(requestContext.ipAddress || ""), String(requestContext.userAgent || "")
        ).run();
        const createdNotifications = [];
        for (const notification of notifications.slice(0, 2)) {
          if (Number(notification.userId || 0) <= 0) continue;
          const created = await db.prepare(
            `INSERT INTO notifications (user_id, title, body, kind, related_order_id, is_read, target_role)
             VALUES (?, ?, ?, ?, ?, 0, ?)`
          ).bind(
            Number(notification.userId), String(notification.title || ""), String(notification.body || ""),
            String(notification.kind || "assignment"), Number(orderId), String(notification.targetRole || "technician")
          ).run();
          createdNotifications.push({
            orderId: Number(orderId), notificationId: Number(created?.meta?.last_row_id || 0) || null, notification,
          });
        }
        const order = await first(`${serviceOrderSelect} WHERE o.id = ?`, [Number(orderId)]);
        return { outcome: "updated", order, notifications: createdNotifications };
      },
      listServiceOrderRowsForD1: async ({
        where = { sql: "", bindings: [] },
        queryWhere = { sql: "", bindings: [] },
        sort = { sql: "ORDER BY o.id DESC" },
        pagination = { pageSize: 50, offset: 0 },
        includeTotal = true,
        cursor = null,
      } = {}) => {
        const countRow = includeTotal
          ? await first(`SELECT COUNT(*) AS total FROM service_orders o ${where.sql}`, where.bindings || [])
          : null;
        const total = includeTotal ? Number(countRow?.total || 0) : null;
        const pageSize = Math.max(1, Number(pagination.pageSize || 50));
        const rowsLimit = includeTotal ? pageSize : pageSize + 1;
        const { results = [] } = await all(
          `${serviceOrderSelect} ${queryWhere.sql || ""} ${sort.sql || "ORDER BY o.id DESC"} LIMIT ? OFFSET ?`,
          [...(queryWhere.bindings || []), rowsLimit, cursor ? 0 : Math.max(0, Number(pagination.offset || 0))]
        );
        return {
          results: includeTotal ? results : results.slice(0, pageSize),
          total,
          hasMore: includeTotal
            ? Math.max(0, Number(pagination.offset || 0)) + results.length < total
            : results.length > pageSize,
        };
      },
      getTechnicianRowForUser: (userId) => first(
        `SELECT t.id, t.user_id, t.name, t.phone, t.zone, t.coverage_json, t.status,
                COALESCE(t.notes, '') AS notes,
                COALESCE(t.excel_technician_code, '') AS excel_technician_code,
                t.manager_technician_id, t.team_role, u.email
         FROM technicians t LEFT JOIN users u ON u.id = t.user_id
         WHERE t.user_id = ? LIMIT 1`,
        [Number(userId)]
      ),
      completeInternalOrder: async ({ orderId, actorUserId, actorTechnicianId, requestId } = {}) => {
        const normalizedOrderId = Number(orderId || 0);
        const normalizedUserId = Number(actorUserId || 0);
        const normalizedTechnicianId = Number(actorTechnicianId || 0);
        const current = await first(
          "SELECT id, request_number, status, closure_policy, technician_id FROM service_orders WHERE id = ?",
          [normalizedOrderId]
        );
        if (!current) return { outcome: "not_found" };
        if (String(current.closure_policy || "provider_otp") !== "internal_direct") return { outcome: "wrong_policy" };
        if (["completed", "canceled", "cancelled", "suspended"].includes(String(current.status || ""))) {
          return { outcome: "inactive" };
        }
        if (Number(current.technician_id || 0) !== normalizedTechnicianId) return { outcome: "not_assigned" };

        const now = new Date().toISOString();
        const safeRequestId = String(requestId || "").slice(0, 100);
        const auditEntry = JSON.stringify({
          type: "internal_direct_completion",
          actor: "technician",
          message: "تم إغلاق الطلب الداخلي مباشرة دون رمز مزود.",
          requestId: safeRequestId,
          createdAt: now,
        });
        const batchResults = await db.batch([
          db.prepare(
            `UPDATE service_orders
             SET status = 'completed', completed_at = ?, approval_status = 'approved',
                 proof_status = 'approved', approved_at = ?, exception_status = 'none',
                 zamil_closure_status = 'idle', zamil_otp_code = '',
                 audit_log_json = json_insert(COALESCE(NULLIF(audit_log_json, ''), '[]'), '$[#]', json(?)),
                 updated_at = ?
             WHERE id = ? AND closure_policy = 'internal_direct' AND technician_id = ?
               AND status = ?
               AND EXISTS (
                 SELECT 1 FROM technicians
                 WHERE id = ? AND user_id = ? AND status IN ('available', 'busy')
               )`
          ).bind(
            now, now, auditEntry, now, normalizedOrderId, normalizedTechnicianId,
            String(current.status || ""), normalizedTechnicianId, normalizedUserId
          ),
          db.prepare(
            `INSERT INTO audit_logs (
               event_type, actor_user_id, actor_name, actor_email, actor_role,
               target_type, target_id, target_label, action, before_json, after_json,
               metadata_json, ip_address, user_agent
             )
             SELECT 'service_order_completion', u.id, u.name, u.email, 'technician',
                    'service_order', o.id, COALESCE(NULLIF(o.request_number, ''), CAST(o.id AS TEXT)),
                    'completed_internal_order', ?, ?, ?, '', ''
             FROM service_orders o JOIN users u ON u.id = ?
             WHERE o.id = ? AND o.updated_at = ? AND o.status = 'completed'`
          ).bind(
            JSON.stringify({ status: current.status, closurePolicy: current.closure_policy }),
            JSON.stringify({ status: "completed", closurePolicy: "internal_direct" }),
            JSON.stringify({ requestId: safeRequestId }),
            normalizedUserId, normalizedOrderId, now
          ),
        ]);
        const changes = Number(batchResults?.[0]?.meta?.changes || batchResults?.[0]?.changes || 0);
        if (changes < 1) {
          const latest = await first(
            "SELECT status, closure_policy, technician_id FROM service_orders WHERE id = ?",
            [normalizedOrderId]
          );
          if (!latest) return { outcome: "not_found" };
          if (String(latest.closure_policy || "") !== "internal_direct") return { outcome: "wrong_policy" };
          if (["completed", "canceled", "cancelled", "suspended"].includes(String(latest.status || ""))) return { outcome: "inactive" };
          if (Number(latest.technician_id || 0) !== normalizedTechnicianId) return { outcome: "not_assigned" };
          return { outcome: "state_changed" };
        }
        return {
          outcome: "completed",
          order: await first(`${serviceOrderSelect} WHERE o.id = ?`, [normalizedOrderId]),
        };
      },
      listTeamTechnicianRows: (managerTechnicianId) => all(
        `SELECT id, user_id, name, phone, zone, coverage_json, status,
                COALESCE(notes, '') AS notes,
                COALESCE(excel_technician_code, '') AS excel_technician_code,
                manager_technician_id, team_role
         FROM technicians WHERE manager_technician_id = ? AND team_role = 'member'
         ORDER BY name ASC`,
        [Number(managerTechnicianId)]
      ),
      listTechnicianImportedExceptionCandidateRows: () => all(
        `${serviceOrderSelect}
         WHERE (o.technician_id IS NULL OR o.technician_id = 0)
           AND (o.status IN ('canceled', 'return_request')
             OR o.return_phase IN ('open', 'resolved', 'canceled')
             OR lower(COALESCE(o.zamil_status, '')) LIKE '%return request%'
             OR lower(COALESCE(o.zamil_status, '')) LIKE '%partially completed%'
             OR lower(COALESCE(o.zamil_status, '')) LIKE '%partial%'
             OR lower(COALESCE(o.notes, '')) LIKE '%excel status: return request%'
             OR lower(COALESCE(o.notes, '')) LIKE '%excel status: partially completed%')
         ORDER BY o.id DESC LIMIT 250`
      ),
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
    audit: {
      writeLog: (row = {}) =>
        db.prepare(
          `INSERT INTO audit_logs (
             event_type, actor_user_id, actor_name, actor_email, actor_role,
             target_type, target_id, target_label, action,
             before_json, after_json, metadata_json, ip_address, user_agent
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          row.event_type,
          row.actor_user_id,
          row.actor_name,
          row.actor_email,
          row.actor_role,
          row.target_type,
          row.target_id,
          row.target_label,
          row.action,
          JSON.stringify(row.before_json || {}),
          JSON.stringify(row.after_json || {}),
          JSON.stringify(row.metadata_json || {}),
          row.ip_address,
          row.user_agent
        ).run(),
      getSummary: async ({ riyadhToday, recentSince } = {}) => {
        const registeredUsers = await first("SELECT COUNT(*) AS total FROM users");
        const todayLogins = await first(
          `SELECT COUNT(*) AS total FROM audit_logs
           WHERE event_type = ? AND DATE(datetime(created_at, '+3 hours')) = ?`,
          ["login", riyadhToday]
        );
        const recentActors = await all(
          `SELECT actor_user_id, actor_email, actor_name FROM audit_logs
           WHERE datetime(created_at) >= datetime(?)`,
          [recentSince]
        );
        const lastLogin = await first(
          "SELECT * FROM audit_logs WHERE event_type = ? ORDER BY created_at DESC, id DESC LIMIT 1",
          ["login"]
        );
        const recentActivity = await all("SELECT * FROM audit_logs ORDER BY created_at DESC, id DESC LIMIT 8");
        const actorKeys = new Set(
          (recentActors.results || [])
            .map((row) => row.actor_user_id ?? row.actor_email ?? row.actor_name ?? "")
            .map((value) => String(value || "").trim())
            .filter(Boolean)
        );
        return {
          registeredUsers: Number(registeredUsers?.total || 0),
          todayLogins: Number(todayLogins?.total || 0),
          recentActivityActors: actorKeys.size,
          lastLogin,
          recentActivity: recentActivity.results || [],
        };
      },
      listLogs: async ({ pageSize = 30, offset = 0, eventType = "", targetType = "", q = "" } = {}) => {
        const where = [];
        const bindings = [];
        if (eventType) {
          where.push("event_type = ?");
          bindings.push(eventType);
        }
        if (targetType) {
          where.push("target_type = ?");
          bindings.push(targetType);
        }
        if (q) {
          where.push(
            "(actor_name LIKE ? OR actor_email LIKE ? OR target_id LIKE ? OR target_label LIKE ? OR action LIKE ? OR event_type LIKE ?)"
          );
          const like = `%${q}%`;
          bindings.push(like, like, like, like, like, like);
        }
        const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
        const totalRow = await first(`SELECT COUNT(*) AS total FROM audit_logs ${whereSql}`, bindings);
        const rows = await all(
          `SELECT * FROM audit_logs ${whereSql} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
          [...bindings, pageSize, offset]
        );
        return { results: rows.results || [], total: Number(totalRow?.total || 0) };
      },
      getActorUser: (userId) =>
        first("SELECT id, name, email, role FROM users WHERE id = ?", [Number(userId || 0)]),
    },
    notifications: {
      getOrderPushReference: ({ orderId }) => first("SELECT * FROM service_orders WHERE id = ?", [Number(orderId)]),
      createRow: async ({ userId, title, body, kind, relatedOrderId, targetRole } = {}) => {
        const result = await db.prepare(
          `INSERT INTO notifications (user_id, title, body, kind, related_order_id, is_read, target_role)
           VALUES (?, ?, ?, ?, ?, 0, ?)`
        ).bind(
          Number(userId || 0),
          title,
          body,
          kind,
          relatedOrderId ? Number(relatedOrderId) : null,
          String(targetRole || "").trim()
        ).run();
        return { lastRowId: result?.meta?.last_row_id || null };
      },
      listActiveUsersByRoles: async ({ roles = [] } = {}) => {
        const normalizedRoles = Array.from(new Set(roles.map((role) => String(role || "").trim()).filter(Boolean)));
        if (!normalizedRoles.length) return { results: [] };
        const placeholders = normalizedRoles.map(() => "?").join(", ");
        try {
          const scoped = await all(
            `SELECT DISTINCT u.id, uwr.role AS target_role
             FROM users u INNER JOIN user_workspace_roles uwr ON uwr.user_id = u.id
             WHERE u.status = 'active' AND uwr.role IN (${placeholders})`,
            normalizedRoles
          );
          if (scoped.results?.length) return scoped;
        } catch (error) {
          if (!/user_workspace_roles|no such table/i.test(String(error?.message || error || ""))) throw error;
        }
        return all(
          `SELECT id, role AS target_role FROM users
           WHERE status = 'active' AND role IN (${placeholders})`,
          normalizedRoles
        );
      },
      getOperationsRemainingSummary: ({ targetDate } = {}) =>
        first(
          `SELECT COUNT(*) AS remaining_orders,
                  COALESCE(SUM(COALESCE(ac_count, 0)), 0) AS remaining_devices
           FROM service_orders
           WHERE status NOT IN ('completed', 'canceled')
             AND COALESCE(NULLIF(CAST(scheduled_date AS TEXT), ''),
                          NULLIF(CAST(preferred_date AS TEXT), ''),
                          substr(CAST(created_at AS TEXT), 1, 10)) = ?`,
          [targetDate]
        ),
      getTechnicianTaskSummary: async ({ technicianId, today, tomorrow } = {}) => {
        const rows = await all(
          `SELECT status, COALESCE(ac_count, 0) AS ac_count,
                  COALESCE(NULLIF(CAST(scheduled_date AS TEXT), ''),
                           NULLIF(CAST(preferred_date AS TEXT), ''),
                           substr(CAST(created_at AS TEXT), 1, 10)) AS task_date
           FROM service_orders WHERE technician_id = ?`,
          [Number(technicianId || 0)]
        );
        const summarize = (date) => (rows.results || []).filter(
          (row) => row.task_date === date && !["completed", "canceled"].includes(String(row.status || ""))
        );
        const todayRows = summarize(today);
        const tomorrowRows = summarize(tomorrow);
        return {
          today,
          tomorrow,
          todayOrders: todayRows.length,
          todayDevices: todayRows.reduce((sum, row) => sum + Number(row.ac_count || 0), 0),
          tomorrowOrders: tomorrowRows.length,
          tomorrowDevices: tomorrowRows.reduce((sum, row) => sum + Number(row.ac_count || 0), 0),
        };
      },
      upsertPushSubscription: ({ endpoint, p256dh, auth, userId } = {}) =>
        db.prepare(
          `INSERT INTO push_subscriptions (endpoint, p256dh, auth, user_id)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(endpoint) DO UPDATE SET
             p256dh = excluded.p256dh, auth = excluded.auth, user_id = excluded.user_id`
        ).bind(endpoint, p256dh, auth, userId ? Number(userId) : null).run(),
      listPushSubscriptions: ({ userId = null } = {}) =>
        userId
          ? all(
              `SELECT s.id, s.endpoint, s.p256dh, s.auth, s.user_id, u.role
               FROM push_subscriptions s LEFT JOIN users u ON u.id = s.user_id
               WHERE s.user_id = ?`,
              [Number(userId)]
            )
          : all("SELECT id, endpoint, p256dh, auth, user_id FROM push_subscriptions ORDER BY id ASC"),
      deletePushSubscription: ({ id } = {}) =>
        db.prepare("DELETE FROM push_subscriptions WHERE id = ?").bind(Number(id || 0)).run(),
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
