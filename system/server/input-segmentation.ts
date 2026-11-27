import "server-only";
import sharp from "sharp";
import { assetId, assetUrl, storeAsset } from "./cloud-assets";
import { cloudConfig, rpc } from "./cloud-db";
import { resolveImage } from "./openai-image";

type Claim = { id: string; run_id: string; status: "processing" | "ready" | "failed"; segmented_asset_id: string | null; error: string | null; started: boolean };
const running = new Map<string, Promise<{ cacheId: string; image: string }>>();
export function ensureInputSegmentation(originalId: string, category: string) {
  const { workspace, owner } = cloudConfig();
  const method = process.env.INPUT_SEGMENTATION_METHOD?.trim() === "rembg" ? "rembg" : "mobile_sam";
  const version = process.env.INPUT_SEGMENTATION_VERSION?.trim() || "segmentation-v1";
  const key = JSON.stringify([workspace, originalId, category, method, version]);
  if (running.has(key)) return running.get(key)!;
  const task = (async () => {
    const claimArgs = { p_workspace: workspace, p_owner: owner, p_original: originalId, p_category: category, p_method: method, p_version: version };
    let claim = await rpc<Claim>("studio_claim_input_segmentation", claimArgs);
    const deadline = Date.now() + 210_000;
    while (!claim.started && claim.status === "processing") {
      if (Date.now() >= deadline) throw new Error("평가 준비 요청 시간이 초과되었습니다.");
      await new Promise(resolve => setTimeout(resolve, 1000));
      claim = await rpc<Claim>("studio_claim_input_segmentation", claimArgs);
    }
    if (!claim.started && claim.status === "ready" && claim.segmented_asset_id) return { cacheId: claim.id, image: assetUrl(claim.segmented_asset_id) };
    if (!claim.started) throw new Error("평가 준비를 완료하지 못했습니다.");
    try {
      const form = new FormData();
      form.set("image", await resolveImage(assetUrl(originalId), "original"));
      form.set("label", category); form.set("method", method);
      const base = (process.env.CUT_EVALUATION_BASE_URL?.trim() || "http://localhost:8000").replace(/\/+$/, "");
      const response = await fetch(`${base}/api/v1/segmentation/segment`, { method: "POST", body: form, cache: "no-store", signal: AbortSignal.timeout(120_000) });
      if (!response.ok) throw new Error(`평가 준비 서버 오류 (${response.status})`);
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length > 25 * 1024 * 1024) throw new Error("평가 준비 이미지가 너무 큽니다.");
      const metadata = await sharp(bytes, { limitInputPixels: 50000000 }).metadata();
      if (metadata.format !== "png" || !metadata.hasAlpha) throw new Error("평가 준비 이미지 형식이 올바르지 않습니다.");
      const stats = await sharp(bytes, { limitInputPixels: 50000000 }).stats();
      if (stats.channels[stats.channels.length - 1].max === 0) throw new Error("평가할 제품을 확인하지 못했습니다.");
      const image = await storeAsset(bytes, "image/png", "product-segmented.png");
      const saved = await rpc<boolean>("studio_finish_input_segmentation", { p_workspace: workspace, p_owner: owner, p_id: claim.id, p_run: claim.run_id, p_asset: assetId(image), p_error: null });
      if (!saved) throw new Error("평가 준비 작업이 다른 작업으로 교체되었습니다.");
      return { cacheId: claim.id, image };
    } catch (error) {
      await rpc("studio_finish_input_segmentation", { p_workspace: workspace, p_owner: owner, p_id: claim.id, p_run: claim.run_id, p_asset: null, p_error: error instanceof Error ? error.message : "평가 준비 실패" }).catch(() => undefined);
      throw error;
    }
  })();
  running.set(key, task);
  void task.finally(() => { if (running.get(key) === task) running.delete(key); }).catch(() => undefined);
  return task;
}
