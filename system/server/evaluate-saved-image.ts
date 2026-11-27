import "server-only";
import { assetId, getAsset, persistImage } from "./cloud-assets";
import { CloudError, cloudConfig, db, list, rpc } from "./cloud-db";
import { ensureInputSegmentation } from "./input-segmentation";
import { evaluateFidelity } from "./fidelity-evaluation";
import { evaluateBrandFit } from "./brand-fit-evaluation";
import { evaluateTechnicalQuality } from "./technical-quality-evaluation";
import type { FidelityEvaluation } from "@/system/create/fidelity-evaluation";

export async function evaluateSavedImage(original: string, generated: string, productCategory?: string, brandId?: string | null) {
  const { workspace, owner } = cloudConfig();
  const originalUrl = await persistImage(original);
  const generatedId = assetId(generated);
  const originalId = assetId(originalUrl);
  if (!originalId || !generatedId) throw new CloudError("저장된 생성 이미지를 평가해 주세요.", 400);
  const [source, , shots] = await Promise.all([
    getAsset(originalId), getAsset(generatedId),
    list<{ id: string }>("generation_shots", `asset_id=eq.${generatedId}&deleted_at=is.null&select=id`),
  ]);
  const inputs = shots.length ? await list<{ shot_id: string }>("generation_shot_inputs", `shot_id=in.(${shots.map(shot => shot.id).join(",")})&role=eq.product&asset_id=eq.${originalId}&select=shot_id`) : [];
  if (!inputs.length) throw new CloudError("생성 결과와 원본의 저장을 먼저 완료해 주세요.", 409);
  if (brandId && !(await list("brands", `id=eq.${brandId}&deleted_at=is.null&select=id`)).length) throw new CloudError("지정한 브랜드를 찾을 수 없습니다.", 404);
  const category = productCategory?.trim() || source.product_category || "임의 가구";
  let segmented: string | undefined;
  let preparationError: string | undefined;
  try {
    const prepared = await ensureInputSegmentation(originalId, category);
    // This durable link is written before any metric request is sent.
    await rpc("studio_link_input_segmentation", { p_workspace: workspace, p_owner: owner, p_generated: generatedId, p_cache: prepared.cacheId });
    segmented = prepared.image;
  } catch (error) {
    preparationError = error instanceof Error ? error.message : "평가 준비를 완료하지 못했습니다.";
  }
  const unavailable: FidelityEvaluation = { status: "unavailable", reason: preparationError || "평가 준비를 완료하지 못했습니다." };
  const [fidelity, brandFit, technicalQuality] = segmented ? await Promise.all([
    evaluateFidelity(segmented, generated, category),
    evaluateBrandFit(generated, brandId),
    evaluateTechnicalQuality(originalUrl, generated),
  ]) : [unavailable, unavailable, unavailable];
  const metric = (name: string, evaluation: FidelityEvaluation) => ({
    [`${name}_status`]: evaluation.status,
    [name]: evaluation.status === "scored" ? evaluation.score : null,
    [`${name}_version`]: evaluation.status === "scored" ? evaluation.modelVersion : null,
    [`${name}_reason`]: evaluation.status === "scored" ? null : evaluation.reason,
  });
  await db("image_evaluations?on_conflict=workspace_id,asset_id", {
    method: "POST", headers: { Prefer: "resolution=merge-duplicates" },
    body: JSON.stringify({ workspace_id: workspace, asset_id: generatedId, original_asset_id: originalId, brand_id: brandId ?? null,
      ...metric("fidelity", fidelity), ...metric("bf", brandFit), ...metric("tq", technicalQuality), evaluated_at: new Date().toISOString() }),
  });
  return { fidelity, brandFit, technicalQuality };
}
