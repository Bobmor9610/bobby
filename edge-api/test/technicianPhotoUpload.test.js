import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createServiceOrdersService } from "../src/services/ordersService.js";

// Synthetic accounts: user 42 / technician 7 is the assigned member, user 50 / technician 9
// is that member's top-level manager, user 60 / technician 11 manages another team.
const TECHNICIANS = {
  42: { id: 7, user_id: 42, team_role: "member", manager_technician_id: 9, status: "available" },
  50: { id: 9, user_id: 50, team_role: "manager", manager_technician_id: null, status: "available" },
  60: { id: 11, user_id: 60, team_role: "manager", manager_technician_id: null, status: "available" },
};
const KEY = "0b6c1f7e-3a52-4d8e-9f10-2c3d4e5f6a7b";
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const JPEG_B = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 9, 9, 9]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);

function harness({ userId = 42, order = {}, maxExisting = 0, registerFailures = 0, delayRegister = 0 } = {}) {
  const orders = new Map([[12, { id: 12, status: "in_transit", technician_id: 7, technician_user_id: 42, ...order }], [13, { id: 13, status: "in_transit", technician_id: 7, technician_user_id: 42 }]]);
  const rows = [];
  for (let i = 0; i < maxExisting; i += 1) rows.push({ id: 900 + i, order_id: 12, upload_key: null, object_key: null });
  const objects = new Map();
  const counters = { puts: 0, deletes: 0, registers: 0 };
  let failuresLeft = registerFailures;
  let lock = Promise.resolve();
  let nextId = 1;
  const user = { role: "technician", roles: ["technician"], sub: String(userId), id: String(userId) };

  // Mirrors register_service_order_photo_upload: serialized per order, replay first.
  const register = async (upload) => {
    counters.registers += 1;
    if (failuresLeft > 0) { failuresLeft -= 1; throw new Error("socket hang up"); }
    const order = orders.get(upload.orderId);
    if (!order) return { outcome: "not_found" };
    const existing = rows.find((row) => row.uploaded_by_user_id === upload.actorUserId && row.upload_key === upload.uploadKey);
    if (existing) return existing.order_id === upload.orderId && existing.content_sha256 === upload.sha256
      ? { outcome: "replayed", photo: existing } : { outcome: "key_conflict" };
    if (order.status === "canceled") return { outcome: "inactive" };
    const actor = Object.values(TECHNICIANS).find((t) => t.id === upload.actorTechnicianId);
    const member = Object.values(TECHNICIANS).find((t) => t.id === order.technician_id);
    const allowed = order.technician_id === upload.actorTechnicianId
      || (member?.team_role === "member" && member.manager_technician_id === actor?.id && actor?.team_role === "manager");
    if (!allowed) return { outcome: "forbidden" };
    const count = rows.filter((row) => row.order_id === upload.orderId).length;
    if (count >= upload.maxPhotos) return { outcome: "limit_reached", photoCount: count };
    const photo = { id: nextId++, order_id: upload.orderId, image_name: upload.imageName, uploaded_by_user_id: upload.actorUserId,
      upload_key: upload.uploadKey, content_sha256: upload.sha256, size_bytes: upload.sizeBytes, content_type: upload.contentType,
      object_key: upload.objectKey, created_at: "2026-11-08T10:00:00.000Z" };
    rows.push(photo);
    return { outcome: "created", photo, photoCount: count + 1 };
  };

  const storage = {
    fileExists: async (key) => objects.has(key),
    uploadFile: async (bytes, key, type) => { counters.puts += 1; objects.set(key, { bytes, type }); return { url: `https://r2.example.test/rentit-files-staging/${key}` }; },
    deleteFile: async (key) => { counters.deletes += 1; objects.delete(key); },
  };

  const service = createServiceOrdersService({
    json: (data, status) => ({ data, status }),
    requireRoles: async (_request, _env, roles) => (roles.includes(user.role) ? user : null),
    readActiveUser: async () => user,
    writeAuditLog: async () => {},
    createPhotoStorage: () => storage,
    getDatabase: () => ({
      provider: "supabase",
      operations: {
        getTechnicianRowForUser: async (id) => TECHNICIANS[Number(id)] || null,
        listTeamTechnicianRows: async (managerId) => ({ results: Object.values(TECHNICIANS).filter((t) => t.manager_technician_id === managerId) }),
      },
      serviceOrders: {
        getById: async (id) => orders.get(Number(id)) || null,
        getPhotoUpload: async (actorUserId, key) => rows.find((row) => row.uploaded_by_user_id === Number(actorUserId) && row.upload_key === key) || null,
        countPhotos: async (orderId) => rows.filter((row) => row.order_id === Number(orderId)).length,
        photoObjectReferenced: async (key) => rows.some((row) => row.object_key === key),
        registerPhotoUpload: (upload) => {
          const run = lock.then(async () => {
            if (delayRegister) await new Promise((resolve) => setTimeout(resolve, delayRegister));
            return register(upload);
          });
          lock = run.catch(() => {});
          return run;
        },
      },
    }),
  });

  const upload = ({ orderId = 12, key = KEY, bytes = JPEG, type = "image/jpeg", name = "site.jpg", parts = 1, headers = {} } = {}) => {
    const form = new FormData();
    for (let i = 0; i < parts; i += 1) form.append("photo", new Blob([bytes], { type }), name);
    const request = new Request(`https://api.example.test/api/technician/orders/${orderId}/photos`, {
      method: "POST", body: form, headers: key ? { "Idempotency-Key": key, ...headers } : headers,
    });
    return service.uploadTechnicianOrderPhoto(request, String(orderId), {});
  };
  return { upload, rows, objects, counters, orders, service };
}

const ownRows = (h) => h.rows.filter((row) => row.upload_key);

describe("field photo upload is one record and one object per logical upload", () => {
  it("creates one row and one deterministic object bound to the account, order and content", async () => {
    const h = harness();
    const response = await h.upload();
    assert.equal(response.status, 201);
    assert.equal(response.data.replayed, false);
    assert.equal(response.data.photo.uploadKey, KEY);
    assert.equal(response.data.photo.sizeBytes, JPEG.length);
    assert.match(response.data.photo.sha256, /^[0-9a-f]{64}$/);
    assert.equal(ownRows(h).length, 1);
    assert.equal(h.objects.size, 1);
    const [objectKey] = h.objects.keys();
    assert.equal(objectKey, `service-photos/orders/12/uploads/42/${KEY}/${response.data.photo.sha256}.jpg`);
    assert.equal(ownRows(h)[0].object_key, objectKey);
  });

  it("returns the first result for a retry without writing storage again", async () => {
    const h = harness();
    const first = await h.upload();
    const again = await h.upload();
    assert.equal(again.status, 200);
    assert.equal(again.data.replayed, true);
    assert.equal(again.data.photo.id, first.data.photo.id);
    assert.equal(h.counters.puts, 1);
    assert.equal(ownRows(h).length, 1);
    assert.equal(h.objects.size, 1);
  });

  it("keeps one row and one object when two requests with the same key run at once", async () => {
    const h = harness({ delayRegister: 20 });
    const results = await Promise.all([h.upload(), h.upload()]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 201]);
    assert.equal(results[0].data.photo.id, results[1].data.photo.id);
    assert.equal(ownRows(h).length, 1);
    assert.equal(h.objects.size, 1);
  });

  it("rejects the same key with other content and leaves no extra object", async () => {
    const h = harness();
    await h.upload();
    const other = await h.upload({ bytes: JPEG_B });
    assert.equal(other.status, 409);
    assert.equal(other.data.code, "PHOTO_KEY_CONFLICT");
    assert.equal(ownRows(h).length, 1);
    assert.equal(h.objects.size, 1);
  });

  it("rejects the same key on another order", async () => {
    const h = harness();
    await h.upload();
    const other = await h.upload({ orderId: 13 });
    assert.equal(other.status, 409);
    assert.equal(other.data.code, "PHOTO_KEY_CONFLICT");
    assert.equal(ownRows(h).length, 1);
  });

  it("removes the object it wrote when the locked check rejects a concurrent conflict", async () => {
    const h = harness({ delayRegister: 20 });
    const [a, b] = await Promise.all([h.upload(), h.upload({ bytes: JPEG_B })]);
    assert.deepEqual([a.status, b.status].sort(), [201, 409]);
    assert.equal(ownRows(h).length, 1);
    assert.equal(h.objects.size, 1);
    assert.equal([...h.objects.keys()][0], ownRows(h)[0].object_key);
  });

  it("keeps the object when registration times out and completes on a retry with the same key", async () => {
    const h = harness({ registerFailures: 1 });
    const lost = await h.upload();
    assert.equal(lost.status, 503);
    assert.equal(lost.data.outcomeUnknown, true);
    assert.equal(lost.data.code, "PHOTO_OUTCOME_UNKNOWN");
    assert.equal(h.objects.size, 1);
    const retry = await h.upload();
    assert.equal(retry.status, 201);
    assert.equal(ownRows(h).length, 1);
    assert.equal(h.objects.size, 1);
  });

  it("lets the member's top-level manager upload and refuses another team's manager", async () => {
    const manager = await harness({ userId: 50 }).upload();
    assert.equal(manager.status, 201);
    const outsider = harness({ userId: 60 });
    const refused = await outsider.upload();
    assert.equal(refused.status, 403);
    assert.equal(refused.data.code, "PHOTO_FORBIDDEN");
    assert.equal(outsider.objects.size, 0);
  });

  it("does not let another account reuse a key to read or replace an upload", async () => {
    const h = harness();
    await h.upload();
    const outsider = harness({ userId: 60 });
    outsider.rows.push(...h.rows);
    const refused = await outsider.upload();
    assert.equal(refused.status, 403);
    assert.equal(outsider.objects.size, 0);
  });

  it("refuses canceled orders and the per-order limit before writing storage", async () => {
    const canceled = harness({ order: { status: "canceled" } });
    const a = await canceled.upload();
    assert.equal(a.status, 409);
    assert.equal(a.data.code, "ORDER_INACTIVE");
    const full = harness({ maxExisting: 10 });
    const b = await full.upload();
    assert.equal(b.status, 409);
    assert.equal(b.data.code, "PHOTO_LIMIT_REACHED");
    assert.equal(b.data.maxPhotos, 10);
    assert.equal(canceled.counters.puts + full.counters.puts, 0);
  });

  it("validates key, part count, type, signature and size", async () => {
    const h = harness();
    const cases = [
      [{ key: "" }, 400, "PHOTO_KEY_REQUIRED"],
      [{ key: "not-a-uuid" }, 400, "PHOTO_KEY_REQUIRED"],
      [{ parts: 0 }, 400, "PHOTO_REQUIRED"],
      [{ parts: 2 }, 400, "PHOTO_REQUIRED"],
      [{ type: "image/gif", bytes: new Uint8Array([0x47, 0x49, 0x46, 0x38]) }, 415, "PHOTO_TYPE_NOT_ALLOWED"],
      [{ type: "image/png", bytes: JPEG }, 415, "PHOTO_TYPE_NOT_ALLOWED"],
      [{ type: "image/jpeg", bytes: PNG }, 415, "PHOTO_TYPE_NOT_ALLOWED"],
      [{ bytes: (() => { const big = new Uint8Array(8 * 1024 * 1024 + 1); big.set(JPEG); return big; })() }, 413, "PHOTO_TOO_LARGE"],
    ];
    for (const [input, status, code] of cases) {
      const response = await h.upload(input);
      assert.equal(response.status, status, JSON.stringify({ ...input, bytes: undefined }));
      assert.equal(response.data.code, code);
    }
    assert.equal(h.counters.puts, 0);
    assert.equal(h.rows.length, 0);
  });

  it("rejects an oversized body even when Content-Length understates it", async () => {
    const h = harness();
    // A body stream that keeps producing bytes past the cap.
    let sent = 0;
    const body = new ReadableStream({
      pull(controller) {
        if (sent > 10 * 1024 * 1024) { controller.close(); return; }
        sent += 1024 * 1024;
        controller.enqueue(new Uint8Array(1024 * 1024));
      },
    });
    const request = new Request("https://api.example.test/api/technician/orders/12/photos", {
      method: "POST", body, duplex: "half",
      headers: { "Idempotency-Key": KEY, "content-type": "multipart/form-data; boundary=x", "content-length": "100" },
    });
    const response = await h.service.uploadTechnicianOrderPhoto(request, "12", {});
    assert.equal(response.status, 413);
    assert.equal(response.data.code, "PHOTO_TOO_LARGE");
    assert.ok(sent <= 10 * 1024 * 1024, "the server stopped reading");
    assert.equal(h.counters.puts, 0);
  });
});
