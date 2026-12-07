import { maskBounds, scanMaskBounds, type ImagePoint, type MaskBitmap, type MaskBounds, type SelectionTool } from "./upscale-mask";

export type SelectionShape = {
  tool: SelectionTool;
  points: ImagePoint[];
  paths: ImagePoint[][];
  angle: number;
};

type Context2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** One scratch canvas for every rasterisation; it only grows, and only the shape's box is cleared and read. */
let scratch: { canvas: OffscreenCanvas | HTMLCanvasElement; context: Context2D } | null = null;

function scratchContext(width: number, height: number): Context2D {
  if (!scratch) {
    const canvas = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(width, height) : document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    scratch = { canvas, context: canvas.getContext("2d", { willReadFrequently: true }) as Context2D };
  } else if (scratch.canvas.width < width || scratch.canvas.height < height) {
    scratch.canvas.width = Math.max(scratch.canvas.width, width);
    scratch.canvas.height = Math.max(scratch.canvas.height, height);
  }
  const { context } = scratch;
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, width, height);
  return context;
}

/** Integer pixel box (clamped to the image, grown by one pixel for antialiasing) that the shape can touch. */
export function selectionRegion(shape: SelectionShape, width: number, height: number): MaskBounds {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const include = (x: number, y: number) => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };
  if (shape.tool === "rectangle" || shape.tool === "ellipse") {
    const a = shape.points[0], b = shape.points.at(-1);
    if (!a || !b) return null;
    const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2, halfWidth = Math.abs(a.x - b.x) / 2, halfHeight = Math.abs(a.y - b.y) / 2;
    const cos = Math.abs(Math.cos(shape.angle)), sin = Math.abs(Math.sin(shape.angle));
    const extentX = halfWidth * cos + halfHeight * sin, extentY = halfWidth * sin + halfHeight * cos;
    include(cx - extentX, cy - extentY); include(cx + extentX, cy + extentY);
  } else {
    for (const path of [...shape.paths, shape.points]) {
      if (path.length < 3) continue;
      for (const point of path) include(point.x, point.y);
    }
  }
  if (!(maxX >= minX && maxY >= minY)) return null;
  const x0 = Math.max(0, Math.floor(minX) - 1), y0 = Math.max(0, Math.floor(minY) - 1);
  const x1 = Math.min(width, Math.ceil(maxX) + 1), y1 = Math.min(height, Math.ceil(maxY) + 1);
  return x0 < x1 && y0 < y1 ? { x0, y0, x1, y1 } : null;
}

/**
 * Canvas2D fills are already antialiased, so no supersampling is needed; with `antialias` off the
 * coverage is thresholded at 50 %. Only the shape's bounding box is drawn and read back.
 */
export function rasterSelection(shape: SelectionShape, width: number, height: number, antialias: boolean): MaskBitmap {
  const pixels = new Uint8Array(width * height);
  const region = selectionRegion(shape, width, height);
  if (!region) return { width, height, pixels, bounds: null };
  const regionWidth = region.x1 - region.x0, regionHeight = region.y1 - region.y0;
  const context = scratchContext(regionWidth, regionHeight);
  context.translate(-region.x0, -region.y0);
  context.fillStyle = "white";
  const polygon = (points: ImagePoint[]) => {
    if (points.length < 3) return;
    context.beginPath(); context.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) context.lineTo(points[i].x, points[i].y);
    context.closePath(); context.fill();
  };
  if (shape.tool === "rectangle" || shape.tool === "ellipse") {
    const a = shape.points[0], b = shape.points.at(-1)!;
    const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2, w = Math.abs(a.x - b.x), h = Math.abs(a.y - b.y);
    context.translate(cx, cy); context.rotate(shape.angle);
    if (shape.tool === "rectangle") context.fillRect(-w / 2, -h / 2, w, h);
    else { context.beginPath(); context.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2); context.fill(); }
  } else {
    for (const path of shape.paths) polygon(path);
    polygon(shape.points);
  }
  const rgba = context.getImageData(0, 0, regionWidth, regionHeight).data;
  for (let y = 0; y < regionHeight; y++) {
    const source = y * regionWidth * 4 + 3, target = (y + region.y0) * width + region.x0;
    if (antialias) for (let x = 0; x < regionWidth; x++) pixels[target + x] = rgba[source + x * 4];
    else for (let x = 0; x < regionWidth; x++) pixels[target + x] = rgba[source + x * 4] >= 128 ? 255 : 0;
  }
  return { width, height, pixels, bounds: scanMaskBounds(pixels, width, height, region) };
}

// ---------------------------------------------------------------------------------------------
// Overlay
// ---------------------------------------------------------------------------------------------

/** Darkening of unselected pixels: alpha = round((255 − mask) × 0.24), black RGB. */
const OVERLAY_ALPHA = Uint8Array.from({ length: 256 }, (_, value) => Math.round((255 - value) * .24));
const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
const OVERLAY_WORD = Uint32Array.from(OVERLAY_ALPHA, alpha => LITTLE_ENDIAN ? alpha * 0x1000000 : alpha);

type OverlayState = {
  image: ImageData;
  words: Uint32Array;
  /** Region of `image` that currently differs from the plain "nothing selected" fill. */
  written: MaskBounds;
  /** Mask the canvas currently shows, or null when the canvas is blank. */
  shown: MaskBitmap | null;
};
const overlays = new WeakMap<HTMLCanvasElement, OverlayState>();

/**
 * Keeps one ImageData per canvas, never reassigns the canvas size unless it changes, rewrites only
 * the previous and current mask bounds, and uploads only that dirty rectangle.
 */
export function drawMaskOverlay(canvas: HTMLCanvasElement, mask: MaskBitmap | null, width: number, height: number) {
  let state = overlays.get(canvas);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width; canvas.height = height;
    state = undefined; overlays.delete(canvas);
  }
  const context = canvas.getContext("2d")!;
  const bounds = mask && mask.width === width && mask.height === height ? maskBounds(mask) : null;
  if (!bounds) {
    if (state?.shown) { context.clearRect(0, 0, width, height); state.shown = null; }
    return;
  }
  if (state?.shown === mask) return;
  if (!state) {
    const image = context.createImageData(width, height);
    const words = new Uint32Array(image.data.buffer, image.data.byteOffset, width * height);
    words.fill(OVERLAY_WORD[0]);
    state = { image, words, written: null, shown: null };
    overlays.set(canvas, state);
  }
  const { words } = state, pixels = mask!.pixels, previous = state.written;
  if (previous) for (let y = previous.y0; y < previous.y1; y++) words.fill(OVERLAY_WORD[0], y * width + previous.x0, y * width + previous.x1);
  for (let y = bounds.y0; y < bounds.y1; y++) {
    const row = y * width;
    for (let i = row + bounds.x0, end = row + bounds.x1; i < end; i++) words[i] = OVERLAY_WORD[pixels[i]];
  }
  const dirty = state.shown && previous ? {
    x0: Math.min(previous.x0, bounds.x0), y0: Math.min(previous.y0, bounds.y0),
    x1: Math.max(previous.x1, bounds.x1), y1: Math.max(previous.y1, bounds.y1),
  } : { x0: 0, y0: 0, x1: width, y1: height };
  context.putImageData(state.image, 0, 0, dirty.x0, dirty.y0, dirty.x1 - dirty.x0, dirty.y1 - dirty.y0);
  state.written = bounds; state.shown = mask;
}
