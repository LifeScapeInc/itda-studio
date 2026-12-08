import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { loadTs } from "./lib/load-ts.mjs";

const require = createRequire(import.meta.url);
const MB = 1024 * 1024;
class CloudError extends Error { constructor(message, status = 500) { super(message); this.status = status; } }

test("the browser uploads large files in 1MB chunks and small files through /api/assets", async () => {
  const requests = [];
  const fetch = async (url, init = {}) => {
    requests.push([init.method, url, init.headers?.["x-studio-chunk"], init.body?.size]);
    if (url === "/api/assets/uploads" && init.method === "PUT") return new Response(null, { status: 204 });
    if (url === "/api/assets/uploads") return Response.json({ url: "/api/assets/joined" });
    return Response.json({ url: "/api/assets/small" });
  };
  const { uploadFile } = loadTs("system/cloud/client.ts", {}, { fetch, crypto: { randomUUID: () => "11111111-1111-4111-8111-111111111111" } });
  assert.equal(await uploadFile(new Blob([new Uint8Array(4 * MB + 10)], { type: "image/png" }), "컷_x2.png"), "/api/assets/joined");
  assert.deepEqual(requests.map(([method, , part, size]) => [method, part, size]), [
    ["PUT", "0", MB], ["PUT", "1", MB], ["PUT", "2", MB], ["PUT", "3", MB], ["PUT", "4", 10], ["POST", undefined, undefined],
  ]);
  requests.length = 0;
  assert.equal(await uploadFile(new Blob(["x"], { type: "image/png" }), "mask.png"), "/api/assets/small");
  assert.deepEqual(requests.map(([method, url]) => [method, url]), [["POST", "/api/assets"]]);
});

function loadAssets(objects) {
  const calls = { deletes: 0, stored: [] };
  const assets = loadTs("system/server/cloud-assets.ts", {
    "server-only": {},
    "node:crypto": require("node:crypto"),
    sharp: () => ({}),
    "./cloud-db": { CloudError, cloudConfig: () => ({ workspace: "ws", owner: "owner" }), list: async () => [], db: async () => {} },
    "./r2": { r2Request: async (method, _bucket, key, body) => {
      if (method === "PUT") { objects.set(key, body); return new Response(null); }
      if (method === "DELETE") { calls.deletes++; objects.delete(key); return new Response(null); }
      return new Response(objects.get(key));
    } },
  }, { process: { env: { R2_BUCKET_NAME: "bucket" } } });
  return { assets, calls };
}

test("the server keeps chunks in temporary R2 keys, then joins them and removes them", async () => {
  const objects = new Map();
  const { assets, calls } = loadAssets(objects);
  const id = "11111111-1111-4111-8111-111111111111";
  const chunk = (part, bytes) => new Request("http://app/api/assets/uploads", { method: "PUT", headers: { "x-studio-upload-id": id, "x-studio-chunk": String(part) }, body: bytes, duplex: "half" });
  await assets.uploadAssetChunk(chunk(0, Buffer.from("hello ")));
  await assets.uploadAssetChunk(chunk(1, Buffer.from("world")));
  assert.deepEqual([...objects.keys()], [`asset-uploads/ws/${id}/0`, `asset-uploads/ws/${id}/1`]);
  await assert.rejects(assets.uploadAssetChunk(chunk(25, Buffer.from("x"))), /조각 번호/);
  await assert.rejects(assets.uploadAssetChunk(chunk(0, Buffer.alloc(MB + 1))), /너무 큽니다/);
  // storeAsset itself is covered elsewhere; here its unsupported-type error shows the joined bytes reached it.
  await assert.rejects(assets.finishAssetUpload({ id, parts: 2, type: "application/x-unknown", name: "x" }), /지원하지 않는 파일/);
  assert.equal(objects.size, 0);
  assert.equal(calls.deletes, 25);
});
