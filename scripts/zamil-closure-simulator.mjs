import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createZamilClosureSimulator } from "../workers/zamil-simulator-staging/src/simulator.js";

// Local-only runner for the Staging simulator core. It binds loopback and keeps
// state in memory; the deployed copy is reachable only through a service binding.
const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  if (process.env.ZAMIL_SIMULATOR_ENABLED !== "true") throw new Error("ZAMIL_SIMULATOR_ENABLED=true is required.");
  const simulator = createZamilClosureSimulator({
    today: () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date()),
  });
  const port = Number(process.env.ZAMIL_SIMULATOR_PORT || 4318);
  http.createServer(async (incoming, outgoing) => {
    const chunks = [];
    for await (const chunk of incoming) chunks.push(chunk);
    try {
      const response = await simulator.handle(new Request(`http://127.0.0.1:${port}${incoming.url}`, {
        method: incoming.method,
        headers: incoming.headers,
        body: chunks.length ? Buffer.concat(chunks) : undefined,
      }));
      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      outgoing.end(await response.text());
    } catch {
      outgoing.destroy();
    }
  }).listen(port, "127.0.0.1", () => console.log(JSON.stringify({ simulator: "zamil-closure", port })));
}
