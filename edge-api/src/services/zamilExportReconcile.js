const MAX_ROWS = 30000;
const MAX_FIELD = 120;

// Only references and statuses leave the browser: the export also holds customer data.
export function readExportRows(rows) {
  if (!Array.isArray(rows) || !rows.length || rows.length > MAX_ROWS) return null;
  const clean = [];
  for (const row of rows) {
    const wo = String(row?.wo ?? '').trim();
    const status = String(row?.status ?? '').trim();
    if (!wo || wo.length > MAX_FIELD || status.length > MAX_FIELD) return null;
    clean.push({ wo, status });
  }
  return clean;
}

// Read-only report: a file is a dated snapshot, so it must never overwrite live orders.
export function createZamilExportReconcileService({ getDatabase, json, readJson, requireRoles }) {
  return async function reconcileZamilExport(request, env) {
    const actor = await requireRoles(request, env, ['admin', 'operations_manager']);
    if (!actor) return json({ message: 'Operations access required' }, 403, request, env);
    const body = await readJson(request);
    const rows = readExportRows(body?.rows);
    if (!rows) return json({ code: 'INVALID_ZAMIL_EXPORT', message: 'Invalid Zamil export rows' }, 400, request, env);
    return json(await getDatabase(env).operations.reconcileZamilExport(rows), 200, request, env);
  };
}
