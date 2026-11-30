import type { MetricEvaluation } from "@/system/create/metric-evaluation";
import {
  postCutEvaluation,
  scoredEvaluation,
  unavailableEvaluation,
  type CutEvaluationMetric,
} from "./cut-evaluation-client";
import { resolveImage } from "./openai-image";

const TECHNICAL_QUALITY: CutEvaluationMetric = { path: "techq/predict", name: "기술적 품질" };

export async function evaluateTechnicalQuality(
  originalImage: string,
  generatedImage: string,
): Promise<MetricEvaluation> {
  try {
    const [original, generated] = await Promise.all([
      resolveImage(originalImage, "original", true),
      resolveImage(generatedImage, "generated", true),
    ]);
    const form = new FormData();
    form.set("original_image", original);
    form.set("generated_image", generated);
    const result = await postCutEvaluation(TECHNICAL_QUALITY, form);
    return scoredEvaluation(TECHNICAL_QUALITY, result.score, result.model_version);
  } catch (error) {
    return unavailableEvaluation(TECHNICAL_QUALITY, error);
  }
}
