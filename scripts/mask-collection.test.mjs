import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { loadTs } from "./lib/load-ts.mjs";

const require = createRequire(import.meta.url);
const masks = loadTs("system/create/upscale-mask.ts");
const mask = pixels => ({ width: pixels.length, height: 1, pixels: new Uint8Array(pixels) });

function loadStore({ rows = [] } = {}) {
  const calls = { uploads: [], cloudImages: [], puts: [], deletes: [], encoded: [] };
  const { useMaskCollectionStore: store } = loadTs("stores/useMaskCollectionStore.ts", {
    zustand: require("zustand"),
    "@/system/create/upscale-mask": masks,
    "@/system/create/super-resolution": { maskToPng: async (value, width, height) => { calls.encoded.push([[...value.pixels], width, height]); return new Blob(["mask"], { type: "image/png" }); } },
    "@/system/cloud/client": {
      uploadFile: async (_blob, name) => { calls.uploads.push(name); return `/api/assets/upload-${calls.uploads.length}`; },
      cloudImage: async src => { calls.cloudImages.push(src); return src; },
    },
    "@/system/create/mask-collection": {
      loadMaskCollection: async () => rows,
      putMaskCollectionEntry: async entry => { calls.puts.push(entry); },
      deleteMaskCollectionEntry: async id => { calls.deletes.push(id); },
    },
  }, { crypto: { randomUUID: () => "00000000-0000-4000-a000-000000000001" } });
  return { store, calls };
}

test("saving a target mask uploads the mask PNG and reuses the shot asset as the pair image", async () => {
  const { store, calls } = loadStore();
  const target = mask([0, 255, 128]);
  const entry = await store.getState().save({ side: "target", name: "식탁 컷", src: "/api/assets/shot", mask: target });
  assert.deepEqual(calls.encoded, [[[0, 255, 128], 3, 1]]);
  assert.deepEqual(calls.uploads, ["식탁 컷_mask.png"]);
  assert.deepEqual(calls.cloudImages, ["/api/assets/shot"]);
  assert.equal(calls.puts.length, 1);
  assert.deepEqual({ ...calls.puts[0] }, { id: "00000000-0000-4000-a000-000000000001", name: "식탁 컷", side: "target", imageUrl: "/api/assets/shot", maskUrl: "/api/assets/upload-1", maskWidth: 3, maskHeight: 1 });
  assert.equal(entry.side, "target");
  assert.equal(store.getState().entries[0], entry);
});

test("a reference pair uploads its original file, and empty masks are not saved", async () => {
  const { store, calls } = loadStore();
  const entry = await store.getState().save({ side: "reference", name: "ref.jpg", image: new Blob(["full"]), src: "blob:reduced", mask: mask([255]) });
  assert.deepEqual(calls.uploads, ["ref.jpg_mask.png", "ref.jpg"]);
  assert.equal(entry.imageUrl, "/api/assets/upload-2");
  assert.equal(calls.cloudImages.length, 0);
  assert.equal(await store.getState().save({ side: "reference", name: "x", src: "blob:x", mask: mask([0, 0]) }), null);
  assert.equal(await store.getState().save({ side: "reference", name: "x", src: "blob:x", mask: null }), null);
  assert.equal(calls.puts.length, 1);
});

test("the collection loads from the cloud and removes entries", async () => {
  const { store, calls } = loadStore({ rows: [{ id: "b" }, { id: "a" }] });
  await store.getState().load();
  assert.equal(store.getState().status, "ready");
  assert.deepEqual(store.getState().entries.map(entry => entry.id), ["b", "a"]);
  await store.getState().remove("b");
  assert.deepEqual(store.getState().entries.map(entry => entry.id), ["a"]);
  assert.deepEqual(calls.deletes, ["b"]);
});
