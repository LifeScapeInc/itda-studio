import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { loadTs } from "./lib/load-ts.mjs";
import { upscaleStoreDeps } from "./lib/upscale-store-deps.mjs";

const require = createRequire(import.meta.url);
const png = () => new Blob(["png"], { type: "image/png" });

function client(gpuResponse) {
  const calls = [];
  const api = loadTs("system/create/super-resolution.ts", {
    "./gpu-client": {
      gpuFetch: async (path, init) => { calls.push({ path, init }); return gpuResponse(); },
      gpuError: async response => new Error(`gpu ${response.status}`),
    },
  }, { fetch: async () => new Response(png()), window: { location: { assign() {} } } });
  return { ...api, calls };
}

test("sends the selected image to /adarefsr/sr at 2x and returns the PNG", async () => {
  const s = client(() => new Response(new Blob(["result"], { type: "image/png" })));
  const result = await s.requestSuperResolution("/api/assets/11111111-1111-4111-a111-111111111111");
  assert.equal(await result.text(), "result");
  assert.equal(s.calls.length, 1);
  assert.equal(s.calls[0].path, "/api/v1/adarefsr/sr");
  const form = s.calls[0].init.body;
  assert.equal(form.get("scale"), "2");
  assert.equal(await form.get("lq_image").text(), "png");
  assert.equal(form.has("ref_image"), false);
});

test("a full queue and a non-image response surface as errors", async () => {
  await assert.rejects(client(() => new Response(null, { status: 503 })).requestSuperResolution("data:image/png;base64,AA=="), /대기열/);
  await assert.rejects(client(() => new Response("{}", { headers: { "Content-Type": "application/json" } })).requestSuperResolution("data:image/png;base64,AA=="), /결과가 올바르지/);
});

test("store shows a running state, keeps only the latest result and revokes replaced URLs", async () => {
  const revoked = [];
  let next = 0;
  let release;
  const { useUpscaleStore: store } = loadTs("stores/useUpscaleStore.ts", { ...upscaleStoreDeps(),
    zustand: require("zustand"),
    "@/system/create/upscale-mask": { invertMask: () => null, maskHasSelection: () => false },
    "@/system/create/super-resolution": { SUPER_RESOLUTION_SCALE: 2, requestSuperResolution: () => new Promise(resolve => { release = () => resolve(png()); }) },
  }, { URL: { createObjectURL: () => `blob:${++next}`, revokeObjectURL: url => revoked.push(url) } });
  const first = store.getState().runSuperResolution("shot", "/api/assets/a");
  assert.equal(store.getState().results.shot.status, "running");
  await store.getState().runSuperResolution("shot", "/api/assets/a"); // ignored while running
  release(); await first;
  assert.deepEqual({ ...store.getState().results.shot }, { status: "done", run: 1, src: "blob:1", open: true, scale: 2 });
  const second = store.getState().runSuperResolution("shot", "/api/assets/a");
  release(); await second;
  assert.equal(store.getState().results.shot.src, "blob:2");
  assert.deepEqual(revoked, ["blob:1"]);
});

test("mock SR bypasses the endpoint, closes back to the editor and can run again", async () => {
  let requests = 0;
  const revoked = [];
  const { useUpscaleStore: store } = loadTs("stores/useUpscaleStore.ts", { ...upscaleStoreDeps(),
    zustand: require("zustand"),
    "@/system/create/upscale-mask": loadTs("system/create/upscale-mask.ts"),
    "@/system/create/super-resolution": { SUPER_RESOLUTION_SCALE: 2, requestSuperResolution: async () => { requests++; return png(); } },
  }, { URL: { createObjectURL: () => "blob:real", revokeObjectURL: url => revoked.push(url) } });
  await store.getState().runSuperResolution("shot", "/original.png", true);
  assert.equal(store.getState().results.shot.src, "/assets/sr_mockup.png");
  assert.equal(store.getState().results.shot.open, true);
  assert.equal(requests, 0);
  store.getState().closeResult("shot");
  assert.equal(store.getState().results.shot.open, false);
  assert.deepEqual(revoked, []);
  await store.getState().runSuperResolution("shot", "/original.png", true);
  assert.equal(store.getState().results.shot.open, true);
  await store.getState().runSuperResolution("live", "/original.png", false);
  assert.equal(requests, 1);
  assert.equal(store.getState().results.live.src, "blob:real");
  assert.deepEqual(revoked, []);
});

test("reference mock SR requires both masks and preserves the editor draft on close", async () => {
  const { useUpscaleStore: store } = loadTs("stores/useUpscaleStore.ts", { ...upscaleStoreDeps(),
    zustand: require("zustand"),
    "@/system/create/upscale-mask": loadTs("system/create/upscale-mask.ts"),
    "@/system/create/super-resolution": { SUPER_RESOLUTION_SCALE: 2, requestSuperResolution: async () => { throw new Error("mock must not call SR"); } },
  });
  store.getState().setUseReference("shot", true);
  await store.getState().runSuperResolution("shot", "/original.png", true);
  assert.equal(store.getState().results.shot, undefined);
  store.getState().setReference("shot", { id: "ref", name: "ref.png", src: "/reference.png" });
  const mask = { width: 1, height: 1, pixels: new Uint8Array([255]) };
  store.getState().setMask("shot", "target", mask);
  await store.getState().runSuperResolution("shot", "/original.png", true);
  assert.equal(store.getState().results.shot, undefined);
  store.getState().setMask("shot", "reference", mask);
  const draft = store.getState().drafts.shot;
  await store.getState().runSuperResolution("shot", "/original.png", true);
  assert.equal(store.getState().results.shot.status, "done");
  store.getState().closeResult("shot");
  assert.equal(store.getState().drafts.shot, draft);
});

test("super-resolution downloads are named sr-{scale}-{original name}", () => {
  const { superResolutionFileName } = loadTs("system/create/download-images.ts");
  assert.equal(superResolutionFileName(2, "식탁 컷 1"), "sr-2-식탁-컷-1.png");
  assert.equal(superResolutionFileName(4, "a/b:c"), "sr-4-a-b-c.png");
  assert.equal(superResolutionFileName(2, "  "), "sr-2-image.png");
});

test("ref-sr sends four files and renders each mask at its own image's full resolution", async () => {
  const canvases = [];
  const sizes = { "/target": { width: 3000, height: 2000 }, "blob:reference": { width: 1600, height: 1200 } };
  const document = { createElement: () => {
    const canvas = { width: 0, height: 0, drawn: null, data: null,
      getContext: () => ({
        createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        putImageData: image => { canvas.data = image.data; },
        drawImage: (_source, _x, _y, w, h) => { canvas.drawn = { w, h }; },
      }),
      toBlob: callback => callback(new Blob([`mask-${canvas.width}x${canvas.height}`], { type: "image/png" })),
    };
    canvases.push(canvas);
    return canvas;
  } };
  const calls = [];
  const api = loadTs("system/create/super-resolution.ts", {
    "./gpu-client": { gpuFetch: async (path, init) => { calls.push({ path, init }); return new Response(png()); }, gpuError: async () => new Error("gpu") },
  }, {
    document,
    fetch: async url => new Response(new Blob([url], { type: "image/png" })),
    createImageBitmap: async blob => ({ ...sizes[await blob.text()], close() {} }),
    window: { location: { assign() {} } },
  });
  // Editor masks are stored at a reduced size (≤1024 px edge) with the same aspect ratio.
  const targetMask = { width: 1024, height: 683, pixels: new Uint8Array(1024 * 683).fill(255) };
  const referenceMask = { width: 1024, height: 768, pixels: new Uint8Array(1024 * 768) };
  await api.requestReferenceSuperResolution({ targetUrl: "/target", referenceUrl: "blob:reference", targetMask, referenceMask });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, "/api/v1/adarefsr/ref-sr");
  const form = calls[0].init.body;
  assert.equal(await form.get("lq_image").text(), "/target");
  assert.equal(await form.get("ref_image").text(), "blob:reference");
  assert.equal(await form.get("lq_mask").text(), "mask-3000x2000");
  assert.equal(await form.get("ref_mask").text(), "mask-1600x1200");
  assert.equal(form.get("scale"), "2");
  // Source canvases keep the editor mask size; output canvases match each image exactly.
  const outputs = canvases.filter(canvas => canvas.drawn);
  assert.deepEqual(outputs.map(canvas => canvas.drawn), [{ w: 3000, h: 2000 }, { w: 1600, h: 1200 }]);
  assert.equal(canvases.find(canvas => canvas.data)?.data[0], 255);
});

test("store routes a reference draft to ref-sr with its reference and masks", async () => {
  const seen = [];
  const mask = { width: 2, height: 2, pixels: new Uint8Array([255, 0, 0, 0]) };
  const { useUpscaleStore: store } = loadTs("stores/useUpscaleStore.ts", { ...upscaleStoreDeps(),
    zustand: require("zustand"),
    "@/system/create/upscale-mask": { invertMask: () => null, maskHasSelection: value => Boolean(value) },
    "@/system/create/super-resolution": {
      SUPER_RESOLUTION_SCALE: 2,
      requestSuperResolution: async () => { seen.push("sr"); return png(); },
      requestReferenceSuperResolution: async input => { seen.push(input); return png(); },
    },
  }, { URL: { createObjectURL: () => "blob:result", revokeObjectURL() {} } });
  store.setState({ drafts: { shot: { useReference: true, reference: { id: "r", src: "blob:ref", name: "ref.png" }, targetMask: mask, referenceMask: mask } } });
  await store.getState().runSuperResolution("shot", "/api/assets/target");
  assert.equal(seen.length, 1);
  assert.equal(seen[0].targetUrl, "/api/assets/target");
  assert.equal(seen[0].referenceUrl, "blob:ref");
  assert.equal(seen[0].targetMask, mask);
  assert.equal(seen[0].referenceMask, mask);
  assert.equal(store.getState().results.shot.status, "done");
});

test("ref-sr prefers the full-size original reference and sizes its mask to it", async () => {
  const drawn = [];
  const document = { createElement: () => {
    const canvas = { width: 0, height: 0,
      getContext: () => ({ createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {}, drawImage: (_s, _x, _y, w, h) => drawn.push(`${w}x${h}`) }),
      toBlob: callback => callback(new Blob(["mask"], { type: "image/png" })),
    };
    return canvas;
  } };
  const sizes = { "/target": [1024, 1024], "editor-copy": [2048, 1365], original: [6000, 4000] };
  const calls = [];
  const api = loadTs("system/create/super-resolution.ts", {
    "./gpu-client": { gpuFetch: async (path, init) => { calls.push(init.body); return new Response(png()); }, gpuError: async () => new Error("gpu") },
  }, {
    document,
    fetch: async url => new Response(new Blob([url === "blob:copy" ? "editor-copy" : url], { type: "image/png" })),
    createImageBitmap: async blob => { const [width, height] = sizes[await blob.text()]; return { width, height, close() {} }; },
    window: { location: { assign() {} } },
  });
  const mask = { width: 1024, height: 683, pixels: new Uint8Array(1024 * 683) };
  const original = new Blob(["original"], { type: "image/jpeg" });
  await api.requestReferenceSuperResolution({ targetUrl: "/target", referenceUrl: "blob:copy", referenceFile: original, targetMask: mask, referenceMask: mask });
  assert.equal(await calls[0].get("ref_image").text(), "original");
  assert.deepEqual(drawn, ["1024x1024", "6000x4000"]);

  // Formats the server may not decode fall back to the editor copy.
  drawn.length = 0;
  await api.requestReferenceSuperResolution({ targetUrl: "/target", referenceUrl: "blob:copy", referenceFile: new Blob(["original"], { type: "image/avif" }), targetMask: mask, referenceMask: mask });
  assert.equal(await calls[1].get("ref_image").text(), "editor-copy");
  assert.deepEqual(drawn, ["1024x1024", "2048x1365"]);
});

test("cancelling a running SR aborts the request and leaves no result; eviction aborts too", async () => {
  const signals = [];
  const { useUpscaleStore: store } = loadTs("stores/useUpscaleStore.ts", { ...upscaleStoreDeps(),
    zustand: require("zustand"),
    "@/system/create/upscale-mask": { invertMask: () => null, maskHasSelection: () => false },
    "@/system/create/super-resolution": {
      SUPER_RESOLUTION_SCALE: 2,
      superResolutionErrorMessage: error => error.message,
      requestSuperResolution: (_url, signal) => new Promise((_resolve, reject) => {
        signals.push(signal);
        signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      }),
    },
  }, { URL: { createObjectURL: () => "blob:x", revokeObjectURL() {} } });
  const run = store.getState().runSuperResolution("shot", "/a");
  assert.equal(store.getState().results.shot.status, "running");
  store.getState().cancelSuperResolution("shot");
  await run;
  assert.equal(signals[0].aborted, true);
  assert.equal(store.getState().results.shot, undefined);

  ["a", "b", "c"].forEach(key => store.getState().touchSession(key));
  const evicted = store.getState().runSuperResolution("a", "/a");
  store.getState().touchSession("d");
  await evicted;
  assert.equal(signals[1].aborted, true);
  assert.equal(store.getState().results.a, undefined);
});

test("a closed result can be opened again", async () => {
  const { useUpscaleStore: store } = loadTs("stores/useUpscaleStore.ts", { ...upscaleStoreDeps(),
    zustand: require("zustand"),
    "@/system/create/upscale-mask": loadTs("system/create/upscale-mask.ts"),
    "@/system/create/super-resolution": { SUPER_RESOLUTION_SCALE: 2, requestSuperResolution: async () => png() },
  });
  await store.getState().runSuperResolution("shot", "/a", true);
  store.getState().closeResult("shot");
  assert.equal(store.getState().results.shot.open, false);
  store.getState().openResult("shot");
  assert.equal(store.getState().results.shot.open, true);
});

test("reference mode explains what is missing before SR can run", () => {
  const { upscaleBlocker } = loadTs("stores/useUpscaleStore.ts", { ...upscaleStoreDeps(),
    zustand: require("zustand"),
    "@/system/create/upscale-mask": loadTs("system/create/upscale-mask.ts"),
    "@/system/create/super-resolution": { SUPER_RESOLUTION_SCALE: 2 },
  });
  const mask = { width: 1, height: 1, pixels: new Uint8Array([255]) };
  const reference = { id: "r", src: "/r", name: "r.png" };
  assert.equal(upscaleBlocker({ useReference: false, reference: null, targetMask: null, referenceMask: null }), null);
  assert.match(upscaleBlocker({ useReference: true, reference: null, targetMask: null, referenceMask: null }), /참고 이미지를 올려/);
  assert.match(upscaleBlocker({ useReference: true, reference, targetMask: null, referenceMask: null }), /각각 영역/);
  assert.match(upscaleBlocker({ useReference: true, reference, targetMask: mask, referenceMask: null }), /참고 이미지에서/);
  assert.match(upscaleBlocker({ useReference: true, reference, targetMask: null, referenceMask: mask }), /대상 이미지에서/);
  assert.equal(upscaleBlocker({ useReference: true, reference, targetMask: mask, referenceMask: mask }), null);
});

test("timeouts and cancels surface as Korean messages", () => {
  const { superResolutionErrorMessage } = loadTs("system/create/super-resolution.ts", {
    "./gpu-client": { gpuFetch: async () => new Response(), gpuError: async () => new Error("gpu") },
  });
  assert.match(superResolutionErrorMessage(new DOMException("signal timed out", "TimeoutError")), /오래 걸려/);
  assert.match(superResolutionErrorMessage(new DOMException("aborted", "AbortError")), /취소/);
  assert.equal(superResolutionErrorMessage(new Error("GPU 서버 오류")), "GPU 서버 오류");
  assert.equal(superResolutionErrorMessage("x"), "해상도를 개선하지 못했습니다.");
});

test("an SR history entry is named {original}_x{scale} and drops scores and review decisions", () => {
  const { superResolutionShot } = loadTs("system/create/super-resolution-shot.ts");
  const source = {
    id: "run-a", label: "식탁 컷 1", ratio: "4:5", resolution: "1024×1280", status: "done", imageUrl: "/api/assets/source", bookmarked: true,
    fidelity: { status: "scored", score: 90, modelVersion: "v" },
    metadata: { finalPrompt: "p", variationType: "일괄", inputImages: [{ kind: "product", label: "p", imageUrl: "/api/assets/product" }], reviewDecision: { label: "accepted", decidedAt: "x" } },
  };
  const shot = superResolutionShot({ id: "run-a-sr-1", source, imageUrl: "/api/assets/sr", scale: 2, width: 2048, height: 2560, withReference: true, createdAt: "2026-12-07T00:00:00Z" });
  assert.equal(shot.label, "식탁 컷 1_x2");
  assert.equal(shot.imageUrl, "/api/assets/sr");
  assert.equal(shot.resolution, "2048×2560");
  assert.equal(shot.bookmarked, false);
  assert.equal(shot.fidelity, undefined);
  assert.equal(shot.metadata.reviewDecision, undefined);
  assert.equal(shot.metadata.inputImages[0].imageUrl, "/api/assets/product");
  assert.deepEqual({ ...shot.metadata.superResolution }, { sourceShotId: "run-a", scale: 2, withReference: true });
});

test("a shown SR result is uploaded and inserted right after its source shot", async () => {
  const added = [];
  const uploads = [];
  const source = { id: "run-a", label: "컷", ratio: "1:1", resolution: "1024×1024", status: "done", imageUrl: "/api/assets/source", bookmarked: false, metadata: { finalPrompt: "p" } };
  const { useUpscaleStore: store } = loadTs("stores/useUpscaleStore.ts", { ...upscaleStoreDeps({
    "@/system/cloud/client": { uploadFile: async (_blob, name) => { uploads.push(name); return "/api/assets/sr"; } },
    "@/stores/useCreateStore": { useCreateStore: { getState: () => ({ generationHistory: [{ id: "h", shots: [source] }], addDerivedShot: (id, shot) => { added.push([id, shot]); return true; } }) } },
  }),
    zustand: require("zustand"),
    "@/system/create/upscale-mask": { invertMask: () => null, maskHasSelection: () => false },
    "@/system/create/super-resolution": { SUPER_RESOLUTION_SCALE: 2, superResolutionErrorMessage: e => e.message, requestSuperResolution: async () => png() },
  }, { URL: { createObjectURL: () => "blob:result", revokeObjectURL() {} }, createImageBitmap: async () => ({ width: 2048, height: 2048, close() {} }), AbortController });
  await store.getState().runSuperResolution("session", "/api/assets/source", false, "run-a");
  assert.deepEqual(uploads, ["컷_x2.png"]);
  assert.equal(added.length, 1);
  assert.equal(added[0][0], "run-a");
  assert.equal(added[0][1].label, "컷_x2");
  assert.equal(added[0][1].imageUrl, "/api/assets/sr");
  assert.equal(added[0][1].resolution, "2048×2048");
});

test("addDerivedShot inserts after the source in its history and mirrors the visible staging list", async () => {
  const saves = [];
  const { useCreateStore: store } = await import("./lib/load-create-store.mjs").then(({ loadCreateStore }) => loadCreateStore({
    zustand: require("zustand"),
    "@/system/create/generation-library": { saveGenerationHistory: async history => { saves.push(history); } },
    "@/system/create/generation-batch": { newMake: () => ({ id: "initial", kind: "make", quantity: 1 }), cloneBatch: value => value },
  }));
  const shot = id => ({ id, label: id, status: "done", imageUrl: `/api/assets/${id}`, metadata: {} });
  const history = { id: "h", shots: [shot("a"), shot("b")] };
  store.setState({ generationHistory: [history, { id: "other", shots: [shot("z")] }], activeHistoryId: "h", generationShots: history.shots });
  assert.equal(store.getState().addDerivedShot("a", shot("a_x2")), true);
  assert.equal(store.getState().generationHistory[0].shots.map(s => s.id).join(","), "a,a_x2,b");
  assert.equal(store.getState().generationShots.map(s => s.id).join(","), "a,a_x2,b");
  assert.equal(store.getState().generationHistory[1].shots.map(s => s.id).join(","), "z");
  assert.equal(saves.length, 1);
  assert.equal(store.getState().addDerivedShot("missing", shot("x")), false);
});

test("an imported target pair replaces the shot image for ref-sr and is undone as one edit", async () => {
  const seen = [];
  const mask = { width: 2, height: 2, pixels: new Uint8Array([255, 0, 0, 0]) };
  const imported = { width: 2, height: 2, pixels: new Uint8Array([0, 255, 0, 0]) };
  const original = new Blob(["full"], { type: "image/png" });
  const { useUpscaleStore: store } = loadTs("stores/useUpscaleStore.ts", { ...upscaleStoreDeps(),
    zustand: require("zustand"),
    "@/system/create/upscale-mask": { invertMask: () => null, maskHasSelection: value => Boolean(value) },
    "@/system/create/super-resolution": {
      SUPER_RESOLUTION_SCALE: 2,
      requestSuperResolution: async () => { seen.push("sr"); return png(); },
      requestReferenceSuperResolution: async input => { seen.push(input); return png(); },
    },
  }, { URL: { createObjectURL: () => "blob:result", revokeObjectURL() {} } });
  store.setState({ drafts: { shot: { useReference: true, reference: { id: "r", src: "blob:ref", name: "ref.png" }, target: null, targetMask: mask, referenceMask: mask } } });
  store.getState().importMaskPair("shot", "target", { id: "t", src: "blob:imported", name: "saved.png", original }, imported);
  assert.equal(store.getState().drafts.shot.target.src, "blob:imported");
  assert.equal(store.getState().drafts.shot.targetMask, imported);
  await store.getState().runSuperResolution("shot", "/api/assets/target");
  assert.equal(seen[0].targetUrl, "blob:imported");
  assert.equal(seen[0].targetFile, original);
  assert.equal(seen[0].targetMask, imported);
  store.getState().undo("shot");
  assert.equal(store.getState().drafts.shot.target, null);
  assert.equal(store.getState().drafts.shot.targetMask, mask);
});

test("importing a reference pair replaces the reference image and its mask", () => {
  const { useUpscaleStore: store } = loadTs("stores/useUpscaleStore.ts", { ...upscaleStoreDeps(),
    zustand: require("zustand"),
    "@/system/create/upscale-mask": { invertMask: () => null, maskHasSelection: value => Boolean(value) },
    "@/system/create/super-resolution": { SUPER_RESOLUTION_SCALE: 2 },
  }, { URL: { createObjectURL: () => "blob:x", revokeObjectURL() {} } });
  const mask = { width: 1, height: 1, pixels: new Uint8Array([255]) };
  store.getState().importMaskPair("shot", "reference", { id: "r2", src: "blob:saved-ref", name: "saved-ref.png" }, mask);
  const draft = store.getState().drafts.shot;
  assert.equal(draft.reference.src, "blob:saved-ref");
  assert.equal(draft.referenceMask, mask);
  assert.equal(draft.target, null);
});
