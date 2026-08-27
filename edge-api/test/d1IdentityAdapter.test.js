import assert from "node:assert/strict";
import test from "node:test";
import { createD1DatabaseAdapter } from "../src/services/d1.js";

test("D1 identity adapter owns legacy user, workspace-role, and technician reads", async () => {
  const statements = [];
  const db = {
    prepare(sql) {
      const statement = {
        sql,
        bindings: [],
        bind(...bindings) {
          statement.bindings = bindings;
          return statement;
        },
        async first() {
          statements.push({ sql, bindings: statement.bindings, method: "first" });
          if (/FROM users WHERE email/.test(sql)) {
            return { id: 7, email: "legacy@example.com", role: "technician" };
          }
          if (/FROM technicians WHERE user_id/.test(sql)) {
            return { id: 11, user_id: 7, team_role: "member" };
          }
          return null;
        },
        async all() {
          statements.push({ sql, bindings: statement.bindings, method: "all" });
          return { results: [{ role: "technician" }, { role: "team_manager" }] };
        },
      };
      return statement;
    },
  };
  const adapter = createD1DatabaseAdapter({ DB: db });

  const user = await adapter.identity.getLegacyUserByEmail("legacy@example.com");
  const roles = await adapter.identity.listWorkspaceRoles(7);
  const technician = await adapter.identity.getTechnicianByUserId(7);

  assert.equal(user.id, 7);
  assert.deepEqual(roles.results.map((row) => row.role), ["technician", "team_manager"]);
  assert.equal(technician.id, 11);
  assert.match(statements[0].sql, /session_version/);
  assert.doesNotMatch(statements[0].sql, /auth_user_id/);
  assert.deepEqual(statements.map(({ bindings }) => bindings), [
    ["legacy@example.com"],
    [7],
    [7],
  ]);
});

test("D1 managed identity update batches profile, session revocation, and role replacement", async () => {
  const batches = [];
  const db = {
    prepare(sql) {
      const statement = {
        sql,
        bindings: [],
        bind(...bindings) {
          statement.bindings = bindings;
          return statement;
        },
        async first() {
          return { id: 7, session_version: 4 };
        },
      };
      return statement;
    },
    async batch(statements) {
      batches.push(statements.map(({ sql, bindings }) => ({ sql, bindings })));
      return [];
    },
  };
  const adapter = createD1DatabaseAdapter({ DB: db });

  const updated = await adapter.identity.updateManagedProfile({
    id: 7,
    name: "Managed User",
    passwordHash: "managed-hash",
    role: "technician",
    status: "active",
    workspaceRoles: ["technician", "operations_manager"],
  });

  assert.equal(updated.session_version, 4);
  assert.equal(batches.length, 1);
  assert.equal(batches[0].length, 4);
  assert.match(batches[0][0].sql, /session_version = COALESCE\(session_version, 1\) \+ 1/);
  assert.deepEqual(batches[0][0].bindings, ["Managed User", "managed-hash", "technician", "active", 7]);
  assert.match(batches[0][1].sql, /DELETE FROM user_workspace_roles/);
  assert.deepEqual(batches[0].slice(2).map(({ bindings }) => bindings), [
    [7, "technician"],
    [7, "operations_manager"],
  ]);
});

test("D1 technician lifecycle batches each multi-table mutation", async () => {
  const batches = [];
  const db = {
    prepare(sql) {
      const statement = {
        sql,
        bindings: [],
        bind(...bindings) {
          statement.bindings = bindings;
          return statement;
        },
        async first() {
          if (/SELECT id.*FROM users/s.test(sql)) return { id: 7, session_version: 5 };
          if (/SELECT id FROM technicians/.test(sql)) return { id: 11 };
          return null;
        },
      };
      return statement;
    },
    async batch(statements) {
      batches.push(statements.map(({ sql, bindings }) => ({ sql, bindings })));
      return [];
    },
  };
  const adapter = createD1DatabaseAdapter({ DB: db });
  const input = {
    name: "Managed Technician",
    email: "tech@example.com",
    passwordHash: "managed-hash",
    role: "technician",
    userStatus: "active",
    authUserId: "auth-7",
    workspaceRoles: ["technician"],
    phone: "0500000000",
    zone: "riyadh",
    coverageKeys: ["riyadh"],
    technicianStatus: "available",
    notes: "",
    excelTechnicianCode: "QAZ-A",
    teamRole: "manager",
  };

  const created = await adapter.identity.createManagedTechnicianAccount(input);
  const updated = await adapter.identity.updateManagedTechnicianAccount({
    ...input,
    userId: 7,
    technicianId: 11,
    passwordHash: "",
  });

  assert.deepEqual(created, { user_id: 7, technician_id: 11 });
  assert.equal(updated.session_version, 5);
  assert.equal(batches.length, 2);
  assert.equal(batches[0].length, 3);
  assert.match(batches[0][0].sql, /INSERT INTO users/);
  assert.match(batches[0][1].sql, /INSERT INTO user_workspace_roles/);
  assert.match(batches[0][2].sql, /INSERT INTO technicians/);
  assert.match(batches[1][0].sql, /session_version = COALESCE\(session_version, 1\) \+ 1/);
  assert.match(batches[1].at(-1).sql, /ON CONFLICT\(user_id\) DO UPDATE/);
});

test("D1 order conversation appends the message and audit entry in one batch", async () => {
  const batches = [];
  const db = {
    prepare(sql) {
      const statement = {
        sql,
        bindings: [],
        bind(...bindings) {
          statement.bindings = bindings;
          return statement;
        },
        async first() {
          return { id: 22, order_id: 12, body: "New note" };
        },
      };
      return statement;
    },
    async batch(statements) {
      batches.push(statements.map(({ sql, bindings }) => ({ sql, bindings })));
      return [{ meta: { last_row_id: 22 } }, { meta: { changes: 1 } }];
    },
  };
  const adapter = createD1DatabaseAdapter({ DB: db });
  const inserted = await adapter.serviceOrders.appendInternalMessage({
    orderId: 12,
    body: "New note",
    actorUserId: 7,
    actorName: "Regional Manager",
    actorRole: "technician",
    auditEntry: { type: "internal_order_message" },
  });

  assert.equal(inserted.id, 22);
  assert.equal(batches.length, 1);
  assert.equal(batches[0].length, 2);
  assert.match(batches[0][0].sql, /INSERT INTO order_messages/);
  assert.match(batches[0][1].sql, /UPDATE service_orders[\s\S]*json_insert/);
  assert.deepEqual(batches[0][0].bindings.slice(0, 2), [12, "New note"]);
  assert.equal(batches[0][1].bindings.at(-1), 12);
});
