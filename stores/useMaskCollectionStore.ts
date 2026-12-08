"use client";

import { create } from "zustand";
import {
  deleteMaskCollectionEntry,
  loadMaskCollection,
  putMaskCollectionEntry,
  storedMask,
  type MaskCollectionEntry,
  type MaskCollectionSide,
} from "@/system/create/mask-collection";
import { maskHasSelection, type MaskBitmap } from "@/system/create/upscale-mask";

export type MaskPairInput = {
  side: MaskCollectionSide;
  name: string;
  /** The file the mask was drawn on; fetched from `src` when not given. */
  image?: Blob;
  src: string;
  mask: MaskBitmap | null;
};

type MaskCollectionStore = {
  entries: MaskCollectionEntry[];
  status: "idle" | "loading" | "ready" | "error";
  load: () => Promise<void>;
  /** Saves an image + mask pair to the collection; returns the new entry, or null when the mask is empty. */
  save: (input: MaskPairInput) => Promise<MaskCollectionEntry | null>;
  remove: (id: string) => Promise<void>;
};

function entryId() {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

async function imageBlob(src: string): Promise<Blob> {
  const response = await fetch(src, { credentials: "same-origin" });
  if (!response.ok) throw new Error("마스크를 저장할 이미지를 불러오지 못했습니다.");
  return response.blob();
}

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
    // Copy the mask before awaiting so edits made meanwhile do not leak into the saved pair.
    const saved = storedMask(mask);
    const entry: MaskCollectionEntry = {
      id: entryId(),
      name,
      side,
      createdAt: new Date().toISOString(),
      image: image ?? await imageBlob(src),
      mask: saved,
    };
    await putMaskCollectionEntry(entry);
    set(state => ({ entries: [entry, ...state.entries.filter(item => item.id !== entry.id)] }));
    return entry;
  },
  remove: async id => {
    await deleteMaskCollectionEntry(id);
    set({ entries: get().entries.filter(entry => entry.id !== id) });
  },
}));
