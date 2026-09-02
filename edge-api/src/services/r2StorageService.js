import { buildSupabaseServiceHeaders, getSupabaseBackendKey } from "./supabaseKeyTransport.js";

/**
 * Storage Service
 * آمن: يستخدم متغيرات البيئة فقط
 */

/**
 * إنشاء S3 client آمن باستخدام بيانات البيئة
 */
function createR2Client(env) {
  const token = readRuntimeEnv("CLOUDFLARE_R2_TOKEN", env);
  const endpoint = readRuntimeEnv("CLOUDFLARE_R2_ENDPOINT", env) || "https://507f6fe5b3957bfe68fcc7f91534c3c3.r2.cloudflarestorage.com";
  const bucket = readRuntimeEnv("CLOUDFLARE_R2_BUCKET", env) || "rentit-files";

  if (!token) {
    throw new Error("CLOUDFLARE_R2_TOKEN environment variable is required");
  }

  // تعريف S3 client للعمل مع Cloudflare R2
  return {
    token,
    endpoint,
    bucket,
    async uploadFile(fileBuffer, fileName, contentType = "application/octet-stream") {
      try {
        const response = await fetch(`${endpoint}/${bucket}/${fileName}`, {
          method: "PUT",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": contentType,
            "Content-Length": fileBuffer.length,
          },
          body: fileBuffer,
        });

        if (!response.ok) {
          throw new Error(`Upload failed: ${response.statusText}`);
        }

        return {
          success: true,
          fileName,
          url: `${endpoint}/${bucket}/${fileName}`,
          contentType,
        };
      } catch (error) {
        console.error("R2 upload error:", error);
        throw error;
      }
    },

    async deleteFile(fileName) {
      try {
        const response = await fetch(`${endpoint}/${bucket}/${fileName}`, {
          method: "DELETE",
          headers: {
            Authorization: `Bearer ${token}`,
          },
        });

        if (!response.ok && response.status !== 404) {
          throw new Error(`Delete failed: ${response.statusText}`);
        }

        return { success: true, fileName };
      } catch (error) {
        console.error("R2 delete error:", error);
        throw error;
      }
    },

    async getFile(fileName) {
      try {
        const response = await fetch(`${endpoint}/${bucket}/${fileName}`, {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
          },
        });

        if (!response.ok) {
          throw new Error(`Get failed: ${response.statusText}`);
        }

        return await response.arrayBuffer();
      } catch (error) {
        console.error("R2 get error:", error);
        throw error;
      }
    },
  };
}

function readR2Binding(env = {}) {
  const binding = env?.FILES_BUCKET;
  return binding && typeof binding.put === "function" && typeof binding.get === "function" && typeof binding.delete === "function"
    ? binding
    : null;
}

function createR2BindingClient(env) {
  const binding = readR2Binding(env);
  const endpoint = readRuntimeEnv("CLOUDFLARE_R2_ENDPOINT", env);
  const bucket = readRuntimeEnv("CLOUDFLARE_R2_BUCKET", env) || "rentit-files";
  if (!binding) {
    throw new Error("FILES_BUCKET R2 binding is required");
  }

  return {
    async fileExists(fileName) {
      if (typeof binding.head !== "function") {
        throw new Error("FILES_BUCKET R2 head capability is required");
      }
      return Boolean(await binding.head(fileName));
    },
    async uploadFile(fileBuffer, fileName, contentType = "application/octet-stream") {
      await binding.put(fileName, fileBuffer, {
        httpMetadata: { contentType },
      });
      return {
        success: true,
        fileName,
        url: buildStorageObjectUrl(endpoint, bucket, fileName, endpoint),
        contentType,
      };
    },
    async deleteFile(fileName) {
      await binding.delete(fileName);
      return { success: true, fileName };
    },
    async getFile(fileName) {
      const object = await binding.get(fileName);
      if (!object) {
        throw new Error("R2 object not found");
      }
      return object.arrayBuffer();
    },
    async getFileResponse(fileName) {
      const object = await binding.get(fileName);
      if (!object) {
        throw new Error("R2 object not found");
      }
      const headers = new Headers();
      object.writeHttpMetadata?.(headers);
      if (object.httpEtag) {
        headers.set("etag", object.httpEtag);
      }
      return new Response(object.body, { headers });
    },
  };
}

function createSupabaseStorageS3Client(env) {
  const accessKeyId = readRuntimeEnv("SUPABASE_STORAGE_S3_ACCESS_KEY_ID", env);
  const secretAccessKey = readRuntimeEnv("SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY", env);
  const endpoint =
    readRuntimeEnv("SUPABASE_STORAGE_S3_ENDPOINT", env) ||
    buildSupabaseStorageS3Endpoint(readRuntimeEnv("SUPABASE_URL", env));
  const region = readRuntimeEnv("SUPABASE_STORAGE_S3_REGION", env) || "ap-northeast-1";
  const bucket = readRuntimeEnv("SUPABASE_STORAGE_S3_BUCKET", env) || "rentit-files";
  const publicBaseUrl =
    readRuntimeEnv("SUPABASE_STORAGE_PUBLIC_BASE_URL", env) ||
    buildSupabaseStoragePublicBaseUrl(readRuntimeEnv("SUPABASE_URL", env));

  if (!accessKeyId || !secretAccessKey || !endpoint) {
    throw new Error(
      "SUPABASE_STORAGE_S3_ACCESS_KEY_ID, SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY, and SUPABASE_STORAGE_S3_ENDPOINT are required"
    );
  }

  return {
    accessKeyId,
    endpoint,
    region,
    bucket,
    async uploadFile(fileBuffer, fileName, contentType = "application/octet-stream") {
      const response = await signedS3Fetch({
        method: "PUT",
        endpoint,
        bucket,
        key: fileName,
        region,
        accessKeyId,
        secretAccessKey,
        headers: {
          "content-type": contentType,
        },
        body: fileBuffer,
      });

      if (!response.ok) {
        throw new Error(`Supabase Storage S3 upload failed: ${response.status} ${await response.text()}`);
      }

      return {
        success: true,
        fileName,
        url: buildStorageObjectUrl(publicBaseUrl, bucket, fileName, endpoint),
        contentType,
      };
    },
    async deleteFile(fileName) {
      const response = await signedS3Fetch({
        method: "DELETE",
        endpoint,
        bucket,
        key: fileName,
        region,
        accessKeyId,
        secretAccessKey,
      });

      if (!response.ok && response.status !== 404) {
        throw new Error(`Supabase Storage S3 delete failed: ${response.status} ${await response.text()}`);
      }

      return { success: true, fileName };
    },
    async getFile(fileName) {
      const response = await signedS3Fetch({
        method: "GET",
        endpoint,
        bucket,
        key: fileName,
        region,
        accessKeyId,
        secretAccessKey,
      });

      if (!response.ok) {
        throw new Error(`Supabase Storage S3 get failed: ${response.status} ${await response.text()}`);
      }

      return await response.arrayBuffer();
    },
    async getFileResponse(fileName) {
      const response = await signedS3Fetch({
        method: "GET",
        endpoint,
        bucket,
        key: fileName,
        region,
        accessKeyId,
        secretAccessKey,
      });

      if (!response.ok) {
        throw new Error(`Supabase Storage S3 get failed: ${response.status} ${await response.text()}`);
      }

      return response;
    },
  };
}

/**
 * AWS S3 Client باستخدام بيانات البيئة الآمنة
 */
function createAWSS3Client(env) {
  const accessKeyId = readRuntimeEnv("AWS_ACCESS_KEY_ID", env);
  const secretAccessKey = readRuntimeEnv("AWS_SECRET_ACCESS_KEY", env);
  const region = readRuntimeEnv("AWS_REGION", env) || "us-east-1";
  const bucket = readRuntimeEnv("AWS_S3_BUCKET", env) || "rentit-files";

  if (!accessKeyId || !secretAccessKey) {
    throw new Error("AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY environment variables are required");
  }

  return {
    async uploadFile(fileBuffer, fileName, _contentType = "application/octet-stream") {
      // هذا يحتاج AWS SDK v3
      // مثال: new PutObjectCommand({ Bucket, Key, Body, ContentType })
      console.warn("AWS S3 upload not yet implemented - use R2 instead", {
        bucket,
        region,
        hasAccessKey: Boolean(accessKeyId),
        hasSecretAccessKey: Boolean(secretAccessKey),
        fileName,
        size: fileBuffer?.length || 0,
      });
      throw new Error("AWS S3 client requires SDK installation");
    },
  };
}

function readRuntimeEnv(key, env = {}) {
  return String(env?.[key] || globalThis.process?.env?.[key] || "").trim();
}

function hasSupabaseStorageS3Config(env) {
  return Boolean(
    readRuntimeEnv("SUPABASE_STORAGE_S3_ACCESS_KEY_ID", env) &&
      readRuntimeEnv("SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY", env) &&
      (readRuntimeEnv("SUPABASE_STORAGE_S3_ENDPOINT", env) || readRuntimeEnv("SUPABASE_URL", env))
  );
}

function createStorageClient(env) {
  if (hasSupabaseStorageS3Config(env)) {
    return createSupabaseStorageS3Client(env);
  }
  if (readR2Binding(env)) {
    return createR2BindingClient(env);
  }
  return createR2Client(env);
}

/**
 * تحميل ملف Excel آمن
 */
export async function uploadExcelToStorage(env, fileBuffer, fileName) {
  try {
    return await uploadWithStorageFallback(
      env,
      `excel/${fileName}`,
      fileBuffer,
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
  } catch (error) {
    console.error("Excel upload to storage failed:", error);
    throw error;
  }
}

/**
 * تحميل صورة الخدمة آمن
 */
export async function uploadServicePhotoToStorage(env, fileBuffer, fileName, contentType = "image/jpeg") {
  try {
    return await uploadWithStorageFallback(env, `service-photos/${fileName}`, fileBuffer, contentType);
  } catch (error) {
    console.error("Photo upload to storage failed:", error);
    throw error;
  }
}

export async function readServicePhotoFromStorageUrl(env, value) {
  const reference = parseStorageObjectReference(env, value);
  if (!reference) {
    throw new Error("Unsupported storage URL");
  }

  if (reference.provider === "supabase") {
    const storage = createSupabaseStorageS3Client(env);
    return storage.getFileResponse(reference.key);
  }

  if (reference.provider === "r2") {
    if (readR2Binding(env)) {
      return createR2BindingClient(env).getFileResponse(reference.key);
    }
    const token = readRuntimeEnv("CLOUDFLARE_R2_TOKEN", env);
    const endpoint = readRuntimeEnv("CLOUDFLARE_R2_ENDPOINT", env) || "https://507f6fe5b3957bfe68fcc7f91534c3c3.r2.cloudflarestorage.com";
    if (!token) {
      throw new Error("CLOUDFLARE_R2_TOKEN environment variable is required");
    }
    const response = await fetch(`${endpoint.replace(/\/+$/, "")}/${encodeS3PathSegment(reference.bucket)}/${encodeS3Key(reference.key)}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) {
      throw new Error(`R2 get failed: ${response.status} ${await response.text()}`);
    }
    return response;
  }

  throw new Error("Unsupported storage provider");
}

export function parseStorageObjectReference(env, value) {
  const rawValue = String(value || "").trim();
  if (!rawValue) {
    return null;
  }

  const supabaseBucket = readRuntimeEnv("SUPABASE_STORAGE_S3_BUCKET", env) || "rentit-files";
  const r2Bucket = readRuntimeEnv("CLOUDFLARE_R2_BUCKET", env) || "rentit-files";
  const supabasePublicBaseUrl =
    readRuntimeEnv("SUPABASE_STORAGE_PUBLIC_BASE_URL", env) ||
    buildSupabaseStoragePublicBaseUrl(readRuntimeEnv("SUPABASE_URL", env));
  const supabaseS3Endpoint =
    readRuntimeEnv("SUPABASE_STORAGE_S3_ENDPOINT", env) ||
    buildSupabaseStorageS3Endpoint(readRuntimeEnv("SUPABASE_URL", env));
  const r2Endpoint = readRuntimeEnv("CLOUDFLARE_R2_ENDPOINT", env);

  if (!/^https?:\/\//i.test(rawValue)) {
    if (!rawValue.startsWith("service-photos/")) {
      return null;
    }
    const provider = hasSupabaseStorageS3Config(env) ? "supabase" : "r2";
    return { provider, bucket: provider === "supabase" ? supabaseBucket : r2Bucket, key: rawValue };
  }

  let url;
  try {
    url = new URL(rawValue);
  } catch {
    return null;
  }

  const supabasePublicReference = parseUrlWithStorageBase(url, supabasePublicBaseUrl, supabaseBucket, "supabase");
  if (supabasePublicReference) {
    return supabasePublicReference;
  }

  const supabaseS3Reference = parseUrlWithStorageBase(url, supabaseS3Endpoint, supabaseBucket, "supabase");
  if (supabaseS3Reference) {
    return supabaseS3Reference;
  }

  const r2Reference = parseUrlWithStorageBase(url, r2Endpoint, r2Bucket, "r2");
  if (r2Reference) {
    return r2Reference;
  }

  return null;
}

async function uploadWithStorageFallback(env, fileName, fileBuffer, contentType) {
  const storage = createStorageClient(env);
  try {
    if (hasSupabaseStorageS3Config(env) && hasSupabaseBucketManagementConfig(env)) {
      await ensureSupabaseStorageBucket(env);
    }
    return await storage.uploadFile(fileBuffer, fileName, contentType);
  } catch (error) {
    if (!hasSupabaseStorageS3Config(env) || !isMissingBucketError(error)) {
      throw error;
    }
    try {
      await ensureSupabaseStorageBucket(env);
      return await storage.uploadFile(fileBuffer, fileName, contentType);
    } catch (retryError) {
      if (!readR2Binding(env) && !readRuntimeEnv("CLOUDFLARE_R2_TOKEN", env)) {
        throw retryError;
      }
      console.warn("Supabase Storage bucket repair failed; falling back to R2", {
        fileName,
        message: retryError?.message || String(retryError),
      });
    }
    console.warn("Supabase Storage bucket missing; falling back to R2", {
      fileName,
      message: error?.message || String(error),
    });
    const r2Storage = readR2Binding(env) ? createR2BindingClient(env) : createR2Client(env);
    return r2Storage.uploadFile(fileBuffer, fileName, contentType);
  }
}

function isMissingBucketError(error) {
  const message = String(error?.message || error || "").toLowerCase();
  return message.includes("nosuchbucket") || message.includes("bucket not found");
}

function hasSupabaseBucketManagementConfig(env) {
  return Boolean(
    readRuntimeEnv("SUPABASE_URL", env) &&
      (readRuntimeEnv("SUPABASE_SECRET_KEY", env) || readRuntimeEnv("SUPABASE_SERVICE_ROLE_KEY", env)) &&
      readRuntimeEnv("SUPABASE_STORAGE_S3_BUCKET", env)
  );
}

async function ensureSupabaseStorageBucket(env) {
  const supabaseUrl = readRuntimeEnv("SUPABASE_URL", env);
  const serviceKey = getSupabaseBackendKey(env);
  const bucket = readRuntimeEnv("SUPABASE_STORAGE_S3_BUCKET", env) || "rentit-files";
  if (!supabaseUrl || !serviceKey || !bucket) {
    throw new Error("SUPABASE_URL, SUPABASE_SECRET_KEY, and SUPABASE_STORAGE_S3_BUCKET are required to create storage bucket");
  }

  const bucketPayload = {
    id: bucket,
    name: bucket,
    public: true,
  };
  const storageBaseUrl = `${supabaseUrl.replace(/\/+$/, "")}/storage/v1`;
  const headers = {
    ...buildSupabaseServiceHeaders(serviceKey),
    "content-type": "application/json",
  };

  const response = await fetch(`${storageBaseUrl}/bucket`, {
    method: "POST",
    headers,
    body: JSON.stringify(bucketPayload),
  });

  if (response.ok) {
    return;
  }

  const body = await response.text();
  if (response.status === 409 || response.status === 400 && /already exists|duplicate/i.test(body)) {
    await updateSupabaseStorageBucket(env, storageBaseUrl, headers, bucket, bucketPayload);
    return;
  }
  throw new Error(`Supabase Storage bucket creation failed: ${response.status} ${body}`);
}

async function updateSupabaseStorageBucket(env, storageBaseUrl, headers, bucket, bucketPayload) {
  const response = await fetch(`${storageBaseUrl}/bucket/${encodeURIComponent(bucket)}`, {
    method: "PUT",
    headers,
    body: JSON.stringify({
      ...bucketPayload,
      file_size_limit: readRuntimeEnv("SUPABASE_STORAGE_FILE_SIZE_LIMIT", env) || undefined,
    }),
  });

  if (response.ok) {
    return;
  }

  const body = await response.text();
  throw new Error(`Supabase Storage bucket update failed: ${response.status} ${body}`);
}

/**
 * حذف ملف من التخزين
 */
export async function deleteFileFromStorage(env, filePath) {
  try {
    const storage = createStorageClient(env);
    const result = await storage.deleteFile(filePath);
    return result;
  } catch (error) {
    console.error("File deletion from storage failed:", error);
    throw error;
  }
}

async function signedS3Fetch({ method, endpoint, bucket, key, region, accessKeyId, secretAccessKey, headers = {}, body }) {
  const now = new Date();
  const amzDate = toAmzDate(now);
  const dateStamp = amzDate.slice(0, 8);
  const service = "s3";
  const host = new URL(endpoint).host;
  const endpointUrl = new URL(ensureTrailingSlash(endpoint));
  const endpointPathname = endpointUrl.pathname.replace(/\/+$/, "");
  const pathname = `${endpointPathname}/${encodeS3PathSegment(bucket)}/${encodeS3Key(key)}`;
  const url = new URL(endpoint);
  url.pathname = pathname;
  const normalizedHeaders = normalizeS3Headers({
    ...headers,
    host,
    "x-amz-content-sha256": "UNSIGNED-PAYLOAD",
    "x-amz-date": amzDate,
  });
  const signedHeaders = Object.keys(normalizedHeaders).sort().join(";");
  const canonicalHeaders = Object.keys(normalizedHeaders)
    .sort()
    .map((header) => `${header}:${normalizedHeaders[header]}\n`)
    .join("");
  const canonicalRequest = [
    method,
    url.pathname,
    "",
    canonicalHeaders,
    signedHeaders,
    "UNSIGNED-PAYLOAD",
  ].join("\n");
  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest),
  ].join("\n");
  const signingKey = await getAwsV4SigningKey(secretAccessKey, dateStamp, region, service);
  const signature = await hmacHex(signingKey, stringToSign);
  const authorization =
    `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return fetch(url.toString(), {
    method,
    headers: {
      ...headers,
      Authorization: authorization,
      "x-amz-content-sha256": "UNSIGNED-PAYLOAD",
      "x-amz-date": amzDate,
    },
    body,
  });
}

function buildSupabaseStorageS3Endpoint(supabaseUrl) {
  if (!supabaseUrl) {
    return "";
  }
  return `${supabaseUrl.replace(/\/+$/, "")}/storage/v1/s3`;
}

function buildSupabaseStoragePublicBaseUrl(supabaseUrl) {
  if (!supabaseUrl) {
    return "";
  }
  return `${supabaseUrl.replace(/\/+$/, "")}/storage/v1/object/public`;
}

function buildStorageObjectUrl(publicBaseUrl, bucket, fileName, endpoint) {
  const baseUrl = publicBaseUrl || endpoint;
  return `${baseUrl.replace(/\/+$/, "")}/${encodeS3PathSegment(bucket)}/${encodeS3Key(fileName)}`;
}

function parseUrlWithStorageBase(url, baseUrl, expectedBucket, provider) {
  const normalizedBaseUrl = String(baseUrl || "").trim();
  if (!normalizedBaseUrl) {
    return null;
  }
  let base;
  try {
    base = new URL(normalizedBaseUrl);
  } catch {
    return null;
  }
  if (url.origin !== base.origin) {
    return null;
  }

  const basePath = decodeURIComponent(base.pathname.replace(/\/+$/, ""));
  const path = decodeURIComponent(url.pathname);
  const prefix = `${basePath}/${expectedBucket}/`;
  if (!path.startsWith(prefix)) {
    return null;
  }
  const key = path.slice(prefix.length);
  if (!key || !key.startsWith("service-photos/")) {
    return null;
  }
  return { provider, bucket: expectedBucket, key };
}

function ensureTrailingSlash(value) {
  return value.endsWith("/") ? value : `${value}/`;
}

function encodeS3PathSegment(value) {
  return encodeURIComponent(String(value)).replace(/%2F/g, "/");
}

function encodeS3Key(value) {
  return String(value)
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function normalizeS3Headers(headers) {
  return Object.fromEntries(
    Object.entries(headers)
      .filter(([, value]) => value !== undefined && value !== null && value !== "")
      .map(([key, value]) => [key.toLowerCase(), String(value).trim().replace(/\s+/g, " ")])
  );
}

function toAmzDate(date) {
  return date.toISOString().replace(/[:-]|\.\d{3}/g, "");
}

async function sha256Hex(value) {
  const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return bytesToHex(new Uint8Array(digest));
}

async function hmacBytes(key, value) {
  const cryptoKey = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", cryptoKey, new TextEncoder().encode(value));
  return new Uint8Array(signature);
}

async function hmacHex(key, value) {
  return bytesToHex(await hmacBytes(key, value));
}

async function getAwsV4SigningKey(secretAccessKey, dateStamp, region, service) {
  const kDate = await hmacBytes(new TextEncoder().encode(`AWS4${secretAccessKey}`), dateStamp);
  const kRegion = await hmacBytes(kDate, region);
  const kService = await hmacBytes(kRegion, service);
  return hmacBytes(kService, "aws4_request");
}

function bytesToHex(bytes) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export { createR2BindingClient, createR2Client, createSupabaseStorageS3Client, createAWSS3Client };
