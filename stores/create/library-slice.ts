import { reportCloudError } from "@/stores/useCloudSyncStore";
import {
  captureWorkspace,
  emptySelection,
  historyMessage,
  historySettings,
  restoreLatestHistory,
} from "@/system/create/create-workspace";
import {
  belongsToProject,
  deleteGenerationHistory,
  loadGenerationHistory,
  saveGenerationHistory,
  type GenerationHistorySet,
} from "@/system/create/generation-library";
import type { GenerationShot } from "@/system/create/generation-shots";
import { useProjectStore } from "@/stores/useProjectStore";
import { cancelCategoryRequest } from "./create-runtime";
import type { CreateSlice, LibrarySlice } from "./create-store-types";

function saveInBackground(history: GenerationHistorySet[]): void {
  void saveGenerationHistory(history).catch(() => undefined);
}

export const createLibrarySlice: CreateSlice<LibrarySlice> = (set, get) => ({
  generationHistory: [],
  libraryHydrated: false,

  hydrateLibrary: async (force = false) => {
    if (get().libraryHydrated && !force) return;
    try {
      const generationHistory = await loadGenerationHistory();
      set(state => ({
        ...restoreLatestHistory(
          captureWorkspace(state),
          generationHistory,
          state.workspaceProjectId,
          Boolean(state.workspaceProjectId),
        ),
        generationHistory,
        libraryHydrated: true,
      }));
    } catch {
      set({ libraryHydrated: true });
    }
  },
  renameHistory: (id, title) => {
    if (!title.trim()) return;
    const generationHistory = get().generationHistory.map(history => (
      history.id === id ? { ...history, title: title.trim() } : history
    ));
    set({ generationHistory });
    saveInBackground(generationHistory);
  },
  renameShot: (id, title) => {
    if (!title.trim()) return;
    const rename = <T extends GenerationShot>(shot: T): T => (
      shot.id === id ? { ...shot, label: title.trim() } : shot
    );
    const generationHistory = get().generationHistory.map(history => ({
      ...history,
      shots: history.shots.map(rename),
    }));
    set({ generationHistory, generationShots: get().generationShots.map(rename) });
    saveInBackground(generationHistory);
  },
  reuseGenerationSettings: (shot) => {
    cancelCategoryRequest();
    set({
      ...historySettings(shot),
      productCategoryStatus: "idle",
      activeHistoryId: null,
      generationRequested: false,
      generationShots: [],
      ...emptySelection(),
      generationMessage: "",
    });
  },
  restoreHistory: (historyId) => {
    const history = get().generationHistory.find((item) => item.id === historyId);
    if (!history) return;
    cancelCategoryRequest();
    set({
      ...(history.shots[0] ? historySettings(history.shots[0]) : {}),
      productCategoryStatus: "idle",
      generationPanelTab: "settings",
      activeHistoryId: history.id,
      generationRequested: true,
      generationShots: history.shots,
      ...emptySelection(),
      generationMessage: historyMessage(history),
    });
  },
  deleteHistory: async (historyId) => {
    const current = get();
    const removed = current.generationHistory.find(history => history.id === historyId);
    if (!removed) return;
    const deletion = deleteGenerationHistory(historyId);

    const generationHistory = current.generationHistory.filter(
      (history) => history.id !== historyId,
    );
    const deletedActiveHistory = current.activeHistoryId === historyId;
    const scopedHistory = generationHistory.filter(history => (
      belongsToProject(history, current.workspaceProjectId)
    ));
    const nextActiveHistory = deletedActiveHistory
      ? scopedHistory[0]
      : scopedHistory.find(
        (history) => history.id === current.activeHistoryId,
      );

    // Optimistically remove the history; it is restored if the deletion fails.
    set({
      generationHistory,
      ...(deletedActiveHistory ? {
        activeHistoryId: nextActiveHistory?.id ?? null,
        generationRequested: Boolean(nextActiveHistory),
        generationShots: nextActiveHistory?.shots ?? [],
        ...emptySelection(),
        generationMessage: nextActiveHistory ? historyMessage(nextActiveHistory) : "",
      } : {}),
    });
    const afterDeletion = get();
    try {
      await deletion;
    } catch (error) {
      set(state => {
        const restoredHistory = [...state.generationHistory];
        if (!restoredHistory.some(history => history.id === historyId)) {
          const index = Math.min(
            current.generationHistory.indexOf(removed),
            restoredHistory.length,
          );
          restoredHistory.splice(index, 0, removed);
        }
        // Restore the view only if the user has not navigated since the deletion.
        const restoreView = deletedActiveHistory
          && state.workspaceProjectId === current.workspaceProjectId
          && state.activeHistoryId === (nextActiveHistory?.id ?? null)
          && state.generationShots === afterDeletion.generationShots
          && state.selectedShotId === afterDeletion.selectedShotId;
        return {
          generationHistory: restoredHistory,
          ...(restoreView ? {
            activeHistoryId: current.activeHistoryId,
            generationRequested: current.generationRequested,
            generationShots: current.generationShots,
            selectedShotId: current.selectedShotId,
            selectedShotIds: current.selectedShotIds,
            selectionAnchorId: current.selectionAnchorId,
            generationMessage: current.generationMessage,
          } : {}),
        };
      });
      reportCloudError(error);
      return;
    }
    saveInBackground(get().generationHistory);
  },
  setBookmarks: (shotIds, bookmarked) => {
    const ids = new Set(shotIds);
    const mark = <T extends GenerationShot>(shot: T): T => (
      ids.has(shot.id) ? { ...shot, bookmarked } : shot
    );
    const generationHistory = get().generationHistory.map(history => ({
      ...history,
      shots: history.shots.map(mark),
    }));
    const generationShots = get().generationShots.map(mark);
    set({ generationHistory, generationShots });
    saveInBackground(generationHistory);
  },
  setReviewDecision: (shotId, decision) => {
    const decide = <T extends GenerationShot>(shot: T): T => {
      if (shot.id !== shotId || !("metadata" in shot)) return shot;
      const metadata = { ...(shot as T & { metadata: object }).metadata } as Record<string, unknown>;
      if (decision) metadata.reviewDecision = { label: decision, decidedAt: new Date().toISOString() };
      else delete metadata.reviewDecision;
      return { ...shot, metadata };
    };
    const generationHistory = get().generationHistory.map(history => ({
      ...history,
      shots: history.shots.map(decide),
    }));
    set({ generationHistory, generationShots: get().generationShots.map(decide) });
    saveInBackground(generationHistory);
  },
  addHistory: (history) => {
    if (get().generationHistory.some(item => item.id === history.id)) return;
    const generationHistory = [history, ...get().generationHistory];
    set({ generationHistory });
    if (history.projectId) useProjectStore.getState().recordGenerationSet(history.projectId, history.id, history.createdAt);
    saveInBackground(generationHistory);
  },
  toggleBookmark: (shotId) => {
    set((state) => {
      const generationHistory = state.generationHistory.map((history) => ({
        ...history,
        shots: history.shots.map((shot) => shot.id === shotId
          ? { ...shot, bookmarked: !shot.bookmarked }
          : shot),
      }));
      const active = generationHistory.find(
        (history) => history.id === state.activeHistoryId,
      );
      saveInBackground(generationHistory);
      return {
        generationHistory,
        generationShots: active?.shots ?? state.generationShots,
      };
    });
  },
});
