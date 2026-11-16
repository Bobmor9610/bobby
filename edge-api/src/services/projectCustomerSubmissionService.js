import { createR2BindingClient } from './r2StorageService.js';

const MAX_BYTES = 26 * 1024 * 1024;
const TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const id = (value) => Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : null;
const fail = (message, status) => Object.assign(new Error(message), { status });
const hash = async (bytes) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((n) => n.toString(16).padStart(2, '0')).join('');
const DEFINITIVE_DATABASE_CODES = new Set(['22023','23502','23503','23505','23514','40001','42501','P0002','PT409']);
const DEFINITIVE_HTTP_STATUSES = new Set([400, 401, 403, 404, 409, 422]);
const definitiveDatabaseFailure = (error) => {
  const status = Number(error?.status || 0);
  return DEFINITIVE_DATABASE_CODES.has(String(error?.code || '').trim()) || DEFINITIVE_HTTP_STATUSES.has(status);
};

async function cleanupObjects(storage, objectKeys) {
  const failures = [];
  for (const objectKey of [...new Set(objectKeys)]) {
    try { await storage.deleteFile(objectKey); }
    catch (error) { failures.push(error); }
  }
  if (failures.length) {
    console.error('Customer submission cleanup failed', {
      failedCount: failures.length,
      message: String(failures[0]?.message || failures[0] || '').slice(0, 200),
    });
  }
}

export async function boundedSchoolForm(request) {
  if (Number(request.headers.get('content-length')) > MAX_BYTES) throw fail('Upload too large', 413);
  const reader = request.body?.getReader();
  if (!reader) throw fail('Multipart form required', 400);
  let size = 0;
  const chunks = [];
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) { await reader.cancel(); throw fail('Upload too large', 413); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  try { return await new Response(new globalThis.Blob(chunks), { headers: { 'content-type': request.headers.get('content-type') || '' } }).formData(); }
  catch { throw fail('Multipart form required', 400); }
}

function validImage(bytes, type) {
  if (type === 'image/jpeg') return bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (type === 'image/png') return [137,80,78,71,13,10,26,10].every((n,i) => bytes[i] === n);
  return new TextDecoder().decode(bytes.slice(0,4)) === 'RIFF' && new TextDecoder().decode(bytes.slice(8,12)) === 'WEBP';
}

export function createProjectCustomerSubmissionService({ getDatabase, requireRoles, json, createStorage = createR2BindingClient }) {
  async function access(request, projectId, siteId, env, internal = false) {
    const actor = await requireRoles(request, env, internal ? ['admin','operations_manager','customer_service'] : ['customer']);
    if (!actor) throw fail('School access required', 403);
    const project = id(projectId), site = id(siteId), user = id(actor.sub || actor.id);
    if (!project || !site || !user) throw fail('Invalid school scope', 400);
    const store = getDatabase(env)?.projectCustomers;
    if (!store) throw fail('School storage unavailable', 503);
    if (!await store.canSubmitSchool(user, project, site, internal)) throw fail('School not found', 404);
    return { store, user, project, site };
  }
  const errorResponse = (error, request, env) => {
    const message = String(error?.message || '');
    const status = error.status || (/IDEMPOTENCY_CONFLICT/.test(message) ? 409 : /ACCESS_REQUIRED/.test(message) ? 403 : /NOT_FOUND/.test(message) ? 404 : /INVALID/.test(message) ? 400 : 503);
    return json({ message: status === 503 ? 'Could not confirm submission; retry with the same request.' : status === 409 ? 'Request key already used for different content.' : error.message }, status, request, env);
  };
  async function list(request, projectId, siteId, env, internal = false) {
    try {
      const a = await access(request, projectId, siteId, env, internal);
      const offset = Number(new URL(request.url).searchParams.get('offset') || 0);
      if (!Number.isInteger(offset) || offset < 0 || offset > 100000) throw fail('Invalid page', 400);
      return json(await a.store.listSchoolSubmissions(a.project, a.site, internal ? null : a.user, offset), 200, request, env);
    } catch (error) { return errorResponse(error, request, env); }
  }
  async function file(request, projectId, siteId, env, internal = false) {
    try {
      const a = await access(request, projectId, siteId, env, internal);
      const fileId = id(new URL(request.url).searchParams.get('fileId'));
      if (!fileId) throw fail('Invalid file', 400);
      const row = await a.store.getSchoolSubmissionFile(a.project, a.site, internal ? null : a.user, fileId);
      if (!row) throw fail('Photo not found', 404);
      const stored = await createStorage(env).getFileResponse(row.object_key);
      const headers = new Headers(stored.headers);
      headers.set('Content-Type', row.content_type);
      headers.set('Cache-Control', 'private, no-store');
      headers.set('X-Content-Type-Options', 'nosniff');
      return new Response(stored.body, { status: stored.status, headers });
    } catch (error) { return errorResponse(error, request, env); }
  }
  async function submit(request, projectId, siteId, env) {
    try {
      const a = await access(request, projectId, siteId, env);
      const key = request.headers.get('idempotency-key') || '';
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(key)) throw fail('UUID request key required', 400);
      const form = await boundedSchoolForm(request);
      const kind = String(form.get('kind') || ''), details = String(form.get('details') || '').trim();
      const phone = String(form.get('phone') || '').replace(/[\s()-]/g, '');
      const files = form.getAll('photos');
      if (!['photos','installation_complaint','other_complaint'].includes(kind) || !details || details.length > 4000 || files.length > 5
        || (kind === 'photos' && !files.length) || (kind !== 'photos' && (details.length < 10 || !/^\+?[0-9]{9,15}$/.test(phone)))) throw fail('Provide complaint details, contact phone, and at most five photos.', 400);
      const prepared = [];
      for (const file of files) {
        if (!TYPES.has(file?.type) || !file.size || file.size > 5 * 1024 * 1024 || typeof file.arrayBuffer !== 'function') throw fail('Photos must be JPG, PNG or WebP, up to 5 MB each.', 400);
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (!validImage(bytes, file.type)) throw fail('Photo content does not match its type.', 400);
        prepared.push({ bytes, fileName: [...String(file.name)].map((c) => c.charCodeAt(0) < 32 || '/\\'.includes(c) ? '_' : c).join('').slice(0,160), contentType: file.type, sizeBytes: bytes.length, sha256: await hash(bytes) });
      }
      const fingerprint = await hash(new TextEncoder().encode(JSON.stringify({ project: a.project, site: a.site, kind, details, phone, files: prepared.map(({ bytes: _bytes, ...f }) => f) })));
      const storage = createStorage(env);
      const uploaded = [];
      const createdObjectKeys = [];
      // Deterministic keys make an uncertain commit safe to retry. Never delete
      // objects after a timeout: the transaction may already reference them.
      try {
        for (const [index, photo] of prepared.entries()) {
          const { bytes, ...metadata } = photo;
          const objectKey = `project-customer/${a.project}/${a.site}/${a.user}/${key}/${fingerprint}/${index}-${photo.sha256}`;
          const exists = typeof storage.fileExists === 'function' && await storage.fileExists(objectKey);
          if (!exists) {
            await storage.uploadFile(bytes, objectKey, photo.contentType);
            createdObjectKeys.push(objectKey);
          }
          uploaded.push({ ...metadata, objectKey });
        }
      } catch (error) {
        await cleanupObjects(storage, createdObjectKeys);
        throw error;
      }
      let result;
      try {
        result = await a.store.submitSchool({ p_project_id:a.project, p_site_id:a.site, p_customer_user_id:a.user, p_kind:kind, p_details:details, p_phone:phone, p_key:key, p_fingerprint:fingerprint, p_files:uploaded });
      } catch (error) {
        if (definitiveDatabaseFailure(error)) {
          await cleanupObjects(storage, createdObjectKeys);
        }
        throw error;
      }
      return json(result, result.replayed ? 200 : 201, request, env);
    } catch (error) { return errorResponse(error, request, env); }
  }
  return { list, file, submit };
}
