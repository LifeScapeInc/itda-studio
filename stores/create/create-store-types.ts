import type { StateCreator } from "zustand";
import type { BrandSelection } from "@/system/brand/brand-library";
import type { CreateWorkspaceSnapshot } from "@/system/create/create-workspace";
import type {
  GenerationMake,
  MakeSettings,
  PresetId,
} from "@/system/create/generation-batch";
import type {
  GenerationHistorySet,
  LibraryGenerationShot,
} from "@/system/create/generation-library";
import type {
  AngleVariationId,
  ContentSetId,
  GenerationQuality,
} from "@/system/create/generation-options";

export type GenerationRunResult = {
  usedActualGeneration: boolean;
  actualCompleted: number;
  completed: number;
  failed: number;
};

export type GenerationPanelTab = "settings" | "evaluation" | "upscale";

export type SelectionModifiers = {
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
};

/** Generation inputs and options, plus per-project workspace switching. */
export type WorkspaceSlice = CreateWorkspaceSnapshot & {
  workspaceProjectId: string | null;
  workspaceSnapshots: Record<string, CreateWorkspaceSnapshot>;
  generationPanelTab: GenerationPanelTab;
  productCategoryStatus: "idle" | "loading" | "error";
  productCategoryError: string | null;
  setProjectContext: (projectId: string | null) => void;
  setGenerationPanelTab: (tab: GenerationPanelTab) => void;
  renameDraft: (title: string) => void;
  addMake: () => void;
  addPreset: (presetId: PresetId) => void;
  updateMake: (
    id: string,
    settings: Partial<Pick<GenerationMake, "purpose" | "composition" | "ratio">>,
  ) => void;
  setEntryQuantity: (id: string, quantity: number) => void;
  removeEntry: (id: string) => void;
  clearEntries: () => void;
  /** Replace the whole list with one cut per settings (a set the user can then edit cut by cut). */
  setBatchMakes: (makes: MakeSettings[]) => void;
  /** Turn a preset entry into its cuts in place, each keeping the preset's quantity. */
  /** Appends cuts, skipping any already in the list. */
  addBatchMakes: (makes: MakeSettings[]) => void;
  expandPresetEntry: (id: string) => void;
  setProductImage: (image: string | null) => void;
  setProductCategory: (category: string) => void;
  setReferenceImage: (image: string | null) => void;
  setBrandSelection: (brand: BrandSelection | null) => void;
  setContentSet: (contentSet: ContentSetId) => void;
  toggleAngleVariation: (angleVariation: AngleVariationId) => void;
  setFreeCount: (count: number) => void;
  setQuality: (quality: GenerationQuality) => void;
  setEditMode: (editMode: string) => void;
  setLight: (light: string) => void;
  setMood: (mood: string) => void;
  toggleProp: (prop: string) => void;
  setPrompt: (prompt: string) => void;
};

/** Saved generation history, bookmarks and restoring past runs. */
export type LibrarySlice = {
  generationHistory: GenerationHistorySet[];
  libraryHydrated: boolean;
  hydrateLibrary: (force?: boolean) => Promise<void>;
  renameHistory: (id: string, title: string) => void;
  renameShot: (id: string, title: string) => void;
  reuseGenerationSettings: (shot: LibraryGenerationShot) => void;
  restoreHistory: (historyId: string) => void;
  deleteHistory: (historyId: string) => void;
  toggleBookmark: (shotId: string) => void;
  setBookmarks: (shotIds: string[], bookmarked: boolean) => void;
  /** Sets or clears (null) a reviewer's manual accept/reject label. */
  setReviewDecision: (shotId: string, decision: "accepted" | "rejected" | null) => void;
  /** Adds a new history (newest first), records it on its project and saves it. */
  addHistory: (history: GenerationHistorySet) => void;
};

/** Shot selection on the staging canvas. */
export type StagingSlice = {
  selectShot: (shotId: string | null, modifiers?: SelectionModifiers) => void;
  navigateSelection: (direction: -1 | 1) => void;
  clearStaging: () => void;
};

/** Batch generation and single-shot retries. */
export type GenerationSlice = {
  isGenerating: boolean;
  retryShot: (shotId: string, mockMode: boolean, regenerate?: boolean) => Promise<void>;
  requestGeneration: (mockMode: boolean) => Promise<GenerationRunResult>;
};

/** Fidelity / BrandFit / TQ evaluation of saved shots. */
export type EvaluationSlice = {
  pendingEvaluationIds: string[];
  reevaluatingIds: string[];
  reevaluateShot: (id: string, useSavedSettings?: boolean) => Promise<void>;
};

export type CreateStore = WorkspaceSlice
  & LibrarySlice
  & StagingSlice
  & GenerationSlice
  & EvaluationSlice;

export type CreateSlice<T> = StateCreator<CreateStore, [], [], T>;
