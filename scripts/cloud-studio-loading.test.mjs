import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { loadTs } from "./lib/load-ts.mjs";

// Server reads in system/server/cloud-studio.ts build lookups with Maps. These
// tests compare them with the earlier array-scan joins, kept below as the
// reference, on generated table rows. No database is used.
const require = createRequire(import.meta.url);
const assetUrl = id => `/api/assets/${id}`;
const assetId = source => /^\/api\/assets\/([0-9a-f-]{36})$/.exec(source)?.[1] ?? null;
const getGenerationBrand = m => m.brand ?? null;
class CloudError extends Error { constructor(message, status = 500) { super(message); this.status = status; } }

function random(seed) {
  let state = seed >>> 0;
  const next = () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 2 ** 32; };
  return { next, int: n => Math.floor(next() * n), pick: items => items[Math.floor(next() * items.length)], chance: p => next() < p };
}
const id = n => `00000000-0000-4000-a000-${n.toString(16).padStart(12, "0")}`;

function fixture(seed) {
  const r = random(seed);
  let n = 1;
  const next = () => id(n++);
  const projects = Array.from({ length: 4 }, () => ({ id: next(), name: "p", work_type: "studio_cut", stage: "draft", manager: "", company: "", email: "", delivery_due_date: null, case_id: null, created_at: "2026-12-01", updated_at: "2026-12-01" }));
  const deletedProject = next();
  const cases = Array.from({ length: 5 }, (_, i) => ({ id: next(), request_data: { id: `case-${i}` }, name: `case ${i}`, email: null, customer_name: null, delivery_due_date: null, status: "new", service_label: null, external_case_id: r.chance(0.5) ? `ext-${i}` : null }));
  projects.forEach(p => { p.case_id = r.chance(0.6) ? r.pick(cases).id : null; });
  const products = Array.from({ length: 6 }, next);
  const outputs = Array.from({ length: 14 }, next);
  const assets = [...products, ...outputs].map((asset, i) => ({ id: asset, product_category: i % 3 ? `cat-${i}` : "임의 가구", mime_type: i === 2 ? "application/pdf" : "image/png" }));
  const histories = Array.from({ length: 8 }, (_, i) => ({ id: next(), project_id: r.pick([null, ...projects.map(p => p.id), deletedProject]), work_id: next(), title: `h${i}`, created_at: `2026-12-0${8 - i}T00:00:00Z` }));
  const works = histories.filter(() => r.chance(0.8)).map(h => ({ id: h.work_id, project_id: h.project_id, kind: r.pick(["studio_cut", "detail_page"]), created_at: h.created_at }));
  works.push({ id: next(), project_id: projects[0].id, kind: "detail_page", created_at: "2026-12-01" });
  const shots = [];
  const inputs = [];
  for (const h of histories) {
    for (let position = 0; position < r.int(5); position++) {
      const shot = { id: next(), history_id: h.id, label: `s${position}`, position, ratio: "1:1", resolution: "1K", asset_id: r.chance(0.8) ? r.pick(outputs) : null, final_prompt: "prompt", model: "m", generated_at: r.chance(0.5) ? "2026-12-09" : null,
        settings: { _clientId: r.chance(0.5) ? `client-${n++}` : undefined, status: r.pick(["pending", "generating", "done", "error", undefined]), error: r.chance(0.3) ? "failed" : undefined, brand: r.chance(0.5) ? { id: "brand" } : null,
          generationSettings: r.chance(0.5) ? { productCategory: r.chance(0.5) ? "saved" : undefined } : undefined } };
      shots.push(shot);
      for (let i = 0; i < r.int(4); i++)
        inputs.push({ shot_id: shot.id, asset_id: r.pick(products), role: r.pick(["product", "reference"]), label: `in${i}`, position: i });
    }
  }
  // An input on a shot that is not loaded must not break the joins.
  inputs.push({ shot_id: next(), asset_id: products[0], role: "product", label: "orphan", position: 0 });
  const evaluations = Array.from({ length: 30 }, (_, i) => ({ id: next(), asset_id: r.pick(outputs), original_asset_id: r.chance(0.3) ? null : r.pick(products),
    fidelity_status: r.pick([null, "scored", "unavailable"]), fidelity: 80 + i, fidelity_version: "f1", fidelity_reason: "fr", brand_id: null,
    bf_status: r.pick([null, "scored", "not_applicable"]), bf: 70 + i, bf_version: "b1", bf_reason: "br", tq_status: r.pick([null, "scored", "unavailable"]), tq: 60 + i, tq_version: "t1", tq_reason: "tr", evaluated_at: `2026-12-09T00:${String(59 - i).padStart(2, "0")}:00Z` }));
  const revisions = histories.flatMap(h => Array.from({ length: r.int(3) }, () => ({ id: next(), work_id: h.work_id, lock_version: 1 + r.int(9), state: { kind: "history" } })));
  const bookmarks = outputs.filter(() => r.chance(0.5)).map((asset, i) => ({ asset_id: asset, created_at: `2026-12-0${1 + (i % 9)}`, snapshot: r.chance(0.5) ? { label: `saved-${i}`, ratio: "1:1" } : {} }));
  const brands = [{ id: next(), name: "b1", created_at: "x", updated_at: "x", lock_version: 1 }, { id: next(), name: "b2", created_at: "x", updated_at: "x", lock_version: 2 }];
  const brandAssets = Array.from({ length: 6 }, (_, i) => ({ brand_id: brands[i % 3 === 0 ? 0 : 1].id, asset_id: r.pick(outputs), name: `img${i}`, case_type: r.pick([undefined, "positive", "negative"]), position: i }));
  return { generation_histories: histories, projects, request_cases: cases, project_works: works, generation_shots: shots, generation_shot_inputs: inputs, image_evaluations: evaluations, work_revisions: revisions, bookmarks, assets, brands, brand_assets: brandAssets };
}

function load(tables) {
  const calls = { list: [], db: [], rpc: [] };
  const list = async (table, query = "") => {
    calls.list.push({ table, query });
    let rows = structuredClone(tables[table] ?? []);
    if (table === "projects" && query.includes("select=id")) rows = rows.map(p => ({ id: p.id }));
    if (table === "assets") {
      const ids = /id=in\.\(([^)]*)\)/.exec(query)?.[1].split(",");
      const one = /id=eq\.([0-9a-f-]+)/.exec(query)?.[1];
      if (ids) rows = rows.filter(a => ids.includes(a.id));
      if (one) rows = rows.filter(a => a.id === one);
      if (query.includes("mime_type=like.image/*")) rows = rows.filter(a => a.mime_type.startsWith("image/"));
    }
    return rows;
  };
  const config = { workspace: "ws", owner: "owner" };
  const studio = loadTs("system/server/cloud-studio.ts", {
    "server-only": {},
    "@/system/create/generation-brand": { getGenerationBrand },
    "@/system/projects/duplicate-project": { duplicateProjectData: async () => { throw new Error("unused"); } },
    "node:crypto": require("node:crypto"),
    zod: require("zod"),
    "./cloud-db": { cloudConfig: () => config, CloudError, list, db: async (resource, init) => { calls.db.push({ resource, body: init?.body && JSON.parse(init.body) }); }, rpc: async (name, payload) => { calls.rpc.push({ name, payload }); return { version: 1 }; } },
    "./cloud-assets": { assetId, assetUrl },
    "@/system/integrations/cases": { getCaseKey: item => item.id },
  }, { crypto: globalThis.crypto });
  return { studio, calls, list };
}

// Earlier implementations, kept as the reference for the results.
async function referenceHistories(list) {
  const [all, projects, shots, inputs, evaluations, bookmarks, revisions, productAssets] = await Promise.all([
    list("generation_histories"), list("projects", "select=id"), list("generation_shots"), list("generation_shot_inputs"),
    list("image_evaluations"), list("bookmarks"), list("work_revisions"), list("assets", "mime_type=like.image/*&select=id,product_category")]);
  const categories = new Map(productAssets.map(asset => [asset.id, asset.product_category]));
  const active = new Set(projects.map(p => p.id));
  return all.filter(h => !h.project_id || active.has(h.project_id)).map(h => ({ id: h.id, projectId: h.project_id, title: h.title, createdAt: h.created_at,
    version: revisions.find(r => r.work_id === h.work_id)?.lock_version ?? 1,
    shots: shots.filter(s => s.history_id === h.id).map(s => {
      const m = s.settings;
      const sourceInputs = inputs.filter(i => i.shot_id === s.id);
      const original = sourceInputs.find(i => i.role === "product")?.asset_id;
      const evaluation = evaluations.find(e => e.asset_id === s.asset_id && e.original_asset_id === (original ?? null));
      const interrupted = !s.asset_id && (m.status === "pending" || m.status === "generating");
      return { id: m._clientId ?? s.id, label: s.label, ratio: s.ratio, resolution: s.resolution, status: s.asset_id ? "done" : interrupted ? "error" : m.status ?? "error", imageUrl: s.asset_id ? assetUrl(s.asset_id) : undefined,
        error: interrupted ? "중단된 생성입니다. 다시 생성해 주세요." : m.error, bookmarked: bookmarks.some(b => b.asset_id === s.asset_id),
        fidelity: evaluation?.fidelity_status ? (evaluation.fidelity_status === "scored" ? { status: "scored", score: Number(evaluation.fidelity), modelVersion: evaluation.fidelity_version } : { status: evaluation.fidelity_status, reason: evaluation.fidelity_reason }) : undefined,
        technicalQuality: evaluation?.tq_status ? (evaluation.tq_status === "scored" ? { status: "scored", score: Number(evaluation.tq), modelVersion: evaluation.tq_version } : { status: evaluation.tq_status, reason: evaluation.tq_reason }) : undefined,
        brandFit: !getGenerationBrand(m) ? { status: "not_applicable", reason: "브랜드 미지정" } : evaluation?.bf_status ? (evaluation.bf_status === "scored" ? { status: "scored", score: Number(evaluation.bf), modelVersion: evaluation.bf_version } : { status: evaluation.bf_status, reason: evaluation.bf_reason }) : undefined,
        metadata: { ...m, productCategory: categories.get(original ?? "") ?? "임의 가구", ...(m.generationSettings ? { generationSettings: { ...m.generationSettings, productCategory: categories.get(original ?? "") ?? m.generationSettings.productCategory ?? "임의 가구" } } : {}), finalPrompt: s.final_prompt, aiModel: s.model, generatedAt: s.generated_at ?? h.created_at, inputImages: sourceInputs.map(i => ({ kind: i.role === "product" ? "product" : "reference", label: i.label, imageUrl: assetUrl(i.asset_id) })) } };
    }) }));
}
async function referenceBookmarks(list) {
  const [bookmarks, histories] = await Promise.all([list("bookmarks"), referenceHistories(list)]);
  return bookmarks.map(b => {
    const live = histories.flatMap(h => h.shots).find(s => s.imageUrl === assetUrl(b.asset_id));
    const snapshot = b.snapshot && Object.keys(b.snapshot).length ? b.snapshot : live;
    return { ...snapshot, id: `bookmark:${b.asset_id}`, label: snapshot?.label ?? "저장한 이미지", ratio: snapshot?.ratio ?? "original", resolution: snapshot?.resolution ?? "", status: "done", bookmarked: true, imageUrl: assetUrl(b.asset_id), metadata: snapshot?.metadata ?? { finalPrompt: "", generatedAt: b.created_at, aiModel: "", variationType: "", quality: "", editMode: "", light: "", mood: "", props: [], additionalDirection: "", imageSize: "" } };
  });
}
async function referenceProjects(list) {
  const [projects, cases, histories, works] = await Promise.all([list("projects"), list("request_cases"), list("generation_histories"), list("project_works")]);
  return projects.map(p => {
    const c = cases.find(c => c.id === p.case_id);
    return { id: p.id, projectName: p.name, workType: p.work_type, stage: p.stage, manager: p.manager, company: p.company, email: p.email, deliveryDueDate: p.delivery_due_date,
      sourceCase: c?.request_data ?? null, sourceCaseKey: c ? c.request_data.id : null, previewImages: [], createdAt: p.created_at, updatedAt: p.updated_at,
      workHistory: works.filter(w => w.project_id === p.id).map(w => ({ id: histories.find(h => h.work_id === w.id)?.id ?? w.id, kind: w.kind === "studio_cut" ? "generated_image" : "detail_page", createdAt: w.created_at })) };
  });
}
async function referenceCases(list) {
  const [cases, projects] = await Promise.all([list("request_cases"), list("projects")]);
  return cases.map(c => ({ ...c.request_data, id: c.external_case_id ?? c.id, email: c.email, name: c.customer_name, case_name: c.name, delivery_due_date: c.delivery_due_date, status: c.status, service_label: c.service_label, project_exists: projects.some(p => p.case_id === c.id), project_id: projects.find(p => p.case_id === c.id)?.id ?? null }));
}
async function referenceBrands(list) {
  const [brands, images] = await Promise.all([list("brands"), list("brand_assets")]);
  return brands.map(b => ({ id: b.id, name: b.name, version: b.lock_version, createdAt: b.created_at, updatedAt: b.updated_at, images: images.filter(i => i.brand_id === b.id).map(i => ({ id: i.asset_id, name: i.name, imageUrl: assetUrl(i.asset_id), caseType: i.case_type ?? undefined })) }));
}
const json = value => JSON.parse(JSON.stringify(value));

test("Map-based reads return the same JSON as the earlier array joins", async () => {
  for (let seed = 1; seed <= 40; seed++) {
    const tables = fixture(seed);
    const { studio, list } = load(tables);
    assert.deepEqual(json(await studio.loadHistories()), json(await referenceHistories(list)), `histories, seed ${seed}`);
    assert.deepEqual(json(await studio.loadBookmarks()), json(await referenceBookmarks(list)), `bookmarks, seed ${seed}`);
    assert.deepEqual(json(await studio.loadProjects()), json(await referenceProjects(list)), `projects, seed ${seed}`);
    assert.deepEqual(json(await studio.loadCases()), json(await referenceCases(list)), `cases, seed ${seed}`);
    assert.deepEqual(json(await studio.loadBrands()), json(await referenceBrands(list)), `brands, seed ${seed}`);
  }
});

test("histories read only product asset rows, in chunks of at most 100 IDs", async () => {
  const tables = fixture(7);
  const many = Array.from({ length: 250 }, (_, i) => id(900000 + i));
  tables.assets.push(...many.map(asset => ({ id: asset, product_category: "bulk", mime_type: "image/png" })));
  tables.generation_shot_inputs.push(...many.map(asset => ({ shot_id: tables.generation_shots[0].id, asset_id: asset, role: "product", label: "bulk", position: 99 })));
  const { studio, calls, list } = load(tables);
  const loaded = await studio.loadHistories();
  const assetReads = calls.list.filter(call => call.table === "assets");
  const workReads = calls.list.filter(call => call.table === "work_revisions");
  assert.deepEqual(json(loaded), json(await referenceHistories(list)));
  assert.ok(assetReads.length >= 3);
  for (const call of assetReads) {
    const ids = /id=in\.\(([^)]*)\)/.exec(call.query)?.[1].split(",");
    assert.ok(ids && ids.length <= 100, "every asset read is limited to listed IDs");
  }
  const requested = new Set(assetReads.flatMap(call => /id=in\.\(([^)]*)\)/.exec(call.query)[1].split(",")));
  assert.deepEqual(requested, new Set(tables.generation_shot_inputs.filter(i => i.role === "product").map(i => i.asset_id)));
  assert.ok(!workReads[0].query.includes("state"), "draft state bodies are not read");
});

test("bookmarks with saved snapshots do not load the histories", async () => {
  const tables = fixture(3);
  tables.bookmarks.forEach((b, i) => { b.snapshot = { label: `saved-${i}` }; });
  const { studio, calls } = load(tables);
  const rows = await studio.loadBookmarks();
  assert.equal(rows.length, tables.bookmarks.length);
  assert.ok(!calls.list.some(call => call.table === "generation_histories"));
});

test("history saves check imported bookmarks once and fill their snapshots", async () => {
  const tables = fixture(11);
  const live = (await load(tables).studio.loadHistories()).flatMap(h => h.shots).find(s => s.imageUrl);
  assert.ok(live, "fixture has a loaded shot with an image");
  const shot = { asset_id: assetId(live.imageUrl) };
  tables.bookmarks = [{ asset_id: shot.asset_id, created_at: "2026-12-01", snapshot: {} }];
  const { studio, calls } = load(tables);
  const history = { id: id(777001), projectId: null, title: "t", createdAt: "2026-12-09T00:00:00Z", version: 0, shots: [] };
  await Promise.all([studio.saveHistory(history), studio.saveHistory(history)]);
  await studio.saveHistory(history);
  await studio.deleteHistory(history.id);
  assert.equal(calls.list.filter(call => call.table === "bookmarks" && call.query.includes("order=asset_id")).length, 1, "one bookmark check per instance");
  assert.equal(calls.db.length, 1);
  assert.match(calls.db[0].resource, new RegExp(`asset_id=eq.${shot.asset_id}$`));
  assert.equal(calls.db[0].body.snapshot.imageUrl, assetUrl(shot.asset_id));
  assert.equal(calls.rpc.length, 4);
});

test("a failed bookmark check is retried on the next save", async () => {
  const tables = fixture(5);
  const { studio, calls } = load(tables);
  let fail = true;
  const original = tables.bookmarks;
  Object.defineProperty(tables, "bookmarks", { get: () => { if (fail) { fail = false; throw new Error("offline"); } return original; } });
  const history = { id: id(777002), projectId: null, title: "t", createdAt: "2026-12-09T00:00:00Z", version: 0, shots: [] };
  await assert.rejects(studio.saveHistory(history), /offline/);
  await studio.saveHistory(history);
  assert.equal(calls.rpc.length, 1);
  assert.equal(calls.list.filter(call => call.table === "bookmarks" && call.query.includes("order=asset_id")).length, 2);
});
