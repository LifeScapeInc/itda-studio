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
const deferred = () => { let resolve; const promise = new Promise(yes => { resolve = yes; }); return { promise, resolve }; };
const tick = () => new Promise(setImmediate);
function setup() {
 const requests = [];
 const source = readFileSync(new URL("../stores/useCreateStore.ts", import.meta.url), "utf8");
 const imports = Object.fromEntries([...source.matchAll(/from "([^"]+)"/g)].map(match => [match[1], {}]));
 Object.assign(imports, {
   zustand: require("zustand"),
   "@/system/create/generation-batch": { newMake: () => ({ id: "initial", kind: "make", purpose: "normal", composition: "default", ratio: "1:1", quantity: 1 }), cloneBatch: structuredClone },
   "@/system/create/image-files": { optimizeImageDataUrl: async image => image },
   "@/system/cloud/client": { cloudImage: async image => image },
   "@/system/create/generation-library": { belongsToProject: (h, id) => (h.projectId ?? null) === id },
 });
 const loaded = load("stores/useCreateStore.ts", imports, { fetch: async (url, options) => { const task = deferred(); requests.push({ ...task, url, options }); return task.promise; } });
 return { ...loaded, store: loaded.useCreateStore, requests };
}
const answer = category => ({ ok: true, json: async () => ({ category }) });
test("upload infers a product category and includes it in the workspace snapshot", async () => {
 const { store, captureWorkspace, requests } = setup();
 store.getState().setProductImage("image-A"); await tick();
 assert.equal(store.getState().productCategoryStatus, "loading");
 assert.equal(requests[0].url, "/api/product-category");
 requests[0].resolve(answer("식탁")); await tick();
 assert.equal(store.getState().productCategory, "식탁");
 assert.equal(captureWorkspace(store.getState()).productCategory, "식탁");
});
test("typing while inference is pending wins over the late model response", async () => {
 const { store, requests } = setup();
 store.getState().setProductImage("image-A"); await tick();
 store.getState().setProductCategory("사이드 테이블");
 requests[0].resolve(answer("식탁")); await tick();
 assert.equal(store.getState().productCategory, "사이드 테이블");
 assert.equal(store.getState().productCategoryStatus, "idle");
 assert.equal(requests[0].options.signal.aborted, true);
});
test("replacing or removing an image discards older inference results", async () => {
 const { store, requests } = setup();
 store.getState().setProductImage("image-A"); await tick();
 store.getState().setProductImage("image-B"); await tick();
 requests[1].resolve(answer("소파")); await tick();
 requests[0].resolve(answer("식탁")); await tick();
 assert.equal(store.getState().productCategory, "소파");
 store.getState().setProductImage(null);
 assert.equal(store.getState().productCategory, ""); assert.equal(store.getState().productCategoryStatus, "idle");
});
test("an old project's response cannot change the newly opened project", async () => {
 const { store, requests } = setup();
 store.getState().setProductImage("image-A"); await tick();
 store.getState().setProjectContext("other-project");
 requests[0].resolve(answer("식탁")); await tick();
 assert.equal(store.getState().productCategory, ""); assert.equal(store.getState().productImage, null);
});
test("classification failure leaves the category editable", async () => {
 const { store, requests } = setup();
 store.getState().setProductImage("image-A"); await tick();
 requests[0].resolve({ ok: false, json: async () => ({ error: "offline" }) }); await tick();
 assert.equal(store.getState().productCategoryStatus, "error");
 store.getState().setProductCategory("수납장"); assert.equal(store.getState().productCategory, "수납장");
});

test("the classifier uses a small vision model and returns a validated short category", async () => {
 let request;
 class OpenAI {
   responses = { parse: async input => { request = input; return { output_parsed: { category: "  사이드 테이블  " } }; } };
 }
 const pipeline = { resize: () => pipeline, jpeg: () => pipeline, toBuffer: async () => Buffer.from("thumbnail") };
 const { inferProductCategory } = load("system/server/product-category.ts", {
   openai: OpenAI, "openai/helpers/zod": { zodTextFormat: () => ({ type: "json_schema" }) },
   zod: require("zod"), sharp: () => pipeline,
   "./openai-image": { resolveImage: async () => ({ arrayBuffer: async () => new ArrayBuffer(1) }) },
 }, { Buffer, process: { env: {} } });
 assert.equal((await inferProductCategory("image", "test-key")).category, "사이드 테이블");
 assert.equal(request.model, "gpt-4.1-mini"); assert.equal(request.store, false);
 assert.equal(request.input[0].content[0].detail, "low");
 assert.ok(request.input[0].content[0].image_url.startsWith("data:image/jpeg;base64,"));
});

test("an inaccessible model is reported explicitly instead of being masked as an internal 500", async () => {
 const OpenAI = require("openai");
 const { POST } = load("app/api/product-category/route.ts", {
   zod: require("zod"), openai: OpenAI,
   "@/system/server/app-settings": { getOpenAIApiKey: async () => "test-key" },
   "@/system/server/cloud-db": { requireCloudSession: async () => {}, checkMutationOrigin: () => {}, cloudResponseError: () => Response.json({ error: "unexpected" }, { status: 500 }) },
   "@/system/server/cloud-assets": { assetId: () => null },
   "@/system/server/product-category": { inferProductCategory: async () => { throw new OpenAI.APIError(404, { code: "model_not_found", param: "model" }, "missing", new Headers()); } },
 }, { Response, process: { env: {} }, console: { error: () => {} } });
 const response = await POST({ json: async () => ({ image: "test-image" }) });
 assert.equal(response.status, 502); assert.match((await response.json()).error, /모델.*gpt-4.1-mini.*접근 권한/);
});
