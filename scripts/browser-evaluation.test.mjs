import { test } from "node:test";
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import sharp from "sharp";
import { loadTs } from "./lib/load-ts.mjs";
import { z } from "zod";

const contract = loadTs("system/create/evaluation-contract.ts", { zod: { z } });
const ids = { original: "11111111-1111-4111-a111-111111111111", generated: "22222222-2222-4222-a222-222222222222", segmented: "33333333-3333-4333-a333-333333333333", workspace: "44444444-4444-4444-a444-444444444444", cache: "55555555-5555-4555-a555-555555555555", run: "66666666-6666-4666-a666-666666666666" };
const url = key => `/api/assets/${ids[key]}`;
const score = { status: "scored", score: 90, modelVersion: "v1" };
const noBrand = { status: "not_applicable", reason: "브랜드 미지정" };
class CloudError extends Error { constructor(message, status = 500) { super(message); this.status = status; } }

function server({ ready = false, invalidOwner = false, waiting = 0 } = {}) {
  const events = [], chunks = new Map();
  let complete = ready, linked = false, stored;
  const api = loadTs("system/server/browser-evaluation.ts", {
    "server-only": {}, "node:crypto": crypto, sharp, zod: { z },
    "@/system/create/evaluation-contract": contract,
    "./cloud-assets": { assetId: image => image.split("/").at(-1), assetUrl: id => `/api/assets/${id}`, getAsset: async () => { events.push("getAsset"); return { product_category: "식탁" }; }, storeAsset: async bytes => { events.push("store-png"); assert.ok((await sharp(bytes).metadata()).hasAlpha); return url("segmented"); } },
    "./cloud-db": { CloudError, cloudConfig: () => ({ workspace: ids.workspace, owner: "owner" }), list: async table => {
      events.push(`list:${table}`);
      if (table === "assets") return [{ input_segmentation_asset_id: linked ? ids.segmented : null }];
      return [{ id: ids.cache }];
    }, rpc: async (name, args) => {
      events.push(name);
      if (name === "studio_claim_input_segmentation" && waiting > 0) { waiting--; complete = waiting === 0; return { id: ids.cache, run_id: ids.run, started: false, status: "processing", segmented_asset_id: null }; }
      if (name === "studio_claim_input_segmentation") return { id: ids.cache, run_id: ids.run, started: !complete, status: complete ? "ready" : "processing", segmented_asset_id: complete ? ids.segmented : null };
      if (name === "studio_finish_input_segmentation") { complete = Boolean(args.p_asset); return true; }
      if (name === "studio_link_input_segmentation") linked = true;
    } },
    "./evaluate-saved-image": { assertSavedGeneration: async () => { events.push("assertSavedGeneration"); if (invalidOwner) throw new CloudError("wrong input", 409); }, saveImageEvaluations: async (...args) => { stored = args; events.push("save-evaluations"); } },
    "./r2": { r2Request: async (method, _bucket, key, bytes) => {
      if (method === "PUT") chunks.set(key, bytes);
      if (method === "DELETE") chunks.delete(key);
      return new Response(method === "GET" ? chunks.get(key) : null);
    } },
  }, { process: { env: { STUDIO_AUTH_SECRET: "test-secret-only-".repeat(4), R2_BUCKET_NAME: "test" } } });
  return { ...api, events, chunks, stored: () => stored };
}
const requestBody = () => ({ originalImage: url("original"), generatedImage: url("generated") });

test("browser preparation rejects unsaved input associations and reuses existing segmented PNGs", async () => {
  await assert.rejects(server({ invalidOwner: true }).prepareBrowserEvaluation(requestBody()), /wrong input/);
  const s = server({ ready: true }); const ready = await s.prepareBrowserEvaluation(requestBody());
  assert.equal(ready.segmentation.state, "ready"); assert.equal(ready.segmentation.image, url("segmented"));
  assert.ok(s.events.includes("studio_link_input_segmentation"));
  const saved = await s.saveBrowserEvaluations({ context: ready.context, evaluations: { fidelity: score, brandFit: score, technicalQuality: score } });
  assert.equal(saved.brandFit.status, "not_applicable");
  assert.equal(s.stored()[0], ids.original); assert.equal(s.stored()[1], ids.generated);
  await assert.rejects(s.saveBrowserEvaluations({ context: `${ready.context}tampered`, evaluations: { fidelity: score, brandFit: noBrand, technicalQuality: score } }), /만료/);
  await assert.rejects(s.saveBrowserEvaluations({ context: ready.context, evaluations: { fidelity: { ...score, score: 101 }, brandFit: noBrand, technicalQuality: score } }), /형식/);
});

test("status polls and result saves reuse the signed context without repeating validation queries", async () => {
  const s = server({ waiting: 1 });
  const prepared = await s.prepareBrowserEvaluation(requestBody());
  assert.equal(prepared.segmentation.state, "waiting");
  assert.equal(s.events.filter(event => event === "getAsset").length, 2, "prepare loads each asset once");
  s.events.length = 0;
  assert.equal((await s.pollBrowserSegmentation({ context: prepared.context })).segmentation.state, "ready");
  assert.deepEqual(s.events, ["studio_claim_input_segmentation", "studio_link_input_segmentation"]);
  s.events.length = 0;
  await s.saveBrowserEvaluations({ context: prepared.context, evaluations: { fidelity: score, brandFit: noBrand, technicalQuality: score } });
  assert.equal(s.events.some(event => event === "getAsset" || event === "assertSavedGeneration"), false);
  await assert.rejects(s.pollBrowserSegmentation({ context: `${prepared.context}x` }), /만료/);
});

test("segmentation chunks retain alpha, persist before linking and cannot be uploaded with an evaluation-only ticket", async () => {
  const s = server(); const prepared = await s.prepareBrowserEvaluation(requestBody());
  const png = await sharp({ create: { width: 4, height: 4, channels: 4, background: { r: 50, g: 60, b: 70, alpha: .5 } } }).png().toBuffer();
  const request = ticket => new Request("https://studio.example/api/evaluate/segmentation", { method: "PUT", headers: { "x-studio-evaluation-ticket": ticket, "x-studio-chunk": "0" }, body: png });
  await assert.rejects(s.uploadSegmentationChunk(request(prepared.context)), /만료/);
  await s.uploadSegmentationChunk(request(prepared.segmentation.ticket));
  assert.equal(s.chunks.size, 1);
  assert.equal((await s.finishBrowserSegmentation({ ticket: prepared.segmentation.ticket, parts: 1 })).image, url("segmented"));
  assert.equal(s.chunks.size, 0);
  assert.ok(s.events.indexOf("store-png") < s.events.indexOf("studio_finish_input_segmentation"));
  assert.ok(s.events.indexOf("studio_finish_input_segmentation") < s.events.indexOf("studio_link_input_segmentation"));
});

test("each uploaded segmentation chunk is capped at 1 MiB", async () => {
  const s = server(); const prepared = await s.prepareBrowserEvaluation(requestBody());
  const request = new Request("https://studio.example/api/evaluate/segmentation", { method: "PUT", headers: { "x-studio-evaluation-ticket": prepared.segmentation.ticket, "x-studio-chunk": "0" }, body: Buffer.alloc(1024 * 1024 + 1) });
  await assert.rejects(s.uploadSegmentationChunk(request), error => error.status === 413);
  assert.equal(s.chunks.size, 0);
});

test("large image pairs go directly to GPU and only small JSON results return through Next", async () => {
  const seen = [];
  const original = new Blob([Buffer.alloc(3 * 1024 * 1024)], { type: "image/png" });
  const generated = new Blob([Buffer.alloc(3 * 1024 * 1024)], { type: "image/png" });
  const alpha = new Blob(["transparent-original"], { type: "image/png" });
  const api = loadTs("system/create/browser-evaluation.ts", {
    "@/system/cloud/client": { cloudImage: async source => source },
    "./gpu-client": { gpuFetch: async (path, options) => {
      seen.push(path);
      assert.ok(options.body instanceof FormData);
      if (path.includes("fidelity")) assert.equal(await options.body.get("original_image").text(), "transparent-original");
      if (path.includes("techq")) assert.ok(options.body.get("original_image").size + options.body.get("generated_image").size > 4.5 * 1024 * 1024);
      return Response.json({ score: 85, model_version: "v1" });
    }, gpuError: async () => new Error("offline") },
    "./evaluation-contract": contract,
    "./evaluation-image": { prepareEvaluationImage: async blob => blob },
  }, { fetch: async (path, options) => {
    if (path === url("original")) return new Response(original);
    if (path === url("generated")) return new Response(generated);
    if (path === url("segmented")) return new Response(alpha);
    assert.ok(options.body.length < 32000);
    const body = JSON.parse(options.body);
    if (path.endsWith("/prepare")) return Response.json({ ...body, context: "context", category: "식탁", brandId: null, segmentation: { state: "ready", image: url("segmented") } });
    assert.equal(path, "/api/evaluate/results"); seen.push("save");
    return Response.json(body.evaluations);
  } });
  const result = await api.requestBrowserEvaluation(requestBody());
  assert.equal(result.fidelity.score, 85); assert.equal(result.brandFit.status, "not_applicable");
  assert.deepEqual(seen.sort(), ["/api/v1/cut-evaluation/fidelity/predict", "/api/v1/cut-evaluation/techq/predict", "save"].sort());
});

test("failed segmentation still evaluates TQ and BF and stores their results", async () => {
  const paths = [];
  const api = loadTs("system/create/browser-evaluation.ts", {
    "@/system/cloud/client": { cloudImage: async source => source },
    "./gpu-client": { gpuFetch: async path => {
      paths.push(path);
      if (path.includes("segmentation")) return new Response("{}", { status: 502 });
      return Response.json({ score: 80, model_version: "v1" });
    }, gpuError: async () => new Error("GPU 서버에 연결할 수 없습니다.") },
    "./evaluation-contract": contract,
    "./evaluation-image": { prepareEvaluationImage: async blob => blob },
  }, { fetch: async (path, options) => {
    if (path.startsWith("/api/assets/")) return new Response(new Blob(["image"], { type: "image/png" }));
    const body = JSON.parse(options.body);
    if (path.endsWith("/prepare")) return Response.json({ ...body, context: "ctx", category: "식탁", brandId: "brand", segmentation: { state: "claimed", ticket: "ticket", method: "mobile_sam" } });
    if (path.endsWith("/segmentation")) { assert.ok(body.error); return Response.json({ image: null }); }
    assert.equal(path, "/api/evaluate/results"); return Response.json(body.evaluations);
  } });
  const result = await api.requestBrowserEvaluation(requestBody());
  assert.equal(result.fidelity.status, "unavailable");
  assert.equal(result.technicalQuality.score, 80); assert.equal(result.brandFit.score, 80);
  assert.equal(paths.some(path => path.includes("fidelity")), false);
});

test("segmentation output over 4.5MiB is uploaded in bounded chunks, then linked before scoring", async () => {
  const events = [];
  const image = new Blob(["full-image"], { type: "image/png" });
  const segmented = new Blob([Buffer.alloc(5 * 1024 * 1024 + 9)], { type: "image/png" });
  const api = loadTs("system/create/browser-evaluation.ts", {
    "@/system/cloud/client": { cloudImage: async source => source },
    "./gpu-client": { gpuFetch: async path => {
      if (path.includes("segmentation")) return new Response(segmented);
      assert.ok(events.includes("linked")); events.push("metric");
      return Response.json({ score: 80, model_version: "v1" });
    }, gpuError: async () => new Error("offline") },
    "./evaluation-contract": contract,
    "./evaluation-image": { prepareEvaluationImage: async blob => blob },
  }, { fetch: async (path, options) => {
    if (path === url("segmented")) return new Response(segmented);
    if (path.startsWith("/api/assets/")) return new Response(image);
    if (options.method === "PUT") {
      assert.ok(options.body.size <= 1024 * 1024); events.push("chunk");
      assert.equal(options.headers["x-studio-evaluation-ticket"], "ticket");
      return new Response(null, { status: 204 });
    }
    const body = JSON.parse(options.body);
    if (path.endsWith("/prepare")) return Response.json({ ...body, context: "ctx", category: "식탁", brandId: null, segmentation: { state: "claimed", ticket: "ticket", method: "mobile_sam" } });
    if (path.endsWith("/segmentation")) { assert.equal(body.parts, 6); events.push("linked"); return Response.json({ image: url("segmented") }); }
    return Response.json(body.evaluations);
  } });
  const result = await api.requestBrowserEvaluation(requestBody());
  assert.equal(events.filter(value => value === "chunk").length, 6);
  assert.equal(result.fidelity.status, "scored");
});

test("shots waiting on the same original share one backoff poller", async () => {
  const delays = [];
  let statusCalls = 0;
  const api = loadTs("system/create/browser-evaluation.ts", {
    "@/system/cloud/client": { cloudImage: async source => source },
    "./gpu-client": { gpuFetch: async () => Response.json({ score: 80, model_version: "v1" }), gpuError: async () => new Error("offline") },
    "./evaluation-contract": contract,
    "./evaluation-image": { prepareEvaluationImage: async blob => blob },
  }, {
    setTimeout: (callback, ms) => { delays.push(ms); return setImmediate(callback); },
    fetch: async (path, options) => {
      if (path.startsWith("/api/assets/")) return new Response(new Blob(["image"], { type: "image/png" }));
      const body = JSON.parse(options.body);
      if (path.endsWith("/prepare")) return Response.json({ ...body, context: "ctx", category: "식탁", brandId: null, segmentation: { state: "waiting" } });
      if (path.endsWith("/segmentation/status")) {
        statusCalls++;
        return Response.json({ segmentation: statusCalls < 3 ? { state: "waiting" } : { state: "ready", image: url("segmented") } });
      }
      assert.equal(path, "/api/evaluate/results");
      return Response.json(body.evaluations);
    },
  });
  const [first, second] = await Promise.all([
    api.requestBrowserEvaluation(requestBody()),
    api.requestBrowserEvaluation({ ...requestBody(), generatedImage: url("segmented") }),
  ]);
  assert.equal(first.fidelity.score, 80); assert.equal(second.fidelity.score, 80);
  // The leader polls three times with growing delays; the follower checks once to link itself.
  assert.equal(statusCalls, 4);
  assert.deepEqual(delays, [1500, 3000, 5000]);
});
