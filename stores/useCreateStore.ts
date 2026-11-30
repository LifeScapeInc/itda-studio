"use client";
import { create } from "zustand";
import type { CreateStore } from "@/stores/create/create-store-types";
import { createEvaluationSlice } from "@/stores/create/evaluation-slice";
import { createGenerationSlice } from "@/stores/create/generation-slice";
import { createLibrarySlice } from "@/stores/create/library-slice";
import { createStagingSlice } from "@/stores/create/staging-slice";
import { createWorkspaceSlice } from "@/stores/create/workspace-slice";

export {
  captureWorkspace,
  type CreateWorkspaceSnapshot,
} from "@/system/create/create-workspace";
export type { CreateStore, GenerationRunResult } from "@/stores/create/create-store-types";

/**
 * Cut generation (`/create`) store, composed of domain slices:
 * workspace inputs, saved library, staging selection, generation and evaluation.
 */
export const useCreateStore = create<CreateStore>()((...args) => ({
  ...createWorkspaceSlice(...args),
  ...createLibrarySlice(...args),
  ...createStagingSlice(...args),
  ...createGenerationSlice(...args),
  ...createEvaluationSlice(...args),
}));
