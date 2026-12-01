import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import sharp from "sharp";
import { z } from "zod";
import { imageEvaluationsSchema, type ImageEvaluations, type EvaluationPreparation } from "@/system/create/evaluation-contract";
import { assetId, assetUrl, getAsset, storeAsset } from "./cloud-assets";
import { CloudError, cloudConfig, list, rpc } from "./cloud-db";
import { assertSavedGeneration, saveImageEvaluations } from "./evaluate-saved-image";
import { r2Request } from "./r2";

const assetPath = z.string().regex(/^\/api\/assets\/[0-9a-f-]{36}$/);
const inputSchema = z.object({ originalImage: assetPath, generatedImage: assetPath, brandId: z.uuid().nullish(), productCategory: z.string().trim().max(80).optional() });
const contextSchema = z.object({ purpose: z.literal("gpu-evaluation"), workspace: z.uuid(), original: z.uuid(), generated: z.uuid(), brand: z.uuid().nullable(), category: z.string().min(1).max(80), exp: z.number().int() });
const transferSchema = contextSchema.extend({ purpose: z.literal("gpu-segmentation"), cache: z.uuid(), run: z.uuid() });
type Context = z.infer<typeof contextSchema>;
type Transfer = z.infer<typeof transferSchema>;
type Claim = { id: string; run_id: string; status: string; segmented_asset_id: string | null; started: boolean };
export const SEGMENTATION_CHUNK_BYTES = 1024 * 1024;
const MAX_SEGMENTATION_BYTES = 25 * SEGMENTATION_CHUNK_BYTES;

function secret() {
  const value = process.env.STUDIO_AUTH_SECRET;
  if (!value || value.length < 32) throw new CloudError("인증 설정을 확인해 주세요.", 503);
  return value;
}
function issueTicket(payload: object) {
  const data = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${data}.${createHmac("sha256", secret()).update(`gpu-workflow:${data}`).digest("base64url")}`;
}
function readTicket<T>(ticket: string, schema: z.ZodType<T>): T {
  try {
    const [data, signature, extra] = ticket.split(".");
    if (!data || !signature || extra) throw new Error("Invalid ticket");
    const expected = createHmac("sha256", secret()).update(`gpu-workflow:${data}`).digest();
    const received = Buffer.from(signature, "base64url");
    if (received.length !== expected.length || !timingSafeEqual(expected, received)) throw new Error("Invalid signature");
    const parsed = schema.parse(JSON.parse(Buffer.from(data, "base64url").toString()));
    const scope = parsed as { workspace: string; exp: number };
    if (scope.workspace !== cloudConfig().workspace || scope.exp <= Date.now() / 1000) throw new Error("Expired ticket");
    return parsed;
  } catch {
    throw new CloudError("평가 요청이 만료되었거나 올바르지 않습니다. 다시 시도해 주세요.", 409);
  }
}
async function checkContext(context: Pick<Context, "original" | "generated" | "brand">, originalChecked = false) {
  await Promise.all([
    originalChecked ? undefined : getAsset(context.original),
    getAsset(context.generated),
    assertSavedGeneration(context.original, context.generated),
  ]);
  if (context.brand && !(await list("brands", `id=eq.${context.brand}&deleted_at=is.null&select=id`)).length) throw new CloudError("지정한 브랜드를 찾을 수 없습니다.", 404);
}
async function link(context: Pick<Context, "generated">, cache: string) {
  const { workspace, owner } = cloudConfig();
  await rpc("studio_link_input_segmentation", { p_workspace: workspace, p_owner: owner, p_generated: context.generated, p_cache: cache });
}

/**
 * Claims, reuses or waits for the shared segmentation of the original.
 * Uses only the claim RPC (and the link RPC once ready), so it is cheap to poll.
 */
async function claimSegmentation(context: Context): Promise<EvaluationPreparation["segmentation"]> {
  const { workspace, owner } = cloudConfig();
  const method = process.env.INPUT_SEGMENTATION_METHOD?.trim() === "rembg" ? "rembg" : "mobile_sam";
  const version = process.env.INPUT_SEGMENTATION_VERSION?.trim() || "segmentation-v1";
  try {
    const claim = await rpc<Claim>("studio_claim_input_segmentation", { p_workspace: workspace, p_owner: owner, p_original: context.original, p_category: context.category, p_method: method, p_version: version });
    if (!claim.started && claim.status === "ready" && claim.segmented_asset_id) {
      await link(context, claim.id);
      return { state: "ready", image: assetUrl(claim.segmented_asset_id) };
    }
    if (claim.started) {
      return { state: "claimed", method, ticket: issueTicket({ ...context, purpose: "gpu-segmentation", cache: claim.id, run: claim.run_id }) };
    }
    return { state: "waiting" };
  } catch {
    // TQ and BF remain usable when only segmentation preparation is unavailable.
    return { state: "unavailable", reason: "평가 준비를 완료하지 못했습니다." };
  }
}

/** Only IDs and signed operation capabilities cross this API, never credentials. */
export async function prepareBrowserEvaluation(input: unknown): Promise<EvaluationPreparation> {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) throw new CloudError("저장된 원본과 생성 이미지, 제품 범주를 확인해 주세요.", 400);
  const body = parsed.data;
  const original = assetId(body.originalImage)!;
  const generated = assetId(body.generatedImage)!;
  const source = await getAsset(original);
  const context: Context = { purpose: "gpu-evaluation", workspace: cloudConfig().workspace, original, generated, brand: body.brandId ?? null, category: body.productCategory || source.product_category || "임의 가구", exp: Math.floor(Date.now() / 1000) + 1800 };
  // The original was already loaded above to resolve its category.
  await checkContext(context, true);
  const segmentation = await claimSegmentation(context);
  return { context: issueTicket(context), originalImage: body.originalImage, generatedImage: body.generatedImage, category: context.category, brandId: context.brand, segmentation };
}

/**
 * Re-checks only the segmentation claim while another task prepares it.
 * The signed context was validated by `prepareBrowserEvaluation`, so the
 * asset/generation/brand queries are not repeated on every poll.
 */
export async function pollBrowserSegmentation(input: unknown): Promise<{ segmentation: EvaluationPreparation["segmentation"] }> {
  const parsed = z.object({ context: z.string().max(6000) }).safeParse(input);
  if (!parsed.success) throw new CloudError("평가 준비 상태 요청이 올바르지 않습니다.", 400);
  const context = readTicket(parsed.data.context, contextSchema);
  return { segmentation: await claimSegmentation(context) };
}

function transferKey(context: Transfer, part: number) {
  return `gpu-transfers/${context.workspace}/${context.cache}/${context.run}/${part}`;
}
function bucket() {
  if (!process.env.R2_BUCKET_NAME) throw new CloudError("R2_BUCKET_NAME 환경 변수가 필요합니다.", 503);
  return process.env.R2_BUCKET_NAME;
}
async function checkTransfer(context: Transfer) {
  const rows = await list<{ id: string }>("input_segmentations", `id=eq.${context.cache}&run_id=eq.${context.run}&original_asset_id=eq.${context.original}&status=eq.processing&select=id`);
  if (!rows.length) throw new CloudError("평가 준비 작업이 다른 작업으로 교체되었습니다.", 409);
}
/** Bounded chunks keep GPU output uploads below Vercel's default request limit. */
export async function uploadSegmentationChunk(request: Request) {
  const context = readTicket(request.headers.get("x-studio-evaluation-ticket") ?? "", transferSchema);
  const part = Number(request.headers.get("x-studio-chunk"));
  if (!request.headers.has("x-studio-chunk") || !Number.isInteger(part) || part < 0 || part >= 25) throw new CloudError("파일 조각 번호가 올바르지 않습니다.", 400);
  await checkTransfer(context);
  const reader = request.body?.getReader();
  if (!reader) throw new CloudError("파일이 필요합니다.", 400);
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > SEGMENTATION_CHUNK_BYTES) { await reader.cancel(); throw new CloudError("파일 조각이 너무 큽니다.", 413); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  if (!length) throw new CloudError("빈 파일은 저장할 수 없습니다.", 400);
  await r2Request("PUT", bucket(), transferKey(context, part), Buffer.concat(chunks), "application/octet-stream");
}

export async function finishBrowserSegmentation(input: unknown) {
  const body = z.object({ ticket: z.string().max(6000), parts: z.number().int().min(1).max(25).optional(), error: z.string().min(1).max(500).optional() }).safeParse(input);
  if (!body.success || (!body.data.error && !body.data.parts)) throw new CloudError("평가 준비 요청이 올바르지 않습니다.", 400);
  const context = readTicket(body.data.ticket, transferSchema);
  const { workspace, owner } = cloudConfig();
  const finish = (asset: string | null, error: string | null) => rpc<boolean>("studio_finish_input_segmentation", { p_workspace: workspace, p_owner: owner, p_id: context.cache, p_run: context.run, p_asset: asset, p_error: error });
  await checkTransfer(context);
  try {
    if (body.data.error) {
      await finish(null, body.data.error);
      return { image: null };
    }
    await checkContext(context);
    const chunks: Buffer[] = [];
    let total = 0;
    for (let part = 0; part < body.data.parts!; part++) {
      const response = await r2Request("GET", bucket(), transferKey(context, part));
      const bytes = Buffer.from(await response.arrayBuffer());
      total += bytes.length;
      if (bytes.length > SEGMENTATION_CHUNK_BYTES || total > MAX_SEGMENTATION_BYTES) throw new CloudError("평가 준비 이미지가 너무 큽니다.", 413);
      chunks.push(bytes);
    }
    const bytes = Buffer.concat(chunks);
    const metadata = await sharp(bytes, { limitInputPixels: 50_000_000 }).metadata();
    if (metadata.format !== "png" || !metadata.hasAlpha) throw new CloudError("평가 준비 이미지 형식이 올바르지 않습니다.", 400);
    const stats = await sharp(bytes, { limitInputPixels: 50_000_000 }).stats();
    if (stats.channels.at(-1)?.max === 0) throw new CloudError("평가할 제품을 확인하지 못했습니다.", 422);
    const image = await storeAsset(bytes, "image/png", "product-segmented.png");
    if (!await finish(assetId(image), null)) throw new CloudError("평가 준비 작업이 다른 작업으로 교체되었습니다.", 409);
    await link(context, context.cache);
    return { image };
  } catch (error) {
    await finish(null, "평가 준비 결과를 저장하지 못했습니다.").catch(() => undefined);
    throw error;
  } finally {
    // Remove all possible partial uploads on both success and cancellation.
    await Promise.all(Array.from({ length: 25 }, (_, part) => r2Request("DELETE", bucket(), transferKey(context, part)).catch(() => undefined)));
  }
}

export async function saveBrowserEvaluations(input: unknown): Promise<ImageEvaluations> {
  const parsed = z.object({ context: z.string().max(6000), evaluations: imageEvaluationsSchema }).safeParse(input);
  if (!parsed.success) throw new CloudError("평가 결과 형식이 올바르지 않습니다.", 400);
  // The signed context was validated when it was issued. Asset foreign keys
  // still guard the write, so the validation queries are not repeated here.
  const context = readTicket(parsed.data.context, contextSchema);
  const results = parsed.data.evaluations;
  if (!context.brand) results.brandFit = { status: "not_applicable", reason: "브랜드 미지정" };
  // A successful Fidelity result requires the original's durable segmentation link.
  if (results.fidelity.status === "scored") {
    const linked = await list<{ input_segmentation_asset_id: string | null }>("assets", `id=eq.${context.generated}&status=eq.ready&deleted_at=is.null&select=input_segmentation_asset_id`);
    const cached = linked[0]?.input_segmentation_asset_id
      ? await list("input_segmentations", `original_asset_id=eq.${context.original}&segmented_asset_id=eq.${linked[0].input_segmentation_asset_id}&category=eq.${encodeURIComponent(context.category)}&status=eq.ready&select=id`) : [];
    if (!cached.length) throw new CloudError("평가 준비 이미지의 저장을 먼저 완료해 주세요.", 409);
  }
  await saveImageEvaluations(context.original, context.generated, context.brand, results);
  return results;
}
