import { webcrypto } from "node:crypto";

export const AUTH_COOKIE_NAME = "tarkeeb_session";
export const REFRESH_COOKIE_NAME = "tarkeeb_refresh";
const AUTH_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;

export async function hashPassword(password, salt) {
  const iterations = 100000;
  const randomSalt = randomHex(16);
  const derived = await derivePbkdf2Hex(password, `${salt}:${randomSalt}`, iterations);
  return `pbkdf2$${iterations}$${randomSalt}$${derived}`;
}

export async function verifyPassword(password, scope, storedHash) {
  const value = String(storedHash || "").trim();
  if (!value) {
    return false;
  }

  if (!value.startsWith("pbkdf2$")) {
    const legacyHash = await hashLegacyPassword(password, scope);
    return legacyHash === value;
  }

  const [, iterationText, randomSalt, expected] = value.split("$");
  const iterations = Number(iterationText);
  if (!Number.isFinite(iterations) || iterations < 10000 || !randomSalt || !expected) {
    return false;
  }
  const derived = await derivePbkdf2Hex(password, `${scope}:${randomSalt}`, iterations);
  return derived === expected;
}

export async function signJwt(payload, secret) {
  const header = { alg: "HS256", typ: "JWT" };
  const now = Math.floor(Date.now() / 1000);
  const fullPayload = { ...payload, iat: now, exp: now + 60 * 60 * 24 * 7 };
  const encodedHeader = base64UrlEncode(JSON.stringify(header));
  const encodedPayload = base64UrlEncode(JSON.stringify(fullPayload));
  const input = `${encodedHeader}.${encodedPayload}`;
  const signature = await hmacSign(input, secret);
  return `${input}.${signature}`;
}

export async function verifyJwt(token, secret) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, signature] = parts;
  const input = `${headerB64}.${payloadB64}`;
  const expected = await hmacSign(input, secret);
  if (expected !== signature) return null;
  const payload = JSON.parse(base64UrlDecode(payloadB64));
  const now = Math.floor(Date.now() / 1000);
  if (!payload.exp || payload.exp < now) return null;
  return payload;
}

export function getJwtSecret(env, request) {
  const configuredSecret = String(env.JWT_SECRET || "").trim();
  if (configuredSecret) {
    return configuredSecret;
  }

  try {
    const hostname = new URL(request?.url || "").hostname;
    const requestHost = String(request?.headers?.get("Host") || "")
      .split(":")[0]
      .trim()
      .toLowerCase();

    if (["localhost", "127.0.0.1"].includes(hostname) || ["localhost", "127.0.0.1"].includes(requestHost)) {
      return "dev-secret";
    }
  } catch (error) {
    console.warn("Unable to inspect request host while resolving JWT secret", {
      error: String(error?.message || error || ""),
    });
  }

  throw new Error("JWT_SECRET is not configured");
}

export function readAuthTokenFromRequest(request) {
  const auth = request.headers.get("Authorization") || "";
  if (auth.startsWith("Bearer ")) {
    return auth.slice("Bearer ".length).trim();
  }

  return readCookie(request, AUTH_COOKIE_NAME);
}

export function readRefreshTokenFromRequest(request) {
  return readCookie(request, REFRESH_COOKIE_NAME);
}

export function buildAuthCookie(token, request, { maxAge = AUTH_COOKIE_MAX_AGE_SECONDS } = {}) {
  const secure = isSecureRequest(request);
  const parts = [
    `${AUTH_COOKIE_NAME}=${encodeURIComponent(String(token || ""))}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.max(0, Number(maxAge) || 0)}`,
  ];

  if (secure) {
    parts.push("Secure");
  }

  return parts.join("; ");
}

export function buildClearAuthCookie(request) {
  return buildAuthCookie("", request, { maxAge: 0 });
}

export function buildRefreshCookie(token, request, { maxAge = AUTH_COOKIE_MAX_AGE_SECONDS } = {}) {
  const secure = isSecureRequest(request);
  const parts = [
    `${REFRESH_COOKIE_NAME}=${encodeURIComponent(String(token || ""))}`,
    "Path=/api/auth",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${Math.max(0, Number(maxAge) || 0)}`,
  ];

  if (secure) {
    parts.push("Secure");
  }

  return parts.join("; ");
}

export function buildClearRefreshCookie(request) {
  return buildRefreshCookie("", request, { maxAge: 0 });
}

export function base64UrlEncode(text) {
  return base64UrlFromBytes(new TextEncoder().encode(text));
}

function readCookie(request, name) {
  const cookieHeader = String(request.headers.get("Cookie") || "");
  const targetName = String(name || "").trim();
  if (!cookieHeader || !targetName) {
    return "";
  }

  for (const part of cookieHeader.split(";")) {
    const [rawName, ...rawValueParts] = part.trim().split("=");
    if (rawName === targetName) {
      return decodeURIComponent(rawValueParts.join("=") || "");
    }
  }

  return "";
}

function isSecureRequest(request) {
  try {
    const url = new URL(request?.url || "");
    if (url.protocol === "https:") return true;
    const forwardedProto = String(request?.headers?.get("x-forwarded-proto") || "").toLowerCase();
    return forwardedProto === "https";
  } catch {
    return true;
  }
}

async function derivePbkdf2Hex(password, saltValue, iterations) {
  const cryptoProvider = getCryptoProvider();
  const key = await cryptoProvider.subtle.importKey(
    "raw",
    new TextEncoder().encode(String(password || "")),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await cryptoProvider.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      iterations,
      salt: new TextEncoder().encode(String(saltValue || "")),
    },
    key,
    256
  );
  return toHex(bits);
}

async function hashLegacyPassword(password, salt) {
  const msg = new TextEncoder().encode(`${salt}:${password}`);
  const hash = await getCryptoProvider().subtle.digest("SHA-256", msg);
  return toHex(hash);
}

function randomHex(byteLength = 16) {
  const bytes = new Uint8Array(Math.max(8, Number(byteLength) || 16));
  getCryptoProvider().getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function toHex(buffer) {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function hmacSign(text, secret) {
  const cryptoProvider = getCryptoProvider();
  const key = await cryptoProvider.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await cryptoProvider.subtle.sign("HMAC", key, new TextEncoder().encode(text));
  return base64UrlFromBytes(new Uint8Array(sig));
}

function getCryptoProvider() {
  if (globalThis.crypto?.subtle && typeof globalThis.crypto.getRandomValues === "function") {
    return globalThis.crypto;
  }

  if (webcrypto?.subtle && typeof webcrypto.getRandomValues === "function") {
    return webcrypto;
  }

  throw new Error("Web Crypto API is not available");
}

function base64UrlDecode(value) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "===".slice((base64.length + 3) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function base64UrlFromBytes(bytes) {
  let binary = "";
  bytes.forEach((b) => {
    binary += String.fromCharCode(b);
  });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
