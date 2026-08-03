import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

loadEnvFile(path.resolve("edge-api/.env"));
loadEnvFile(path.resolve(".env"));

const secret = String(process.env.JWT_SECRET || "").trim() || "dev-secret";
const now = Math.floor(Date.now() / 1000);
const payload = {
  sub: String(process.env.DRY_RUN_USER_ID || "1"),
  email: String(process.env.DRY_RUN_USER_EMAIL || "dry-run@example.local"),
  name: String(process.env.DRY_RUN_USER_NAME || "Dry Run"),
  role: String(process.env.DRY_RUN_WORKSPACE_ROLE || "operations_manager"),
  roles: [String(process.env.DRY_RUN_WORKSPACE_ROLE || "operations_manager")],
  status: "active",
  iat: now,
  exp: now + 60 * 60,
};

const header = { alg: "HS256", typ: "JWT" };
const input = `${base64Url(JSON.stringify(header))}.${base64Url(JSON.stringify(payload))}`;
const signature = crypto.createHmac("sha256", secret).update(input).digest("base64url");

process.stdout.write(`${input}.${signature}`);

function base64Url(value) {
  return Buffer.from(value).toString("base64url");
}

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) {
    return;
  }
  for (const line of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) {
      continue;
    }
    const index = trimmed.indexOf("=");
    const key = trimmed.slice(0, index).trim();
    const rawValue = trimmed.slice(index + 1).trim();
    if (key && process.env[key] === undefined) {
      process.env[key] = rawValue.replace(/^['"]|['"]$/g, "");
    }
  }
}
