#!/usr/bin/env node
import fs from "node:fs/promises";
import process from "node:process";
import { pathToFileURL } from "node:url";

export function getStableVersionId(deployment, workerName = "Worker") {
  const versions = deployment?.versions;
  if (!Array.isArray(versions) || versions.length !== 1) {
    throw new Error(
      `${workerName} must have exactly one active version before deployment`,
    );
  }
  const [{ version_id: versionId, percentage }] = versions;
  if (Number(percentage) !== 100) {
    throw new Error(
      `${workerName} must route 100% of traffic to its rollback version`,
    );
  }
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      String(versionId || ""),
    )
  ) {
    throw new Error(`${workerName} returned an invalid rollback version ID`);
  }
  return versionId;
}

async function main() {
  const [file, workerName] = process.argv.slice(2);
  if (!file) throw new Error("deployment status JSON file is required");
  const deployment = JSON.parse(await fs.readFile(file, "utf8"));
  process.stdout.write(getStableVersionId(deployment, workerName));
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  try {
    await main();
  } catch (error) {
    console.error(String(error?.message || error).slice(0, 500));
    process.exitCode = 1;
  }
}
