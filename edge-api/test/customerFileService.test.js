import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCustomerFile,
  buildCustomerOrderSearch,
  customerPhoneCandidates,
} from "../src/services/customerFileService.js";

test("keeps a numeric SO ID in reference search instead of treating it as a phone", () => {
  const search = buildCustomerOrderSearch("65915767731");

  assert.match(search.or, /request_number\.ilike\.\*65915767731\*/);
  assert.match(search.or, /external_order_id\.ilike\.\*65915767731\*/);
  assert.deepEqual(search.phoneCandidates, []);
});

test("searches Saudi mobiles across normalized and legacy stored formats", () => {
  assert.deepEqual(customerPhoneCandidates("+966 50 123 4567"), [
    "0501234567",
    "501234567",
    "966501234567",
    "+966501234567",
  ]);

  const search = buildCustomerOrderSearch("0501234567");
  assert.match(search.or, /phone\.eq\.0501234567/);
  assert.match(search.or, /phone\.eq\.966501234567/);
  assert.match(search.or, /whatsapp_phone\.eq\.\+966501234567/);
});

test("rebuilds an order-reference search from one resolved customer phone", async () => {
  const phoneCalls = [];
  const result = await buildCustomerFile({
    query: "SO-100",
    findOrdersByQuery: async () => [
      { id: 2, requestNumber: "SO-100-copy", customerName: "Different customer", phone: "0500000002", updatedAt: "2026-09-01T12:00:00Z" },
      { id: 1, requestNumber: "SO-100", customerName: "First customer", phone: "966500000001", updatedAt: "2026-09-01T10:00:00Z" },
    ],
    findOrdersByPhone: async (phone) => {
      phoneCalls.push(phone);
      return [
        { id: 1, requestNumber: "SO-100", customerName: "First customer", phone: "0500000001" },
        { id: 3, requestNumber: "CS-101", customerName: "First customer", phone: "0500000001" },
      ];
    },
    findComplaintsByPhone: async () => [{ id: "CMP-1", complaintStatus: "open", complaintStage: "customer_service" }],
  });

  assert.deepEqual(phoneCalls, ["0500000001"]);
  assert.deepEqual(result.orders.map((order) => order.id), [1, 3]);
  assert.equal(result.profile.customerName, "First customer");
  assert.equal(result.openComplaints, 1);
});

test("returns an empty bounded context when no customer matches", async () => {
  const result = await buildCustomerFile({
    query: "unknown",
    findOrdersByQuery: async () => [],
    findOrdersByPhone: async () => { throw new Error("must not run"); },
    findComplaintsByPhone: async () => { throw new Error("must not run"); },
  });

  assert.equal(result.exists, false);
  assert.deepEqual(result.orders, []);
  assert.deepEqual(result.complaints, []);
});
