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

function setup({ saved = true, preparationFails = false } = {}) {
 const events = [];
 const score = { status: "scored", score: 90, modelVersion: "v1" };
 const metric = name => async (...args) => { events.push(name); if (name === "fidelity") { assert.equal(args[0], "/api/assets/segmented"); assert.equal(args[1], "/api/assets/generated"); assert.equal(args.length, 3); } return score; };
 let stored;
 const api = load("system/server/evaluate-saved-image.ts", {
   "server-only": {},
   "./cloud-assets": { assetId: image => image.split("/").at(-1), assetUrl: id => `/api/assets/${id}`, persistImage: async image => image, getAsset: async () => ({ product_category: "식탁" }) },
   "./cloud-db": { CloudError: class extends Error {}, cloudConfig: () => ({ workspace: "workspace", owner: "owner" }), list: async table => saved ? table === "generation_shots" ? [{ id: "shot" }] : [{ shot_id: "shot" }] : [], rpc: async name => { assert.equal(name, "studio_link_input_segmentation"); events.push("link-db"); }, db: async (_path, init) => { events.push("save-scores"); stored = JSON.parse(init.body); } },
   "./input-segmentation": { ensureInputSegmentation: async () => { events.push("prepare"); if (preparationFails) throw new Error("preparation failed"); return { cacheId: "cache", image: "/api/assets/segmented" }; } },
   "./fidelity-evaluation": { evaluateFidelity: metric("fidelity") },
   "./brand-fit-evaluation": { evaluateBrandFit: metric("bf") },
   "./technical-quality-evaluation": { evaluateTechnicalQuality: metric("tq") },
 });
 return { ...api, events, stored: () => stored };
}
test("links the shared PNG before calling metrics and persists scores against the original full image", async () => {
 const s = setup(); const result = await s.evaluateSavedImage("/api/assets/original", "/api/assets/generated");
 assert.equal(result.fidelity.score, 90); assert.ok(s.events.indexOf("link-db") < s.events.indexOf("fidelity"));
 assert.ok(s.events.indexOf("link-db") < s.events.indexOf("bf")); assert.ok(s.events.indexOf("link-db") < s.events.indexOf("tq"));
 assert.equal(s.events.at(-1), "save-scores"); assert.equal(s.stored().original_asset_id, "original"); assert.equal(s.stored().tq, 90);
});
test("a result must already belong to a saved generation before preparation starts", async () => {
 const s = setup({ saved: false }); await assert.rejects(s.evaluateSavedImage("/api/assets/original", "/api/assets/generated"), /저장/);
 assert.equal(s.events.length, 0);
});
test("failed preparation marks only Fidelity unavailable and still scores BF and TQ", async () => {
 const s = setup({ preparationFails: true }); const result = await s.evaluateSavedImage("/api/assets/original", "/api/assets/generated", undefined, "11111111-1111-4111-a111-111111111111");
 assert.equal(result.fidelity.status, "unavailable"); assert.equal(result.fidelity.reason, "preparation failed");
 assert.equal(result.brandFit.score, 90); assert.equal(result.technicalQuality.score, 90);
 assert.deepEqual(s.events, ["prepare", "bf", "tq", "save-scores"]);
 assert.equal(s.stored().asset_id, "generated"); assert.equal(s.stored().fidelity, null);
 assert.equal(s.stored().fidelity_reason, "preparation failed"); assert.equal(s.stored().bf, 90); assert.equal(s.stored().tq, 90);
});
