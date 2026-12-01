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
function api(fetch, savedCategory) {
 const client = load("system/server/cut-evaluation-client.ts", { "./gpu-auth": { gpuServerFetch: (path, options) => fetch(`http://localhost:8000${path}`, options) } }, { fetch });
 return load("system/server/fidelity-evaluation.ts", {
   "./cut-evaluation-client": client,
   "./openai-image": { resolveImage: async (url, name) => new File([url], `${name}.png`, { type: "image/png" }) },
   openai: { toFile: async (bytes, name, options) => new File([bytes], name, options) },
   "./cloud-assets": { readAsset: async () => ({ bytes: new Uint8Array([1, 2, 3, 128]), row: { filename: "original-segmented.png", mime_type: "image/png" } }), assetId: source => source.startsWith("/api/assets/") ? "asset" : null, getAsset: async () => ({ product_category: savedCategory }) },
 }, { File, FormData, fetch }).evaluateFidelity;
}
function expectRequest(category) {
 return async (url, options) => {
   assert.ok(url.endsWith("/fidelity/predict")); assert.equal(options.method, "POST");
   assert.ok(options.body.get("original_image") instanceof File);
   assert.ok(options.body.get("generated_image") instanceof File);
   assert.equal(options.body.get("category"), category);
   return { ok: true, json: async () => ({ score: 91, model_version: "fidelity-category-v1" }) };
 };
}
test("Fidelity forwards the user's category with both images", async () => {
 const result = await api(expectRequest("사이드 테이블"), "소파")("/api/assets/image", "generated", "  사이드 테이블  ");
 assert.equal(result.status, "scored"); assert.equal(result.score, 91);
});
test("missing category uses the original asset's saved category", async () => {
 assert.equal((await api(expectRequest("수납장"), "수납장")("/api/assets/image", "generated")).status, "scored");
});
test("legacy and blank categories still send the required default", async () => {
 assert.equal((await api(expectRequest("임의 가구"))("data:image/png;base64,fixture", "generated", " ")).status, "scored");
 assert.equal((await api(expectRequest("임의 가구"))("/api/assets/image", "generated")).status, "scored");
});

test("prepared originals retain their alpha bytes without extra segmentation flags", async () => {
 const result = await api(async (_url, options) => {
   assert.equal(options.body.has("original_is_segmented"), false);
   assert.deepEqual([...new Uint8Array(await options.body.get("original_image").arrayBuffer())], [1, 2, 3, 128]);
   assert.equal(options.body.get("original_image").name, "original-segmented.png");
   return { ok: true, json: async () => ({ score: 92, model_version: "segmented-v1" }) };
 })("/api/assets/segmented", "generated", "소파");
 assert.equal(result.status, "scored");
});
