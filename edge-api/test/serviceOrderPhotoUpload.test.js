import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createServiceOrdersService } from "../src/services/ordersService.js";

function createHarness({ user = { role: "admin", sub: "7" }, storageUpload } = {}) {
  const createdPhotos = [];
  const order = { id: 12, technician_user_id: 42 };
  let orderReads = 0;
  const service = createServiceOrdersService({
    requireRoles: async () => user,
    readJson: async (request) => request.json(),
    json: (data, status) => ({ data, status }),
    readInternalAreaClusters: async () => [],
    uploadServicePhoto: storageUpload,
    getDatabase: () => ({
      operations: {
        listServiceOrderPhotoRows: async () => ({ results: [] }),
      },
      serviceOrders: {
        getById: async () => {
          orderReads += 1;
          return orderReads === 1 ? order : null;
        },
        createPhoto: async (photo) => createdPhotos.push(photo),
      },
    }),
  });
  return { service, createdPhotos };
}

describe("service-order proof photo upload", () => {
  it("rejects legacy JSON data URLs instead of persisting image bytes in PostgreSQL", async () => {
    const { service, createdPhotos } = createHarness();
    const request = new Request("https://api.example.test/api/operations/orders/12/photos", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "proof.jpg", url: "data:image/jpeg;base64,/9j/AA==" }),
    });

    const response = await service.uploadServiceOrderPhoto(request, "12", {});

    assert.equal(response.status, 415);
    assert.equal(response.data.message, "multipart/form-data is required");
    assert.deepEqual(createdPhotos, []);
  });

  it("uploads multipart image bytes before storing the canonical storage URL", async () => {
    const storageCalls = [];
    const { service, createdPhotos } = createHarness({
      storageUpload: async (_env, bytes, fileName, mimeType) => {
        storageCalls.push({ bytes: [...bytes], fileName, mimeType });
        return { url: "service-photos/order-12-proof.jpg" };
      },
    });
    const form = new FormData();
    form.append("photo", new File([new Uint8Array([0xff, 0xd8, 0xff])], "proof.jpg", { type: "image/jpeg" }));
    const request = new Request("https://api.example.test/api/operations/orders/12/photos", {
      method: "POST",
      body: form,
    });

    const response = await service.uploadServiceOrderPhoto(request, "12", {});

    assert.equal(response.status, 201);
    assert.equal(storageCalls.length, 1);
    assert.deepEqual(storageCalls[0].bytes, [0xff, 0xd8, 0xff]);
    assert.equal(storageCalls[0].mimeType, "image/jpeg");
    assert.match(storageCalls[0].fileName, /^order-12-proof-/);
    assert.deepEqual(createdPhotos, [{
      orderId: 12,
      imageName: "proof.jpg",
      imageUrl: "service-photos/order-12-proof.jpg",
      uploadedByUserId: 7,
    }]);
  });

  it("does not create photo metadata when object storage fails", async () => {
    const { service, createdPhotos } = createHarness({
      storageUpload: async () => {
        throw new Error("storage unavailable");
      },
    });
    const form = new FormData();
    form.append("photo", new File([new Uint8Array([0xff, 0xd8, 0xff])], "proof.jpg", { type: "image/jpeg" }));

    const response = await service.uploadServiceOrderPhoto(
      new Request("https://api.example.test/api/operations/orders/12/photos", { method: "POST", body: form }),
      "12",
      {},
    );

    assert.equal(response.status, 503);
    assert.equal(response.data.message, "Photo storage is unavailable");
    assert.deepEqual(createdPhotos, []);
  });

  it("rejects active image formats such as SVG before object storage", async () => {
    let storageCalled = false;
    const { service, createdPhotos } = createHarness({
      storageUpload: async () => {
        storageCalled = true;
        return { url: "service-photos/unsafe.svg" };
      },
    });
    const form = new FormData();
    form.append("photo", new File(["<svg><script>alert(1)</script></svg>"], "proof.svg", { type: "image/svg+xml" }));

    const response = await service.uploadServiceOrderPhoto(
      new Request("https://api.example.test/api/operations/orders/12/photos", { method: "POST", body: form }),
      "12",
      {},
    );

    assert.equal(response.status, 415);
    assert.equal(response.data.message, "Only JPEG, PNG, or WebP images are allowed");
    assert.equal(storageCalled, false);
    assert.deepEqual(createdPhotos, []);
  });

  it("rejects files whose bytes do not match the declared safe image type", async () => {
    let storageCalled = false;
    const { service, createdPhotos } = createHarness({
      storageUpload: async () => {
        storageCalled = true;
        return { url: "service-photos/spoofed.jpg" };
      },
    });
    const form = new FormData();
    form.append("photo", new File(["<svg><script>alert(1)</script></svg>"], "proof.jpg", { type: "image/jpeg" }));

    const response = await service.uploadServiceOrderPhoto(
      new Request("https://api.example.test/api/operations/orders/12/photos", { method: "POST", body: form }),
      "12",
      {},
    );

    assert.equal(response.status, 415);
    assert.equal(response.data.message, "Photo content does not match its image type");
    assert.equal(storageCalled, false);
    assert.deepEqual(createdPhotos, []);
  });
});
