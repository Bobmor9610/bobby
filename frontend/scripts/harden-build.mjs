import { readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

const buildDir = new URL("../build", import.meta.url).pathname;
const sensitivePatterns = [
  /SUPABASE_SECRET_KEY/i,
  /SERVICE_ROLE/i,
  /JWT_SECRET/i,
  /INTERNAL_PROXY_SECRET/i,
  /ZAMIL_LOGIN_PASSWORD/i,
  /ZAMIL_BEARER_TOKEN/i,
];

async function main() {
  const files = await listFiles(buildDir);
  const mapFiles = files.filter((file) => file.endsWith(".map"));
  await Promise.all(mapFiles.map((file) => rm(file, { force: true })));

  const assetFiles = files.filter((file) => /\.(js|css|html)$/i.test(file));
  for (const file of assetFiles) {
    let content = await readFile(file, "utf8");
    content = content.replace(/\/[/*]# sourceMappingURL=.*?(?:\n|$)/g, "");
    for (const pattern of sensitivePatterns) {
      if (pattern.test(content)) {
        throw new Error(`Sensitive server-only marker leaked into frontend build: ${file}`);
      }
    }
    await writeFile(file, content);
  }

  await writeFile(join(buildDir, ".hardened"), new Date().toISOString());
  console.log(`Hardened frontend build: removed ${mapFiles.length} source map file(s).`);
}

async function listFiles(dir) {
  const entries = await readdir(dir);
  const files = [];
  for (const entry of entries) {
    const path = join(dir, entry);
    const info = await stat(path);
    if (info.isDirectory()) {
      files.push(...await listFiles(path));
    } else {
      files.push(path);
    }
  }
  return files;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
