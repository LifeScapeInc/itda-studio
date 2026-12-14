"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";

/** "panel" = the original three-column layout, "node" = the node canvas. */
export type CreateViewMode = "panel" | "node";
export type NodePosition = { x: number; y: number };

type CreateViewStore = {
  mode: CreateViewMode;
  /** Node positions the user dragged, by node id. Missing ids use the default layout. */
  positions: Record<string, NodePosition>;
  setMode: (mode: CreateViewMode) => void;
  setPosition: (id: string, position: NodePosition) => void;
  resetPositions: () => void;
};

export const useCreateViewStore = create<CreateViewStore>()(persist(set => ({
  mode: "panel",
  positions: {},
  setMode: mode => set({ mode }),
  setPosition: (id, position) => set(state => ({ positions: { ...state.positions, [id]: position } })),
  resetPositions: () => set({ positions: {} }),
}), { name: "itda-studio-v2.1:create-view" }));
