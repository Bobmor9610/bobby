import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const frontendDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
);
const buildDir = path.join(frontendDir, "build");
const productionMarkers = [
  "ebpdlfweiojtqwrragzc",
  "https://api.kumeelalnahab.com",
];
const forbiddenBrowserApiOrigins = ["https://api-staging.kumeelalnahab.com"];
const stagingMarkers = ["dfxmvsydcjabmlkzmsru"];

function listFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(directory, entry.name);
    return entry.isDirectory() ? listFiles(target) : [target];
  });
}

if (!fs.existsSync(buildDir)) {
  console.error(
    JSON.stringify({ ok: false, error: "Frontend build directory is missing" })
  );
  process.exit(1);
}

const searchableFiles = listFiles(buildDir).filter((file) =>
  /\.(?:html|js|json|css|txt|webmanifest)$/i.test(file)
);
const findings = [];
let combined = "";
for (const file of searchableFiles) {
  const content = fs.readFileSync(file, "utf8");
  combined += content;
  for (const marker of productionMarkers) {
    if (content.includes(marker)) {
      findings.push({ file: path.relative(frontendDir, file), marker });
    }
  }
  for (const marker of forbiddenBrowserApiOrigins) {
    if (content.includes(marker)) {
      findings.push({
        file: path.relative(frontendDir, file),
        marker,
        reason: "Staging browser API traffic must use same-origin /api",
      });
    }
  }
}

const missingStagingMarkers = stagingMarkers.filter(
  (marker) => !combined.includes(marker)
);
const ok = findings.length === 0 && missingStagingMarkers.length === 0;
console.log(
  JSON.stringify(
    {
      ok,
      filesScanned: searchableFiles.length,
      productionFindings: findings,
      stagingMarkersPresent: missingStagingMarkers.length === 0,
    },
    null,
    2
  )
);
process.exit(ok ? 0 : 1);
