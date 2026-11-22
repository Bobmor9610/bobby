import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { Miniflare } from "miniflare";

// Local workerd isolate only: no bindings, credentials, hosted API or database.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const out = path.join(root, "output/pdf");
const bundled = await build({
  stdin: {
    contents: `import {buildAdditionalWorkPdf} from './edge-api/src/services/additionalWorksCertificate.js';
      import {additionalWorkDocumentFixture} from './edge-api/test/fixtures/additionalWorkDocumentFixture.js';
      export default {async fetch(request){const url=new URL(request.url);const final=url.searchParams.get('final')==='1';
      const data=additionalWorkDocumentFixture({long:url.searchParams.get('long')==='1'});
      if(!final)data.status='submitted';
      return new Response(buildAdditionalWorkPdf(data,{final}),{headers:{'content-type':'application/pdf'}});}};`,
    resolveDir: root, sourcefile: "additional-works-local-document-worker.js",
  },
  bundle: true, platform: "browser", format: "esm", target: "es2022", write: false,
});
const runtime = new Miniflare({ modules: true, script: bundled.outputFiles[0].text, compatibilityDate: "2026-07-01" });
try {
  await fs.mkdir(out, { recursive: true });
  const results = [];
  for (const [name, query] of [["receipt", ""], ["certificate", "?final=1"], ["certificate-multipage", "?final=1&long=1"]]) {
    const response = await runtime.dispatchFetch(`http://local.additional-works/${query}`);
    assert.equal(response.status, 200);
    const bytes = new Uint8Array(await response.arrayBuffer());
    assert.equal(new TextDecoder().decode(bytes.slice(0, 5)), "%PDF-");
    const file = path.join(out, `additional-works-${name}.pdf`);
    await fs.writeFile(file, bytes);
    results.push({ file, bytes: bytes.byteLength, runtime: "local workerd", customerData: "synthetic" });
  }
  await fs.writeFile(path.join(out, "additional-works-worker-verification.json"), JSON.stringify(results, null, 2));
  console.log(JSON.stringify({ ok: true, documents: results }, null, 2));
} finally { await runtime.dispose(); }
