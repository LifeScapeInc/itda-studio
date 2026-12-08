"use client";

import { cloudRequest } from "@/system/cloud/client";
import { withMaskBounds, type MaskBitmap } from "./upscale-mask";

export type MaskCollectionSide = "target" | "reference";

/**
 * One saved image + mask pair from reference SR, stored in the cloud (`mask_pairs`).
 * The image is the file the mask was drawn on (the full-size original when available);
 * the mask is a grayscale PNG at the editor's mask resolution.
 */
export type MaskCollectionEntry = {
  id: string;
  name: string;
  side: MaskCollectionSide;
  createdAt: string;
  imageUrl: string;
  maskUrl: string;
  maskWidth: number;
  maskHeight: number;
};

/** Saved pairs, newest first. */
export function loadMaskCollection(): Promise<MaskCollectionEntry[]> {
  return cloudRequest<MaskCollectionEntry[]>("mask-pairs");
}

export async function putMaskCollectionEntry(entry: Omit<MaskCollectionEntry, "createdAt">): Promise<void> {
  await cloudRequest("mask-pairs", entry);
}

export async function deleteMaskCollectionEntry(id: string): Promise<void> {
  await cloudRequest("delete-mask-pair", { id });
}

/** Reads a stored mask PNG back into editor mask bytes (its red channel) at the saved mask size. */
export async function decodeStoredMask(entry: Pick<MaskCollectionEntry, "maskUrl" | "maskWidth" | "maskHeight">): Promise<MaskBitmap> {
  const response = await fetch(entry.maskUrl, { credentials: "same-origin" });
  if (!response.ok) throw new Error("저장된 마스크를 불러오지 못했습니다.");
  const bitmap = await createImageBitmap(await response.blob());
  const canvas = document.createElement("canvas");
  try {
    canvas.width = entry.maskWidth;
    canvas.height = entry.maskHeight;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("저장된 마스크를 불러오지 못했습니다.");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    const pixels = new Uint8Array(canvas.width * canvas.height);
    for (let index = 0; index < pixels.length; index++) pixels[index] = data[index * 4];
    return withMaskBounds({ width: canvas.width, height: canvas.height, pixels });
  } finally {
    bitmap.close();
    canvas.width = canvas.height = 0;
  }
}
