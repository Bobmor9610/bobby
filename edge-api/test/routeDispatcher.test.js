import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { dispatchRoute } from "../src/routeDispatcher.js";

describe("route dispatcher", () => {
  it("passes context and extracted params to the matched handler", async () => {
    const response = await dispatchRoute(
      { id: "orderStatusUpdate", params: { id: "123" } },
      {
        orderStatusUpdate: ({ request, url, env, id, params, routeId }) => ({
          request,
          url,
          env,
          id,
          params,
          routeId,
        }),
      },
      {
        request: "request-ref",
        url: "url-ref",
        env: { name: "env-ref" },
      }
    );

    assert.deepEqual(response, {
      request: "request-ref",
      url: "url-ref",
      env: { name: "env-ref" },
      id: "123",
      params: { id: "123" },
      routeId: "orderStatusUpdate",
    });
  });

  it("forwards every matched param name to the handler, not just id", async () => {
    const response = await dispatchRoute(
      { id: "customerProjectSchool", params: { id: "42", siteId: "9" } },
      {
        customerProjectSchool: ({ id, siteId }) => ({ id, siteId }),
      },
      {}
    );

    assert.deepEqual(response, { id: "42", siteId: "9" });
  });

  it("falls back to notFound when no handler exists", async () => {
    const response = await dispatchRoute(
      { id: "unknownRoute", params: {} },
      {
        notFound: ({ routeId }) => `fallback:${routeId}`,
      },
      {}
    );

    assert.equal(response, "fallback:unknownRoute");
  });
});
