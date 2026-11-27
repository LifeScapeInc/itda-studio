import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import { webcrypto } from "node:crypto";
import ts from "typescript";
const require = createRequire(import.meta.url);
function load(file, imports = {}, globals = {}) {
 const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
 const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
 const compiled = { exports: {} };
 vm.runInNewContext(`(function(require,module,exports){${outputText}\n})`, { crypto: webcrypto, structuredClone, AbortController, ...globals })(name => { assert.ok(name in imports, name); return imports[name]; }, compiled, compiled.exports);
 return compiled.exports;
}

async function scenario(failFinalSave = false) {
 const events = []; let persisted = 0; let generated = 0; let store;
 const source = readFileSync(new URL("../stores/useCreateStore.ts", import.meta.url), "utf8");
 const imports = Object.fromEntries([...source.matchAll(/from "([^"]+)"/g)].map(match => [match[1], {}]));
 const drafts = ["one", "two"].map(id => ({ id, label: id, ratio: "1:1", resolution: "1024×1024", status: "pending" }));
 Object.assign(imports, {
   zustand: require("zustand"),
   "@/system/create/generation-batch": { newMake: () => ({ id: "initial", kind: "make", quantity: 1 }), cloneBatch: structuredClone, getBatchLabel: () => "일반" },
   "@/system/create/generation-options": { EDIT_MODE_OPTIONS: [], QUALITY_OPTIONS: [] },
   "@/system/create/generation-prompt": { buildGenerationPrompts: () => drafts.map(d => ({ id: d.id, prompt: "generate" })) },
   "@/system/create/generation-shots": { createGenerationShots: () => drafts },
   "@/system/create/image-files": { optimizeImageDataUrl: async image => image },
   "@/system/create/generation-runner": { FREE_GENERATION_CONCURRENCY: 4, runGenerationQueue: async (items, _concurrency, callback) => { for (const item of items) await callback(item); } },
   "@/stores/useCloudSyncStore": { reportCloudError: () => events.push("save-failed") },
   "@/system/create/generation-library": { saveGenerationHistory: async histories => {
      const done = histories[0].shots.filter(s => s.status === "done").length;
      if (done && failFinalSave) throw new Error("offline");
      persisted = done; events.push(`save:${done}`);
   } },
 });
 const loaded = load("stores/useCreateStore.ts", imports, { fetch: async (url, options) => {
   if (url === "/api/generate") {
     generated++; events.push("generate");
     if (generated === 1) store.getState().setProductCategory("변경된 범주");
     return { ok: true, json: async () => ({ mock: false, images: [`/api/assets/result-${generated}`], note: "done" }) };
   }
   assert.equal(url, "/api/evaluate"); assert.equal(JSON.parse(options.body).productCategory, "식탁"); assert.equal(generated, 2); assert.equal(persisted, 2);
   events.push("evaluate");
   const score = { status: "scored", score: 90, modelVersion: "v1" };
   return { ok: true, json: async () => ({ fidelity: score, brandFit: score, technicalQuality: score }) };
 } });
 store = loaded.useCreateStore;
 store.setState({ productImage: "/api/assets/original", productCategory: "식탁" });
 await store.getState().requestGeneration(false);
 return { events, store };
}
test("the full generation list is persisted before any evaluation requests", async () => {
 const { events, store } = await scenario();
 assert.equal(events.filter(e => e === "evaluate").length, 2);
 assert.ok(events.indexOf("evaluate") > events.indexOf("save:2"));
 assert.ok(store.getState().generationHistory[0].shots.every(s => s.fidelity.score === 90));
});
test("failed persistence prevents evaluation while keeping generated images available", async () => {
 const { events, store } = await scenario(true);
 assert.equal(events.filter(e => e === "evaluate").length, 0);
 assert.ok(store.getState().generationHistory[0].shots.every(s => s.status === "done" && s.imageUrl));
 assert.equal(store.getState().isGenerating, false);
});
