import { test } from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./lib/load-ts.mjs";

const batch = loadTs("system/create/generation-batch.ts", { "./generation-option-text": { GENERATION_OPTION_TEXT: {} } });
const usage = loadTs("system/usage/token-usage.ts");
const context = loadTs("system/usage/token-usage-context.ts", {
  "@/system/create/generation-batch": batch,
  "@/system/create/generation-options": { ANGLE_VARIATION_OPTIONS: [{ id: "closeup", label: "고감도 클로즈업" }], CONTENT_SET_OPTIONS: [], QUALITY_OPTIONS: [] },
});
const statistics = loadTs("system/usage/token-usage-statistics.ts", { "./token-usage": usage, "@/system/create/generation-batch": batch });
const input = { model: "model", contentSet: null, ratio: "1:1", quality: "medium", hasReference: false };
const record = (key, label, id = key) => ({ id, occurredAt: "2026-12-01T00:00:00Z", context: { key, label }, usage: { total: 100, inputText: 10, inputImage: 20, outputText: 30, outputImage: 40 } });

test("batch preset provenance is recorded even when the generated image was renamed", () => {
  for (const presetId of Object.keys(batch.GENERATION_PRESETS)) {
    const entry = { id: `entry-${presetId}`, kind: "preset", presetId, quantity: 1 };
    const first = batch.expandBatch([entry])[0];
    const value = context.cutGenerationUsageContext({ ...input, shotId: `history-${first.id}`, shotLabel: "사용자 지정 이름", batchEntries: [entry] });
    assert.equal(statistics.cutCategory(record(value.key, value.label)), presetId);
    assert.match(value.key, new RegExp(`:preset:${presetId}:`));
  }
});
test("standalone makes remain free generation even when a legacy contentSet or preset-like name remains", () => {
  const entry = { id: "standalone", kind: "make", purpose: "general", composition: "standard", ratio: "1:1", quantity: 1 };
  const value = context.cutGenerationUsageContext({ ...input, contentSet: "detail", shotId: "run-standalone-1-1", shotLabel: "상세페이지_일반_기본", batchEntries: [entry] });
  assert.equal(statistics.cutCategory(record(value.key, value.label)), "free");
  assert.match(value.key, /:make:general:standard:/);
});
test("legacy presets and free makes are classified without treating ambiguous old records as free", () => {
  assert.equal(statistics.cutCategory(record("cut:model:content:detail:hero", "legacy")), "detail");
  assert.equal(statistics.cutCategory(record("cut:model:angle:closeup", "앵글 변주 · 고감도 클로즈업")), "angle");
  assert.equal(statistics.cutCategory(record("cut:model:content:unknown:id", "콘텐츠 세트 · 기타 · SNS_일반_기본")), "sns");
  assert.equal(statistics.cutCategory(record("cut:model:content:unknown:id", "콘텐츠 세트 · 기타 · 일반_사선")), "free");
  assert.equal(statistics.cutCategory(record("cut:model:content:free:reference", "콘텐츠 세트 · 자유 생성 1회")), "free");
  assert.equal(statistics.cutCategory(record("cut:model:content:unknown:id", "콘텐츠 세트 · 기타 · 이름 변경됨")), undefined);
});
test("cut statistics show exactly five presets plus free generation with isolated counts and averages", () => {
  const records = [record("cut:model:preset:detail:general:standard", "프리셋 · 상세페이지 · 일반_기본"), record("cut:model:make:general:standard", "자유 생성 · 일반_기본")];
  records[1].usage.inputText = 90;
  const root = statistics.usageTree(records).find(node => node.id === "cut");
  assert.deepEqual(Array.from(root.children, node => node.id), ["detail", "sns", "ad", "lookbook", "angle", "free"]);
  assert.equal(root.children[0].records.length, 1);
  assert.equal(root.children[5].records.length, 1);
  assert.equal(statistics.averageUsage(root.children[0].records).inputText, 10);
  assert.equal(statistics.averageUsage(root.children[5].records).inputText, 90);
  assert.equal(root.children[1].records.length, 0);
});
