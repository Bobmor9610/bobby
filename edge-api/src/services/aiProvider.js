// One small interface in front of the text model, so the tutor does not depend on a vendor:
//   generate({ system, question, maxTokens, timeoutMs }) -> { text, usage }
// Providers: Workers AI through the AI binding (no key), or Gemini through its REST API with
// the GEMINI_API_KEY Worker secret. The choice comes from assistant_settings, not from code.
//
// Errors are AiProviderError with a short reason and never contain the prompt or the answer.

export const AI_PROVIDERS = Object.freeze(["workers_ai", "gemini"]);
const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/models";
const MODEL_NAME = /^[@A-Za-z0-9][A-Za-z0-9@/._:-]{0,199}$/;

export class AiProviderError extends Error {
  constructor(reason, detail = "") {
    super(`AI_PROVIDER_${reason}`);
    this.reason = reason;
    this.detail = String(detail || "").slice(0, 200);
  }
}

function withTimeout(promise, timeoutMs) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = globalThis.setTimeout(() => reject(new AiProviderError("TIMEOUT")), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => globalThis.clearTimeout(timer));
}

function cleanText(value) {
  return typeof value === "string" ? value.trim() : "";
}

// Workers AI returns the chat shape for current models and { response } for older ones.
export function readWorkersAiText(result) {
  return cleanText(result?.choices?.[0]?.message?.content) || cleanText(result?.response);
}

export function readGeminiText(body) {
  const parts = body?.candidates?.[0]?.content?.parts;
  return Array.isArray(parts) ? cleanText(parts.map((part) => (typeof part?.text === "string" ? part.text : "")).join("")) : "";
}

// Workers AI and Gemini error bodies carry numeric codes; keep only the code for the log.
function workersAiReason(error) {
  const code = String(error?.message || "").match(/\b(\d{4})\b/)?.[1] || "";
  if (code === "3036" || code === "3040" || /\b429\b/.test(String(error?.message))) return { reason: "CAPACITY", detail: code };
  return { reason: "UPSTREAM", detail: code };
}

export function createAiProvider({ env, provider, model, fetchImpl = fetch }) {
  if (!AI_PROVIDERS.includes(provider)) throw new AiProviderError("CONFIG", "unknown provider");
  if (!MODEL_NAME.test(String(model || ""))) throw new AiProviderError("CONFIG", "invalid model name");

  if (provider === "workers_ai") {
    return {
      provider, model,
      async generate({ system, question, maxTokens, timeoutMs }) {
        if (!env?.AI || typeof env.AI.run !== "function") throw new AiProviderError("CONFIG", "AI binding missing");
        let result;
        try {
          result = await withTimeout(env.AI.run(model, {
            messages: [{ role: "system", content: system }, { role: "user", content: question }],
            max_completion_tokens: maxTokens,
            // Thinking made answers slow (over 30 s) in the 2026-11-29 sample, with no gain for a tutor.
            chat_template_kwargs: { enable_thinking: false },
          }), timeoutMs);
        } catch (error) {
          if (error instanceof AiProviderError) throw error;
          const { reason, detail } = workersAiReason(error);
          throw new AiProviderError(reason, detail);
        }
        const text = readWorkersAiText(result);
        if (!text) throw new AiProviderError("EMPTY");
        return { text, usage: result?.usage || null };
      },
    };
  }

  return {
    provider, model,
    async generate({ system, question, maxTokens, timeoutMs }) {
      const key = String(env?.GEMINI_API_KEY || "").trim();
      if (!key) throw new AiProviderError("CONFIG", "GEMINI_API_KEY missing");
      let response;
      try {
        response = await fetchImpl(`${GEMINI_BASE_URL}/${encodeURIComponent(model)}:generateContent`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-goog-api-key": key },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: [{ role: "user", parts: [{ text: question }] }],
            generationConfig: { maxOutputTokens: maxTokens },
          }),
          signal: globalThis.AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        throw new AiProviderError(error?.name === "TimeoutError" ? "TIMEOUT" : "UPSTREAM", error?.name || "");
      }
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        throw new AiProviderError(response.status === 429 ? "CAPACITY" : "UPSTREAM", `HTTP ${response.status}`);
      }
      const text = readGeminiText(body);
      if (!text) throw new AiProviderError("EMPTY");
      return { text, usage: body?.usageMetadata || null };
    },
  };
}
