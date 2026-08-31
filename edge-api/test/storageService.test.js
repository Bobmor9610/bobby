import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";
import { createR2BindingClient, parseStorageObjectReference, uploadServicePhotoToStorage } from "../src/services/r2StorageService.js";

describe("storage service", () => {
  it("checks private R2 object existence without reading its body", async () => {
    const keys = [];
    const client = createR2BindingClient({
      FILES_BUCKET: {
        put: async () => {},
        get: async () => { throw new Error("body read is not allowed for existence checks"); },
        delete: async () => {},
        head: async (key) => { keys.push(key); return key === "present.jpg" ? { key } : null; },
      },
    });

    assert.equal(await client.fileExists("present.jpg"), true);
    assert.equal(await client.fileExists("missing.jpg"), false);
    assert.deepEqual(keys, ["present.jpg", "missing.jpg"]);
  });

  it("uses a native R2 binding without API credentials", async () => {
    const writes = [];
    const result = await uploadServicePhotoToStorage(
      {
        FILES_BUCKET: {
          put: async (key, body, options) => writes.push({ key, body, options }),
          get: async () => null,
          delete: async () => {},
        },
        CLOUDFLARE_R2_ENDPOINT: "https://example.r2.cloudflarestorage.com",
        CLOUDFLARE_R2_BUCKET: "rentit-files-staging",
      },
      new Uint8Array([1, 2, 3]),
      "photo.jpg",
      "image/jpeg"
    );

    assert.deepEqual(writes, [{
      key: "service-photos/photo.jpg",
      body: new Uint8Array([1, 2, 3]),
      options: { httpMetadata: { contentType: "image/jpeg" } },
    }]);
    assert.deepEqual(result, {
      success: true,
      fileName: "service-photos/photo.jpg",
      url: "https://example.r2.cloudflarestorage.com/rentit-files-staging/service-photos/photo.jpg",
      contentType: "image/jpeg",
    });
  });

  it("uses Supabase Storage S3 when S3 credentials are configured", async () => {
    const fetchMock = mock.method(globalThis, "fetch", async (url, init = {}) => {
      if (String(url) === "https://example.supabase.co/storage/v1/bucket") {
        assert.equal(init.method, "POST");
        assert.equal(init.headers.apikey, "sb_secret_storage");
        assert.equal(init.headers.authorization, undefined);
        assert.deepEqual(JSON.parse(init.body), {
          id: "rentit-files",
          name: "rentit-files",
          public: true,
        });
        return new Response("", { status: 200 });
      }
      assert.equal(url, "https://example.supabase.co/storage/v1/s3/rentit-files/service-photos/photo.jpg");
      assert.equal(init.method, "PUT");
      assert.equal(init.headers["content-type"], "image/jpeg");
      assert.match(init.headers.Authorization, /^AWS4-HMAC-SHA256 Credential=s3-access-key\//);
      assert.equal(init.headers["x-amz-content-sha256"], "UNSIGNED-PAYLOAD");
      assert.match(init.headers["x-amz-date"], /^\d{8}T\d{6}Z$/);
      assert.deepEqual(init.body, new Uint8Array([1, 2, 3]));
      return new Response("", { status: 200 });
    });

    const result = await uploadServicePhotoToStorage(
      {
        SUPABASE_URL: "https://example.supabase.co",
        SUPABASE_SECRET_KEY: "sb_secret_storage",
        SUPABASE_STORAGE_S3_ACCESS_KEY_ID: "s3-access-key",
        SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY: "s3-secret-key",
        SUPABASE_STORAGE_S3_REGION: "ap-northeast-1",
        SUPABASE_STORAGE_S3_BUCKET: "rentit-files",
      },
      new Uint8Array([1, 2, 3]),
      "photo.jpg",
      "image/jpeg"
    );

    assert.equal(fetchMock.mock.callCount(), 2);
    assert.deepEqual(result, {
      success: true,
      fileName: "service-photos/photo.jpg",
      url: "https://example.supabase.co/storage/v1/object/public/rentit-files/service-photos/photo.jpg",
      contentType: "image/jpeg",
    });
  });

  it("creates the Supabase bucket and retries when the configured bucket is missing", async () => {
    let s3Attempts = 0;
    const fetchMock = mock.method(globalThis, "fetch", async (url, init = {}) => {
      if (String(url).includes("/storage/v1/s3/")) {
        s3Attempts += 1;
        return s3Attempts === 1
          ? new Response("<Code>NoSuchBucket</Code><Message>Bucket not found</Message>", { status: 404 })
          : new Response("", { status: 200 });
      }
      assert.equal(url, "https://example.supabase.co/storage/v1/bucket");
      assert.equal(init.method, "POST");
      assert.equal(init.headers.apikey, "sb_secret_storage");
      assert.equal(init.headers.authorization, undefined);
      assert.deepEqual(JSON.parse(init.body), {
        id: "rentit-files",
        name: "rentit-files",
        public: true,
      });
      return new Response("", { status: 200 });
    });

    const result = await uploadServicePhotoToStorage(
      {
        SUPABASE_URL: "https://example.supabase.co",
        SUPABASE_SECRET_KEY: "sb_secret_storage",
        SUPABASE_STORAGE_S3_ACCESS_KEY_ID: "s3-access-key",
        SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY: "s3-secret-key",
        SUPABASE_STORAGE_S3_BUCKET: "rentit-files",
      },
      new Uint8Array([1, 2, 3]),
      "photo.jpg",
      "image/jpeg"
    );

    assert.equal(fetchMock.mock.callCount(), 4);
    assert.deepEqual(result, {
      success: true,
      fileName: "service-photos/photo.jpg",
      url: "https://example.supabase.co/storage/v1/object/public/rentit-files/service-photos/photo.jpg",
      contentType: "image/jpeg",
    });
  });

  it("updates an existing Supabase bucket to public before uploading direct-link objects", async () => {
    const seen = [];
    const fetchMock = mock.method(globalThis, "fetch", async (url, init = {}) => {
      const isBucketRequest = String(url).includes("/storage/v1/bucket");
      seen.push({ url: String(url), method: init.method, body: isBucketRequest && init.body ? JSON.parse(init.body) : null });
      if (String(url) === "https://example.supabase.co/storage/v1/bucket") {
        return new Response("already exists", { status: 409 });
      }
      if (String(url) === "https://example.supabase.co/storage/v1/bucket/rentit-files") {
        assert.equal(init.method, "PUT");
        assert.equal(init.headers.apikey, "sb_secret_storage");
        assert.equal(init.headers.authorization, undefined);
        assert.equal(JSON.parse(init.body).public, true);
        return new Response("", { status: 200 });
      }
      return new Response("", { status: 200 });
    });

    await uploadServicePhotoToStorage(
      {
        SUPABASE_URL: "https://example.supabase.co",
        SUPABASE_SECRET_KEY: "sb_secret_storage",
        SUPABASE_STORAGE_S3_ACCESS_KEY_ID: "s3-access-key",
        SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY: "s3-secret-key",
        SUPABASE_STORAGE_S3_BUCKET: "rentit-files",
      },
      new Uint8Array([1, 2, 3]),
      "photo.jpg",
      "image/jpeg"
    );

    assert.equal(fetchMock.mock.callCount(), 3);
    assert.deepEqual(seen.map((entry) => entry.method), ["POST", "PUT", "PUT"]);
  });

  it("parses owned Supabase public service photo URLs into storage object keys", () => {
    assert.deepEqual(
      parseStorageObjectReference(
        {
          SUPABASE_URL: "https://example.supabase.co",
          SUPABASE_STORAGE_S3_ACCESS_KEY_ID: "s3-access-key",
          SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY: "s3-secret-key",
          SUPABASE_STORAGE_S3_BUCKET: "rentit-files",
        },
        "https://example.supabase.co/storage/v1/object/public/rentit-files/service-photos/order-1-photo.jpg"
      ),
      {
        provider: "supabase",
        bucket: "rentit-files",
        key: "service-photos/order-1-photo.jpg",
      }
    );

    assert.equal(
      parseStorageObjectReference(
        { SUPABASE_URL: "https://example.supabase.co", SUPABASE_STORAGE_S3_BUCKET: "rentit-files" },
        "https://example.supabase.co/storage/v1/object/public/rentit-files/homepage/photo.jpg"
      ),
      null
    );
  });
});
