const OAuthTokenUrl = "https://oauth2.googleapis.com/token";
const MessagingScope = "https://www.googleapis.com/auth/firebase.messaging";
const tokenCache = new Map();

export function createFcmSender(deps = {}) {
  const fetchImpl = deps.fetchImpl || fetch;
  const cryptoImpl = deps.cryptoImpl || crypto;
  const now = deps.now || (() => Date.now());

  function readServiceAccount(env = {}) {
    const raw = env.FIREBASE_SERVICE_ACCOUNT_JSON;
    if (!raw) return null;
    const account = typeof raw === "string" ? JSON.parse(raw) : raw;
    const projectId = String(account?.project_id || "").trim();
    const clientEmail = String(account?.client_email || "").trim();
    const privateKey = String(account?.private_key || "").trim();
    return projectId && clientEmail && privateKey ? { projectId, clientEmail, privateKey } : null;
  }

  async function getAccessToken(account) {
    if (typeof deps.accessTokenProvider === "function") {
      return deps.accessTokenProvider(account);
    }
    const cacheKey = `${account.projectId}:${account.clientEmail}`;
    const cached = tokenCache.get(cacheKey);
    if (cached && cached.expiresAt > now() + 60_000) return cached.value;

    const issuedAt = Math.floor(now() / 1000);
    const header = encodeJson({ alg: "RS256", typ: "JWT" });
    const claims = encodeJson({
      iss: account.clientEmail,
      scope: MessagingScope,
      aud: OAuthTokenUrl,
      iat: issuedAt,
      exp: issuedAt + 3600,
    });
    const unsignedJwt = `${header}.${claims}`;
    const key = await cryptoImpl.subtle.importKey(
      "pkcs8",
      decodePem(account.privateKey),
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const signature = await cryptoImpl.subtle.sign(
      "RSASSA-PKCS1-v1_5",
      key,
      new TextEncoder().encode(unsignedJwt),
    );
    const assertion = `${unsignedJwt}.${encodeBytes(new Uint8Array(signature))}`;
    const response = await fetchImpl(OAuthTokenUrl, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }),
    });
    const body = await response.json();
    if (!response.ok || !body.access_token) {
      const error = new Error("Firebase OAuth request failed");
      error.httpStatus = response.status;
      throw error;
    }
    const value = String(body.access_token);
    tokenCache.set(cacheKey, {
      value,
      expiresAt: now() + Math.max(60, Number(body.expires_in || 3600)) * 1000,
    });
    return value;
  }

  async function sendToToken(env, token, payload = {}) {
    const account = readServiceAccount(env);
    if (!account) return { status: "not_configured" };
    let response;
    try {
      const accessToken = await getAccessToken(account);
      response = await fetchImpl(
        `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(account.projectId)}/messages:send`,
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${accessToken}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            message: {
              token,
              data: normalizeDataPayload(payload),
              android: { priority: "HIGH", ttl: "86400s" },
            },
          }),
        },
      );
    } catch (error) {
      const httpStatus = Number(error?.httpStatus || 0);
      if (httpStatus >= 400 && httpStatus < 500 && httpStatus !== 429) {
        return { status: "permanent_failure", httpStatus };
      }
      return { status: "retryable_failure" };
    }
    if (response.ok) return { status: "sent" };

    const error = await response.json().catch(() => ({}));
    const fcmCode = error?.error?.details?.find((item) => item?.errorCode)?.errorCode;
    if (fcmCode === "UNREGISTERED") {
      return { status: "invalid_token", httpStatus: response.status, fcmCode };
    }
    if (response.status === 429 || response.status >= 500) {
      return { status: "retryable_failure", httpStatus: response.status };
    }
    return { status: "permanent_failure", httpStatus: response.status };
  }

  return { readServiceAccount, sendToToken };
}

function normalizeDataPayload(payload = {}) {
  const data = {
    notificationId: payload.notificationId,
    title: payload.title || "Professional Customer Care",
    body: payload.body || "",
    kind: payload.kind || "info",
    relatedOrderId: payload.relatedOrderId,
    workspaceRole: payload.role,
  };
  return Object.fromEntries(
    Object.entries(data)
      .filter(([, value]) => value !== null && value !== undefined && String(value) !== "")
      .map(([key, value]) => [key, String(value)]),
  );
}

function encodeJson(value) {
  return encodeBytes(new TextEncoder().encode(JSON.stringify(value)));
}

function encodeBytes(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

function decodePem(pem) {
  const base64 = pem.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s+/gu, "");
  const binary = atob(base64);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}
