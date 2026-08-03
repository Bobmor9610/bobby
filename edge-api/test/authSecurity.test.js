import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { describe, it } from "node:test";
import {
  getJwtSecret,
  hashPassword,
  signJwt,
  verifyJwt,
  verifyPassword,
} from "../src/services/authService.js";

async function legacyHash(password, salt) {
  const msg = new TextEncoder().encode(`${salt}:${password}`);
  const cryptoProvider = globalThis.crypto || webcrypto;
  const hash = await cryptoProvider.subtle.digest("SHA-256", msg);
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

describe("auth security helpers", () => {
  it("hashes passwords with PBKDF2 and verifies only the right scope/password pair", async () => {
    const hash = await hashPassword("correct-password", "user@example.com");

    assert.match(hash, /^pbkdf2\$100000\$[a-f0-9]{32}\$[a-f0-9]{64}$/);
    assert.equal(await verifyPassword("correct-password", "user@example.com", hash), true);
    assert.equal(await verifyPassword("wrong-password", "user@example.com", hash), false);
    assert.equal(await verifyPassword("correct-password", "other@example.com", hash), false);
  });

  it("keeps legacy SHA-256 password hashes readable during migration", async () => {
    const storedHash = await legacyHash("legacy-password", "legacy@example.com");

    assert.equal(await verifyPassword("legacy-password", "legacy@example.com", storedHash), true);
    assert.equal(await verifyPassword("legacy-password", "other@example.com", storedHash), false);
  });

  it("signs and verifies JWTs and rejects tampered tokens", async () => {
    const token = await signJwt({ sub: 42, email: "admin@example.com", role: "admin" }, "test-secret");
    const payload = await verifyJwt(token, "test-secret");

    assert.equal(payload.sub, 42);
    assert.equal(payload.role, "admin");
    assert.equal(await verifyJwt(`${token.slice(0, -1)}x`, "test-secret"), null);
    assert.equal(await verifyJwt(token, "other-secret"), null);
  });

  it("requires JWT_SECRET outside local development", () => {
    const localRequest = new Request("http://localhost/api/health", { headers: { Host: "localhost" } });
    const productionRequest = new Request("https://api.kumeelalnahab.com/api/health");

    assert.equal(getJwtSecret({}, localRequest), "dev-secret");
    assert.equal(getJwtSecret({ JWT_SECRET: "configured" }, productionRequest), "configured");
    assert.throws(() => getJwtSecret({}, productionRequest), /JWT_SECRET is not configured/);
  });
});
