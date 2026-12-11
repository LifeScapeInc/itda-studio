"use client";

import { create } from "zustand";
import type { CreateStore } from "@/stores/create/create-store-types";
import type { LibraryGenerationShot } from "@/system/create/generation-library";
import { invertMask, maskHasSelection, type MaskBitmap, type SelectionMode, type SelectionTool } from "@/system/create/upscale-mask";
import { maskToPng, requestReferenceSuperResolution, requestSuperResolution, SUPER_RESOLUTION_SCALE, superResolutionErrorMessage, type SuperResolutionScale } from "@/system/create/super-resolution";
import { superResolutionHistory, superResolutionLabel, type SuperResolutionImage } from "@/system/create/super-resolution-shot";
import { uploadFile } from "@/system/cloud/client";
import { reportCloudError } from "@/stores/useCloudSyncStore";
import { useCreateStore } from "@/stores/useCreateStore";

const MOCK_RESULT_SRC = "/assets/sr_mockup.webp";

async function fetchImage(src: string): Promise<Blob> {
  const response = await fetch(src, { credentials: "same-origin" });
  if (!response.ok) throw new Error("해상도 개선 히스토리에 저장할 이미지를 불러오지 못했습니다.");
  return response.blob();
}

/** Measures an image and stores it as an asset; an existing `/api/assets/...` URL is reused instead of uploading again. */
async function storedImage(blob: Blob, name: string, url?: string): Promise<SuperResolutionImage> {
  const bitmap = await createImageBitmap(blob);
  const size = { width: bitmap.width, height: bitmap.height };
  bitmap.close();
  const imageUrl = url && /^\/api\/assets\//.test(url) ? url : await uploadFile(blob, name);
  return { imageUrl, ...size };
}

/**
 * Stores a shown SR run as its own new history, independent of the history the source shot belongs to:
 * source image and mask, reference image and mask, and the result (source and result only without a reference).
 * Every image is stored as an asset so the history stays valid after the editor's object URLs are released.
 */
/** Share of a mask that is selected (0–1), from the editor's bitmap. */
function maskCoverage(mask: MaskBitmap): number {
  let sum = 0;
  for (let index = 0; index < mask.pixels.length; index++) sum += mask.pixels[index];
  return mask.pixels.length ? sum / (mask.pixels.length * 255) : 0;
}

async function addRunToHistory({ sourceShotId, imageUrl, draft, result, scale, outsideBlur }: {
  sourceShotId: string;
  imageUrl: string;
  draft: UpscaleDraft;
  result: Blob;
  scale: number;
  outsideBlur: boolean;
}) {
  const sourceHistory = useCreateStore.getState().generationHistory.find(history => history.shots.some(shot => shot.id === sourceShotId));
  // An uploaded product image has no history of its own; its stand-in shot records the project it came from.
  const uploaded = sourceHistory ? null : getUploadedSource(sourceShotId);
  const source = sourceHistory?.shots.find(shot => shot.id === sourceShotId) ?? uploaded?.shot;
  if (!source) return;
  const projectId = sourceHistory ? sourceHistory.projectId ?? null : uploaded?.projectId ?? null;
  try {
    const label = superResolutionLabel(source.label, scale);
    const withReference = draft.useReference && draft.reference && draft.targetMask && draft.referenceMask
      ? { target: draft.target, reference: draft.reference, targetMask: draft.targetMask, referenceMask: draft.referenceMask }
      : null;
    // Sequential: each full-size image and mask canvas is released before the next one is made.
    const target = withReference?.target;
    const sourceImage = target
      ? await storedImage(target.original ?? await fetchImage(target.src), target.name)
      : await storedImage(await fetchImage(imageUrl), `${source.label}.png`, imageUrl);
    const images: Parameters<typeof superResolutionHistory>[0]["images"] = { source: sourceImage, result: sourceImage };
    if (withReference) {
      const { reference, targetMask, referenceMask } = withReference;
      images.sourceMask = await storedImage(await maskToPng(targetMask, sourceImage.width, sourceImage.height), `${label}_source-mask.png`);
      images.reference = await storedImage(reference.original ?? await fetchImage(reference.src), reference.name);
      images.referenceMask = await storedImage(await maskToPng(referenceMask, images.reference.width, images.reference.height), `${label}_reference-mask.png`);
    }
    images.result = await storedImage(result, `${label}.png`);
    useCreateStore.getState().addHistory(superResolutionHistory({
      id: crypto.randomUUID(),
      projectId,
      source,
      createdAt: new Date().toISOString(),
      images,
      settings: withReference ? {
        scale,
        outsideBlur,
        targetMaskCoverage: maskCoverage(withReference.targetMask),
        referenceMaskCoverage: maskCoverage(withReference.referenceMask),
      } : { scale },
    }));
  } catch (error) {
    reportCloudError(error);
  }
}

/** The latest run; src is either a store-owned object URL or the static mock asset. */
export type UpscaleResult =
  | { status: "running"; run: number }
  | { status: "done"; run: number; src: string; open: boolean; scale: number }
  | { status: "error"; run: number; message: string };

/** An image opened in the editor: `src` is an object URL (possibly reduced), `original` the full-size file. */
export type UpscaleImage = { id: string; src: string; name: string; original?: Blob };

export type UpscaleDraft = {
  useReference: boolean;
  /** src is an object URL owned by this store; it is revoked once no draft or history entry references it. */
  /**
   * `src` may be a reduced copy for editing performance. `original` is the uploaded file at full size;
   * ref-sr sends it, with the reference mask scaled to its dimensions.
   */
  reference: UpscaleImage | null;
  /**
   * Replaces the selected shot as the SR target in reference mode, set by importing a pair from the mask collection.
   * null means the selected shot's own image.
   */
  target: UpscaleImage | null;
  targetMask: MaskBitmap | null;
  referenceMask: MaskBitmap | null;
};
export type SelectionOptions = {
  tool: SelectionTool;
  mode: SelectionMode;
  antialias: boolean;
  lassoMethod: "single" | "multiple";
  rotateAfter: boolean;
  contiguous: boolean;
  tolerance: number;
};
export const EMPTY_UPSCALE_DRAFT: UpscaleDraft = {
  useReference: false, reference: null, target: null, targetMask: null, referenceMask: null,
};
type EditHistory = { past: UpscaleDraft[]; future: UpscaleDraft[] };
export const EMPTY_UPSCALE_HISTORY: EditHistory = { past: [], future: [] };
const HISTORY_LIMIT = 10;
/** Mask bytes kept per session across past + current + future (shared buffers counted once). */
const HISTORY_BYTE_BUDGET = 32 * 1024 * 1024;
/** Sessions (shots) whose drafts and histories are kept; older ones are dropped. */
const SESSION_LIMIT = 3;

function draftBytes(draft: UpscaleDraft, seen: Set<Uint8Array>) {
  let bytes = 0;
  for (const mask of [draft.targetMask, draft.referenceMask]) {
    if (!mask || seen.has(mask.pixels)) continue;
    seen.add(mask.pixels); bytes += mask.pixels.byteLength;
  }
  return bytes;
}

/** Caps history by count, then drops the entries farthest from the current draft until the mask bytes fit the budget. */
function boundHistory(current: UpscaleDraft, past: UpscaleDraft[], future: UpscaleDraft[]): EditHistory {
  past = past.slice(-HISTORY_LIMIT); future = future.slice(-HISTORY_LIMIT);
  const seen = new Set<Uint8Array>();
  let bytes = draftBytes(current, seen);
  let keepPast = 0, keepFuture = 0, pastOpen = true, futureOpen = true;
  while ((pastOpen && keepPast < past.length) || (futureOpen && keepFuture < future.length)) {
    if (pastOpen && keepPast < past.length) {
      const cost = draftBytes(past[past.length - 1 - keepPast], seen);
      if (bytes + cost > HISTORY_BYTE_BUDGET) pastOpen = false; else { bytes += cost; keepPast++; }
    } else pastOpen = false;
    if (futureOpen && keepFuture < future.length) {
      const cost = draftBytes(future[future.length - 1 - keepFuture], seen);
      if (bytes + cost > HISTORY_BYTE_BUDGET) futureOpen = false; else { bytes += cost; keepFuture++; }
    } else futureOpen = false;
  }
  return { past: keepPast ? past.slice(-keepPast) : [], future: keepFuture ? future.slice(-keepFuture) : [] };
}

function editDraft(state: UpscaleStore, key: string, patch: Partial<UpscaleDraft>) {
  const previous = state.drafts[key] ?? EMPTY_UPSCALE_DRAFT;
  if (Object.entries(patch).every(([field, value]) => previous[field as keyof UpscaleDraft] === value)) return state;
  const history = state.histories[key] ?? EMPTY_UPSCALE_HISTORY;
  const next = { ...previous, ...patch };
  return {
    drafts: { ...state.drafts, [key]: next },
    histories: { ...state.histories, [key]: boundHistory(next, [...history.past, previous], []) },
  };
}

function withoutKeys<T>(record: Record<string, T>, keys: string[]) {
  if (!keys.some(key => key in record)) return record;
  const next = { ...record };
  for (const key of keys) delete next[key];
  return next;
}

// imageUrl may be a multi-MB data URL: hash each distinct string once.
const imageHashes = new Map<string, number>();
function imageHash(url: string) {
  let hash = imageHashes.get(url);
  if (hash !== undefined) return hash;
  hash = 2166136261;
  for (let i = 0; i < url.length; i++) hash = Math.imul(hash ^ url.charCodeAt(i), 16777619);
  hash >>>= 0;
  if (imageHashes.size >= 16) imageHashes.delete(imageHashes.keys().next().value!);
  imageHashes.set(url, hash);
  return hash;
}

export const UPLOADED_SOURCE_PREFIX = "upload-";
export const UPLOADED_SOURCE_LABEL = "내 제품 이미지";

/**
 * Stand-in shots for the uploaded product image, cached per image so the selection stays referentially
 * stable for store subscriptions. They are never added to a history; SR runs record them as their source.
 */
const uploadedSources = new Map<string, { shot: LibraryGenerationShot; projectId: string | null }>();
function uploadedSource(imageUrl: string, productCategory: string, projectId: string | null) {
  const id = `${UPLOADED_SOURCE_PREFIX}${imageHash(imageUrl).toString(36)}-${imageUrl.length.toString(36)}`;
  const cached = uploadedSources.get(id);
  if (cached && cached.shot.imageUrl === imageUrl && cached.projectId === projectId
    && cached.shot.metadata.productCategory === productCategory) return cached.shot;
  const shot: LibraryGenerationShot = {
    id, label: UPLOADED_SOURCE_LABEL, ratio: "original", resolution: "", status: "done", imageUrl, bookmarked: false,
    metadata: {
      productCategory, finalPrompt: "", generatedAt: "", aiModel: "업로드", variationType: UPLOADED_SOURCE_LABEL,
      quality: "", editMode: "", light: "", mood: "", props: [], additionalDirection: "없음", imageSize: "",
      inputImages: [{ kind: "product", label: UPLOADED_SOURCE_LABEL, imageUrl }],
    },
  };
  if (uploadedSources.size >= 8) uploadedSources.delete(uploadedSources.keys().next().value!);
  uploadedSources.set(id, { shot, projectId });
  return shot;
}
/** The uploaded-image source an SR run started from, with the project it was uploaded in. */
export function getUploadedSource(id: string) {
  return uploadedSources.get(id) ?? null;
}

/**
 * What the 해상도 개선 tab works on: the one selected generated shot, or, on the empty staging canvas
 * (no generation shown, nothing selected), the uploaded product image as `lq_image`.
 */
export function upscaleSelection(state: Pick<CreateStore, "selectedShotIds" | "selectedShotId" | "generationShots" | "workspaceProjectId" | "activeHistoryId" | "productImage" | "productCategory" | "generationRequested">) {
  if (state.selectedShotIds.length === 0 && !state.generationRequested && state.productImage) {
    const shot = uploadedSource(state.productImage, state.productCategory, state.workspaceProjectId);
    return { shot, uploaded: true, key: JSON.stringify([state.workspaceProjectId, "upload", shot.id]) };
  }
  if (state.selectedShotIds.length !== 1) return null;
  const shot = state.generationShots.find(item => item.id === state.selectedShotId && item.id === state.selectedShotIds[0] && item.status === "done" && item.imageUrl);
  if (!shot?.imageUrl) return null;
  return { shot, uploaded: false, key: JSON.stringify([state.workspaceProjectId, state.activeHistoryId, shot.id, shot.imageUrl.length, imageHash(shot.imageUrl)]) };
}

export function canPrepareUpscale(draft: UpscaleDraft) {
  return !draft.useReference || Boolean(draft.reference && maskHasSelection(draft.targetMask) && maskHasSelection(draft.referenceMask));
}

/** Why the run button is disabled in reference mode, or null when the draft is ready. */
export function upscaleBlocker(draft: UpscaleDraft): string | null {
  if (!draft.useReference) return null;
  if (!draft.reference) return "참고 이미지를 올려 주세요.";
  const target = maskHasSelection(draft.targetMask), reference = maskHasSelection(draft.referenceMask);
  if (!target && !reference) return "대상 이미지와 참고 이미지에 각각 영역을 지정해 주세요.";
  if (!target) return "대상 이미지에서 개선할 영역을 지정해 주세요.";
  if (!reference) return "참고 이미지에서 참고할 영역을 지정해 주세요.";
  return null;
}

type UpscaleStore = {
  /** Most recently used session keys, newest last. */
  sessions: string[];
  touchSession: (key: string) => void;
  imageSizes: Record<string, Partial<Record<"target" | "reference", { src: string; width: number; height: number }>>>;
  setImageSize: (key: string, side: "target" | "reference", image: { src: string; width: number; height: number }) => void;
  invertSelection: (key: string) => void;
  histories: Record<string, EditHistory>;
  historyRevision: number;
  undo: (key: string) => void;
  redo: (key: string) => void;
  modifiers: { ctrl: boolean; shift: boolean; space: boolean };
  activeSide: "target" | "reference";
  setModifiers: (modifiers: Partial<UpscaleStore["modifiers"]>) => void;
  setActiveSide: (side: "target" | "reference") => void;
  drafts: Record<string, UpscaleDraft>;
  options: SelectionOptions;
  setOptions: (patch: Partial<SelectionOptions>) => void;
  setUseReference: (key: string, useReference: boolean) => void;
  setReference: (key: string, reference: UpscaleDraft["reference"]) => void;
  setMask: (key: string, side: "target" | "reference", mask: MaskBitmap | null) => void;
  /** Replaces one side's image and mask with a pair from the mask collection, as one undoable edit. */
  importMaskPair: (key: string, side: "target" | "reference", image: UpscaleImage, mask: MaskBitmap) => void;
  clearSelection: (key: string) => void;
  results: Record<string, UpscaleResult>;
  /** Output scale for the next run (x1, x2 or x4); shared by every session like the selection options. */
  scale: SuperResolutionScale;
  setScale: (scale: SuperResolutionScale) => void;
  /** 배경 부드럽게: ref-sr's `outside_blur`, softening the area outside the target mask. Shared like `scale`. */
  outsideBlur: boolean;
  setOutsideBlur: (outsideBlur: boolean) => void;
  /** Runs existing SR, or displays the mock asset without an endpoint call. */
  /** When `sourceShotId` is given, a shown result is also saved as a new history of its inputs and result, titled `{label}_x{scale}`. */
  runSuperResolution: (key: string, imageUrl: string, mockMode?: boolean, sourceShotId?: string) => Promise<void>;
  /** Aborts the request in flight for this session and clears its running state. */
  cancelSuperResolution: (key: string) => void;
  closeResult: (key: string) => void;
  /** Shows a finished result again after it was closed. */
  openResult: (key: string) => void;
};

let resultRun = 0;
/** In-flight SR requests by session key, so a cancel or an evicted session stops the upload and GPU wait. */
const controllers = new Map<string, AbortController>();
function abortRun(key: string) {
  const controller = controllers.get(key);
  if (!controller) return;
  controllers.delete(key);
  controller.abort();
}

export function getInvertTarget(state: Pick<UpscaleStore, "drafts" | "imageSizes" | "activeSide">, key: string) {
  const draft = state.drafts[key];
  if (!draft?.useReference) return null;
  const side = state.activeSide === "reference" && draft.reference ? "reference" : "target";
  const mask = side === "reference" ? draft.referenceMask : draft.targetMask;
  const size = state.imageSizes[key]?.[side];
  if (mask) return { side, mask, width: mask.width, height: mask.height };
  const src = side === "reference" ? draft.reference?.src : draft.target?.src;
  if (!size || (src !== undefined && size.src !== src) || (side === "reference" && !src)) return null;
  return { side, mask: null, width: size.width, height: size.height };
}

// Editor-only state: drafts are never persisted into generation inputs. SR results stay in memory as object URLs.
export const useUpscaleStore = create<UpscaleStore>((set, get) => ({
  sessions: [],
  touchSession: key => set(state => {
    if (state.sessions.at(-1) === key) return state;
    const sessions = [...state.sessions.filter(item => item !== key), key];
    const evicted = sessions.splice(0, Math.max(0, sessions.length - SESSION_LIMIT));
    evicted.forEach(abortRun);
    return {
      sessions,
      drafts: withoutKeys(state.drafts, evicted),
      histories: withoutKeys(state.histories, evicted),
      imageSizes: withoutKeys(state.imageSizes, evicted),
      results: withoutKeys(state.results, evicted),
    };
  }),
  imageSizes: {},
  setImageSize: (key, side, image) => set(state => {
    const current = state.imageSizes[key]?.[side];
    if (current && current.src === image.src && current.width === image.width && current.height === image.height) return state;
    return { imageSizes: { ...state.imageSizes, [key]: { ...state.imageSizes[key], [side]: image } } };
  }),
  invertSelection: key => set(state => {
    const target = getInvertTarget(state, key);
    if (!target) return state;
    return {
      ...editDraft(state, key, { [target.side === "reference" ? "referenceMask" : "targetMask"]: invertMask(target.mask, target.width, target.height) }),
      historyRevision: state.historyRevision + 1,
    };
  }),
  histories: {},
  historyRevision: 0,
  undo: key => set(state => {
    const history = state.histories[key];
    if (!history?.past.length) return state;
    const next = history.past.at(-1)!;
    return {
      drafts: { ...state.drafts, [key]: next },
      histories: { ...state.histories, [key]: boundHistory(next, history.past.slice(0, -1), [...history.future, state.drafts[key] ?? EMPTY_UPSCALE_DRAFT]) },
      historyRevision: state.historyRevision + 1,
    };
  }),
  redo: key => set(state => {
    const history = state.histories[key];
    if (!history?.future.length) return state;
    const next = history.future.at(-1)!;
    return {
      drafts: { ...state.drafts, [key]: next },
      histories: { ...state.histories, [key]: boundHistory(next, [...history.past, state.drafts[key] ?? EMPTY_UPSCALE_DRAFT], history.future.slice(0, -1)) },
      historyRevision: state.historyRevision + 1,
    };
  }),
  modifiers: { ctrl: false, shift: false, space: false },
  activeSide: "target",
  setModifiers: modifiers => set(state => {
    const changed = (Object.keys(modifiers) as (keyof UpscaleStore["modifiers"])[]).some(field => modifiers[field] !== undefined && modifiers[field] !== state.modifiers[field]);
    return changed ? { modifiers: { ...state.modifiers, ...modifiers } } : state;
  }),
  setActiveSide: activeSide => set(state => state.activeSide === activeSide ? state : { activeSide }),
  drafts: {},
  options: { tool: "pan", mode: "new", antialias: true, lassoMethod: "single", rotateAfter: false, contiguous: true, tolerance: 8 },
  setOptions: patch => set(state => (Object.keys(patch) as (keyof SelectionOptions)[]).every(field => patch[field] === undefined || patch[field] === state.options[field])
    ? state
    : { options: { ...state.options, ...patch } }),
  setUseReference: (key, useReference) => set(state => ({
    ...editDraft(state, key, { useReference }),
    ...(useReference ? { options: { ...state.options, tool: "pan" as const } } : {}),
  })),
  setReference: (key, reference) => set(state => editDraft(state, key, { reference, referenceMask: null })),
  setMask: (key, side, mask) => set(state => editDraft(state, key, { [side === "target" ? "targetMask" : "referenceMask"]: mask })),
  importMaskPair: (key, side, image, mask) => set(state => ({
    ...editDraft(state, key, side === "target" ? { target: image, targetMask: mask } : { reference: image, referenceMask: mask }),
    historyRevision: state.historyRevision + 1,
  })),
  clearSelection: key => set(state => {
    const referenceActive = state.activeSide === "reference" && state.drafts[key]?.reference;
    const update = editDraft(state, key, { [referenceActive ? "referenceMask" : "targetMask"]: null });
    return { ...update, historyRevision: state.historyRevision + 1 };
  }),
  results: {},
  scale: (SUPER_RESOLUTION_SCALE ?? 2) as SuperResolutionScale,
  setScale: scale => set(state => state.scale === scale ? state : { scale }),
  outsideBlur: false,
  setOutsideBlur: outsideBlur => set(state => state.outsideBlur === outsideBlur ? state : { outsideBlur }),
  closeResult: key => set(state => {
    const result = state.results[key];
    return result?.status === "done" && result.open ? { results: { ...state.results, [key]: { ...result, open: false } } } : state;
  }),
  openResult: key => set(state => {
    const result = state.results[key];
    return result?.status === "done" && !result.open ? { results: { ...state.results, [key]: { ...result, open: true } } } : state;
  }),
  cancelSuperResolution: key => {
    if (get().results[key]?.status !== "running") return;
    abortRun(key);
    set(state => ({ results: withoutKeys(state.results, [key]) }));
  },
  runSuperResolution: async (key, imageUrl, mockMode = false, sourceShotId) => {
    if (get().results[key]?.status === "running") return;
    // Snapshot the draft at the click: later edits do not change the request in flight.
    const draft = get().drafts[key] ?? EMPTY_UPSCALE_DRAFT;
    if (!canPrepareUpscale(draft)) return;
    const scale = get().scale;
    const outsideBlur = get().outsideBlur;
    // An imported target pair replaces the selected shot's image in reference mode.
    const target = draft.useReference ? draft.target : null;
    const run = ++resultRun;
    if (mockMode) {
      set(state => ({ results: { ...state.results, [key]: { status: "done", run, src: MOCK_RESULT_SRC, open: true, scale } } }));
      if (sourceShotId) {
        const mock = await fetch(MOCK_RESULT_SRC).then(response => response.blob()).catch(() => null);
        if (mock) await addRunToHistory({ sourceShotId, imageUrl, draft, result: mock, scale, outsideBlur });
      }
      return;
    }
    set(state => ({ results: { ...state.results, [key]: { status: "running", run } } }));
    const controller = new AbortController();
    controllers.set(key, controller);
    let result: UpscaleResult;
    let image: Blob | null = null;
    try {
      // With a reference, all four inputs go to ref-sr; canPrepareUpscale guarantees the reference and both masks.
      const blob = draft.useReference && draft.reference && draft.targetMask && draft.referenceMask
        ? await requestReferenceSuperResolution({
          targetUrl: target?.src ?? imageUrl,
          targetFile: target?.original,
          referenceUrl: draft.reference.src,
          referenceFile: draft.reference.original,
          targetMask: draft.targetMask,
          referenceMask: draft.referenceMask,
        }, controller.signal, scale, outsideBlur)
        : await requestSuperResolution(imageUrl, controller.signal, scale);
      image = blob;
      result = { status: "done", run, src: URL.createObjectURL(blob), open: true, scale };
    } catch (error) {
      result = { status: "error", run, message: superResolutionErrorMessage(error) };
    } finally {
      if (controllers.get(key) === controller) controllers.delete(key);
    }
    // Cancelled by the user or by session eviction: the running entry is already gone, so nothing is shown.
    // Drop a result whose session was evicted or replaced by a newer run meanwhile.
    if (get().results[key]?.run !== run) {
      if (result.status === "done") URL.revokeObjectURL(result.src);
      return;
    }
    set(state => ({ results: { ...state.results, [key]: result } }));
    // Only a result that is actually shown gets its own history.
    if (result.status === "done" && image && sourceShotId) {
      await addRunToHistory({ sourceShotId, imageUrl, draft, result: image, scale: result.scale, outsideBlur });
    }
  },
}));

function referenceUrls(state: Pick<UpscaleStore, "drafts" | "histories">) {
  const urls = new Set<string>();
  const add = (draft: UpscaleDraft) => {
    for (const image of [draft.reference, draft.target]) if (image?.src.startsWith("blob:")) urls.add(image.src);
  };
  for (const draft of Object.values(state.drafts)) add(draft);
  for (const history of Object.values(state.histories)) { history.past.forEach(add); history.future.forEach(add); }
  return urls;
}

// Revoke reference object URLs that no draft or undo/redo entry can reach any more (replaced, deleted, history trimmed or session evicted).
useUpscaleStore.subscribe((state, previous) => {
  // Revoke SR result URLs that were replaced by a newer run or dropped with their session.
  if (state.results !== previous.results) {
    for (const [key, result] of Object.entries(previous.results)) {
      const current = state.results[key];
      if (result.status === "done" && result.src.startsWith("blob:") && !(current?.status === "done" && current.src === result.src)) URL.revokeObjectURL(result.src);
    }
  }
  if (state.drafts === previous.drafts && state.histories === previous.histories) return;
  const live = referenceUrls(state);
  for (const url of referenceUrls(previous)) if (!live.has(url)) URL.revokeObjectURL(url);
});
