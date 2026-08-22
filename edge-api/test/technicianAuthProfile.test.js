import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildTechnicianAuthFields,
  readMappedTechnicianAuthProfile,
} from "../src/services/technicianAuthProfile.js";

function mapTechnician(row) {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    email: row.email || "",
    region: row.zone,
    zone: row.zone,
    teamRole: String(row.team_role || "manager"),
    managerTechnicianId: row.manager_technician_id
      ? String(row.manager_technician_id)
      : null,
  };
}

describe("technician auth profile", () => {
  it("returns the linked top-level manager with mapped camel-case navigation fields", async () => {
    const reads = [];
    const technician = await readMappedTechnicianAuthProfile({
      env: { name: "staging" },
      userId: 42,
      role: "technician",
      email: "manager@example.test",
      readTechnicianForUser: async (env, userId) => {
        reads.push({ env, userId });
        return {
          id: 8,
          user_id: 42,
          zone: "riyadh",
          team_role: "manager",
          manager_technician_id: null,
        };
      },
      mapTechnician,
    });

    assert.deepEqual(reads, [{ env: { name: "staging" }, userId: 42 }]);
    assert.equal(technician.teamRole, "manager");
    assert.equal(technician.managerTechnicianId, null);
    assert.equal(technician.email, "manager@example.test");
    assert.deepEqual(buildTechnicianAuthFields(technician), {
      technicianId: "8",
      region: "riyadh",
      zone: "riyadh",
      technicianName: null,
      technician,
    });
  });

  it("returns an ordinary linked member without expanding manager access", async () => {
    const technician = await readMappedTechnicianAuthProfile({
      env: {},
      userId: "43",
      role: "technician",
      readTechnicianForUser: async () => ({
        id: 9,
        user_id: 43,
        zone: "jeddah",
        team_role: "member",
        manager_technician_id: 8,
      }),
      mapTechnician,
    });

    assert.equal(technician.teamRole, "member");
    assert.equal(technician.managerTechnicianId, "8");
  });

  it("keeps an unlinked technician profile null", async () => {
    const technician = await readMappedTechnicianAuthProfile({
      env: {},
      userId: "44",
      role: "technician",
      readTechnicianForUser: async () => null,
      mapTechnician,
    });

    assert.equal(technician, null);
    assert.deepEqual(buildTechnicianAuthFields(technician), {
      technicianId: null,
      region: null,
      zone: null,
      technicianName: null,
      technician: null,
    });
  });

  it("does not query technician storage for a non-technician workspace", async () => {
    let readCount = 0;
    const technician = await readMappedTechnicianAuthProfile({
      env: {},
      userId: "45",
      role: "operations_manager",
      readTechnicianForUser: async () => {
        readCount += 1;
        return { id: 10 };
      },
      mapTechnician,
    });

    assert.equal(technician, null);
    assert.equal(readCount, 0);
  });

  it("propagates lookup failures to the existing safe request error boundary", async () => {
    await assert.rejects(
      readMappedTechnicianAuthProfile({
        env: {},
        userId: "46",
        role: "technician",
        readTechnicianForUser: async () => {
          throw new Error("profile read unavailable");
        },
        mapTechnician,
      }),
      /profile read unavailable/
    );
  });
});
