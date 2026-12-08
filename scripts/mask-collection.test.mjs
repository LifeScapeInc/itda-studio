import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { loadTs } from "./lib/load-ts.mjs";

const require = createRequire(import.meta.url);
const masks = loadTs("system/create/upscale-mask.ts");
const mask = pixels => ({ width: pixels.length, height: 1, pixels: new Uint8Array(pixels) });

function loadStore({ fetched = [], db = new Map() } = {}) {
  const collection = loadTs("system/create/mask-collection.ts");
  const store = loadTs("stores/useMaskCollectionStore.ts", {
    zustand: require("zustand"),
    "@/system/create/upscale-mask": masks,
    "@/system/create/mask-collection": {
      storedMask: collection.storedMask,
      loadMaskCollection: async () => [...db.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      putMaskCollectionEntry: async entry => { db.set(entry.id, entry); },
      deleteMaskCollectionEntry: async id => { db.delete(id); },
    },
  }, {
    crypto: { randomUUID: (() => { let next = 0; return () => `pair-${++next}`; })() },
    fetch: async src => { fetched.push(src); return new Response(new Blob(["image"], { type: "image/png" })); },
  });
  return { store: store.useMaskCollectionStore, db, fetched };
}

test("saving a mask stores the image and a detached copy of the mask as one pair", async () => {
  const { store, db, fetched } = loadStore();
  const target = mask([0, 255, 128]);
  const entry = await store.getState().save({ side: "target", name: "식탁 컷", src: "/api/assets/shot", mask: target });
  assert.equal(entry.side, "target");
  assert.equal(entry.name, "식탁 컷");
  assert.deepEqual(fetched, ["/api/assets/shot"]);
  assert.equal(entry.image.type, "image/png");
  target.pixels[1] = 0;
  assert.deepEqual([...db.get(entry.id).mask.pixels], [0, 255, 128]);
  assert.equal(store.getState().entries[0], entry);
});

test("a reference pair keeps the original file without fetching, and empty masks are not saved", async () => {
  const { store, db, fetched } = loadStore();
  const original = new Blob(["full"], { type: "image/jpeg" });
  const entry = await store.getState().save({ side: "reference", name: "ref.jpg", image: original, src: "blob:reduced", mask: mask([255]) });
  assert.equal(entry.image, original);
  assert.equal(fetched.length, 0);
  assert.equal(await store.getState().save({ side: "reference", name: "x", src: "blob:x", mask: mask([0, 0]) }), null);
  assert.equal(await store.getState().save({ side: "reference", name: "x", src: "blob:x", mask: null }), null);
  assert.equal(db.size, 1);
});

test("the collection loads newest first and removes entries", async () => {
  const db = new Map([
    ["a", { id: "a", createdAt: "2026-12-01T00:00:00Z" }],
    ["b", { id: "b", createdAt: "2026-12-02T00:00:00Z" }],
  ]);
  const { store } = loadStore({ db });
  await store.getState().load();
  assert.equal(store.getState().status, "ready");
  assert.deepEqual(store.getState().entries.map(entry => entry.id), ["b", "a"]);
  await store.getState().remove("b");
  assert.deepEqual(store.getState().entries.map(entry => entry.id), ["a"]);
  assert.equal(db.has("b"), false);
});
