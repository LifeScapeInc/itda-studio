import { saveGenerationHistory } from "@/system/create/generation-library";
import type { GenerationShot } from "@/system/create/generation-shots";
import type { MetricEvaluation } from "@/system/create/metric-evaluation";
import { getGenerationBrand } from "@/system/create/generation-brand";
import type { CreateSlice, EvaluationSlice } from "./create-store-types";

type ShotEvaluations = {
  fidelity: MetricEvaluation;
  brandFit?: MetricEvaluation;
  technicalQuality?: MetricEvaluation;
};

async function requestEvaluation(body: {
  originalImage: string;
  generatedImage: string;
  brandId?: string;
  productCategory?: string;
}): Promise<ShotEvaluations> {
  const response = await fetch("/api/evaluate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok || !result.fidelity) {
    throw new Error(result.error ?? "재평가에 실패했습니다.");
  }
  return {
    fidelity: result.fidelity,
    brandFit: result.brandFit,
    technicalQuality: result.technicalQuality,
  };
}

export const createEvaluationSlice: CreateSlice<EvaluationSlice> = (set, get) => ({
  pendingEvaluationIds: [],
  reevaluatingIds: [],

  /**
   * Evaluates a saved shot. `useSavedSettings` ignores the current workspace
   * category so batch evaluation always matches the generation settings.
   */
  reevaluateShot: async (id, useSavedSettings = false) => {
    const state = get();
    if (state.reevaluatingIds.includes(id)) return;
    const history = state.generationHistory.find(item => item.shots.some(shot => shot.id === id));
    const shot = history?.shots.find(item => (
      item.id === id && item.status === "done" && item.imageUrl
    ));
    if (!history || !shot?.imageUrl) return;

    const metadata = shot.metadata;
    const original = metadata.inputImages?.find(image => image.kind === "product")?.imageUrl;
    const isActiveHistory = state.activeHistoryId === history.id;
    const savedBrand = getGenerationBrand(metadata);
    const hasBrandSetting = metadata.brandSelection !== undefined
      || metadata.generationSettings?.brandSelection !== undefined;
    const workspaceBrand = !useSavedSettings && !hasBrandSetting && isActiveHistory
      && state.workspaceProjectId === (history.projectId ?? null)
      ? state.brandSelection
      : null;
    const brand = savedBrand ?? workspaceBrand;
    const workspaceCategory = !useSavedSettings && isActiveHistory && state.productImage === original
      ? state.productCategory
      : undefined;
    const productCategory = workspaceCategory
      || metadata.productCategory
      || metadata.generationSettings?.productCategory;

    set(current => ({ reevaluatingIds: [...current.reevaluatingIds, id] }));
    let evaluations: ShotEvaluations;
    try {
      if (!original) throw new Error("원본 제품 이미지가 없어 재평가할 수 없습니다.");
      evaluations = await requestEvaluation({
        originalImage: original,
        generatedImage: shot.imageUrl,
        brandId: brand?.id,
        productCategory,
      });
      if (!brand) evaluations.brandFit = { status: "not_applicable", reason: "브랜드 미지정" };
    } catch (error) {
      const unavailable: MetricEvaluation = {
        status: "unavailable",
        reason: error instanceof Error ? error.message : "재평가에 실패했습니다.",
      };
      evaluations = { fidelity: unavailable, brandFit: brand ? unavailable : { status: "not_applicable", reason: "브랜드 미지정" }, technicalQuality: unavailable };
    }

    const savedBrandSelection = brand ? { ...brand } : null;
    set(current => {
      // Skip shots that were regenerated while the evaluation was running.
      const update = <T extends GenerationShot>(image: T): T => (
        image.id === id && image.status === "done" && image.imageUrl === shot.imageUrl
          ? {
            ...image,
            ...evaluations,
            metadata: {
              ...metadata,
              brandSelection: savedBrandSelection,
              ...(metadata.generationSettings ? {
                generationSettings: {
                  ...metadata.generationSettings,
                  brandSelection: savedBrandSelection,
                },
              } : {}),
            },
          }
          : image
      );
      return {
        generationHistory: current.generationHistory.map(item => ({
          ...item,
          shots: item.shots.map(update),
        })),
        generationShots: current.generationShots.map(update),
        reevaluatingIds: current.reevaluatingIds.filter(value => value !== id),
        pendingEvaluationIds: current.pendingEvaluationIds.filter(value => value !== id),
      };
    });
    await saveGenerationHistory(get().generationHistory).catch(() => undefined);
  },
});
