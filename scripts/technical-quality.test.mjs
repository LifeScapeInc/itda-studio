import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { webcrypto } from "node:crypto";
import ts from "typescript";
function load(file, imports, globals = {}) {
 const { outputText } = ts.transpileModule(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
 const compiled = { exports: {} };
 vm.runInNewContext(`(function(require,module,exports){${outputText}\n})`, { Error, crypto: webcrypto, process: { env: {} }, AbortSignal, setTimeout: callback => { callback(); return 0; }, ...globals })(name => { assert.ok(name in imports, name); return imports[name]; }, compiled, compiled.exports);
 return compiled.exports;
}
function api(fetch) {
 const client = load("system/server/cut-evaluation-client.ts", { "./gpu-auth": { gpuServerFetch: (path, options) => fetch(`http://localhost:8000${path}`, options) } }, { fetch });
 return load("system/server/technical-quality-evaluation.ts", {
   "./cut-evaluation-client": client,
   "./openai-image": { resolveImage: async (url, name) => new File([url], `${name}.png`, { type: "image/png" }) },
 }, { File, FormData, fetch }).evaluateTechnicalQuality;
}
test("TQ sends both images to techq and normalizes the live Swagger response", async () => {
 const result = await api(async (url, options) => {
   assert.ok(url.endsWith("/api/v1/cut-evaluation/techq/predict"));
   assert.equal(options.method, "POST"); assert.equal(options.cache, "no-store");
   assert.equal(await options.body.get("original_image").text(), "original");
   assert.equal(await options.body.get("generated_image").text(), "generated");
   return { ok: true, json: async () => ({ status: "scored", score: 82.5, model_version: "techq-cv-v1", severity: .175 }) };
 })("original", "generated");
 assert.equal(result.status, "scored"); assert.equal(result.score, 82.5); assert.equal(result.modelVersion, "techq-cv-v1");
});
test("TQ errors and invalid scores stay unavailable rather than showing a fabricated score", async () => {
 for (const payload of [{ score: 101, model_version: "v1" }, { score: 80 }, { score: "80", model_version: "v1" }]) {
   assert.equal((await api(async () => ({ ok: true, json: async () => payload }))("a", "b")).status, "unavailable");
 }
 assert.equal((await api(async () => { throw new Error("offline"); })("a", "b")).reason, "offline");
 assert.equal((await api(async () => ({ ok: false, status: 503 }))("a", "b")).status, "unavailable");
});
