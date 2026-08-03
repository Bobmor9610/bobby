import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import readline from "node:readline";

const rootDir = path.resolve(new URL("../..", import.meta.url).pathname);
const defaultInput = path.join(rootDir, "dry-run/20260527-112721/d1-data.sql");
const inputPath = path.resolve(process.argv[2] || process.env.D1_DATA_SQL || defaultInput);
const outDir = path.resolve(process.argv[3] || process.env.DRY_RUN_OUT_DIR || path.dirname(inputPath));
const outputPath = path.join(outDir, "postgres-staging-import.sql");
const summaryPath = path.join(outDir, "postgres-staging-import-summary.json");

const skippedTables = new Set(["sqlite_sequence", "d1_migrations", "import_previews"]);

const jsonColumns = new Map([
  ["footer_settings", new Set(["useful_links_json", "customer_service_links_json", "social_links_json"])],
  ["home_settings", new Set(["stats_json"])],
  ["technicians", new Set(["coverage_json"])],
  ["service_orders", new Set(["audit_log_json", "service_items_json"])],
  ["service_order_archives", new Set(["audit_log_json", "service_items_json"])],
  ["import_jobs", new Set(["orders_json", "skipped_orders_json"])],
  ["import_job_chunks", new Set(["orders_json"])],
]);

const booleanColumns = new Map([
  ["service_orders", new Set(["base_included"])],
  ["service_order_archives", new Set(["base_included"])],
  ["notifications", new Set(["is_read"])],
]);

const nullableDateColumns = new Map([
  ["bookings", new Set(["start_date", "end_date", "created_at"])],
  ["products", new Set(["created_at"])],
  ["users", new Set(["created_at"])],
  ["user_workspace_roles", new Set(["created_at"])],
  ["footer_settings", new Set(["updated_at"])],
  ["home_settings", new Set(["updated_at"])],
  ["technicians", new Set(["created_at"])],
  ["internal_area_clusters", new Set(["created_at", "updated_at"])],
  [
    "service_orders",
    new Set([
      "work_started_at",
      "preferred_date",
      "scheduled_date",
      "canceled_at",
      "completed_at",
      "approved_at",
      "zamil_close_requested_at",
      "zamil_otp_submitted_at",
      "zamil_closed_at",
      "suspended_at",
      "created_at",
      "updated_at",
    ]),
  ],
  [
    "service_order_archives",
    new Set([
      "work_started_at",
      "preferred_date",
      "scheduled_date",
      "canceled_at",
      "completed_at",
      "approved_at",
      "zamil_close_requested_at",
      "zamil_otp_submitted_at",
      "zamil_closed_at",
      "suspended_at",
      "original_created_at",
      "original_updated_at",
      "archived_at",
    ]),
  ],
  ["service_order_photos", new Set(["created_at"])],
  ["notifications", new Set(["created_at"])],
  ["import_jobs", new Set(["started_at", "completed_at", "created_at", "updated_at"])],
  ["import_job_chunks", new Set(["processed_at", "created_at"])],
  ["push_subscriptions", new Set(["created_at"])],
]);

const identityTables = [
  "users",
  "products",
  "bookings",
  "technicians",
  "internal_area_clusters",
  "service_orders",
  "service_order_archives",
  "service_order_photos",
  "notifications",
  "push_subscriptions",
];

const summary = {
  inputPath,
  outputPath,
  skippedTables: Object.fromEntries([...skippedTables].map((table) => [table, 0])),
  insertedTables: {},
  jsonFallbacks: {},
  emptyDatesToNull: {},
  booleanConversions: {},
  parseErrors: [],
};

fs.mkdirSync(outDir, { recursive: true });

const reader = readline.createInterface({
  input: fs.createReadStream(inputPath, { encoding: "utf8" }),
  crlfDelay: Infinity,
});

const writer = fs.createWriteStream(outputPath, { encoding: "utf8" });
writer.write("-- Generated staging import from D1 export. Do not use for production without review.\n");
writer.write("-- import_previews rows are intentionally excluded by migration decision.\n\n");
writer.write("begin;\n");
writer.write("set constraints all deferred;\n\n");

let lineNumber = 0;
for await (const line of reader) {
  lineNumber += 1;
  if (!line.startsWith("INSERT INTO ")) {
    continue;
  }

  const parsed = parseInsertLine(line);
  if (!parsed) {
    summary.parseErrors.push({ lineNumber, reason: "unsupported_insert_shape" });
    continue;
  }

  const { table, columns, values } = parsed;
  if (skippedTables.has(table)) {
    summary.skippedTables[table] = (summary.skippedTables[table] || 0) + 1;
    continue;
  }

  if (columns.length !== values.length) {
    summary.parseErrors.push({ lineNumber, table, reason: "column_value_count_mismatch" });
    continue;
  }

  const transformedValues = values.map((value, index) => transformValue(table, columns[index], value, lineNumber));
  const columnSql = columns.map((column) => quoteIdent(column)).join(", ");
  writer.write(`insert into public.${quoteIdent(table)} (${columnSql}) values (${transformedValues.join(", ")});\n`);
  summary.insertedTables[table] = (summary.insertedTables[table] || 0) + 1;
}

writer.write("\n");
for (const table of identityTables) {
  writer.write(`select setval(pg_get_serial_sequence('public.${table}', 'id'), coalesce((select max(id) from public.${table}), 1), true);\n`);
}
writer.write("\ncommit;\n");
writer.end();

await new Promise((resolve, reject) => {
  writer.on("finish", resolve);
  writer.on("error", reject);
});

fs.writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`);

if (summary.parseErrors.length > 0) {
  console.error(`Conversion completed with ${summary.parseErrors.length} parse errors. See ${summaryPath}`);
  process.exitCode = 1;
} else {
  console.log(`Converted D1 export for Postgres staging import: ${outputPath}`);
  console.log(`Summary written to: ${summaryPath}`);
}

function parseInsertLine(line) {
  const match = line.match(/^INSERT INTO "([^"]+)" \((.+)\) VALUES\((.*)\);$/);
  if (!match) {
    return null;
  }

  const [, table, rawColumns, rawValues] = match;
  const columns = rawColumns.split(",").map((column) => column.trim().replace(/^"|"$/g, ""));
  const values = splitTopLevel(rawValues).map(parseExpression);
  return { table, columns, values };
}

function splitTopLevel(text) {
  const parts = [];
  let start = 0;
  let quote = false;
  let depth = 0;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quote) {
      if (char === "'" && text[index + 1] === "'") {
        index += 1;
      } else if (char === "'") {
        quote = false;
      }
      continue;
    }

    if (char === "'") {
      quote = true;
    } else if (char === "(") {
      depth += 1;
    } else if (char === ")") {
      depth -= 1;
    } else if (char === "," && depth === 0) {
      parts.push(text.slice(start, index).trim());
      start = index + 1;
    }
  }

  parts.push(text.slice(start).trim());
  return parts;
}

function parseExpression(expression) {
  if (/^NULL$/i.test(expression)) {
    return { type: "null", value: null };
  }

  if (/^-?\d+(?:\.\d+)?$/.test(expression)) {
    return { type: "number", value: expression };
  }

  if (expression.startsWith("'")) {
    return { type: "string", value: parseSqlString(expression) };
  }

  const replaceMatch = expression.match(/^replace\((.*)\)$/i);
  if (replaceMatch) {
    const [source, search, replacement] = splitTopLevel(replaceMatch[1]).map(parseExpression);
    if (source?.type === "string" && search?.type === "string" && replacement?.type === "string") {
      return {
        type: "string",
        value: source.value.split(search.value).join(replacement.value),
      };
    }
  }

  const charMatch = expression.match(/^char\((\d+)\)$/i);
  if (charMatch) {
    return { type: "string", value: String.fromCharCode(Number(charMatch[1])) };
  }

  return { type: "raw", value: expression };
}

function parseSqlString(expression) {
  let output = "";
  for (let index = 1; index < expression.length - 1; index += 1) {
    const char = expression[index];
    if (char === "'" && expression[index + 1] === "'") {
      output += "'";
      index += 1;
    } else {
      output += char;
    }
  }
  return output;
}

function transformValue(table, column, value, lineNumber) {
  if (jsonColumns.get(table)?.has(column)) {
    return transformJsonValue(table, column, value, lineNumber);
  }

  if (nullableDateColumns.get(table)?.has(column)) {
    return transformNullableDate(table, column, value);
  }

  if (booleanColumns.get(table)?.has(column)) {
    return transformBoolean(table, column, value);
  }

  return toSqlLiteral(value);
}

function transformJsonValue(table, column, value, lineNumber) {
  if (value.type === "null") {
    count(summary.jsonFallbacks, `${table}.${column}`);
    return "'[]'::jsonb";
  }

  if (value.type !== "string" || value.value.trim() === "") {
    count(summary.jsonFallbacks, `${table}.${column}`);
    return "'[]'::jsonb";
  }

  try {
    JSON.parse(value.value);
    return `${quoteLiteral(value.value)}::jsonb`;
  } catch {
    summary.parseErrors.push({ lineNumber, table, column, reason: "invalid_json" });
    return "'[]'::jsonb";
  }
}

function transformNullableDate(table, column, value) {
  if (value.type === "null") {
    return "NULL";
  }

  if (value.type === "string" && value.value.trim() === "") {
    count(summary.emptyDatesToNull, `${table}.${column}`);
    return "NULL";
  }

  return toSqlLiteral(value);
}

function transformBoolean(table, column, value) {
  if (value.type === "null") {
    return "NULL";
  }

  if (value.type === "number") {
    count(summary.booleanConversions, `${table}.${column}`);
    return Number(value.value) === 0 ? "false" : "true";
  }

  if (value.type === "string") {
    count(summary.booleanConversions, `${table}.${column}`);
    return ["1", "true", "yes"].includes(value.value.toLowerCase()) ? "true" : "false";
  }

  return toSqlLiteral(value);
}

function toSqlLiteral(value) {
  if (value.type === "null") {
    return "NULL";
  }

  if (value.type === "number") {
    return value.value;
  }

  if (value.type === "string") {
    return quoteLiteral(value.value);
  }

  return value.value;
}

function quoteLiteral(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

function quoteIdent(value) {
  return `"${String(value).replaceAll('"', '""')}"`;
}

function count(target, key) {
  target[key] = (target[key] || 0) + 1;
}
