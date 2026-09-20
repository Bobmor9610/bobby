import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createProjectCustomerSubmissionService } from "../src/services/projectCustomerSubmissionService.js";

const json = (body, status) => new Response(JSON.stringify(body), {
  status,
  headers: { "content-type": "application/json" },
});

function submissionRequest({
  key = "123e4567-e89b-42d3-a456-426614174000",
  details = "School entrance photo",
  photos = [new Blob([Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10])], { type: "image/png" })],
} = {}) {
  const form = new FormData();
  form.set("kind", "photos");
  form.set("details", details);
  photos.forEach((photo, index) => form.append("photos", photo, `school-${index}.png`));
  return new Request("https://api.example.test/api/customer/projects/7/schools/11/submissions", {
    method: "POST",
    headers: { "idempotency-key": key },
    body: form,
  });
}

function createHarness({
  actor = { sub: "23", role: "customer" },
  canSubmitSchool = async () => true,
  fileExists = async () => false,
  getFileResponse,
  getSchoolSubmissionFile,
  submitSchool,
  uploadFile,
} = {}) {
  const uploaded = [];
  const deleted = [];
  const calls = [];
  const store = {
    canSubmitSchool,
    submitSchool: submitSchool || (async (input) => {
      calls.push(input);
      return { id: 41, complaintId: null, replayed: false };
    }),
    listSchoolSubmissions: async (...args) => {
      calls.push({ list: args });
      return { items: [], page: { total: 0 } };
    },
    getSchoolSubmissionFile: getSchoolSubmissionFile || (async (...args) => {
      calls.push({ file: args });
      return null;
    }),
  };
  const storage = {
    fileExists,
    uploadFile: uploadFile || (async (_bytes, objectKey) => { uploaded.push(objectKey); }),
    deleteFile: async (objectKey) => { deleted.push(objectKey); },
    getFileResponse: getFileResponse || (async () => new Response("image", { status: 200 })),
  };
  const service = createProjectCustomerSubmissionService({
    getDatabase: () => ({ projectCustomers: store }),
    requireRoles: async () => actor,
    json,
    createStorage: () => storage,
  });
  return { calls, deleted, service, store, uploaded };
}

describe("project customer school submissions", () => {
  it("deletes newly uploaded objects after a definitive idempotency conflict", async () => {
    const conflict = Object.assign(new Error("IDEMPOTENCY_CONFLICT"), { code: "40001" });
    const { deleted, service, uploaded } = createHarness({ submitSchool: async () => { throw conflict; } });

    const response = await service.submit(submissionRequest(), "7", "11", {});

    assert.equal(response.status, 409);
    assert.equal(uploaded.length, 1);
    assert.deepEqual(deleted, uploaded);
  });

  it("deletes only objects confirmed created before a later upload fails", async () => {
    const attempted = [];
    const first = new Blob([Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10])], { type: "image/png" });
    const second = new Blob([Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 1])], { type: "image/png" });
    const { deleted, service } = createHarness({
      uploadFile: async (_bytes, objectKey) => {
        attempted.push(objectKey);
        if (attempted.length === 2) throw new Error("storage unavailable");
      },
    });

    const response = await service.submit(submissionRequest({ photos: [first, second] }), "7", "11", {});

    assert.equal(response.status, 503);
    assert.equal(attempted.length, 2);
    assert.deepEqual(deleted, [attempted[0]]);
  });

  it("never deletes a pre-existing deterministic object when a later upload fails", async () => {
    const files = [
      new Blob([Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10])], { type: "image/png" }),
      new Blob([Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 1])], { type: "image/png" }),
    ];
    let checked = 0;
    const { deleted, service, uploaded } = createHarness({
      fileExists: async () => ++checked === 1,
      uploadFile: async (_bytes, objectKey) => {
        uploaded.push(objectKey);
        throw new Error("storage unavailable");
      },
    });

    const response = await service.submit(submissionRequest({ photos: files }), "7", "11", {});

    assert.equal(response.status, 503);
    assert.equal(uploaded.length, 1);
    assert.deepEqual(deleted, []);
  });

  it("retains uploaded objects when the database outcome is uncertain", async () => {
    const { deleted, service, uploaded } = createHarness({ submitSchool: async () => { throw new Error("network timeout"); } });

    const response = await service.submit(submissionRequest(), "7", "11", {});

    assert.equal(response.status, 503);
    assert.equal(uploaded.length, 1);
    assert.deepEqual(deleted, []);
  });

  it("retains uploaded objects for network errors with transport error codes", async () => {
    const timeout = Object.assign(new Error("network timeout"), { code: "ETIMEDOUT" });
    const { deleted, service, uploaded } = createHarness({ submitSchool: async () => { throw timeout; } });

    const response = await service.submit(submissionRequest(), "7", "11", {});

    assert.equal(response.status, 503);
    assert.equal(uploaded.length, 1);
    assert.deepEqual(deleted, []);
  });

  it("retains uploaded objects when the database gateway returns HTTP 408", async () => {
    const timeout = Object.assign(new Error("request timeout"), { status: 408 });
    const { deleted, service, uploaded } = createHarness({ submitSchool: async () => { throw timeout; } });

    const response = await service.submit(submissionRequest(), "7", "11", {});

    assert.equal(response.status, 408);
    assert.equal(uploaded.length, 1);
    assert.deepEqual(deleted, []);
  });

  it("rejects an unauthenticated customer before accessing storage", async () => {
    const { service, uploaded } = createHarness({ actor: null });

    const response = await service.submit(submissionRequest(), "7", "11", {});

    assert.equal(response.status, 403);
    assert.deepEqual(uploaded, []);
  });

  it("hides schools outside the authenticated customer scope", async () => {
    const { service, uploaded } = createHarness({ canSubmitSchool: async () => false });

    const response = await service.submit(submissionRequest(), "7", "11", {});

    assert.equal(response.status, 404);
    assert.deepEqual(uploaded, []);
  });

  it("rejects multipart bodies larger than the aggregate upload cap", async () => {
    const request = submissionRequest();
    request.headers.set("content-length", String(26 * 1024 * 1024 + 1));
    const { service, uploaded } = createHarness();

    const response = await service.submit(request, "7", "11", {});

    assert.equal(response.status, 413);
    assert.deepEqual(uploaded, []);
  });

  it("returns an idempotent replay without deleting deterministic objects", async () => {
    const { deleted, service, uploaded } = createHarness({
      submitSchool: async () => ({ id: 41, complaintId: null, replayed: true }),
    });

    const response = await service.submit(submissionRequest(), "7", "11", {});

    assert.equal(response.status, 200);
    assert.equal(uploaded.length, 1);
    assert.deepEqual(deleted, []);
  });

  it("scopes customer lists to the authenticated customer id", async () => {
    const { calls, service } = createHarness();

    const response = await service.list(
      new Request("https://api.example.test/api/customer/projects/7/schools/11/submissions?offset=20"),
      "7",
      "11",
      {},
    );

    assert.equal(response.status, 200);
    assert.deepEqual(calls[0], { list: [7, 11, 23, 20] });
  });

  it("rejects mismatched image signatures before opening storage", async () => {
    const invalid = new Blob([Uint8Array.from([1, 2, 3, 4])], { type: "image/png" });
    const { service, uploaded } = createHarness();

    const response = await service.submit(submissionRequest({ photos: [invalid] }), "7", "11", {});

    assert.equal(response.status, 400);
    assert.deepEqual(uploaded, []);
  });

  it("scopes file downloads to the authenticated customer and disables caching", async () => {
    const fileId = "77";
    const { service } = createHarness({
      getSchoolSubmissionFile: async (...args) => {
        assert.deepEqual(args, [7, 11, 23, 77]);
        return { object_key: "private/key", content_type: "image/png" };
      },
      getFileResponse: async (objectKey) => {
        assert.equal(objectKey, "private/key");
        return new Response("image", { status: 200, headers: { etag: "abc" } });
      },
    });

    const response = await service.file(
      new Request(`https://api.example.test/api/customer/projects/7/schools/11/submission-file?fileId=${fileId}`),
      "7",
      "11",
      {},
    );

    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "image/png");
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  });
});
