"use client";

import type { MaskBitmap } from "./upscale-mask";

export type MaskCollectionSide = "target" | "reference";

/**
 * One saved image + mask pair from reference SR. The image is kept as the file the mask was drawn on
 * (the full-size original when available); the mask keeps its editor resolution.
 */
export type MaskCollectionEntry = {
  id: string;
  name: string;
  side: MaskCollectionSide;
  createdAt: string;
  image: Blob;
  mask: { width: number; height: number; pixels: Uint8Array };
};

const DB_NAME = "itda-studio:mask-collection";
const STORE = "pairs";

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("마스크 모음을 열지 못했습니다."));
  });
}

async function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const request = action(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = transaction.onabort = () => reject(transaction.error ?? request.error ?? new Error("마스크 모음을 저장하지 못했습니다."));
    });
  } finally {
    db.close();
  }
}

/** Saved pairs, newest first. Stored in this browser's IndexedDB, so blobs and mask bytes need no upload. */
export async function loadMaskCollection(): Promise<MaskCollectionEntry[]> {
  const entries = await run("readonly", store => store.getAll() as IDBRequest<MaskCollectionEntry[]>);
  return entries.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function putMaskCollectionEntry(entry: MaskCollectionEntry): Promise<void> {
  await run("readwrite", store => store.put(entry));
}

export async function deleteMaskCollectionEntry(id: string): Promise<void> {
  await run("readwrite", store => store.delete(id));
}

/** A detached copy of the mask bytes, so later edits in the editor never change a saved pair. */
export function storedMask(mask: MaskBitmap): MaskCollectionEntry["mask"] {
  return { width: mask.width, height: mask.height, pixels: new Uint8Array(mask.pixels) };
}
