import type { MetricEvaluation } from "@/system/create/metric-evaluation";
import {
  postCutEvaluation,
  scoredEvaluation,
  unavailableEvaluation,
  type CutEvaluationMetric,
} from "./cut-evaluation-client";
import { resolveImage } from "./openai-image";

const BRAND_FIT: CutEvaluationMetric = { path: "brandfit/predict", name: "브랜드 적합성" };

export async function evaluateBrandFit(
  generatedImage: string,
  brandId?: string | null,
): Promise<MetricEvaluation> {
  if (!brandId) {
    return { status: "not_applicable", reason: "브랜드 미지정" };
  }
  try {
    const form = new FormData();
    form.set("brand_id", brandId);
    form.set("generated_image", await resolveImage(generatedImage, "generated", true));
    const result = await postCutEvaluation(BRAND_FIT, form);
    if (result.status === "unavailable" || result.status === "not_applicable") {
      const reason = typeof result.reason === "string" && result.reason.trim()
        ? result.reason
        : "브랜드 평가 근거가 부족합니다.";
      return { status: result.status, reason };
    }
    return scoredEvaluation(BRAND_FIT, result.score, result.scoring_version ?? result.model_version);
  } catch (error) {
    return unavailableEvaluation(BRAND_FIT, error);
  }
}
