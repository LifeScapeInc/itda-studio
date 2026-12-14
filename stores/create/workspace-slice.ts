import { cloudImage } from "@/system/cloud/client";
import {
  captureWorkspace,
  createEmptyWorkspace,
  getWorkspaceKey,
  restoreLatestHistory,
} from "@/system/create/create-workspace";
import { GENERATION_PRESETS, isSameMake, newMake, normalizeQuantity } from "@/system/create/generation-batch";
import { cancelCategoryRequest, createRuntime } from "./create-runtime";
import type { CreateSlice, WorkspaceSlice } from "./create-store-types";

const MAX_CATEGORY_LENGTH = 80;
const DEFAULT_CATEGORY = "임의 가구";

export const createWorkspaceSlice: CreateSlice<WorkspaceSlice> = (set, get) => ({
  ...createEmptyWorkspace(),
  workspaceProjectId: null,
  workspaceSnapshots: {},
  generationPanelTab: "settings",
  productCategoryStatus: "idle",
  productCategoryError: null,

  setProjectContext: (workspaceProjectId) => {
    const current = get();
    if (current.workspaceProjectId === workspaceProjectId) return;

    cancelCategoryRequest();
    const workspaceSnapshots = {
      ...current.workspaceSnapshots,
      [getWorkspaceKey(current.workspaceProjectId)]: captureWorkspace(current),
    };
    const storedWorkspace = workspaceSnapshots[getWorkspaceKey(workspaceProjectId)];
    const nextWorkspace = restoreLatestHistory(
      storedWorkspace ?? createEmptyWorkspace(),
      current.generationHistory,
      workspaceProjectId,
      !storedWorkspace && Boolean(workspaceProjectId),
    );

    set({
      ...nextWorkspace,
      productCategoryStatus: "idle",
      workspaceProjectId,
      workspaceSnapshots,
    });
  },
  setGenerationPanelTab: generationPanelTab => set({ generationPanelTab }),
  renameDraft: title => {
    if (title.trim()) set({ draftTitle: title.trim() });
  },

  addMake: () => set(state => ({
    batchEntries: [...state.batchEntries, newMake()],
  })),
  addPreset: presetId => set(state => ({
    batchEntries: [
      ...state.batchEntries,
      { id: crypto.randomUUID(), kind: "preset", presetId, quantity: 1 },
    ],
  })),
  updateMake: (id, settings) => set(state => ({
    batchEntries: state.batchEntries.map(entry => (
      entry.id === id && entry.kind === "make" ? { ...entry, ...settings } : entry
    )),
  })),
  setEntryQuantity: (id, quantity) => set(state => ({
    batchEntries: state.batchEntries.map(entry => (
      entry.id === id ? { ...entry, quantity: normalizeQuantity(quantity) } : entry
    )),
  })),
  removeEntry: id => set(state => ({
    batchEntries: state.batchEntries.filter(entry => entry.id !== id),
  })),
  clearEntries: () => set({ batchEntries: [] }),
  setBatchMakes: makes => set({
    batchEntries: makes.map(settings => ({ ...newMake(), ...settings })),
  }),
  addBatchMakes: makes => set(state => ({
    batchEntries: [
      ...state.batchEntries,
      ...makes
        .filter(settings => !state.batchEntries.some(entry => entry.kind === "make" && isSameMake(entry, settings)))
        .map(settings => ({ ...newMake(), ...settings })),
    ],
  })),
  expandPresetEntry: id => set(state => ({
    batchEntries: state.batchEntries.flatMap(entry => (
      entry.id === id && entry.kind === "preset"
        ? GENERATION_PRESETS[entry.presetId].makes.map(settings => ({ ...newMake(), ...settings, quantity: normalizeQuantity(entry.quantity) }))
        : [entry]
    )),
  })),

  setProductImage: (productImage) => {
    const requestId = ++createRuntime.categoryRequest;
    createRuntime.categoryAbort?.abort();
    createRuntime.categoryAbort = new AbortController();
    const signal = createRuntime.categoryAbort.signal;
    const projectId = get().workspaceProjectId;
    set({
      productImage,
      productCategory: "",
      productCategoryStatus: productImage ? "loading" : "idle",
      productCategoryError: null,
      generationRequested: false,
    });
    if (!productImage) return;

    // Only the latest request for the same project and image may apply its result.
    const isCurrent = () => requestId === createRuntime.categoryRequest
      && get().workspaceProjectId === projectId
      && get().productImage === productImage;

    void (async () => {
      try {
        const image = await cloudImage(productImage);
        if (requestId !== createRuntime.categoryRequest) return;
        const response = await fetch("/api/product-category", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ image }),
          signal,
        });
        const result = await response.json();
        if (!response.ok || typeof result.category !== "string" || !result.category.trim()) {
          throw new Error(typeof result.error === "string"
            ? result.error
            : "분류 응답이 올바르지 않습니다. 직접 입력해 주세요.");
        }
        if (isCurrent()) {
          set({
            productCategory: result.category.trim().slice(0, MAX_CATEGORY_LENGTH),
            productCategoryStatus: "idle",
          });
        }
      } catch (error) {
        if (isCurrent()) {
          set({
            productCategory: DEFAULT_CATEGORY,
            productCategoryStatus: "error",
            productCategoryError: error instanceof Error
              ? error.message
              : "자동 분류하지 못했습니다. 직접 입력해 주세요.",
          });
        }
      }
    })();
  },
  setProductCategory: (productCategory) => {
    cancelCategoryRequest();
    set({
      productCategory: productCategory.slice(0, MAX_CATEGORY_LENGTH),
      productCategoryStatus: "idle",
      productCategoryError: null,
    });
  },
  setBrandSelection: (brandSelection) => set({ brandSelection }),
  setReferenceImage: (referenceImage) => {
    set({ referenceImage, generationRequested: false });
  },
  setContentSet: (contentSet) => {
    set({
      contentSet,
      angleVariationIds: [],
      generationRequested: false,
    });
  },
  toggleAngleVariation: (angleVariation) => {
    set((state) => ({
      contentSet: null,
      angleVariationIds: state.angleVariationIds.includes(angleVariation)
        ? state.angleVariationIds.filter((item) => item !== angleVariation)
        : [...state.angleVariationIds, angleVariation],
      generationRequested: false,
    }));
  },
  setFreeCount: (freeCount) => {
    set({ freeCount, generationRequested: false });
  },
  setQuality: (quality) => {
    set({ quality });
  },
  setEditMode: (editMode) => {
    set({ editMode });
  },
  setLight: (light) => {
    set({ light });
  },
  setMood: (mood) => {
    set({ mood });
  },
  toggleProp: (prop) => {
    set((state) => ({
      props: prop === "소품 없음"
        ? state.props.includes(prop) ? [] : [prop]
        : state.props.includes(prop)
          ? state.props.filter(item => item !== prop)
          : [...state.props.filter(item => item !== "소품 없음"), prop],
    }));
  },
  setPrompt: (prompt) => {
    set({ prompt });
  },
});
