import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

function load(file, dependencies, globals = {}) {
  const compiled = ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const result = { exports: {} };
  vm.runInNewContext(`(function(require,module,exports){${compiled}\n})`, globals)(
    name => { assert.ok(name in dependencies, name); return dependencies[name]; }, result, result.exports,
  );
  return result.exports;
}

const brand = { id: "brand-a", name: "Brand A", version: 1 };
const brandModule = load("../system/create/generation-brand.ts", {});

for (const scenario of [
  { name: "explicit null overrides an older settings brand", direct: null, nested: brand, automatic: false },
  { name: "automatic evaluation never borrows the workspace brand", automatic: true },
  { name: "manual legacy evaluation can use the assigned brand", automatic: false, expected: brand.id },
  { name: "saved brand is preserved", direct: brand, automatic: true, expected: brand.id },
  { name: "explicit settings null stays unassigned", nested: null, automatic: false },
]) {
  test(scenario.name, async () => {
    let requested;
    const metadata = { inputImages: [{ kind: "product", imageUrl: "original" }],
      generationSettings: { ...(scenario.nested !== undefined ? { brandSelection: scenario.nested } : {}) },
      ...(scenario.direct !== undefined ? { brandSelection: scenario.direct } : {}) };
    const shot = { id: "shot", status: "done", imageUrl: "result", metadata };
    let state = { reevaluatingIds: [], pendingEvaluationIds: [], activeHistoryId: "history", workspaceProjectId: null,
      brandSelection: brand, generationShots: [shot], generationHistory: [{ id: "history", shots: [shot] }] };
    const { createEvaluationSlice } = load("../stores/create/evaluation-slice.ts", {
      "@/system/create/generation-library": { saveGenerationHistory: async () => {} },
      "@/system/create/generation-brand": brandModule,
      "@/system/create/browser-evaluation": { requestBrowserEvaluation: async body => {
        requested = body;
        return { fidelity: { status: "scored", score: 90, modelVersion: "f" }, brandFit: { status: "scored", score: 42, modelVersion: "bf" } };
      } },
    }, { fetch: async (_url, options) => {
      requested = JSON.parse(options.body);
      return { ok: true, json: async () => ({
        fidelity: { status: "scored", score: 90, modelVersion: "f" },
        brandFit: { status: "scored", score: 42, modelVersion: "bf" },
      }) };
    } });
    const actions = createEvaluationSlice(patch => { state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) }; }, () => state);
    await actions.reevaluateShot("shot", scenario.automatic);
    assert.equal(requested.brandId, scenario.expected);
    assert.equal(state.generationShots[0].brandFit.status, scenario.expected ? "scored" : "not_applicable");
    assert.equal(state.generationHistory[0].shots[0].metadata.brandSelection?.id, scenario.expected);
  });
}
