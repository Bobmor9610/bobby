import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AiProviderError, createAiProvider, readGeminiText, readWorkersAiText } from "../src/services/aiProvider.js";

const INPUT = { system: "SYS", question: "Q", maxTokens: 400, timeoutMs: 1000 };

describe("Workers AI provider", () => {
  it("sends system and question as chat messages with thinking off, and reads both answer shapes", async () => {
    let sent;
    const env = { AI: { run: async (model, input) => { sent = { model, input }; return { choices: [{ message: { content: " answer " } }], usage: { prompt_tokens: 5 } }; } } };
    const result = await createAiProvider({ env, provider: "workers_ai", model: "@cf/google/gemma-4-26b-a4b-it" }).generate(INPUT);
    assert.equal(result.text, "answer");
    assert.equal(sent.model, "@cf/google/gemma-4-26b-a4b-it");
    assert.deepEqual(sent.input.messages, [{ role: "system", content: "SYS" }, { role: "user", content: "Q" }]);
    assert.equal(sent.input.max_completion_tokens, 400);
    assert.deepEqual(sent.input.chat_template_kwargs, { enable_thinking: false });
    assert.equal(readWorkersAiText({ response: "old shape" }), "old shape");
  });

  it("maps a missing binding, a timeout, capacity and empty answers to provider errors", async () => {
    const make = (run) => createAiProvider({ env: run ? { AI: { run } } : {}, provider: "workers_ai", model: "@cf/x/y" });
    await assert.rejects(make(null).generate(INPUT), (e) => e instanceof AiProviderError && e.reason === "CONFIG");
    await assert.rejects(make(() => new Promise(() => {})).generate({ ...INPUT, timeoutMs: 20 }), (e) => e.reason === "TIMEOUT");
    await assert.rejects(make(async () => { throw new Error("InferenceUpstreamError: error code: 3036"); }).generate(INPUT),
      (e) => e.reason === "CAPACITY" && e.detail === "3036");
    await assert.rejects(make(async () => { throw new Error("InferenceUpstreamError: error code: 1050"); }).generate(INPUT),
      (e) => e.reason === "UPSTREAM" && e.detail === "1050");
    await assert.rejects(make(async () => ({ choices: [] })).generate(INPUT), (e) => e.reason === "EMPTY");
  });
});

describe("Gemini provider", () => {
  it("calls generateContent with the key in a header, never in the URL", async () => {
    let call;
    const fetchImpl = async (url, init) => {
      call = { url, init };
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "جواب" }] } }], usageMetadata: { promptTokenCount: 9 } }));
    };
    const provider = createAiProvider({ env: { GEMINI_API_KEY: "synthetic-key" }, provider: "gemini", model: "gemini-test-001", fetchImpl });
    const result = await provider.generate(INPUT);
    assert.equal(result.text, "جواب");
    assert.equal(call.url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-test-001:generateContent");
    assert.doesNotMatch(call.url, /synthetic-key/);
    assert.equal(call.init.headers["x-goog-api-key"], "synthetic-key");
    const body = JSON.parse(call.init.body);
    assert.equal(body.systemInstruction.parts[0].text, "SYS");
    assert.equal(body.contents[0].parts[0].text, "Q");
    assert.equal(body.generationConfig.maxOutputTokens, 400);
  });

  it("refuses without a key and maps HTTP errors without the response body", async () => {
    await assert.rejects(createAiProvider({ env: {}, provider: "gemini", model: "gemini-test-001" }).generate(INPUT), (e) => e.reason === "CONFIG");
    const failing = (status) => createAiProvider({
      env: { GEMINI_API_KEY: "k" }, provider: "gemini", model: "gemini-test-001",
      fetchImpl: async () => new Response(JSON.stringify({ error: { message: "secret detail" } }), { status }),
    });
    await assert.rejects(failing(429).generate(INPUT), (e) => e.reason === "CAPACITY" && !e.detail.includes("secret"));
    await assert.rejects(failing(400).generate(INPUT), (e) => e.reason === "UPSTREAM" && e.detail === "HTTP 400");
    assert.equal(readGeminiText({ candidates: [] }), "");
  });
});

describe("provider configuration", () => {
  it("rejects unknown providers and malformed model names", () => {
    assert.throws(() => createAiProvider({ env: {}, provider: "other", model: "m" }), (e) => e.reason === "CONFIG");
    assert.throws(() => createAiProvider({ env: {}, provider: "gemini", model: "../x y" }), (e) => e.reason === "CONFIG");
  });
});
