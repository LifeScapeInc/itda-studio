import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

// Exercise the production save queue with a controllable HTTP boundary. No
// browser storage or remote database is used by these concurrency tests.
function library(rows) {
  const seed = { id: "11111111-1111-4111-a111-111111111111", version: 1,
    projectId: null, title: "initial", createdAt: "2026-11-25T00:00:00Z", shots: [] };
  const posts = [];
  const errors = [];
  const versions = new Map();
  let block;
  let fail = false;
  const client = {
    portableState: async value => value,
    cloudRequest: async (resource, body) => {
      if (!body) return structuredClone(rows ?? [seed]);
      if (resource === "delete-history") { posts.push({ resource }); return {}; }
      if (block) { const wait = block; block = undefined; await wait; }
      if (fail) { fail = false; throw new Error("offline"); }
      const version = versions.get(body.id) ?? 1;
      assert.equal(body.version, version, "save must use the last acknowledged version");
      posts.push({ resource, title: body.title, version: body.version, body });
      versions.set(body.id, version + 1);
      return { version: version + 1 };
    },
  };
  const imports = {
    "@/system/cloud/client": client,
    "@/stores/useCloudSyncStore": { reportCloudError: (error, retry) => errors.push({ error, retry }) },
    "./generation-batch": { cloneBatch: structuredClone },
  };
  const source = readFileSync(new URL("../system/create/generation-library.ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const compiledModule = { exports: {} };
  const execute = vm.runInNewContext(`(function(require,module,exports){${outputText}\n})`, { structuredClone });
  execute(name => { assert.ok(imports[name], `unexpected dependency: ${name}`); return imports[name]; }, compiledModule, compiledModule.exports);
  return { api: compiledModule.exports, posts, errors, failNext: () => { fail = true; },
    blockNext: () => { let release; block = new Promise(resolve => { release = resolve; }); return release; } };
}

test("older SR histories inherit original metrics, including chained results and recorded-source fallback", async () => {
  const metrics = { fidelity: { status: "scored", score: 91 }, technicalQuality: { status: "scored", score: 84 }, brandFit: { status: "not_applicable" } };
  const shot = (id, sr, scores = {}) => ({ id, metadata: sr ? { superResolution: sr } : {}, ...scores });
  const original = shot("original", null, metrics);
  const first = shot("sr1", { sourceShotId: "original", role: "result" });
  const second = shot("sr2", { sourceShotId: "sr1", role: "result" });
  const record = shot("record", { sourceShotId: "deleted", role: "source" }, metrics);
  const orphan = shot("orphan", { sourceShotId: "deleted", role: "result" });
  const mask = shot("mask", { sourceShotId: "original", role: "source-mask" });
  const { api } = library([
    { id: "a", shots: [original] }, { id: "b", shots: [first, mask] },
    { id: "c", shots: [second] }, { id: "d", shots: [record, orphan] },
  ]);
  const history = await api.loadGenerationHistory();
  for (const result of [history[1].shots[0], history[2].shots[0], history[3].shots[1]]) {
    for (const field of Object.keys(metrics)) assert.deepEqual(result[field], metrics[field]);
  }
  assert.equal(history[1].shots[1].fidelity, undefined);
});

// The store replaces a history set when it changes; saves rely on that identity.
const retitle = (history, title) => [{ ...history[0], title }, ...history.slice(1)];

test("unchanged histories are not rewritten; subsequent edits advance the acknowledged version", async () => {
  const { api, posts } = library();
  let history = await api.loadGenerationHistory();
  await api.saveGenerationHistory(history);
  assert.equal(posts.length, 0);
  history = retitle(history, "first");
  await api.saveGenerationHistory(history);
  history = retitle(history, "second");
  await api.saveGenerationHistory(history);
  assert.deepEqual(posts.map(p => [p.title, p.version]), [["first", 1], ["second", 2]]);
});

test("rapid saves retain their own snapshots and execute in order", async () => {
  const { api, posts, blockNext } = library();
  let history = await api.loadGenerationHistory();
  const release = blockNext();
  history = retitle(history, "first");
  const first = api.saveGenerationHistory(history);
  history = retitle(history, "second");
  const second = api.saveGenerationHistory(history);
  release();
  await Promise.all([first, second]);
  assert.deepEqual(posts.map(p => p.title), ["first", "second"]);
});

test("a stale queued snapshot cannot recreate a deleted history", async () => {
  const { api, posts, blockNext } = library();
  let history = await api.loadGenerationHistory();
  const release = blockNext();
  history = retitle(history, "before delete");
  const saving = api.saveGenerationHistory(history);
  await new Promise(resolve => setImmediate(resolve));
  const deleting = api.deleteGenerationHistory(history[0].id);
  const stale = api.saveGenerationHistory(history);
  release();
  await Promise.all([saving, deleting, stale]);
  assert.equal(posts.filter(p => p.resource === "histories").length, 1);
  assert.equal(posts.at(-1).resource, "delete-history");
});

test("retry after a failed save uses the latest local snapshot", async () => {
  const { api, posts, errors, failNext } = library();
  let history = await api.loadGenerationHistory();
  history = retitle(history, "failed old edit");
  failNext();
  await assert.rejects(api.saveGenerationHistory(history), /offline/);
  assert.equal(errors.length, 1);
  history = retitle(history, "latest edit");
  await api.saveGenerationHistory(history);
  await errors[0].retry();
  assert.deepEqual(posts.map(p => p.title), ["latest edit"]);
});

test("workspace flush can recover a failed history save", async () => {
  const { api, posts, failNext } = library();
  let history = await api.loadGenerationHistory();
  history = retitle(history, "pending history");
  failNext();
  await assert.rejects(api.saveGenerationHistory(history), /offline/);
  await api.flushHistorySaves();
  assert.deepEqual(posts.map(p => p.title), ["pending history"]);
});

test("saving re-reads only the history sets the store replaced", async () => {
  const other = { id: "22222222-2222-4222-a222-222222222222", version: 1, projectId: null, title: "other", createdAt: "2026-11-25T00:00:00Z", shots: [] };
  const seed = { ...other, id: "11111111-1111-4111-a111-111111111111", title: "initial" };
  const { api, posts } = library([seed, other]);
  let history = await api.loadGenerationHistory();
  let reads = 0;
  Object.defineProperty(history[1], "title", { enumerable: true, get: () => { reads++; return "other"; } });
  history = retitle(history, "edited");
  await api.saveGenerationHistory(history);
  history = retitle(history, "edited again");
  await api.saveGenerationHistory(history);
  assert.equal(reads, 0, "an unchanged set must not be cloned or serialised again");
  assert.deepEqual(posts.map(p => p.title), ["edited", "edited again"]);
});

test("a set inheriting scores from another set is re-normalized when that set changes", async () => {
  const metrics = { fidelity: { status: "scored", score: 77 }, technicalQuality: { status: "scored", score: 70 }, brandFit: { status: "not_applicable" } };
  const original = { id: "a", version: 1, projectId: null, title: "original", createdAt: "2026-11-25T00:00:00Z", shots: [{ id: "o", metadata: {} }] };
  const sr = { id: "b", version: 1, projectId: null, title: "sr", createdAt: "2026-11-25T00:00:00Z", shots: [{ id: "r", metadata: { superResolution: { sourceShotId: "o", role: "result" } } }] };
  const { api, posts } = library([original, sr]);
  let history = await api.loadGenerationHistory();
  await api.saveGenerationHistory(history);
  assert.equal(posts.length, 0);
  // Only the original set is replaced; the SR set keeps its reference.
  history = [{ ...history[0], shots: [{ ...history[0].shots[0], ...metrics }] }, history[1]];
  await api.saveGenerationHistory(history);
  assert.deepEqual(posts.map(p => p.title), ["original", "sr"]);
  assert.deepEqual(posts[1].body.shots[0].fidelity, metrics.fidelity);
});
