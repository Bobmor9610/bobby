import { DurableObject } from "cloudflare:workers";

const CATEGORY_PATTERN = /^[a-z0-9_]{1,64}$/;

export class MonitoringCounter extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS counters (
        category TEXT PRIMARY KEY,
        value INTEGER NOT NULL DEFAULT 0 CHECK (value >= 0),
        updated_at INTEGER NOT NULL
      )
    `);
  }

  async increment(category) {
    const normalizedCategory = normalizeCategory(category);
    const row = this.ctx.storage.sql.exec(
      `INSERT INTO counters (category, value, updated_at)
       VALUES (?, 1, unixepoch())
       ON CONFLICT (category) DO UPDATE SET
         value = counters.value + 1,
         updated_at = excluded.updated_at
       RETURNING value`,
      normalizedCategory
    ).one();
    return Number(row.value || 0);
  }

  async readCounts(categories = []) {
    const requested = new Set(
      (Array.isArray(categories) ? categories : [])
        .map((category) => String(category || "").trim().toLowerCase())
        .filter((category) => CATEGORY_PATTERN.test(category))
    );
    const counts = {};
    for (const category of requested) {
      counts[category] = 0;
    }
    for (const row of this.ctx.storage.sql.exec("SELECT category, value FROM counters")) {
      if (requested.has(String(row.category))) {
        counts[String(row.category)] = Number(row.value || 0);
      }
    }
    return counts;
  }
}

function normalizeCategory(category) {
  const normalized = String(category || "").trim().toLowerCase();
  if (!CATEGORY_PATTERN.test(normalized)) {
    throw new Error("Invalid monitoring counter category");
  }
  return normalized;
}
