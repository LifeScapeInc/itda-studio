"use client";

import type { ReactNode } from "react";
import styled, { css, keyframes } from "styled-components";
import { Handle, Position } from "@xyflow/react";
import { Check, Circle, CircleCheck, CircleDashed, CircleX, Clock3, LoaderCircle, Minus } from "lucide-react";

/**
 * Work states of a node, plus the three review labels the evaluation node shows.
 * Review labels use the status colours, and only ever next to their icon and text.
 */
export type NodeTone = "required" | "optional" | "idle" | "ready" | "running" | "done" | "skipped" | "error" | "accepted" | "review" | "rejected";

const spin = keyframes`to { transform: rotate(360deg); }`;

const Frame = styled.article<{ $width: number; $tone: NodeTone }>`
  display: flex;
  width: ${({ $width }) => $width}px;
  flex-direction: column;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-panel);
  background: var(--color-surface);
  opacity: ${({ $tone }) => $tone === "skipped" ? 0.8 : 1};
  transition: border-color 160ms ease, box-shadow 160ms ease;
  /* Selection is shown by a thicker frame, not by colour alone. */
  .react-flow__node.selected > & { border-color: var(--color-label-studio-black); box-shadow: 0 0 0 1px var(--color-label-studio-black); }
  @media (prefers-reduced-motion: reduce) { transition: none; }
`;
const Header = styled.header`
  display: flex;
  height: 44px;
  flex: none;
  align-items: center;
  gap: var(--space-2xs);
  padding: 0 var(--space-xs);
  border-bottom: 1px solid var(--color-border);
  border-radius: var(--radius-panel) var(--radius-panel) 0 0;
  background: var(--color-background-panel);
  cursor: grab;
  &:active { cursor: grabbing; }
  h3 { flex: 1; min-width: 0; margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
`;
const Step = styled.span`
  display: grid;
  min-width: 20px;
  height: 20px;
  flex: none;
  place-items: center;
  padding: 0 var(--space-3xs);
  border: 1px solid var(--color-border);
  border-radius: 4px;
  background: var(--color-surface);
  color: var(--color-label-studio-comment);
  font-variant-numeric: tabular-nums;
`;
const toneStyle: Record<NodeTone, ReturnType<typeof css>> = {
  /* Input nodes say only whether they are needed: a filled chip, no icon. */
  required: css`padding: 0 var(--space-2xs); border-color: transparent; background: var(--color-main-primary); color: var(--color-surface); font-weight: 500;`,
  optional: css`padding: 0 var(--space-2xs); border-color: transparent; background: var(--color-main-neutral); color: var(--color-label-studio-black); font-weight: 500;`,
  idle: css`color: var(--color-label-studio-comment);`,
  skipped: css`color: var(--color-label-studio-comment);`,
  ready: css`color: var(--color-label-studio-black);`,
  done: css`color: var(--color-label-studio-black);`,
  running: css`border-color: transparent; background: var(--color-main-tertiary); color: var(--color-label-studio-black);`,
  error: css`border-color: var(--color-status-critical); color: var(--color-status-critical);`,
  accepted: css`border-color: var(--color-status-good); color: var(--color-status-good);`,
  review: css`border-color: transparent; background: var(--color-status-warning); color: var(--color-status-on-warning);`,
  rejected: css`border-color: var(--color-status-critical); color: var(--color-status-critical);`,
};
const Status = styled.span<{ $tone: NodeTone }>`
  display: inline-flex;
  max-width: 160px;
  height: 22px;
  flex: none;
  align-items: center;
  gap: var(--space-3xs);
  padding: 0 var(--space-2xs) 0 6px;
  border: 1px solid var(--color-border);
  border-radius: 4px;
  background: var(--color-surface);
  font-size: 12px;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  svg { width: 12px; height: 12px; flex: none; stroke-width: 2; }
  span { overflow: hidden; text-overflow: ellipsis; }
  ${({ $tone }) => toneStyle[$tone]}
  ${({ $tone }) => $tone === "running" && css`
    svg { animation: ${spin} 900ms linear infinite; }
    @media (prefers-reduced-motion: reduce) { svg { animation: none; } }
  `}
`;
const Body = styled.div`
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: var(--space-xs);
  padding: var(--space-xs);
  cursor: default;
`;
const Port = styled.span<{ $side: PortSide; $top: number }>`
  position: absolute;
  ${({ $side, $top }) => $side === "left" ? `top: ${$top}px; right: calc(100% + 10px); transform: translateY(-50%);`
    : $side === "right" ? `top: ${$top}px; left: calc(100% + 10px); transform: translateY(-50%);`
    : $side === "top" ? "bottom: calc(100% + 6px); left: calc(50% + 10px);"
    : "top: calc(100% + 6px); left: calc(50% + 10px);"}
  color: var(--color-label-studio-comment);
  white-space: nowrap;
  pointer-events: none;
`;

const TONE_ICON: Partial<Record<NodeTone, typeof Check>> = {
  idle: CircleDashed,
  skipped: Minus,
  ready: Circle,
  done: Check,
  running: LoaderCircle,
  error: CircleX,
  accepted: CircleCheck,
  review: Clock3,
  rejected: CircleX,
};

type PortSide = "left" | "right" | "top" | "bottom";
/** A port sits on the left (inputs) or right (outputs) unless it names the top or bottom edge, for nodes stacked in one column. */
/** offset: where a top or bottom port sits along the edge, in percent (centre when left out). */
export type NodePort = { id: string; label: string; side?: "top" | "bottom"; offset?: number };
const HANDLE_POSITION: Record<PortSide, Position> = { left: Position.Left, right: Position.Right, top: Position.Top, bottom: Position.Bottom };

/** Port positions: the first port sits beside the header, the rest step down from there. */
const portTop = (index: number) => 22 + index * 28;

/**
 * The shared shell of every node: a draggable header (step number, title, status),
 * a body that keeps clicks, typing and scrolling for itself (nodrag / nowheel / nopan),
 * and labelled input ports on the left and output ports on the right.
 */
export function NodeFrame({ step, title, status, tone, width, inputs = [], outputs = [], headerActions, children }: {
  step: number;
  title: string;
  status: string;
  tone: NodeTone;
  width: number;
  inputs?: NodePort[];
  outputs?: NodePort[];
  headerActions?: ReactNode;
  children: ReactNode;
}) {
  const Icon = TONE_ICON[tone];
  return <Frame $width={width} $tone={tone} aria-label={`${step}. ${title}`}>
    {inputs.map((port, index) => { const side: PortSide = port.side ?? "left"; return <span key={port.id}>
      <Handle type="target" id={port.id} position={HANDLE_POSITION[side]} isConnectable={false} style={side === "left" ? { top: portTop(index) } : port.offset ? { left: `${port.offset}%` } : undefined} />
      {!port.side && <Port className="type-xsmall-thin" $side={side} $top={portTop(index)}>{port.label}</Port>}
    </span>; })}
    <Header className="itda-node-drag">
      <Step className="type-xsmall-thin" aria-hidden="true">{step}</Step>
      <h3 className="type-small-head">{title}</h3>
      {headerActions}
      <Status $tone={tone} title={status}>{Icon && <Icon aria-hidden="true" />}<span>{status}</span></Status>
    </Header>
    <Body className="nodrag nowheel nopan">{children}</Body>
    {outputs.map((port, index) => { const side: PortSide = port.side ?? "right"; return <span key={port.id}>
      <Handle type="source" id={port.id} position={HANDLE_POSITION[side]} isConnectable={false} style={side === "right" ? { top: portTop(index) } : port.offset ? { left: `${port.offset}%` } : undefined} />
      {!port.side && <Port className="type-xsmall-thin" $side={side} $top={portTop(index)}>{port.label}</Port>}
    </span>; })}
  </Frame>;
}
