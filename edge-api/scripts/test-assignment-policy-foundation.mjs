import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
// Exact local container, isolated disposable DB. Never accepts a URL or remote ref.
const container = "supabase_db_rentit";
const database = `assignment_policy_test_${randomBytes(6).toString("hex")}`;
const run = (args, input) => execFileSync("docker", ["exec", "-i", container, ...args], { input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
try {
  run(["createdb", "-U", "postgres", database]);
  const bootstrap = `
    create table public.users(id bigint primary key, role text, status text);
    create table public.technicians(id bigint primary key, user_id bigint references public.users(id), team_role text, manager_technician_id bigint);
    create table public.operational_cities(code text primary key, is_active boolean);
    create table public.service_orders(id bigint primary key, technician_id bigint, scheduled_date date, preferred_date date, city_code text, district text, ac_count integer, status text);
    grant select on public.users, public.technicians, public.operational_cities, public.service_orders to service_role;
  `;
  const migration = readFileSync(new URL("../../supabase/migrations/20261031002951_assignment_policy_foundation.sql", import.meta.url), "utf8");
  const tests = readFileSync(new URL("../../supabase/tests/assignment_policy_foundation.sql", import.meta.url), "utf8");
  run(["psql", "-X", "-U", "postgres", "-d", database, "-v", "ON_ERROR_STOP=1"], bootstrap + tests.slice(0, tests.indexOf("set role service_role;")) + migration + tests.slice(tests.indexOf("set role service_role;")));
  console.log("Assignment policy SQL foundation: PASS (isolated synthetic database, cleaned up).");
} catch (error) {
  console.error(String(error.stderr || error.message));
  process.exitCode = 1;
} finally {
  run(["dropdb", "-U", "postgres", "--if-exists", database]);
}
