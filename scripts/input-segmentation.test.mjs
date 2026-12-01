import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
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
const require = createRequire(import.meta.url);

const sharp = require("sharp");
const png = await sharp({ create: { width: 2, height: 2, channels: 4, background: { r: 120, g: 80, b: 40, alpha: .5 } } }).png().toBuffer();
function service({ ready = false, fail = false } = {}) {
 const events = []; let calls = 0;
 const api = load("system/server/input-segmentation.ts", {
   "server-only": {}, sharp,
   "./cloud-db": {
     cloudConfig: () => ({ workspace: "workspace", owner: "owner" }),
     rpc: async (name, args) => {
       events.push(name);
       if (name === "studio_claim_input_segmentation") return { id: `cache:${args.p_category}`, run_id: "run", status: ready ? "ready" : "processing", segmented_asset_id: ready ? "segmented" : null, started: !ready };
       return true;
     },
   },
   "./cloud-assets": { assetId: image => image.split("/").at(-1), assetUrl: id => `/api/assets/${id}`, storeAsset: async (bytes, type) => { assert.equal(type, "image/png"); assert.deepEqual(bytes, png); events.push("store-r2"); return "/api/assets/segmented"; } },
   "./openai-image": { resolveImage: async () => new File([png], "original.png", { type: "image/png" }) },
   "./gpu-auth": { gpuServerFetch: async (_url, options) => {
     calls++; events.push("segment"); assert.equal(options.body.get("method"), "mobile_sam"); assert.ok(options.body.get("label"));
     return { ok: !fail, status: 503, arrayBuffer: async () => png };
   } },
 }, { Buffer, File, FormData, fetch: async (_url, options) => {
   calls++; events.push("segment"); assert.equal(options.body.get("method"), "mobile_sam"); assert.ok(options.body.get("label"));
   return { ok: !fail, status: 503, arrayBuffer: async () => png };
 } });
 return { ...api, events, calls: () => calls };
}
test("simultaneous results share one segmentation task, with durable R2 storage before completion", async () => {
 const s = service();
 const a = s.ensureInputSegmentation("original", "소파"), b = s.ensureInputSegmentation("original", "소파");
 assert.equal(a, b); const [one, two] = await Promise.all([a, b]); assert.equal(one.image, two.image); assert.equal(s.calls(), 1);
 assert.ok(s.events.indexOf("store-r2") < s.events.indexOf("studio_finish_input_segmentation"));
});
test("a durable ready cache skips segmentation across requests", async () => {
 const s = service({ ready: true });
 assert.equal((await s.ensureInputSegmentation("original", "소파")).image, "/api/assets/segmented");
 assert.equal(s.calls(), 0);
});
test("different product categories do not share a cache key", async () => {
 const s = service(); await Promise.all([s.ensureInputSegmentation("original", "소파"), s.ensureInputSegmentation("original", "의자")]);
 assert.equal(s.calls(), 2);
});
test("failed preparation is recorded and does not leave an in-process task permanently locked", async () => {
 const s = service({ fail: true });
 await assert.rejects(s.ensureInputSegmentation("original", "소파"), /503/);
 await assert.rejects(s.ensureInputSegmentation("original", "소파"), /503/);
 assert.equal(s.calls(), 2); assert.equal(s.events.filter(event => event === "studio_finish_input_segmentation").length, 2);
});
