"use client";

import styled from "styled-components";
import { Columns3, Workflow } from "lucide-react";
import { useCreateViewStore, type CreateViewMode } from "@/stores/useCreateViewStore";

const Group = styled.div`
  position: fixed; z-index: 21; top: 4px; right: 12px;
  display: flex; height: 28px; border: 1px solid var(--color-border); border-radius: 4px; overflow: hidden; background: var(--color-surface);
  button {
    display: inline-flex; align-items: center; gap: var(--space-2xs); padding: 0 var(--space-xs); border: 0; background: transparent;
    color: var(--color-label-studio-comment); font: inherit; font-size: 12px; cursor: pointer;
    transition: background-color 120ms ease;
    svg { width: 14px; height: 14px; }
    &:hover { background: var(--color-main-neutral-light); }
  }
  button + button { border-left: 1px solid var(--color-border); }
  /* The selected segment takes the brand colour and the heavier weight, so it is not marked by colour alone. */
  button[aria-checked="true"] { background: var(--color-main-primary); color: var(--color-surface); font-weight: 500; }
  button:focus-visible { outline: 2px solid var(--color-main-primary); outline-offset: -2px; }
  @media (prefers-reduced-motion: reduce) { button { transition: none; } }
`;

const OPTIONS: { mode: CreateViewMode; label: string; icon: typeof Columns3 }[] = [
  { mode: "panel", label: "패널 보기", icon: Columns3 },
  { mode: "node", label: "노드 보기", icon: Workflow },
];

/** Switches the create page between the three-panel layout and the node canvas. Both edit the same state. */
export function CreateViewToggle() {
  const mode = useCreateViewStore(state => state.mode);
  const setMode = useCreateViewStore(state => state.setMode);
  return <Group role="radiogroup" aria-label="생성 화면 보기 방식">
    {OPTIONS.map(({ mode: value, label, icon: Icon }) => <button key={value} type="button" role="radio" aria-checked={mode === value} onClick={() => setMode(value)}><Icon />{label}</button>)}
  </Group>;
}
