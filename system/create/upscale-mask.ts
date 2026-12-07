/** Image-space masks. White selects a pixel; black leaves it unchanged. */
export type SelectionMode = "new" | "add" | "subtract" | "intersect";
export type SelectionTool = "pan" | "lasso" | "rectangle" | "ellipse" | "polygon" | "wand";
/** Tight bounding box of every pixel > 0, as [x0, x1) × [y0, y1). `null` means the mask is empty. */
export type MaskBounds = { x0: number; y0: number; x1: number; y1: number } | null;
/**
 * `bounds` is optional for compatibility: when it is `undefined` the helpers below scan the pixels once
 * and cache the result. Masks are treated as immutable, so never edit `pixels` of a mask after creating it.
 */
export type MaskBitmap = { width: number; height: number; pixels: Uint8Array; bounds?: MaskBounds };
export type ImagePoint = { x: number; y: number };
export const MASK_MAX_EDGE = 1024;

export const SELECTION_TOOLS = [
  { value: "pan", label: "조작 (V)", icon: "pan", key: "v" },
  { value: "lasso", label: "올가미 (Q)", icon: "lasso", key: "q" },
  { value: "wand", label: "자동선택 (W)", icon: "wand", key: "w" },
  { value: "ellipse", label: "타원 (E)", icon: "ellipse", key: "e" },
  { value: "rectangle", label: "사각형 (R)", icon: "rectangle", key: "r" },
  { value: "polygon", label: "다각형 (T)", icon: "polygon", key: "t" },
] as const;

export function selectionMode(base: SelectionMode, tool: SelectionTool, ctrl: boolean, shift: boolean): SelectionMode {
  if (tool === "rectangle" || tool === "ellipse") return base;
  return ctrl ? "subtract" : shift ? "add" : base;
}

export function selectionCursor(tool: SelectionTool, mode: SelectionMode): string {
  if (tool === "pan") return "default";
  const kind = tool === "lasso" ? "lasso" : tool === "wand" ? "wand" : "crosshair";
  const suffix = mode === "add" ? "-add" : mode === "subtract" ? "-subtract" : "";
  const hotspot = kind === "lasso" ? "5 18" : kind === "wand" ? "20 4" : "12 12";
  return `url("/assets/upscale/${kind}-cursor${suffix}.svg") ${hotspot}, crosshair`;
}

export function shapeBounds(start: ImagePoint, end: ImagePoint, centered: boolean, square: boolean): [ImagePoint, ImagePoint] {
  let dx = end.x - start.x, dy = end.y - start.y;
  if (square) { const edge = Math.max(Math.abs(dx), Math.abs(dy)); dx = (dx < 0 ? -1 : 1) * edge; dy = (dy < 0 ? -1 : 1) * edge; }
  return [centered ? { x: start.x - dx, y: start.y - dy } : start, { x: start.x + dx, y: start.y + dy }];
}

export function snapPolygon(points: ImagePoint[], point: ImagePoint, scale: number) {
  return points.length >= 3 && Math.hypot(point.x - points[0].x, point.y - points[0].y) <= 8 / scale ? points[0] : point;
}

export function appendLassoPoint(points: ImagePoint[], point: ImagePoint): ImagePoint[] {
  const last = points.at(-1);
  return last && Math.hypot(point.x - last.x, point.y - last.y) < .001 ? points : [...points, point];
}


// ---------------------------------------------------------------------------------------------
// Bounds
// ---------------------------------------------------------------------------------------------

const scannedBounds = new WeakMap<MaskBitmap, MaskBounds>();

/** Tight bounds of the pixels > 0 inside `region` (default: the whole mask). Rows are scanned from both ends. */
export function scanMaskBounds(
  pixels: Uint8Array, width: number, height: number,
  region: Exclude<MaskBounds, null> = { x0: 0, y0: 0, x1: width, y1: height },
): MaskBounds {
  const { x0, y0, x1, y1 } = region;
  let minX = x1, maxX = x0 - 1, minY = -1, maxY = -1;
  for (let y = y0; y < y1; y++) {
    const row = y * width;
    let left = x0;
    while (left < x1 && !pixels[row + left]) left++;
    if (left === x1) continue;
    let right = x1 - 1;
    while (!pixels[row + right]) right--;
    if (minY < 0) minY = y;
    maxY = y;
    if (left < minX) minX = left;
    if (right > maxX) maxX = right;
  }
  return minY < 0 ? null : { x0: minX, y0: minY, x1: maxX + 1, y1: maxY + 1 };
}

/** Bounds stored on the mask, or scanned once and cached for masks created without them. */
export function maskBounds(mask: MaskBitmap | null | undefined): MaskBounds {
  if (!mask) return null;
  if (mask.bounds !== undefined) return mask.bounds;
  let bounds = scannedBounds.get(mask);
  if (bounds === undefined) {
    bounds = scanMaskBounds(mask.pixels, mask.width, mask.height);
    scannedBounds.set(mask, bounds);
  }
  return bounds;
}

/** O(1) when the mask carries `bounds` (every mask this module creates does); otherwise one cached scan. */
export function maskHasSelection(mask: MaskBitmap | null | undefined): boolean {
  return maskBounds(mask) !== null;
}

/** Same as `maskHasSelection`; kept for existing callers. */
export function hasSelection(mask: MaskBitmap | null | undefined): boolean {
  return maskBounds(mask) !== null;
}

/** Returns the mask itself when it already carries bounds, otherwise a copy with bounds attached. */
export function withMaskBounds(mask: MaskBitmap): MaskBitmap {
  return mask.bounds !== undefined ? mask : { ...mask, bounds: maskBounds(mask) };
}

export function unionBounds(a: MaskBounds, b: MaskBounds): MaskBounds {
  if (!a) return b;
  if (!b) return a;
  return { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
}

export function intersectBounds(a: MaskBounds, b: MaskBounds): MaskBounds {
  if (!a || !b) return null;
  const x0 = Math.max(a.x0, b.x0), y0 = Math.max(a.y0, b.y0), x1 = Math.min(a.x1, b.x1), y1 = Math.min(a.y1, b.y1);
  return x0 < x1 && y0 < y1 ? { x0, y0, x1, y1 } : null;
}

// ---------------------------------------------------------------------------------------------
// Outline
// ---------------------------------------------------------------------------------------------

/** Two outgoing-edge slots per lattice vertex of the mask's bounding box, reused between calls. */
let edgeSlots = new Int32Array(0);
/** Turn preference at saddle vertices, indexed by turn (0 straight, 1 right, 2 back, 3 left). */
const TURN_RANK = [1, 0, 3, 2];

/**
 * Closed, continuous contours keep dash phase intact across pixel edges and corners.
 * `epsilon` (mask pixels) simplifies each contour with Douglas–Peucker; pass 0 for exact pixel edges.
 */
export function maskOutline(mask: MaskBitmap | null, epsilon = .75): string {
  const bounds = maskBounds(mask);
  if (!mask || !bounds) return "";
  const { width, pixels } = mask, { x0, y0 } = bounds;
  const boxWidth = bounds.x1 - x0, boxHeight = bounds.y1 - y0, stride = boxWidth + 1, vertices = stride * (boxHeight + 1);
  if (edgeSlots.length < vertices * 2) edgeSlots = new Int32Array(vertices * 2);
  const slots = edgeSlots;
  slots.fill(-1, 0, vertices * 2);
  let remaining = 0;
  const add = (start: number, end: number) => {
    const slot = start * 2;
    if (slots[slot] < 0) slots[slot] = end; else slots[slot + 1] = end;
    remaining++;
  };
  for (let y = 0; y < boxHeight; y++) {
    const row = (y + y0) * width + x0, up = row - width, down = row + width;
    const hasUp = y > 0, hasDown = y < boxHeight - 1;
    for (let x = 0; x < boxWidth; x++) {
      if (pixels[row + x] < 128) continue;
      const v = y * stride + x;
      if (!hasUp || pixels[up + x] < 128) add(v, v + 1);
      if (x === boxWidth - 1 || pixels[row + x + 1] < 128) add(v + 1, v + stride + 1);
      if (!hasDown || pixels[down + x] < 128) add(v + stride + 1, v + stride);
      if (x === 0 || pixels[row + x - 1] < 128) add(v + stride, v);
    }
  }
  const direction = (a: number, b: number) => b === a + 1 ? 0 : b === a + stride ? 1 : b === a - 1 ? 2 : 3;
  const paths: string[] = [];
  const contour: number[] = [];
  let scan = 0;
  while (remaining) {
    while (slots[scan * 2] < 0) scan++;
    const start = scan;
    contour.length = 0; contour.push(start);
    let current = start, previousDirection = -1;
    do {
      const slot = current * 2, first = slots[slot], second = slots[slot + 1];
      if (first < 0) break;
      let next = first;
      if (second >= 0 && previousDirection >= 0
        && TURN_RANK[(direction(current, second) - previousDirection + 4) % 4] < TURN_RANK[(direction(current, first) - previousDirection + 4) % 4]) {
        next = second; slots[slot + 1] = -1;
      } else {
        slots[slot] = second; slots[slot + 1] = -1;
      }
      remaining--;
      const nextDirection = direction(current, next);
      if (nextDirection === previousDirection && contour.length > 1) contour[contour.length - 1] = next;
      else contour.push(next);
      previousDirection = nextDirection; current = next;
    } while (current !== start);
    if (contour.at(-1) === start) contour.pop();
    const kept = simplifyClosed(contour, stride, epsilon);
    let path = "";
    for (let i = 0; i < kept.length; i++) {
      const point = kept[i];
      path += `${i ? "L" : "M"}${point % stride + x0} ${Math.floor(point / stride) + y0}`;
    }
    paths.push(path + "Z");
  }
  return paths.join("");
}

/** Iterative Douglas–Peucker over a closed ring of lattice indices; falls back to the input if it would collapse. */
function simplifyClosed(ring: number[], stride: number, epsilon: number): number[] {
  const count = ring.length;
  if (epsilon <= 0 || count <= 4) return ring.slice();
  const px = (i: number) => ring[i % count] % stride, py = (i: number) => Math.floor(ring[i % count] / stride);
  let far = 0, farDistance = -1;
  for (let i = 1; i < count; i++) {
    const dx = px(i) - px(0), dy = py(i) - py(0), distance = dx * dx + dy * dy;
    if (distance > farDistance) { farDistance = distance; far = i; }
  }
  const keep = new Uint8Array(count + 1);
  keep[0] = keep[far] = keep[count] = 1;
  const limit = epsilon * epsilon, stack = [0, far, far, count];
  while (stack.length) {
    const last = stack.pop()!, first = stack.pop()!;
    if (last - first < 2) continue;
    const ax = px(first), ay = py(first), bx = px(last), by = py(last);
    const dx = bx - ax, dy = by - ay, length = dx * dx + dy * dy;
    let worst = -1, worstDistance = limit;
    for (let i = first + 1; i < last; i++) {
      const x = px(i) - ax, y = py(i) - ay;
      const t = length ? Math.max(0, Math.min(1, (x * dx + y * dy) / length)) : 0;
      const ex = x - t * dx, ey = y - t * dy, distance = ex * ex + ey * ey;
      if (distance > worstDistance) { worstDistance = distance; worst = i; }
    }
    if (worst < 0) continue;
    keep[worst] = 1;
    stack.push(first, worst, worst, last);
  }
  const result: number[] = [];
  for (let i = 0; i < count; i++) if (keep[i]) result.push(ring[i]);
  return result.length >= 3 ? result : ring.slice();
}

// ---------------------------------------------------------------------------------------------
// Mask algebra
// ---------------------------------------------------------------------------------------------

export function maskSize(width: number, height: number) {
  const ratio = Math.min(1, MASK_MAX_EDGE / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * ratio)), height: Math.max(1, Math.round(height * ratio)) };
}

export function invertMask(mask: MaskBitmap | null, width: number, height: number): MaskBitmap {
  const sameSize = mask?.width === width && mask.height === height;
  const pixels = new Uint8Array(width * height).fill(255);
  const source = sameSize ? maskBounds(mask) : null;
  if (!source) return { width, height, pixels, bounds: pixels.length ? { x0: 0, y0: 0, x1: width, y1: height } : null };
  const original = mask!.pixels;
  for (let y = source.y0; y < source.y1; y++) {
    const row = y * width;
    for (let i = row + source.x0, end = row + source.x1; i < end; i++) pixels[i] = 255 - original[i];
  }
  return { width, height, pixels, bounds: scanMaskBounds(pixels, width, height) };
}

/** subtract(a, b) = round(a × (1 − b/255)), tabulated on first use (64 KB). */
let subtractTable: Uint8Array | null = null;
function subtractLookup() {
  if (subtractTable) return subtractTable;
  subtractTable = new Uint8Array(65536);
  for (let a = 0; a < 256; a++) for (let b = 0; b < 256; b++) subtractTable[a << 8 | b] = Math.round(a * (1 - b / 255));
  return subtractTable;
}

/** Only the bounding boxes of the two masks are visited; everything outside is copied or left zero. */
export function combineMasks(previous: MaskBitmap | null, next: MaskBitmap, mode: SelectionMode): MaskBitmap {
  const nextBounds = maskBounds(next);
  if (mode === "new") return withMaskBounds(next);
  const { width, height } = next, size = next.pixels.length;
  const before = previous && previous.width === width && previous.height === height && previous.pixels.length === size ? previous : null;
  const beforeBounds = maskBounds(before);
  const a = before?.pixels, b = next.pixels;
  if (mode === "add") {
    if (!beforeBounds) return withMaskBounds(next);
    if (!nextBounds) return before!;
    const pixels = a!.slice();
    for (let y = nextBounds.y0; y < nextBounds.y1; y++) {
      const row = y * width;
      for (let i = row + nextBounds.x0, end = row + nextBounds.x1; i < end; i++) if (b[i] > pixels[i]) pixels[i] = b[i];
    }
    return { width, height, pixels, bounds: unionBounds(beforeBounds, nextBounds) };
  }
  if (mode === "subtract") {
    if (!beforeBounds) return { width, height, pixels: new Uint8Array(size), bounds: null };
    const overlap = intersectBounds(beforeBounds, nextBounds);
    if (!overlap) return before!;
    const pixels = a!.slice(), table = subtractLookup();
    for (let y = overlap.y0; y < overlap.y1; y++) {
      const row = y * width;
      for (let i = row + overlap.x0, end = row + overlap.x1; i < end; i++) if (b[i]) pixels[i] = table[pixels[i] << 8 | b[i]];
    }
    return { width, height, pixels, bounds: scanMaskBounds(pixels, width, height, beforeBounds) };
  }
  const pixels = new Uint8Array(size), overlap = intersectBounds(beforeBounds, nextBounds);
  if (!overlap) return { width, height, pixels, bounds: null };
  for (let y = overlap.y0; y < overlap.y1; y++) {
    const row = y * width;
    for (let i = row + overlap.x0, end = row + overlap.x1; i < end; i++) pixels[i] = a![i] < b[i] ? a![i] : b[i];
  }
  return { width, height, pixels, bounds: scanMaskBounds(pixels, width, height, overlap) };
}

// ---------------------------------------------------------------------------------------------
// Magic wand
// ---------------------------------------------------------------------------------------------

/** Buffers reused between clicks. `wandHard` is always left zeroed. */
let fillStack = new Int32Array(1024);
let wandHard = new Uint8Array(0);
let blurRows = new Uint16Array(0);
let ninthTable: Uint8Array | null = null;
function ninthLookup() {
  if (ninthTable) return ninthTable;
  ninthTable = new Uint8Array(255 * 9 + 1);
  for (let total = 0; total < ninthTable.length; total++) ninthTable[total] = Math.round(total / 9);
  return ninthTable;
}

/** RGB tolerance on the decoded image, with optional four-neighbour connectivity (scanline fill). */
export function selectColor(
  rgba: Uint8ClampedArray, width: number, height: number, x: number, y: number,
  tolerance: number, contiguous: boolean, antialias: boolean,
): MaskBitmap {
  x = Math.max(0, Math.min(width - 1, Math.floor(x)));
  y = Math.max(0, Math.min(height - 1, Math.floor(y)));
  const size = width * height, start = y * width + x, seed = start * 4;
  if (!rgba[seed + 3]) return { width, height, pixels: new Uint8Array(size), bounds: null };
  const red = rgba[seed], green = rgba[seed + 1], blue = rgba[seed + 2];
  const matches = (index: number) => {
    const i = index * 4;
    return rgba[i + 3] !== 0 && Math.abs(rgba[i] - red) <= tolerance
      && Math.abs(rgba[i + 1] - green) <= tolerance && Math.abs(rgba[i + 2] - blue) <= tolerance;
  };
  // With antialiasing the hard mask is only an intermediate, so it lives in a reused buffer.
  if (antialias && wandHard.length < size) wandHard = new Uint8Array(size);
  const hard = antialias ? wandHard : new Uint8Array(size);
  let minX = width, maxX = -1, minY = height, maxY = -1;
  if (!contiguous) {
    for (let row = 0; row < height; row++) {
      const offset = row * width;
      for (let column = 0; column < width; column++) {
        if (!matches(offset + column)) continue;
        hard[offset + column] = 255;
        if (column < minX) minX = column;
        if (column > maxX) maxX = column;
        if (row < minY) minY = row;
        maxY = row;
      }
    }
  } else {
    let stack = fillStack, top = 0;
    stack[top++] = start;
    while (top) {
      const index = stack[--top];
      if (hard[index]) continue;
      const row = (index / width) | 0, rowStart = row * width, rowEnd = rowStart + width;
      let left = index, right = index;
      while (left > rowStart && !hard[left - 1] && matches(left - 1)) left--;
      while (right + 1 < rowEnd && !hard[right + 1] && matches(right + 1)) right++;
      hard.fill(255, left, right + 1);
      if (left - rowStart < minX) minX = left - rowStart;
      if (right - rowStart > maxX) maxX = right - rowStart;
      if (row < minY) minY = row;
      if (row > maxY) maxY = row;
      for (let pass = 0; pass < 2; pass++) {
        const offset = pass ? width : -width;
        if (pass ? row === height - 1 : row === 0) continue;
        let inRun = false;
        for (let i = left + offset, end = right + offset; i <= end; i++) {
          if (!hard[i] && matches(i)) {
            if (!inRun) {
              if (top === stack.length) { const grown = new Int32Array(stack.length * 2); grown.set(stack); stack = fillStack = grown; }
              stack[top++] = i; inRun = true;
            }
          } else inRun = false;
        }
      }
    }
  }
  const bounds: MaskBounds = maxX < 0 ? null : { x0: minX, y0: minY, x1: maxX + 1, y1: maxY + 1 };
  if (!antialias) return { width, height, pixels: hard, bounds };
  const pixels = new Uint8Array(size);
  if (!bounds) return { width, height, pixels, bounds: null };
  // 3×3 box blur with edge clamping, done as two 1-D passes over the box grown by one pixel.
  const x0 = Math.max(0, bounds.x0 - 1), x1 = Math.min(width, bounds.x1 + 1);
  const y0 = Math.max(0, bounds.y0 - 1), y1 = Math.min(height, bounds.y1 + 1);
  const rowsFrom = Math.max(0, y0 - 1), rowsTo = Math.min(height, y1 + 1), span = x1 - x0;
  if (blurRows.length < span * (rowsTo - rowsFrom)) blurRows = new Uint16Array(span * (rowsTo - rowsFrom));
  const sums = blurRows, ninth = ninthLookup(), lastColumn = width - 1, lastRow = height - 1;
  for (let row = rowsFrom; row < rowsTo; row++) {
    const offset = row * width, out = (row - rowsFrom) * span - x0;
    for (let column = x0; column < x1; column++) {
      sums[out + column] = hard[offset + (column ? column - 1 : 0)] + hard[offset + column] + hard[offset + (column < lastColumn ? column + 1 : lastColumn)];
    }
  }
  for (let row = y0; row < y1; row++) {
    const above = ((row ? row - 1 : 0) - rowsFrom) * span - x0, here = (row - rowsFrom) * span - x0;
    const below = ((row < lastRow ? row + 1 : lastRow) - rowsFrom) * span - x0, offset = row * width;
    for (let column = x0; column < x1; column++) pixels[offset + column] = ninth[sums[above + column] + sums[here + column] + sums[below + column]];
  }
  for (let row = bounds.y0; row < bounds.y1; row++) hard.fill(0, row * width + bounds.x0, row * width + bounds.x1);
  return { width, height, pixels, bounds: { x0, y0, x1, y1 } };
}


export function pointInImage(
  point: ImagePoint, viewport: { width: number; height: number }, image: { width: number; height: number },
  view: { scale: number; x: number; y: number },
): ImagePoint {
  const fit = Math.min((viewport.width - 48) / image.width, (viewport.height - 48) / image.height);
  const scale = Math.max(.001, fit) * view.scale;
  return {
    x: (point.x - viewport.width / 2 - view.x) / scale + image.width / 2,
    y: (point.y - viewport.height / 2 - view.y) / scale + image.height / 2,
  };
}
