import { createD1SimulatorStore, createZamilClosureSimulator } from "./simulator.js";

const riyadhDate = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());

export default {
  fetch(request, env) {
    if (env.SIMULATOR_ENVIRONMENT !== "staging") return new Response("Not available", { status: 404 });
    return createZamilClosureSimulator({ today: riyadhDate, store: createD1SimulatorStore(env.SIMULATOR_DB) }).handle(request);
  },
};
