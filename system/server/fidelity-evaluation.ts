import { toFile } from "openai";
import type { MetricEvaluation } from "@/system/create/metric-evaluation";
import { assetId, getAsset, readAsset } from "./cloud-assets";
import {
  postCutEvaluation,
  scoredEvaluation,
  unavailableEvaluation,
  type CutEvaluationMetric,
} from "./cut-evaluation-client";
import { resolveImage } from "./openai-image";

const FIDELITY: CutEvaluationMetric = { path: "fidelity/predict", name: "객체 무결성" };

export async function evaluateFidelity(
  originalImage: string,
  generatedImage: string,
  productCategory?: string,
): Promise<MetricEvaluation> {
  try {
    const originalId = assetId(originalImage);
    const category = productCategory?.trim()
      || (originalId ? (await getAsset(originalId)).product_category : null)
      || "임의 가구";
    const [original, generated] = await Promise.all([
      originalId
        ? readAsset(originalId).then(({ bytes, row }) => toFile(
          bytes,
          row.filename || "original.png",
          { type: row.mime_type },
        ))
        : resolveImage(originalImage, "original"),
      resolveImage(generatedImage, "generated", true),
    ]);
    const form = new FormData();
    form.set("original_image", original);
    form.set("generated_image", generated);
    form.set("category", category);
    const result = await postCutEvaluation(FIDELITY, form);
    return scoredEvaluation(FIDELITY, result.score, result.model_version);
  } catch (error) {
    return unavailableEvaluation(FIDELITY, error);
  }
}
