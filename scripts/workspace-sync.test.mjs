import { test } from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./lib/load-ts.mjs";

const settle = () => new Promise(resolve => setImmediate(resolve));
function store() {
  let state = { workspaceProjectId: null, generationHistory: [], value: 0, transient: false };
  const listeners = new Set();
  return { getState: () => state, subscribe: callback => { listeners.add(callback); return () => listeners.delete(callback); }, setState: patch => {
    state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) };
    for (const listener of listeners) listener();
  } };
}
async function setup(prefetch) {
  const create = store(), detail = store(), timers = new Map(), posts = [], errors = [], gets = [];
  let nextTimer = 0, block, fail = false;
  const capture = state => ({ value: state.value });
  const api = loadTs("system/cloud/workspace-sync.ts", {
    "@/stores/useCreateStore": { useCreateStore: create, captureWorkspace: capture },
    "@/stores/useDetailPageStore": { useDetailPageStore: detail, captureWorkspace: capture },
    "./client": { isCloudFile: value => value instanceof File, portableState: async value => value, restoreState: async value => value, cloudRequest: async (path, body) => {
      if (!body) { gets.push(path); return { state: { value: 0 }, version: 1 }; }
      posts.push(structuredClone(body));
      if (block) { const waiting = block; block = undefined; await waiting; }
      if (fail) throw new Error("Workspace changed");
      return { version: body.version + 1 };
    } },
    "@/system/create/generation-library": { flushHistorySaves: async () => {} },
    "@/stores/useCloudSyncStore": { useCloudSyncStore: { setState: () => {} }, reportCloudError: (error, retry) => errors.push({ error, retry }) },
  }, { URLSearchParams, document: { addEventListener() {}, removeEventListener() {} }, window: { addEventListener() {}, removeEventListener() {} },
    setTimeout: callback => { const id = ++nextTimer; timers.set(id, callback); return id; }, clearTimeout: id => timers.delete(id),
  });
  const stop = api.installWorkspaceSync(prefetch?.(api)); await settle();
  assert.deepEqual(errors.map(entry => entry.error.message), []);
  return { api, create, detail, posts, errors, gets, stop, fail: () => { fail = true; }, recover: () => { fail = false; },
    tick: async () => { const pending = [...timers.values()]; timers.clear(); for (const callback of pending) callback(); await settle(); },
    block: () => { let release; block = new Promise(resolve => { release = resolve; }); return release; },
  };
}

test("transient store updates and unchanged snapshots do not write workspace rows", async () => {
  const s = await setup();
  s.create.setState({ transient: true }); await s.tick(); assert.equal(s.posts.length, 0);
  s.create.setState({ value: 1 }); await s.tick(); assert.equal(s.posts.length, 1);
  s.create.setState({ value: 1, transient: false }); await s.tick(); assert.equal(s.posts.length, 1);
  s.stop();
});
test("one workspace save remains in flight and newer changes coalesce into the latest snapshot", async () => {
  const s = await setup(); const release = s.block();
  s.create.setState({ value: 1 }); await s.tick(); assert.equal(s.posts.length, 1);
  s.create.setState({ value: 2 }); await s.tick();
  s.create.setState({ value: 3 }); await s.tick(); assert.equal(s.posts.length, 1);
  release(); await settle(); await s.tick();
  assert.deepEqual(s.posts.map(post => [post.state.value, post.version]), [[1, 1], [3, 2]]);
  s.stop();
});
test("a failed save retains edits and pauses automatic retries until explicit retry", async () => {
  const s = await setup(); s.fail();
  s.create.setState({ value: 1 }); await s.tick(); assert.equal(s.posts.length, 1);
  for (let value = 2; value <= 5; value++) { s.create.setState({ value }); await s.tick(); }
  assert.equal(s.posts.length, 1); assert.equal(s.errors.length, 1);
  s.recover(); await s.errors[0].retry(); await s.tick();
  assert.equal(s.posts.length, 2); assert.equal(s.posts[1].state.value, 5);
  s.stop();
});

test("explicit flush waits for both the in-flight save and the latest pending edit", async () => {
  const s = await setup(); const release = s.block();
  s.create.setState({ value: 1 }); await s.tick();
  s.create.setState({ value: 2 });
  const flushing = s.api.flushWorkspaceSaves();
  await settle(); assert.equal(s.posts.length, 1);
  release(); await flushing;
  assert.deepEqual(s.posts.map(post => post.state.value), [1, 2]);
  s.stop();
});

test("a prefetched workspace read is applied instead of fetching it again", async () => {
  const prefetched = new Map([["studio_cut|", Promise.resolve({ state: { value: 7 }, version: 4 })]]);
  const s = await setup(() => prefetched);
  assert.equal(s.create.getState().value, 7);
  assert.deepEqual(s.gets, ["workspace?kind=detail_page"]);
  assert.equal(prefetched.size, 0);
  s.create.setState({ value: 8 }); await s.tick();
  assert.deepEqual(s.posts.map(post => [post.kind, post.state.value, post.version]), [["studio_cut", 8, 4]]);
  s.stop();
});

test("prefetchWorkspaces starts one read per expected workspace", async () => {
  const s = await setup();
  const before = s.gets.length;
  const prefetched = s.api.prefetchWorkspaces([{ kind: "studio_cut", projectId: "p1" }, { kind: "detail_page", projectId: null }]);
  await Promise.all(prefetched.values());
  assert.deepEqual([...prefetched.keys()], ["studio_cut|p1", "detail_page|"]);
  assert.deepEqual(s.gets.slice(before), ["workspace?kind=studio_cut&projectId=p1", "workspace?kind=detail_page"]);
  s.stop();
});
