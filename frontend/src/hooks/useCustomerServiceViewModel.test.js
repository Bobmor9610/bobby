import { createCustomerServiceReferences } from "./useCustomerServiceViewModel";

describe("customer service references", () => {
  it("uses the local date and zero-padded local time", () => {
    const reference = createCustomerServiceReferences(new Date(2026, 6, 23, 0, 10, 54));

    expect(reference.soId).toMatch(/^CS-260723-001054-[A-Z0-9]{3}$/);
    expect(reference.woId).toMatch(/^WO-260723-001054-[A-Z0-9]{3}$/);
  });
});
