import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./lib/load-ts.mjs";
import { upscaleStoreDeps } from "./lib/upscale-store-deps.mjs";
import { create } from "zustand";

const masks = loadTs("system/create/upscale-mask.ts");
const { combineMasks, selectColor, pointInImage, hasSelection, maskSize } = masks;
const storeModule = loadTs("stores/useUpscaleStore.ts", { ...upscaleStoreDeps(), zustand: { create }, "@/system/create/upscale-mask": masks, "@/system/create/super-resolution": { requestSuperResolution: async () => new Blob() } });
const bitmap = pixels => ({ width: pixels.length, height: 1, pixels: new Uint8Array(pixels) });

test("selection operations preserve unrelated regions and correctly intersect/subtract", () => {
  const a = bitmap([255, 0, 128, 255]), b = bitmap([0, 255, 255, 128]);
  assert.deepEqual([...combineMasks(a, b, "new").pixels], [0, 255, 255, 128]);
  assert.deepEqual([...combineMasks(a, b, "add").pixels], [255, 255, 255, 255]);
  assert.deepEqual([...combineMasks(a, b, "subtract").pixels], [255, 0, 0, 127]);
  assert.deepEqual([...combineMasks(a, b, "intersect").pixels], [0, 0, 128, 128]);
  assert.equal(hasSelection(combineMasks(null, b, "subtract")), false);
  assert.equal(hasSelection(combineMasks(null, b, "intersect")), false);
  assert.equal(hasSelection(combineMasks(bitmap([1]), b, "intersect")), false);
});

test("magic wand distinguishes connected pixels from the same color elsewhere", () => {
  const rgba = new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 0, 255, 255, 0, 0, 255]);
  assert.deepEqual([...selectColor(rgba, 3, 1, 0, 0, 0, true, false).pixels], [255, 0, 0]);
  assert.deepEqual([...selectColor(rgba, 3, 1, 0, 0, 0, false, false).pixels], [255, 0, 255]);
  assert.deepEqual([...selectColor(rgba, 3, 1, 0, 0, 255, true, false).pixels], [255, 255, 255]);
  rgba[3] = 0;
  assert.equal(hasSelection(selectColor(rgba, 3, 1, 0, 0, 255, false, false)), false);
});

test("image coordinates remain stable after zooming, panning and resizing the viewport", () => {
  const image = { width: 1000, height: 500 }, viewport = { width: 548, height: 548 };
  const center = pointInImage({ x: 274, y: 274 }, viewport, image, { scale: 1, x: 0, y: 0 });
  assert.equal(center.x, 500); assert.equal(center.y, 250);
  const transformed = pointInImage({ x: 324, y: 254 }, viewport, image, { scale: 2, x: 50, y: -20 });
  assert.equal(transformed.x, 500); assert.equal(transformed.y, 250);
  assert.equal(maskSize(4000, 2000).width, 1024); assert.equal(maskSize(4000, 2000).height, 512);
});

test("reference-assisted readiness requires both nonempty masks; replacing an image clears its mask", () => {
  const { useUpscaleStore: store, canPrepareUpscale, EMPTY_UPSCALE_DRAFT } = storeModule;
  store.setState({ drafts: {} });
  assert.equal(canPrepareUpscale(EMPTY_UPSCALE_DRAFT), true);
  store.getState().setUseReference("one", true);
  assert.equal(canPrepareUpscale(store.getState().drafts.one), false);
  store.getState().setReference("one", { src: "data:image/png;base64,test", name: "one.png" });
  store.getState().setMask("one", "target", bitmap([255]));
  store.getState().setMask("one", "reference", bitmap([255]));
  assert.equal(canPrepareUpscale(store.getState().drafts.one), true);
  store.getState().setReference("one", { src: "other", name: "two.png" });
  assert.equal(store.getState().drafts.one.referenceMask, null);
  assert.equal(canPrepareUpscale(store.getState().drafts.one), false);
  store.getState().setUseReference("two", false);
  assert.equal((store.getState().drafts.two ?? EMPTY_UPSCALE_DRAFT).targetMask, null);
  assert.equal(hasSelection(store.getState().drafts.one.targetMask), true);
});

test("upscale selection accepts exactly one completed image and isolates image revisions/projects", () => {
  const { upscaleSelection } = storeModule;
  const state = { selectedShotIds: ["a"], selectedShotId: "a", workspaceProjectId: "p", activeHistoryId: "h", generationShots: [{ id: "a", status: "done", imageUrl: "first" }] };
  const first = upscaleSelection(state);
  assert.ok(first);
  assert.equal(upscaleSelection({ ...state, selectedShotIds: ["a", "b"] }), null);
  assert.equal(upscaleSelection({ ...state, selectedShotIds: [] }), null);
  assert.notEqual(upscaleSelection({ ...state, workspaceProjectId: "other" }).key, first.key);
  assert.notEqual(upscaleSelection({ ...state, generationShots: [{ ...state.generationShots[0], imageUrl: "second" }] }).key, first.key);
});

test("tool shortcuts use the requested order and temporary modes preserve the base option", () => {
  assert.equal(masks.SELECTION_TOOLS.map(tool => tool.key).join(""), "vqwert");
  assert.equal(masks.SELECTION_TOOLS.map(tool => tool.value).join(","), "pan,lasso,wand,ellipse,rectangle,polygon");
  assert.equal(masks.selectionMode("intersect", "lasso", true, false), "subtract");
  assert.equal(masks.selectionMode("new", "wand", false, true), "add");
  assert.equal(masks.selectionMode("intersect", "polygon", false, false), "intersect");
  assert.equal(masks.selectionMode("new", "rectangle", true, true), "new");
  assert.equal(masks.selectionMode("add", "ellipse", true, false), "add");
});

test("selection cursors reflect add/subtract modes and retain their click hotspots", () => {
  for (const [tool, kind, hotspot] of [["lasso", "lasso", "5 18"], ["wand", "wand", "20 4"], ["rectangle", "crosshair", "12 12"], ["ellipse", "crosshair", "12 12"], ["polygon", "crosshair", "12 12"]]) {
    assert.equal(masks.selectionCursor(tool, "add"), `url("/assets/upscale/${kind}-cursor-add.svg") ${hotspot}, crosshair`);
    assert.equal(masks.selectionCursor(tool, "subtract"), `url("/assets/upscale/${kind}-cursor-subtract.svg") ${hotspot}, crosshair`);
    assert.equal(masks.selectionCursor(tool, "new"), masks.selectionCursor(tool, "intersect"));
  }
  assert.match(masks.selectionCursor("lasso", masks.selectionMode("new", "lasso", false, true)), /cursor-add/);
  assert.match(masks.selectionCursor("wand", masks.selectionMode("new", "wand", true, false)), /cursor-subtract/);
  assert.equal(masks.selectionCursor("pan", "add"), "default");
});

test("centered square/circle bounds preserve the initial point as center in every quadrant", () => {
  const start = { x: 50, y: 50 };
  for (const end of [{ x: 70, y: 60 }, { x: 30, y: 60 }, { x: 70, y: 40 }, { x: 30, y: 40 }]) {
    const [a, b] = masks.shapeBounds(start, end, true, true);
    assert.equal((a.x + b.x) / 2, 50); assert.equal((a.y + b.y) / 2, 50);
    assert.equal(Math.abs(a.x - b.x), 40); assert.equal(Math.abs(a.y - b.y), 40);
  }
  const [a, b] = masks.shapeBounds(start, { x: 70, y: 60 }, false, false);
  assert.equal(a.x, 50); assert.equal(a.y, 50); assert.equal(b.x, 70); assert.equal(b.y, 60);
});

test("polygon snapping uses an eight-screen-pixel radius independently of image zoom", () => {
  const points = [{ x: 20, y: 20 }, { x: 80, y: 20 }, { x: 80, y: 80 }];
  assert.equal(masks.snapPolygon(points, { x: 23, y: 20 }, 2), points[0]);
  assert.notEqual(masks.snapPolygon(points, { x: 25, y: 20 }, 2), points[0]);
  assert.equal(masks.snapPolygon(points, { x: 35, y: 20 }, .5), points[0]);
  assert.notEqual(masks.snapPolygon(points.slice(0, 2), { x: 20, y: 20 }, 1), points[0]);
});

test("mask contours contain only the outside perimeter, including image-edge selections", () => {
  const path = masks.maskOutline(bitmap([255, 255]));
  assert.equal(path, "M0 0L2 0L2 1L0 1Z");
  assert.equal(masks.maskOutline(null), "");
  assert.equal(masks.maskOutline(bitmap([0, 0])), "");
});

test("mask outline traces continuous closed paths for holes and separate diagonal regions", () => {
  const ring = masks.maskOutline({ width: 3, height: 3, pixels: new Uint8Array([255,255,255,255,0,255,255,255,255]) });
  assert.equal((ring.match(/M/g) ?? []).length, 2);
  assert.equal((ring.match(/Z/g) ?? []).length, 2);
  const diagonal = masks.maskOutline({ width: 2, height: 2, pixels: new Uint8Array([255,0,0,255]) });
  assert.equal((diagonal.match(/M/g) ?? []).length, 2);
  assert.equal((diagonal.match(/Z/g) ?? []).length, 2);
});

test("multiple lasso strokes extend a single path, preserve the endpoint and snap to its first point", () => {
  const start = { x: 10, y: 10 }, release = { x: 50, y: 20 };
  let points = masks.appendLassoPoint([start], release);
  assert.equal(masks.appendLassoPoint(points, release), points);
  points = masks.appendLassoPoint(points, { x: 70, y: 50 });
  assert.equal(points[0], start);
  assert.equal(points[1], release);
  const snapped = masks.snapPolygon(points, { x: 12, y: 12 }, 1);
  assert.equal(snapped, start);
  points = masks.appendLassoPoint(points, snapped);
  assert.equal(points.at(-1), points[0]);
});

test("undo/redo restores edits to both images and reference changes in chronological order", () => {
  const store = storeModule.useUpscaleStore;
  store.setState({ drafts: {}, histories: {}, historyRevision: 0 });
  const target = bitmap([255, 0]), reference = bitmap([0, 255]);
  store.getState().setMask("edit", "target", target);
  store.getState().setReference("edit", { src: "image-a", name: "a.png" });
  store.getState().setMask("edit", "reference", reference);
  store.getState().setReference("edit", { src: "image-b", name: "b.png" });
  store.getState().undo("edit");
  assert.equal(store.getState().drafts.edit.reference.src, "image-a");
  assert.equal(store.getState().drafts.edit.referenceMask, reference);
  store.getState().undo("edit");
  assert.equal(store.getState().drafts.edit.referenceMask, null);
  assert.equal(store.getState().drafts.edit.targetMask, target);
  store.getState().redo("edit");
  assert.equal(store.getState().drafts.edit.referenceMask, reference);
  assert.equal(store.getState().historyRevision, 3);
  store.getState().setMask("edit", "target", null);
  assert.equal(store.getState().histories.edit.future.length, 0);
});

test("edit history is capped at ten, isolates images, and ignores no-op edits", () => {
  const store = storeModule.useUpscaleStore;
  store.setState({ drafts: {}, histories: {}, historyRevision: 0 });
  store.getState().setMask("one", "target", null);
  assert.equal(store.getState().histories.one, undefined);
  for (let i = 1; i <= 12; i++) store.getState().setMask("one", "target", bitmap([i]));
  store.getState().setMask("two", "target", bitmap([200]));
  assert.equal(store.getState().histories.one.past.length, 10);
  for (let i = 0; i < 11; i++) store.getState().undo("one");
  assert.equal(store.getState().drafts.one.targetMask.pixels[0], 2);
  assert.equal(store.getState().drafts.two.targetMask.pixels[0], 200);
  assert.equal(store.getState().histories.one.future.length, 10);
  for (let i = 0; i < 11; i++) store.getState().redo("one");
  assert.equal(store.getState().drafts.one.targetMask.pixels[0], 12);
  assert.equal(store.getState().histories.one.past.length, 10);
  assert.equal(store.getState().histories.one.future.length, 0);
});

test("clear selection targets the active image, cancels drafts, and can be undone", () => {
  const store = storeModule.useUpscaleStore;
  store.setState({ drafts: {}, histories: {}, historyRevision: 0, activeSide: "reference" });
  const mask = bitmap([255]);
  store.getState().setMask("clear", "target", mask);
  store.getState().clearSelection("clear");
  assert.equal(store.getState().drafts.clear.targetMask, null);
  assert.equal(store.getState().historyRevision, 1);
  store.getState().undo("clear");
  assert.equal(store.getState().drafts.clear.targetMask, mask);
  store.getState().setReference("clear", { src: "ref", name: "ref.png" });
  store.getState().setMask("clear", "reference", mask);
  store.getState().clearSelection("clear");
  assert.equal(store.getState().drafts.clear.referenceMask, null);
  assert.equal(store.getState().drafts.clear.targetMask, mask);
});

test("inversion complements mask alpha and inverting an empty selection selects the whole image", () => {
  const original = bitmap([0, 64, 128, 255]);
  const inverted = masks.invertMask(original, 4, 1);
  assert.deepEqual([...inverted.pixels], [255, 191, 127, 0]);
  assert.deepEqual([...masks.invertMask(inverted, 4, 1).pixels], [...original.pixels]);
  assert.deepEqual([...masks.invertMask(null, 2, 2).pixels], [255, 255, 255, 255]);
});

test("inversion uses active image dimensions, supports undo/redo and rejects stale reference dimensions", () => {
  const store = storeModule.useUpscaleStore;
  store.setState({ drafts: {}, histories: {}, imageSizes: {}, activeSide: "target", historyRevision: 0 });
  store.getState().setUseReference("invert", true);
  store.getState().setImageSize("invert", "target", { src: "target", width: 2, height: 1 });
  store.getState().invertSelection("invert");
  assert.deepEqual([...store.getState().drafts.invert.targetMask.pixels], [255, 255]);
  store.getState().undo("invert");
  assert.equal(store.getState().drafts.invert.targetMask, null);
  store.getState().redo("invert");
  assert.deepEqual([...store.getState().drafts.invert.targetMask.pixels], [255, 255]);
  store.getState().setReference("invert", { src: "ref-new", name: "ref.png" });
  store.getState().setActiveSide("reference");
  store.getState().setImageSize("invert", "reference", { src: "ref-old", width: 4, height: 4 });
  assert.equal(storeModule.getInvertTarget(store.getState(), "invert"), null);
  store.getState().setImageSize("invert", "reference", { src: "ref-new", width: 1, height: 3 });
  store.getState().invertSelection("invert");
  assert.deepEqual([...store.getState().drafts.invert.referenceMask.pixels], [255, 255, 255]);
  assert.deepEqual([...store.getState().drafts.invert.targetMask.pixels], [255, 255]);
});

// ---------------------------------------------------------------------------------------------
// Mask engine: bounds, bbox-limited algebra, wand, outline simplification, canvas helpers
// ---------------------------------------------------------------------------------------------

function seeded(seed) { return () => (seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32; }

/** The pre-optimisation algorithms, kept as references for exact-output checks. */
const reference = {
  combine(previous, next, mode) {
    if (mode === "new") return next.pixels;
    const sameSize = previous?.width === next.width && previous.height === next.height;
    return next.pixels.map((b, i) => {
      const a = sameSize ? previous.pixels[i] : 0;
      return mode === "add" ? Math.max(a, b) : mode === "subtract" ? Math.round(a * (1 - b / 255)) : Math.min(a, b);
    });
  },
  wand(rgba, width, height, x, y, tolerance, contiguous, antialias) {
    const start = y * width + x, seed = start * 4, pixels = new Uint8Array(width * height);
    if (!rgba[seed + 3]) return pixels;
    const matches = i => rgba[i * 4 + 3] > 0 && Math.max(...[0, 1, 2].map(c => Math.abs(rgba[i * 4 + c] - rgba[seed + c]))) <= tolerance;
    if (!contiguous) pixels.forEach((_, i) => { if (matches(i)) pixels[i] = 255; });
    else {
      const stack = [start], visited = new Set([start]);
      while (stack.length) {
        const i = stack.pop(); if (!matches(i)) continue; pixels[i] = 255;
        for (const j of [i % width ? i - 1 : -1, i % width < width - 1 ? i + 1 : -1, i - width, i + width])
          if (j >= 0 && j < pixels.length && !visited.has(j)) { visited.add(j); stack.push(j); }
      }
    }
    if (!antialias) return pixels;
    const clamp = (v, max) => Math.max(0, Math.min(max - 1, v));
    return pixels.map((_, i) => {
      let total = 0; const px = i % width, py = Math.floor(i / width);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) total += pixels[clamp(py + dy, height) * width + clamp(px + dx, width)];
      return Math.round(total / 9);
    });
  },
};

function blobImage(random, width, height) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  const blobs = Array.from({ length: 4 }, () => [random() * width, random() * height, random() * width / 3, [random() * 255, random() * 255, random() * 255]]);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let color = [20, 20, 20];
    for (const [cx, cy, r, c] of blobs) if ((x - cx) ** 2 + (y - cy) ** 2 < r * r) color = c;
    const i = (y * width + x) * 4;
    rgba[i] = color[0] + random() * 6; rgba[i + 1] = color[1]; rgba[i + 2] = color[2]; rgba[i + 3] = random() < .03 ? 0 : 255;
  }
  return rgba;
}

const box = bounds => bounds && { x0: bounds.x0, y0: bounds.y0, x1: bounds.x1, y1: bounds.y1 };
const scanned = mask => box(masks.scanMaskBounds(mask.pixels, mask.width, mask.height));

test("every mask the engine creates carries exact bounds, and maskHasSelection trusts them", () => {
  const empty = { width: 2, height: 1, pixels: new Uint8Array([0, 9]), bounds: null };
  assert.equal(masks.maskHasSelection(empty), false, "stored bounds are used without scanning");
  assert.equal(masks.maskHasSelection({ width: 2, height: 1, pixels: new Uint8Array([0, 9]) }), true, "masks without bounds fall back to a scan");
  assert.equal(masks.maskHasSelection(null), false);
  assert.deepEqual(box(masks.maskBounds(bitmap([0, 3, 0, 7, 0]))), { x0: 1, y0: 0, x1: 4, y1: 1 });
  assert.deepEqual(masks.withMaskBounds(bitmap([0, 0])).bounds, null);
  assert.deepEqual(box(masks.invertMask(null, 3, 2).bounds), { x0: 0, y0: 0, x1: 3, y1: 2 });
  const full = { width: 2, height: 2, pixels: new Uint8Array([255, 255, 255, 0]) };
  assert.deepEqual(box(masks.invertMask(full, 2, 2).bounds), { x0: 1, y0: 1, x1: 2, y1: 2 });
});

test("bbox-limited combine, invert and magic wand match the reference algorithms exactly", () => {
  const random = seeded(11);
  for (let round = 0; round < 30; round++) {
    const width = 1 + Math.floor(random() * 40), height = 1 + Math.floor(random() * 40), rgba = blobImage(random, width, height);
    for (const [contiguous, antialias] of [[true, false], [true, true], [false, false], [false, true]]) {
      const x = Math.floor(random() * width), y = Math.floor(random() * height), tolerance = Math.floor(random() * 60);
      const wand = selectColor(rgba, width, height, x, y, tolerance, contiguous, antialias);
      assert.deepEqual([...wand.pixels], [...reference.wand(rgba, width, height, x, y, tolerance, contiguous, antialias)]);
      assert.deepEqual(box(wand.bounds), scanned(wand));
      const other = selectColor(rgba, width, height, Math.floor(random() * width), Math.floor(random() * height), tolerance, !contiguous, !antialias);
      for (const mode of ["new", "add", "subtract", "intersect"]) for (const previous of [wand, { ...wand, bounds: undefined }, null]) {
        const result = combineMasks(previous, other, mode);
        assert.deepEqual([...result.pixels], [...reference.combine(previous, other, mode)], mode);
        assert.deepEqual(box(masks.maskBounds(result)), scanned(result), `${mode} bounds`);
      }
      const inverted = masks.invertMask(wand, width, height);
      assert.deepEqual([...inverted.pixels], wand.pixels.map(v => 255 - v).reduce((a, v) => (a.push(v), a), []));
      assert.deepEqual(box(inverted.bounds), scanned(inverted));
    }
  }
});

test("magic wand reuses its scratch buffers without leaking state between clicks", () => {
  const rgba = new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255]);
  const first = selectColor(rgba, 2, 2, 0, 0, 0, true, true);
  const second = selectColor(rgba, 2, 2, 1, 0, 0, true, true);
  assert.notEqual(first.pixels, second.pixels);
  assert.deepEqual([...second.pixels], [...reference.wand(rgba, 2, 2, 1, 0, 0, true, true)]);
  assert.deepEqual([...selectColor(rgba, 2, 2, 0, 0, 0, true, true).pixels], [...first.pixels]);
});

test("simplified outlines keep the exact pixel outline's vertices and reduce staircases", () => {
  const size = 64, pixels = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if ((x - 31.5) ** 2 + (y - 31.5) ** 2 < 28 ** 2) pixels[y * size + x] = 255;
  const disc = { width: size, height: size, pixels };
  const vertices = path => [...path.matchAll(/[ML](\d+) (\d+)/g)].map(m => `${m[1]},${m[2]}`);
  const exact = masks.maskOutline(disc, 0), simplified = masks.maskOutline(disc);
  assert.ok(vertices(simplified).length < vertices(exact).length / 2, `${vertices(simplified).length} vs ${vertices(exact).length}`);
  const lattice = new Set(vertices(exact));
  for (const vertex of vertices(simplified)) assert.ok(lattice.has(vertex), vertex);
  assert.equal(masks.maskOutline(bitmap([255, 255])), "M0 0L2 0L2 1L0 1Z");
  const offset = { width: 4, height: 3, pixels: new Uint8Array([0, 0, 0, 0, 0, 255, 255, 0, 0, 0, 0, 0]) };
  assert.equal(masks.maskOutline(offset), "M1 1L3 1L3 2L1 2Z", "contours inside the bounds keep image coordinates");
});

/** Minimal 2D context: axis-aligned fillRect under translate, enough to check region bookkeeping. */
class FakeCanvas {
  constructor(width = 0, height = 0) { this.width = width; this.height = height; this.ops = []; }
  getContext() { return this.context ??= fakeContext(this); }
}

function fakeContext(canvas) {
  canvas.buffer ??= new Uint8ClampedArray(0);
  const resize = () => { if (canvas.buffer.length !== canvas.width * canvas.height * 4) canvas.buffer = new Uint8ClampedArray(canvas.width * canvas.height * 4); };
  let tx = 0, ty = 0;
  return {
    setTransform() { tx = ty = 0; }, translate(x, y) { tx += x; ty += y; }, rotate(angle) { assert.equal(angle, 0); },
    clearRect(x, y, w, h) { resize(); canvas.ops.push(["clear", x, y, w, h]); for (let j = y; j < y + h; j++) canvas.buffer.fill(0, (j * canvas.width + x) * 4, (j * canvas.width + x + w) * 4); },
    fillRect(x, y, w, h) {
      resize();
      for (let j = Math.max(0, y + ty); j < Math.min(canvas.height, y + ty + h); j++)
        for (let i = Math.max(0, x + tx); i < Math.min(canvas.width, x + tx + w); i++) canvas.buffer.fill(255, (j * canvas.width + i) * 4, (j * canvas.width + i) * 4 + 4);
    },
    getImageData(x, y, w, h) {
      resize(); canvas.ops.push(["read", x, y, w, h]);
      const data = new Uint8ClampedArray(w * h * 4);
      for (let j = 0; j < h; j++) data.set(canvas.buffer.subarray(((y + j) * canvas.width + x) * 4, ((y + j) * canvas.width + x + w) * 4), j * w * 4);
      return { width: w, height: h, data };
    },
    createImageData(w, h) { return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; },
    putImageData(image, dx, dy, x, y, w, h) { canvas.ops.push(["put", x, y, w, h]); canvas.lastImage = image; },
  };
}

test("rasterSelection reads back only the shape's box and places it at image coordinates", () => {
  const canvasModule = loadTs("system/create/upscale-canvas.ts", { "./upscale-mask": masks }, { OffscreenCanvas: FakeCanvas });
  const shape = { tool: "rectangle", points: [{ x: 5, y: 2 }, { x: 8, y: 4 }], paths: [], angle: 0 };
  assert.deepEqual(box(canvasModule.selectionRegion(shape, 10, 6)), { x0: 4, y0: 1, x1: 9, y1: 5 });
  const mask = canvasModule.rasterSelection(shape, 10, 6, false);
  const expected = Array.from({ length: 60 }, (_, i) => i % 10 >= 5 && i % 10 < 8 && i >= 20 && i < 40 ? 255 : 0);
  assert.deepEqual([...mask.pixels], expected);
  assert.deepEqual(box(mask.bounds), { x0: 5, y0: 2, x1: 8, y1: 4 });
  const outside = canvasModule.rasterSelection({ tool: "lasso", points: [{ x: 20, y: 20 }, { x: 30, y: 20 }, { x: 30, y: 30 }], paths: [], angle: 0 }, 10, 6, true);
  assert.equal(outside.bounds, null);
  assert.equal(canvasModule.selectionRegion({ tool: "polygon", points: [{ x: 1, y: 1 }, { x: 2, y: 2 }], paths: [], angle: 0 }, 10, 6), null);
});

test("mask overlay reuses its ImageData, writes 32-bit pixels and uploads only the dirty box", () => {
  const { drawMaskOverlay } = loadTs("system/create/upscale-canvas.ts", { "./upscale-mask": masks });
  const canvas = new FakeCanvas();
  const mask = { width: 4, height: 2, pixels: new Uint8Array([0, 255, 0, 0, 0, 0, 0, 128]) };
  drawMaskOverlay(canvas, mask, 4, 2);
  const image = canvas.lastImage, alpha = [...image.data].filter((_, i) => i % 4 === 3);
  assert.deepEqual(alpha, [61, 0, 61, 61, 61, 61, 61, 30]);
  assert.ok([...image.data].every((value, i) => i % 4 === 3 || value === 0));
  assert.deepEqual(canvas.ops.at(-1), ["put", 0, 0, 4, 2]);
  const sizeSetter = canvas.width;
  drawMaskOverlay(canvas, mask, 4, 2);
  assert.equal(canvas.ops.filter(op => op[0] === "put").length, 1, "same mask is not redrawn");
  const moved = { width: 4, height: 2, pixels: new Uint8Array([0, 0, 0, 0, 255, 0, 0, 0]) };
  drawMaskOverlay(canvas, moved, 4, 2);
  assert.equal(canvas.lastImage, image, "ImageData is reused");
  assert.equal(canvas.width, sizeSetter);
  assert.deepEqual(canvas.ops.at(-1), ["put", 0, 0, 4, 2], "dirty box is the union of old and new bounds");
  assert.deepEqual([...image.data].filter((_, i) => i % 4 === 3), [61, 61, 61, 61, 0, 61, 61, 61]);
  drawMaskOverlay(canvas, { width: 4, height: 2, pixels: new Uint8Array(8), bounds: null }, 4, 2);
  assert.deepEqual(canvas.ops.at(-1)[0], "clear");
  const small = { width: 4, height: 2, pixels: new Uint8Array([0, 0, 0, 0, 0, 0, 0, 255]) };
  drawMaskOverlay(canvas, small, 4, 2);
  assert.deepEqual(canvas.ops.at(-1), ["put", 0, 0, 4, 2], "a cleared canvas is fully repainted");
  drawMaskOverlay(canvas, { width: 4, height: 2, pixels: new Uint8Array([0, 0, 0, 0, 0, 0, 255, 0]) }, 4, 2);
  assert.deepEqual(canvas.ops.at(-1), ["put", 2, 1, 2, 1]);
});
