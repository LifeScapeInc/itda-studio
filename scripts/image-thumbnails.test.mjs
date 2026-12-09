import { test } from "node:test";
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { loadTs } from "./lib/load-ts.mjs";

const id = "11111111-1111-4111-a111-111111111111";
const widths = loadTs("system/images/image-widths.ts");
class CloudError extends Error { constructor(message, status = 500) { super(message); this.status = status; } }

test("requested widths snap up to fixed widths, past the largest to the original", () => {
  assert.equal(widths.snapImageWidth(54), 64);
  assert.equal(widths.snapImageWidth(64), 64);
  assert.equal(widths.snapImageWidth(750), 1080);
  assert.equal(widths.snapImageWidth(3840), null);
  assert.equal(widths.assetImageUrl(`/api/assets/${id}`, 336), `/api/assets/${id}?w=384`);
  assert.equal(widths.assetImageUrl(`/api/assets/${id}`, 3840), `/api/assets/${id}`);
});

test("static images use a pre-generated thumbnail only when it is smaller than the original", () => {
  const src = "/assets/create/detail_1.webp";
  assert.equal(widths.staticImageUrl(src, 220, 1024), "/assets/create/_thumbs/detail_1.w256.webp");
  assert.equal(widths.staticImageUrl(src, 1080, 1024), src);
  assert.equal(widths.staticImageUrl(src, 3840, 1024), src);
});

test("every thumbnail the manifest implies exists on disk", () => {
  const manifest = JSON.parse(readFileSync(new URL("../system/images/static-thumbnails.json", import.meta.url), "utf8"));
  assert.ok(Object.keys(manifest).length > 0);
  const missing = [];
  for (const [src, original] of Object.entries(manifest))
    for (const width of widths.IMAGE_WIDTHS.filter(w => w < original)) {
      const path = widths.staticThumbnailPath(src, width);
      if (!existsSync(new URL(`../public${path}`, import.meta.url))) missing.push(path);
    }
  assert.deepEqual(missing, []);
});

function variants({ row, cached = null }) {
  const calls = [];
  let resizes = 0;
  const sharp = () => {
    const chain = { rotate: () => chain, resize: options => { chain.width = options.width; return chain; }, webp: () => chain,
      toBuffer: async () => { resizes++; await new Promise(setImmediate); return Buffer.from(`resized-${chain.width}`); } };
    return chain;
  };
  const api = loadTs("system/server/cloud-assets.ts", {
    "server-only": {}, "node:crypto": crypto, sharp,
    "./r2": { r2Request: async (method, bucket, key) => {
      calls.push(`${method} ${key}`);
      if (method === "GET" && key.endsWith(".webp")) {
        if (!cached) throw new CloudError("missing", 502);
        return new Response(cached);
      }
      return new Response(method === "GET" ? "original" : null);
    } },
    "./cloud-db": { CloudError, db: async () => undefined, cloudConfig: () => ({ workspace: "workspace", owner: "owner" }), list: async () => [row] },
  }, { Date });
  return { api, calls, resizes: () => resizes };
}

const image = { id, bucket: "b", object_key: "k/original", mime_type: "image/png", width: 2048, height: 2048 };

test("a missing variant is resized once for concurrent requests and cached in R2", async () => {
  const s = variants({ row: image });
  const [first, second] = await Promise.all([s.api.readAssetVariant(id, 256), s.api.readAssetVariant(id, 256)]);
  assert.equal(first.toString(), "resized-256");
  assert.equal(second.toString(), "resized-256");
  assert.equal(s.resizes(), 1);
  assert.deepEqual(s.calls, ["GET k/original.w256.webp", "GET k/original", "PUT k/original.w256.webp"]);
});

test("a cached variant is served from R2 without resizing", async () => {
  const s = variants({ row: image, cached: "cached-bytes" });
  assert.equal((await s.api.readAssetVariant(id, 640)).toString(), "cached-bytes");
  assert.equal(s.resizes(), 0);
  assert.deepEqual(s.calls, ["GET k/original.w640.webp"]);
});

test("small, animated and non-image assets fall back to the original", async () => {
  for (const row of [{ ...image, width: 200 }, { ...image, mime_type: "image/gif" }, { ...image, mime_type: "application/pdf" }]) {
    const s = variants({ row });
    assert.equal(await s.api.readAssetVariant(id, 256), null);
    assert.deepEqual(s.calls, []);
  }
});
