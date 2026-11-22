import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { compareRestoreManifests, compareStorageManifests, mapOwners, tableContentSql } from "../scripts/restore-verification.mjs";

const base = () => ({
  tables: { users: "2 abc", orders: "5 def" },
  sequences: "users_id_seq:2",
  definitions: ["function|f()|body=1|secdef=true|config=search_path=|volatile=v|OWNER:postgres", "policy|t|p|PERMISSIVE|SELECT|authenticated|using=(owner_id = 1)|check="],
  privileges: ["fn|f()|service_role|EXECUTE|grantable=false", "schema|public|anon|USAGE|grantable=false"],
});

describe("restore verification", () => {
  it("accepts an identical restore", () => assert.equal(compareRestoreManifests(base(), base()).equal, true));

  it("reports row content changes even when counts match", () => {
    const restored = base(); restored.tables.orders = "5 zzz";
    assert.deepEqual(compareRestoreManifests(base(), restored).differences, [{ kind: "table-content", object: "orders" }]);
  });

  it("reports policy predicate, grant option and schema grant changes", () => {
    const restored = base();
    restored.definitions[1] = restored.definitions[1].replace("owner_id = 1", "owner_id = 2");
    restored.privileges = ["fn|f()|service_role|EXECUTE|grantable=true"];
    const kinds = compareRestoreManifests(base(), restored).differences.map((d) => d.kind);
    assert.ok(kinds.includes("definition"));
    assert.equal(kinds.filter((kind) => kind === "privilege").length, 3);
  });

  it("requires an explicit owner mapping and never ignores an unmapped owner", () => {
    const restored = base(); restored.definitions = mapOwners(restored.definitions, { postgres: "supabase_admin" });
    assert.equal(compareRestoreManifests(base(), restored).equal, false);
    assert.equal(compareRestoreManifests(base(), restored, { ownerMapping: { postgres: "supabase_admin" } }).equal, true);
  });

  it("detects a security-mode change on a sensitive function", () => {
    const restored = base(); restored.definitions[0] = restored.definitions[0].replace("secdef=true", "secdef=false");
    assert.equal(compareRestoreManifests(base(), restored).equal, false);
  });

  it("refuses unsafe table names", () => assert.throws(() => tableContentSql('x"; drop table y; --')));

  it("compares storage bytes, type, presence and database references", () => {
    const source = { objects: { a: { size: 3, sha256: "s1", contentType: "image/jpeg" } }, references: ["project-evidence|a|project=1|visibility=client|sha256=s1"] };
    assert.equal(compareStorageManifests(source, structuredClone(source)).equal, true);
    const changed = structuredClone(source); changed.objects.a.sha256 = "s2";
    assert.equal(compareStorageManifests(source, changed).differences[0].change, "sha256");
    const missing = structuredClone(source); delete missing.objects.a;
    assert.deepEqual(compareStorageManifests(source, missing).differences.map((d) => d.change), ["missing", "dangling"]);
    const scope = structuredClone(source); scope.references = ["project-evidence|a|project=1|visibility=internal|sha256=s1"];
    assert.equal(compareStorageManifests(source, scope).differences[0].kind, "reference");
  });
});

describe("post-restore public schema step mirrors the backup point", () => {
  it("restores the source owner and revokes PUBLIC usage the source did not grant", async () => {
    const { buildPostRestoreSchemaSql } = await import("../scripts/restore-verification.mjs");
    const sql = buildPostRestoreSchemaSql({
      definitions: ["schema|public|OWNER:postgres", "table|public.users|OWNER:postgres"],
      privileges: ["schema|public|anon|USAGE|grantable=false"],
    });
    assert.equal(sql, "alter schema public owner to postgres; revoke usage on schema public from public;");
  });

  it("keeps PUBLIC usage when the source granted it", async () => {
    const { buildPostRestoreSchemaSql } = await import("../scripts/restore-verification.mjs");
    const sql = buildPostRestoreSchemaSql({
      definitions: ["schema|public|OWNER:pg_database_owner"],
      privileges: ["schema|public|PUBLIC|USAGE|grantable=false"],
    });
    assert.equal(sql, "alter schema public owner to pg_database_owner; grant usage on schema public to public;");
  });

  it("refuses an unsafe owner name or a missing owner line", async () => {
    const { buildPostRestoreSchemaSql } = await import("../scripts/restore-verification.mjs");
    assert.throws(() => buildPostRestoreSchemaSql({ definitions: ["schema|public|OWNER:x; drop table y"], privileges: [] }));
    assert.throws(() => buildPostRestoreSchemaSql({ definitions: [], privileges: [] }));
  });
});
