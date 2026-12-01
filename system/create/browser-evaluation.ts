"use client";
import { cloudImage } from "@/system/cloud/client";
import { gpuError, gpuFetch } from "./gpu-client";
import { imageEvaluationsSchema, type BrowserEvaluationRequest, type EvaluationPreparation, type ImageEvaluations } from "./evaluation-contract";
import type { MetricEvaluation } from "./metric-evaluation";
import { prepareEvaluationImage } from "./evaluation-image";

const CHUNK_BYTES = 1024 * 1024;
const SEGMENTATION_WAIT_MS = 300_000;
/** Poll intervals while another task prepares the segmentation; the last one repeats. */
const SEGMENTATION_POLL_DELAYS_MS = [1_500, 3_000, 5_000, 8_000, 10_000];
type SegmentationState = EvaluationPreparation["segmentation"];
/** Segmentation uploads owned by this tab, keyed by original and category. */
const segmented = new Map<string, Promise<string>>();
/** One shared status poller per original and category in this tab. */
const segmentationWaits = new Map<string, Promise<SegmentationState>>();

async function studioJson<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, { method: "POST", credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(path.endsWith("/segmentation") ? 300_000 : 60_000) });
  if (response.status === 401) { window.location.assign("/login"); throw new Error("로그인이 필요합니다."); }
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? "평가 결과를 처리하지 못했습니다.");
  return result as T;
}
async function imageBlob(url: string) {
  if (!/^\/api\/assets\/[0-9a-f-]{36}$/.test(url)) throw new Error("저장된 이미지가 필요합니다.");
  const response = await fetch(url, { credentials: "same-origin", signal: AbortSignal.timeout(90_000) });
  if (response.status === 401) { window.location.assign("/login"); throw new Error("로그인이 필요합니다."); }
  if (!response.ok) throw new Error("평가할 이미지를 불러오지 못했습니다.");
  const blob = await response.blob();
  if (!blob.type.startsWith("image/") || blob.size > 25 * CHUNK_BYTES) throw new Error("평가 이미지 형식 또는 크기를 확인해 주세요.");
  return blob;
}
async function storeSegmentedImage(ticket: string, image: Blob) {
  if (image.size === 0 || image.size > 25 * CHUNK_BYTES) throw new Error("평가 준비 이미지 크기를 확인해 주세요.");
  const parts = Math.ceil(image.size / CHUNK_BYTES);
  for (let part = 0; part < parts; part++) {
    const response = await fetch("/api/evaluate/segmentation", {
      method: "PUT", credentials: "same-origin", signal: AbortSignal.timeout(90_000),
      headers: { "Content-Type": "application/octet-stream", "x-studio-evaluation-ticket": ticket, "x-studio-chunk": String(part) },
      body: image.slice(part * CHUNK_BYTES, (part + 1) * CHUNK_BYTES),
    });
    if (!response.ok) throw new Error("평가 준비 이미지를 저장하지 못했습니다.");
  }
  return (await studioJson<{ image: string }>("/api/evaluate/segmentation", { ticket, parts })).image;
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Re-checks only the shared claim; the server links this generated asset once ready. */
async function pollSegmentation(context: string): Promise<SegmentationState> {
  return (await studioJson<{ segmentation: SegmentationState }>("/api/evaluate/segmentation/status", { context })).segmentation;
}

/** Polls with backoff until the claim stops waiting or the deadline passes. */
async function pollUntilSettled(context: string, deadline: number): Promise<SegmentationState> {
  for (let attempt = 0; ; attempt++) {
    const delay = SEGMENTATION_POLL_DELAYS_MS[Math.min(attempt, SEGMENTATION_POLL_DELAYS_MS.length - 1)];
    if (Date.now() + delay >= deadline) throw new Error("평가 준비 요청 시간이 초과되었습니다.");
    await sleep(delay);
    const state = await pollSegmentation(context);
    if (state.state !== "waiting") return state;
  }
}

/**
 * Waits for a segmentation claimed elsewhere. Only one shot per original polls;
 * the others wait for it and then check once to link their own generated asset.
 */
async function waitForSegmentation(key: string, context: string, initial: SegmentationState): Promise<SegmentationState> {
  const deadline = Date.now() + SEGMENTATION_WAIT_MS;
  let state = initial;
  while (state.state === "waiting") {
    if (Date.now() >= deadline) throw new Error("평가 준비 요청 시간이 초과되었습니다.");
    const shared = segmented.get(key) ?? segmentationWaits.get(key);
    if (shared) {
      await shared.catch(() => undefined);
      state = await pollSegmentation(context);
      continue;
    }
    const wait = pollUntilSettled(context, deadline);
    segmentationWaits.set(key, wait);
    try {
      state = await wait;
    } finally {
      if (segmentationWaits.get(key) === wait) segmentationWaits.delete(key);
    }
  }
  return state;
}

async function prepareSegmentation(
  category: string,
  state: Extract<SegmentationState, { state: "claimed" }>,
  original: Blob,
) {
  try {
    const form = new FormData();
    form.set("image", original, "original");
    form.set("label", category);
    form.set("method", state.method);
    const response = await gpuFetch("/api/v1/segmentation/segment", { method: "POST", body: form });
    if (!response.ok) throw await gpuError(response);
    // Keep the transparent PNG byte-for-byte; do not flatten or re-encode it.
    return await storeSegmentedImage(state.ticket, await response.blob());
  } catch (error) {
    await studioJson("/api/evaluate/segmentation", { ticket: state.ticket, error: error instanceof Error ? error.message.slice(0, 500) : "평가 준비 실패" }).catch(() => undefined);
    throw error;
  }
}

async function metric(path: string, form: FormData): Promise<MetricEvaluation> {
  try {
    const response = await gpuFetch(`/api/v1/cut-evaluation/${path}/predict`, { method: "POST", body: form });
    if (!response.ok) throw await gpuError(response);
    const result = await response.json();
    if (path === "brandfit" && (result.status === "unavailable" || result.status === "not_applicable")) {
      return { status: result.status, reason: typeof result.reason === "string" && result.reason.trim() ? result.reason.slice(0, 1000) : "브랜드 평가 근거가 부족합니다." };
    }
    const version = path === "brandfit" ? result.scoring_version ?? result.model_version : result.model_version;
    if (typeof result.score !== "number" || !Number.isFinite(result.score) || result.score < 0 || result.score > 100 || typeof version !== "string" || !version.trim()) throw new Error("평가 응답 형식이 올바르지 않습니다.");
    return { status: "scored", score: result.score, modelVersion: version };
  } catch (error) { return { status: "unavailable", reason: error instanceof Error ? error.message.slice(0, 1000) : "이미지를 평가하지 못했습니다." }; }
}
function pair(original: Blob, generated: Blob) {
  const form = new FormData();
  form.set("original_image", original, "original");
  form.set("generated_image", generated, "generated");
  return form;
}

/** Browser uploads directly to GPU; Next handles only validation and persistence. */
export async function requestBrowserEvaluation(input: BrowserEvaluationRequest): Promise<ImageEvaluations> {
  const [originalImage, generatedImage] = await Promise.all([cloudImage(input.originalImage), cloudImage(input.generatedImage)]);
  const body = { ...input, originalImage, generatedImage };
  const prepared = await studioJson<EvaluationPreparation>("/api/evaluate/prepare", body);
  const [original, generated] = await Promise.all([
    imageBlob(prepared.originalImage).then(prepareEvaluationImage),
    imageBlob(prepared.generatedImage).then(prepareEvaluationImage),
  ]);
  let segmentedOriginal: Blob | undefined;
  let preparationError = "평가 준비를 완료하지 못했습니다.";
  try {
    const key = `${originalImage}:${prepared.category}`;
    const state = await waitForSegmentation(key, prepared.context, prepared.segmentation);
    let image: string;
    if (state.state === "ready") image = state.image;
    else if (state.state === "claimed") {
      const task = prepareSegmentation(prepared.category, state, original);
      segmented.set(key, task);
      try { image = await task; } finally { if (segmented.get(key) === task) segmented.delete(key); }
    } else if (state.state === "unavailable") throw new Error(state.reason);
    else throw new Error("평가 준비 상태가 올바르지 않습니다.");
    segmentedOriginal = await imageBlob(image);
  } catch (error) { preparationError = error instanceof Error ? error.message : preparationError; }

  const brandForm = new FormData();
  brandForm.set("generated_image", generated, "generated");
  if (prepared.brandId) brandForm.set("brand_id", prepared.brandId);
  const fidelityForm = segmentedOriginal ? pair(segmentedOriginal, generated) : undefined;
  if (fidelityForm) fidelityForm.set("category", prepared.category);
  const [fidelity, brandFit, technicalQuality] = await Promise.all([
    fidelityForm ? metric("fidelity", fidelityForm) : Promise.resolve<MetricEvaluation>({ status: "unavailable", reason: preparationError }),
    prepared.brandId ? metric("brandfit", brandForm) : Promise.resolve<MetricEvaluation>({ status: "not_applicable", reason: "브랜드 미지정" }),
    metric("techq", pair(original, generated)),
  ]);
  const evaluations = imageEvaluationsSchema.parse({ fidelity, brandFit, technicalQuality });
  return studioJson<ImageEvaluations>("/api/evaluate/results", { context: prepared.context, evaluations });
}
