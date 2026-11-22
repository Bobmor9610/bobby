// Pre-flight for `wrangler dev`: refuses to start when edge-api/.dev.vars (or the
// process environment) points the local Worker at the Production Supabase project.
// Reads only SUPABASE_URL and SUPABASE_API_MODE; never prints credential values.
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { classifySupabaseTarget } from "../src/db/supabaseTargetGuard.js";

const projectDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function readDevVarsTarget(file) {
  const values = {};
  if (!fs.existsSync(file)) return values;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*(SUPABASE_URL|SUPABASE_API_MODE)\s*=\s*"?([^"\r\n]*)"?\s*$/);
    if (match) values[match[1]] = match[2].trim();
  }
  return values;
}

export function devTargetProblem({ SUPABASE_URL = "" } = {}) {
  const target = classifySupabaseTarget(SUPABASE_URL);
  if (target === "production") {
    return "SUPABASE_URL points at the Production Supabase project. Local development must use the local stack (http://127.0.0.1:54321) or Staging.";
  }
  return "";
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const fromFile = readDevVarsTarget(path.join(projectDir, ".dev.vars"));
  const effective = { SUPABASE_URL: process.env.SUPABASE_URL || fromFile.SUPABASE_URL || "" };
  const problem = devTargetProblem(effective);
  if (problem) {
    console.error(`Refusing to start local development: ${problem}`);
    process.exit(1);
  }
  console.log(`Local development Supabase target: ${classifySupabaseTarget(effective.SUPABASE_URL)}`);
}
