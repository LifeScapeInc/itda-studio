"use client";

import { create } from "zustand";
import {
  deleteMaskCollectionEntry,
  loadMaskCollection,
  putMaskCollectionEntry,
  type MaskCollectionEntry,
  type MaskCollectionSide,
} from "@/system/create/mask-collection";
import { maskHasSelection, type MaskBitmap } from "@/system/create/upscale-mask";
import { maskToPng } from "@/system/create/super-resolution";
import { cloudImage, uploadFile } from "@/system/cloud/client";

export type MaskPairInput = {
  side: MaskCollectionSide;
  name: string;
  /** The file the mask was drawn on (e.g. the full-size reference); `src` is stored when not given. */
  image?: Blob;
  src: string;
  mask: MaskBitmap | null;
};

type MaskCollectionStore = {
  entries: MaskCollectionEntry[];
  status: "idle" | "loading" | "ready" | "error";
  load: () => Promise<void>;
  /** Uploads the image and mask and saves them as one pair; returns the new entry, or null when the mask is empty. */
  save: (input: MaskPairInput) => Promise<MaskCollectionEntry | null>;
  remove: (id: string) => Promise<void>;
};

let loading: Promise<void> | null = null;

export const useMaskCollectionStore = create<MaskCollectionStore>((set, get) => ({
  entries: [],
  status: "idle",
  load: () => {
    if (loading) return loading;
    set(state => state.status === "ready" ? state : { status: "loading" });
    loading = loadMaskCollection()
      .then(entries => set({ entries, status: "ready" }))
      .catch(() => set({ status: "error" }))
      .finally(() => { loading = null; });
    return loading;
  },
  save: async ({ side, name, image, src, mask }) => {
    if (!mask || !maskHasSelection(mask)) return null;
    // Encode the mask before awaiting anything else, so edits made meanwhile do not leak into the saved pair.
    const maskPng = await maskToPng(mask, mask.width, mask.height);
    const maskUrl = await uploadFile(maskPng, `${name}_mask.png`);
    // A shot image that is already an asset is reused instead of uploaded again.
    const imageUrl = image ? await uploadFile(image, name) : await cloudImage(src);
    const record = {
      id: crypto.randomUUID(),
      name,
      side,
      imageUrl,
      maskUrl,
      maskWidth: mask.width,
      maskHeight: mask.height,
    };
    await putMaskCollectionEntry(record);
    const entry: MaskCollectionEntry = { ...record, createdAt: new Date().toISOString() };
    set(state => ({ entries: [entry, ...state.entries.filter(item => item.id !== entry.id)] }));
    return entry;
  },
  remove: async id => {
    await deleteMaskCollectionEntry(id);
    set({ entries: get().entries.filter(entry => entry.id !== id) });
  },
}));
