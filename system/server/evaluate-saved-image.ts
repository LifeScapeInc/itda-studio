import "server-only";
import type { MetricEvaluation } from "@/system/create/metric-evaluation";
import { evaluateBrandFit } from "./brand-fit-evaluation";
import { assetId, getAsset, persistImage } from "./cloud-assets";
import { CloudError, cloudConfig, db, list, rpc } from "./cloud-db";
import { evaluateFidelity } from "./fidelity-evaluation";
import { ensureInputSegmentation } from "./input-segmentation";
import { evaluateTechnicalQuality } from "./technical-quality-evaluation";

const DEFAULT_CATEGORY = "임의 가구";
const PREPARATION_FAILED = "평가 준비를 완료하지 못했습니다.";

export type SavedImageEvaluation = {
  fidelity: MetricEvaluation;
  brandFit: MetricEvaluation;
  technicalQuality: MetricEvaluation;
};

/** Confirms the generated asset was saved from a generation that used this original. */
export async function assertSavedGeneration(originalId: string, generatedId: string): Promise<void> {
  const shots = await list<{ id: string }>(
    "generation_shots",
    `asset_id=eq.${generatedId}&deleted_at=is.null&select=id`,
  );
  const inputs = shots.length
    ? await list<{ shot_id: string }>(
      "generation_shot_inputs",
      `shot_id=in.(${shots.map(shot => shot.id).join(",")})`
        + `&role=eq.product&asset_id=eq.${originalId}&select=shot_id`,
    )
    : [];
  if (!inputs.length) {
    throw new CloudError("생성 결과와 원본의 저장을 먼저 완료해 주세요.", 409);
  }
}

/**
 * Prepares the segmented original and links it to the generated asset.
 * Failures are returned as a reason so that metrics which do not depend on
 * the segmented original can still run.
 */
async function prepareSegmentedOriginal(
  originalId: string,
  generatedId: string,
  category: string,
): Promise<{ image: string } | { error: string }> {
  const { workspace, owner } = cloudConfig();
  try {
    const prepared = await ensureInputSegmentation(originalId, category);
    // This durable link is written before any metric request is sent.
    await rpc("studio_link_input_segmentation", {
      p_workspace: workspace,
      p_owner: owner,
      p_generated: generatedId,
      p_cache: prepared.cacheId,
    });
    return { image: prepared.image };
  } catch (error) {
    return { error: error instanceof Error ? error.message : PREPARATION_FAILED };
  }
}

function metricColumns(name: "fidelity" | "bf" | "tq", evaluation: MetricEvaluation) {
  const scored = evaluation.status === "scored";
  return {
    [`${name}_status`]: evaluation.status,
    [name]: scored ? evaluation.score : null,
    [`${name}_version`]: scored ? evaluation.modelVersion : null,
    [`${name}_reason`]: scored ? null : evaluation.reason,
  };
}

export async function saveImageEvaluations(originalId: string, generatedId: string, brandId: string | null | undefined, results: SavedImageEvaluation) {
  await db("image_evaluations?on_conflict=workspace_id,asset_id", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates" },
    body: JSON.stringify({
      workspace_id: cloudConfig().workspace,
      asset_id: generatedId,
      original_asset_id: originalId,
      brand_id: brandId ?? null,
      ...metricColumns("fidelity", results.fidelity),
      ...metricColumns("bf", results.brandFit),
      ...metricColumns("tq", results.technicalQuality),
      evaluated_at: new Date().toISOString(),
    }),
  });
}

export async function evaluateSavedImage(
  original: string,
  generated: string,
  productCategory?: string,
  brandId?: string | null,
): Promise<SavedImageEvaluation> {
  const originalUrl = await persistImage(original);
  const generatedId = assetId(generated);
  const originalId = assetId(originalUrl);
  if (!originalId || !generatedId) {
    throw new CloudError("저장된 생성 이미지를 평가해 주세요.", 400);
  }

  const [source] = await Promise.all([
    getAsset(originalId),
    getAsset(generatedId),
    assertSavedGeneration(originalId, generatedId),
  ]);
  if (brandId) {
    const brands = await list("brands", `id=eq.${brandId}&deleted_at=is.null&select=id`);
    if (!brands.length) {
      throw new CloudError("지정한 브랜드를 찾을 수 없습니다.", 404);
    }
  }

  const category = productCategory?.trim() || source.product_category || DEFAULT_CATEGORY;
  const prepared = await prepareSegmentedOriginal(originalId, generatedId, category);

  // Only Fidelity compares against the segmented original. BF and TQ use the
  // full images, so a preparation failure must not hide their scores.
  const [fidelity, brandFit, technicalQuality] = await Promise.all([
    "image" in prepared
      ? evaluateFidelity(prepared.image, generated, category)
      : Promise.resolve<MetricEvaluation>({ status: "unavailable", reason: prepared.error }),
    evaluateBrandFit(generated, brandId),
    evaluateTechnicalQuality(originalUrl, generated),
  ]);

  await saveImageEvaluations(originalId, generatedId, brandId, { fidelity, brandFit, technicalQuality });
  return { fidelity, brandFit, technicalQuality };
}
