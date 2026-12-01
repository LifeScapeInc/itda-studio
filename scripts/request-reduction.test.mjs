import { test } from "node:test";
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { createRequire } from "node:module";
import { loadTs } from "./lib/load-ts.mjs";
import { z } from "zod";

const require = createRequire(import.meta.url);
const id = "11111111-1111-4111-a111-111111111111";
class CloudError extends Error { constructor(message, status = 500) { super(message); this.status = status; } }

function assets(rows) {
  const queries = [];
  const api = loadTs("system/server/cloud-assets.ts", {
    "server-only": {}, "node:crypto": crypto, sharp: {}, "./r2": { r2Request: async () => new Response(null) },
    "./cloud-db": {
      CloudError, db: async () => undefined,
      cloudConfig: () => ({ workspace: "workspace", owner: "owner" }),
      list: async (table, query) => { queries.push(`${table}?${query}`); await new Promise(setImmediate); return rows(); },
    },
  }, { Date });
  return { ...api, queries };
}

test("concurrent and repeated asset lookups share one database query", async () => {
  const s = assets(() => [{ id, bucket: "b", object_key: "k", mime_type: "image/png" }]);
  const [first, second] = await Promise.all([s.getAsset(id), s.getAsset(id)]);
  assert.equal(first.object_key, "k"); assert.equal(second.object_key, "k");
  await s.getAsset(id);
  assert.equal(s.queries.length, 1);
});

test("missing assets are not cached as found", async () => {
  let rows = [];
  const s = assets(() => rows);
  await assert.rejects(s.getAsset(id), error => error.status === 404);
  rows = [{ id, bucket: "b", object_key: "k", mime_type: "image/png" }];
  assert.equal((await s.getAsset(id)).object_key, "k");
  assert.equal(s.queries.length, 2);
});

test("pending brand analysis polls with backoff and stops after the time limit", async () => {
  const delays = [];
  let now = 0;
  let requests = 0;
  const pending = [];
  const { useBrandAnalysisStore: store } = loadTs("stores/useBrandAnalysisStore.ts", {
    zustand: require("zustand"),
    "@/system/cloud/client": { cloudRequest: async () => { requests++; return { status: "running" }; } },
    "@/system/brand/brand-analysis": loadTs("system/brand/brand-analysis.ts", { zod: { z } }),
  }, {
    Date: { now: () => now },
    setTimeout: (callback, ms) => { delays.push(ms); pending.push(callback); return pending.length; },
    clearTimeout: () => undefined,
  });
  await store.getState().load("brand");
  // Run queued polls while advancing the clock by each requested delay.
  while (pending.length) {
    now += delays.at(-1);
    await pending.shift()();
    await new Promise(setImmediate);
  }
  assert.deepEqual(delays.slice(0, 6), [2500, 5000, 10000, 20000, 30000, 30000]);
  assert.ok(delays.reduce((sum, ms) => sum + ms, 0) <= 10 * 60_000 + 30_000);
  const stopped = requests;
  await store.getState().load("brand");
  assert.equal(requests, stopped + 1);
  assert.equal(delays.at(-1), 2500, "a user-opened load restarts the backoff");
});
