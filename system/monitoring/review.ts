import { getGenerationBrand } from "@/system/create/generation-brand";
import type {
  GenerationHistorySet,
  LibraryGenerationShot,
} from "@/system/create/generation-library";
import { getOverallScore } from "@/system/create/overall-score";

/** Scores at or below this (one decimal place) are rejected automatically. */
export const REJECT_MAX_SCORE = 33;
/** Scores at or above this (one decimal place) are accepted automatically. */
export const ACCEPT_MIN_SCORE = 67;

export type ReviewDecision = "accepted" | "rejected";
export type ReviewLabel = ReviewDecision | "review" | "unscored";

export const REVIEW_LABEL_TEXT: Record<ReviewLabel, string> = {
  accepted: "적합",
  review: "검토대기",
  rejected: "부적합",
  unscored: "미평가",
};

export type MonitoringItem = {
  shot: LibraryGenerationShot;
  historyId: string;
  projectId: string | null;
  score: number | undefined;
  /** The label after a manual decision, if any. */
  label: ReviewLabel;
  /** The label from the score alone. */
  autoLabel: ReviewLabel;
  manual: boolean;
};

export type ReviewSummary = Record<ReviewLabel, number> & { scored: number };

/** Rounds to the one decimal place shown in the UI so labels match the visible score. */
function displayedScore(score: number): number {
  return Math.round(score * 10) / 10;
}

export function labelForScore(score: number | undefined): ReviewLabel {
  if (score === undefined) return "unscored";
  const shown = displayedScore(score);
  if (shown <= REJECT_MAX_SCORE) return "rejected";
  if (shown >= ACCEPT_MIN_SCORE) return "accepted";
  return "review";
}

export function reviewItem(
  shot: LibraryGenerationShot,
  historyId: string,
  projectId: string | null,
): MonitoringItem {
  const score = getOverallScore(shot, Boolean(getGenerationBrand(shot.metadata)));
  const autoLabel = labelForScore(score);
  const decision = shot.metadata.reviewDecision?.label;
  // A manual decision only applies to scored images; it overrides the score band.
  const manual = Boolean(decision) && autoLabel !== "unscored";
  return {
    shot,
    historyId,
    projectId,
    score,
    autoLabel,
    label: manual ? decision! : autoLabel,
    manual,
  };
}

/** Every finished generated image, newest history first. */
export function collectMonitoringItems(histories: GenerationHistorySet[]): MonitoringItem[] {
  return histories.flatMap(history => history.shots
    .filter(shot => shot.status === "done" && shot.imageUrl && shot.selectable !== false)
    .map(shot => reviewItem(shot, history.id, history.projectId ?? null)));
}

export function summarizeReview(items: MonitoringItem[]): ReviewSummary {
  const summary: ReviewSummary = { accepted: 0, review: 0, rejected: 0, unscored: 0, scored: 0 };
  for (const item of items) {
    summary[item.label]++;
    if (item.label !== "unscored") summary.scored++;
  }
  return summary;
}
