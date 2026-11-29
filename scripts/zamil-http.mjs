import { setTimeout as delay } from "node:timers/promises";

// Bound both headers and response-body consumption; never repeat mutations.
export async function fetchZamilJson(url, options = {}, { fetchImpl = fetch, timeoutMs = 30000 } = {}) {
  const attempts = (options.method || 'GET').toUpperCase() === 'GET' ? 2 : 1;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    options.signal?.throwIfAborted();
    const controller = new AbortController();
    const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
    let timer;
    let onAbort;
    try {
      return await Promise.race([
        (async () => {
          const response = await fetchImpl(url, { ...options, signal });
          const body = await response.json();
          signal.throwIfAborted();
          if (!response.ok) {
            const error = new Error(`Zamil HTTP ${response.status}`);
            error.retryable = response.status === 429 || response.status >= 500;
            error.status = response.status;
            throw error;
          }
          return { response, body };
        })(),
        new Promise((_, reject) => {
          onAbort = () => reject(options.signal.reason);
          options.signal?.addEventListener("abort", onAbort, { once: true });
          if (options.signal?.aborted) onAbort();
          timer = setTimeout(() => {
            controller.abort();
            const error = new Error('Zamil request timed out');
            error.retryable = true;
            reject(error);
          }, timeoutMs);
        }),
      ]);
    } catch (error) {
      options.signal?.throwIfAborted();
      if (attempt + 1 >= attempts || !(error.retryable || error instanceof TypeError)) {
        const failure = new Error(error.retryable ? error.message : 'Zamil request failed');
        // The status alone (never the body) lets a caller drop a rejected login and sign in again.
        if (Number.isInteger(error.status)) failure.status = error.status;
        throw failure;
      }
      try {
        await delay(1000, undefined, { signal: options.signal });
      } catch (error) {
        options.signal?.throwIfAborted();
        throw error;
      }
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
    }
  }
}

// A cached Zamil login can be ended by Zamil before its local expiry. Without this every request
// failed with 401/403 until the 45-minute cache ran out, and no orders synced in that time.
export async function requestWithFreshLogin(perform, dropLogin) {
  try {
    return await perform();
  } catch (error) {
    // Zamil answers a revoked session with 401 or 403; a refused request was not executed.
    if ((error?.status !== 401 && error?.status !== 403) || !dropLogin()) throw error;
    return perform();
  }
}
