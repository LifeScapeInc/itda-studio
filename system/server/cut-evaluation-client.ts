import type { MetricEvaluation } from "@/system/create/metric-evaluation";

const REQUEST_TIMEOUT_MS = 60_000;

export type CutEvaluationMetric = {
  /** Path below `/api/v1/cut-evaluation/`, e.g. `fidelity/predict`. */
  path: string;
  /** Korean metric name used in user-facing error messages. */
  name: string;
};

export type CutEvaluationResponse = {
  score?: unknown;
  model_version?: unknown;
  scoring_version?: unknown;
  status?: unknown;
  reason?: unknown;
};

function cutEvaluationBaseUrl(): string {
  return (process.env.CUT_EVALUATION_BASE_URL?.trim() || "http://localhost:8000")
    .replace(/\/+$/, "");
}

/** Sends a multipart request to the Python cut-evaluation server. */
export async function postCutEvaluation(
  metric: CutEvaluationMetric,
  form: FormData,
): Promise<CutEvaluationResponse> {
  const response = await fetch(`${cutEvaluationBaseUrl()}/api/v1/cut-evaluation/${metric.path}`, {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error(`${metric.name} 평가 서버 오류 (${response.status})`);
  }
  return await response.json() as CutEvaluationResponse;
}

/** Accepts only a finite 0–100 score with a non-empty model version. */
export function scoredEvaluation(
  metric: CutEvaluationMetric,
  score: unknown,
  modelVersion: unknown,
): MetricEvaluation {
  if (
    typeof score !== "number"
    || !Number.isFinite(score)
    || score < 0
    || score > 100
    || typeof modelVersion !== "string"
    || !modelVersion.trim()
  ) {
    throw new Error(`${metric.name} 평가 응답이 올바르지 않습니다.`);
  }
  return { status: "scored", score, modelVersion };
}

/** Converts any failure into an `unavailable` result instead of a fabricated score. */
export function unavailableEvaluation(
  metric: CutEvaluationMetric,
  error: unknown,
): MetricEvaluation {
  return {
    status: "unavailable",
    reason: error instanceof Error ? error.message : `${metric.name}을 평가하지 못했습니다.`,
  };
}
