import { emptySelection } from "@/system/create/create-workspace";
import type { CreateSlice, StagingSlice } from "./create-store-types";

export const createStagingSlice: CreateSlice<StagingSlice> = (set) => ({
  selectShot: (id, modifiers = {}) => set(state => {
    if (!id) return emptySelection();
    const order = state.generationShots
      .filter(shot => shot.status === "done" && shot.imageUrl && shot.selectable !== false)
      .map(shot => shot.id);
    if (!order.includes(id)) return {};

    const additive = modifiers.ctrlKey || modifiers.metaKey;
    let ids: string[];
    if (modifiers.shiftKey) {
      const anchor = order.indexOf(state.selectionAnchorId ?? state.selectedShotId ?? id);
      const end = order.indexOf(id);
      const start = anchor < 0 ? end : anchor;
      const range = order.slice(Math.min(start, end), Math.max(start, end) + 1);
      ids = additive ? [...new Set([...state.selectedShotIds, ...range])] : range;
    } else if (additive) {
      ids = state.selectedShotIds.includes(id)
        ? state.selectedShotIds.filter(value => value !== id)
        : [...state.selectedShotIds, id];
    } else {
      ids = [id];
    }
    ids = order.filter(value => ids.includes(value));

    return {
      selectedShotIds: ids,
      selectedShotId: ids.includes(id) ? id : ids.at(-1) ?? null,
      selectionAnchorId: modifiers.shiftKey ? state.selectionAnchorId ?? id : id,
      generationPanelTab: state.generationPanelTab === "upscale" ? "upscale" : "evaluation",
    };
  }),
  navigateSelection: direction => set(state => {
    const ids = state.generationShots
      .filter(shot => (
        state.selectedShotIds.includes(shot.id) && shot.status === "done" && shot.imageUrl
      ))
      .map(shot => shot.id);
    const index = ids.indexOf(state.selectedShotId ?? "");
    return {
      selectedShotId: ids[Math.max(0, Math.min(ids.length - 1, index + direction))] ?? null,
    };
  }),
  clearStaging: () => {
    set({
      activeHistoryId: null,
      generationRequested: false,
      generationShots: [],
      ...emptySelection(),
      generationMessage: "",
    });
  },
});
