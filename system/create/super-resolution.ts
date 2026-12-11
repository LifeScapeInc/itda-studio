"use client";

import { gpuError, gpuFetch } from "./gpu-client";
import type { MaskBitmap } from "./upscale-mask";

/** Matches the GPU server default for `/api/v1/adarefsr/sr`. */
export const SUPER_RESOLUTION_SCALE = 2;
/** Output scales offered in the upscale tab; sent as the `scale` form field. */
export const SUPER_RESOLUTION_SCALES = [1, 2, 4] as const;
export type SuperResolutionScale = (typeof SUPER_RESOLUTION_SCALES)[number];
/** SR waits in the GPU queue and returns only when done, so allow longer than other GPU calls. */
const SUPER_RESOLUTION_TIMEOUT_MS = 300_000;
const MAX_INPUT_BYTES = 25 * 1024 * 1024;

/** Reads a stored generation result (`/api/assets/...`, data or blob URL) as a Blob. */
async function imageBlob(imageUrl: string, signal?: AbortSignal): Promise<Blob> {
  const response = await fetch(imageUrl, { credentials: "same-origin", signal });
  if (response.status === 401) {
    window.location.assign("/login");
    throw new Error("로그인이 필요합니다.");
  }
  if (!response.ok) throw new Error("해상도를 개선할 이미지를 불러오지 못했습니다.");
  const blob = await response.blob();
  if (!blob.type.startsWith("image/")) throw new Error("이미지 파일만 해상도를 개선할 수 있습니다.");
  if (blob.size > MAX_INPUT_BYTES) throw new Error("25MB 이하의 이미지만 해상도를 개선할 수 있습니다.");
  return blob;
}

/** Pixel size of the image file that is actually sent, so its mask can match it exactly. */
async function imageSize(blob: Blob): Promise<{ width: number; height: number }> {
  const bitmap = await createImageBitmap(blob);
  try {
    return { width: bitmap.width, height: bitmap.height };
  } finally {
    bitmap.close();
  }
}

/**
 * Renders an editor mask (stored at up to MASK_MAX_EDGE px) as a grayscale PNG at the given image size.
 * White selects, black leaves unchanged; bilinear resampling keeps anti-aliased edges soft.
 */
export async function maskToPng(mask: MaskBitmap, width: number, height: number): Promise<Blob> {
  const source = document.createElement("canvas");
  source.width = mask.width;
  source.height = mask.height;
  const sourceContext = source.getContext("2d");
  if (!sourceContext) throw new Error("마스크 이미지를 만들지 못했습니다.");
  const pixels = sourceContext.createImageData(mask.width, mask.height);
  for (let index = 0; index < mask.pixels.length; index++) {
    const value = mask.pixels[index];
    const offset = index * 4;
    pixels.data[offset] = value;
    pixels.data[offset + 1] = value;
    pixels.data[offset + 2] = value;
    pixels.data[offset + 3] = 255;
  }
  sourceContext.putImageData(pixels, 0, 0);

  const target = document.createElement("canvas");
  target.width = width;
  target.height = height;
  const targetContext = target.getContext("2d");
  if (!targetContext) throw new Error("마스크 이미지를 만들지 못했습니다.");
  targetContext.imageSmoothingEnabled = true;
  targetContext.imageSmoothingQuality = "high";
  targetContext.drawImage(source, 0, 0, width, height);
  const blob = await new Promise<Blob | null>(resolve => target.toBlob(resolve, "image/png"));
  source.width = source.height = target.width = target.height = 0;
  if (!blob) throw new Error("마스크 이미지를 만들지 못했습니다.");
  return blob;
}

/**
 * One deadline for the whole request (input fetch, mask encoding and GPU wait), combined with the caller's
 * cancel signal. Without AbortSignal.any the caller's signal wins so a cancel still works.
 */
function requestSignal(signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(SUPER_RESOLUTION_TIMEOUT_MS);
  if (!signal) return timeout;
  return typeof AbortSignal.any === "function" ? AbortSignal.any([signal, timeout]) : signal;
}

/** Turns an abort into a Korean message; a user cancel is reported as `AbortError` so callers can stay silent. */
export function superResolutionErrorMessage(error: unknown): string {
  // Duck-typed: DOMException is not an Error subclass in every runtime.
  if (typeof error === "object" && error !== null && "name" in error && "message" in error) {
    const { name, message } = error as { name: unknown; message: unknown };
    if (name === "TimeoutError") return "해상도 개선이 너무 오래 걸려 중단했습니다. 잠시 후 다시 시도해 주세요.";
    if (name === "AbortError") return "해상도 개선을 취소했습니다.";
    if (typeof message === "string" && message) return message;
  }
  return "해상도를 개선하지 못했습니다.";
}

async function postSuperResolution(path: string, form: FormData, signal: AbortSignal, scale: number): Promise<Blob> {
  form.set("scale", String(scale));
  const response = await gpuFetch(path, { method: "POST", body: form, signal });
  if (!response.ok) {
    if (response.status === 503) throw new Error("해상도 개선 대기열이 가득 찼습니다. 잠시 후 다시 시도해 주세요.");
    throw await gpuError(response);
  }
  const result = await response.blob();
  if (!result.type.startsWith("image/") || result.size === 0) {
    throw new Error("해상도 개선 결과가 올바르지 않습니다.");
  }
  return result;
}

/**
 * Super-resolves one image without a reference (`POST /api/v1/adarefsr/sr`).
 * The browser sends the image straight to the GPU server; the PNG result is returned as a Blob.
 */
export async function requestSuperResolution(imageUrl: string, cancel?: AbortSignal, scale: number = SUPER_RESOLUTION_SCALE): Promise<Blob> {
  const signal = requestSignal(cancel);
  const form = new FormData();
  form.set("lq_image", await imageBlob(imageUrl, signal), "input");
  return postSuperResolution("/api/v1/adarefsr/sr", form, signal, scale);
}

export type ReferenceSuperResolutionInput = {
  targetUrl: string;
  /** A target imported from the mask collection at its original size; preferred over `targetUrl`. */
  targetFile?: Blob;
  /** The editor copy of the reference, used only when the original file cannot be sent. */
  referenceUrl: string;
  /** The uploaded reference at its original size; preferred over `referenceUrl`. */
  referenceFile?: Blob;
  targetMask: MaskBitmap;
  referenceMask: MaskBitmap;
};

/** Formats the GPU server is expected to decode; anything else falls back to the editor copy. */
const SENDABLE_REFERENCE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

/** Prefers the full-size original reference; falls back to the reduced editor copy. */
async function referenceBlob(referenceUrl: string, referenceFile: Blob | undefined, signal?: AbortSignal): Promise<Blob> {
  if (referenceFile && SENDABLE_REFERENCE_TYPES.has(referenceFile.type) && referenceFile.size <= MAX_INPUT_BYTES) {
    return referenceFile;
  }
  return imageBlob(referenceUrl, signal);
}

/**
 * Super-resolves the target guided by a reference (`POST /api/v1/adarefsr/ref-sr`).
 * Each mask is resized to the exact pixel size of the image file sent with it,
 * not the square preview or the editor's reduced mask resolution.
 */
export async function requestReferenceSuperResolution(
  { targetUrl, targetFile, referenceUrl, referenceFile, targetMask, referenceMask }: ReferenceSuperResolutionInput,
  cancel?: AbortSignal,
  scale: number = SUPER_RESOLUTION_SCALE,
  /** `outside_blur`: softens noisy texture outside the masked product (배경 부드럽게). */
  outsideBlur = false,
): Promise<Blob> {
  const signal = requestSignal(cancel);
  const [target, reference] = await Promise.all([
    referenceBlob(targetUrl, targetFile, signal),
    referenceBlob(referenceUrl, referenceFile, signal),
  ]);
  const [targetSize, referenceSize] = await Promise.all([imageSize(target), imageSize(reference)]);
  signal.throwIfAborted();
  // Sequential: each full-size mask canvas (up to the original reference's size) is released before the next.
  const lqMask = await maskToPng(targetMask, targetSize.width, targetSize.height);
  const refMask = await maskToPng(referenceMask, referenceSize.width, referenceSize.height);
  signal.throwIfAborted();
  const form = new FormData();
  form.set("lq_image", target, "input");
  form.set("ref_image", reference, "reference");
  form.set("lq_mask", lqMask, "lq-mask.png");
  form.set("ref_mask", refMask, "ref-mask.png");
  form.set("outside_blur", String(outsideBlur));
  return postSuperResolution("/api/v1/adarefsr/ref-sr", form, signal, scale);
}
