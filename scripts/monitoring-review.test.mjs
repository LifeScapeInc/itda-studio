import { test } from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./lib/load-ts.mjs";

const review = loadTs("system/monitoring/review.ts", {
  "@/system/create/generation-brand": loadTs("system/create/generation-brand.ts"),
  "@/system/create/overall-score": loadTs("system/create/overall-score.ts"),
});
const scored = score => ({ status: "scored", score, modelVersion: "v1" });
const shot = (id, score, extra = {}) => ({
  id, label: id, status: "done", imageUrl: `/api/assets/${id}`,
  fidelity: score === undefined ? undefined : scored(score),
  technicalQuality: score === undefined ? undefined : scored(score),
  brandFit: { status: "not_applicable", reason: "브랜드 미지정" },
  metadata: { brandSelection: null, ...extra },
});

test("score bands use the displayed one-decimal value with inclusive 33.0 and 67.0 boundaries", () => {
  assert.equal(review.labelForScore(33), "rejected");
  assert.equal(review.labelForScore(33.04), "rejected");
  assert.equal(review.labelForScore(33.05), "review");
  assert.equal(review.labelForScore(66.94), "review");
  assert.equal(review.labelForScore(66.95), "accepted");
  assert.equal(review.labelForScore(67), "accepted");
  assert.equal(review.labelForScore(undefined), "unscored");
});

test("manual decisions override the score band for scored images only", () => {
  const items = review.collectMonitoringItems([{ id: "h", projectId: "p", shots: [
    shot("a", 50, { reviewDecision: { label: "accepted", decidedAt: "2026-12-02T00:00:00Z" } }),
    shot("b", 50),
    shot("c", 90),
    shot("d", 10),
    shot("e", undefined, { reviewDecision: { label: "rejected", decidedAt: "2026-12-02T00:00:00Z" } }),
    { ...shot("f", 80), status: "error", imageUrl: undefined },
  ] }]);
  assert.deepEqual(items.map(item => [item.shot.id, item.label, item.manual]), [
    ["a", "accepted", true], ["b", "review", false], ["c", "accepted", false],
    ["d", "rejected", false], ["e", "unscored", false],
  ]);
  assert.equal(items[0].autoLabel, "review");
  assert.equal(items[0].projectId, "p");
  assert.deepEqual({ ...review.summarizeReview(items) }, { accepted: 2, review: 1, rejected: 1, unscored: 1, scored: 4 });
});
