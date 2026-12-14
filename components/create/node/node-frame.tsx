"use client";

import type { ReactNode } from "react";
import styled from "styled-components";
import { Handle, Position } from "@xyflow/react";

export type NodeTone = "idle" | "ready" | "running" | "done" | "skipped" | "error";

const Frame = styled.article<{ $width: number; $tone: NodeTone }>`
  display: flex;
  width: ${({ $width }) => $width}px;
  flex-direction: column;
  border: 1px solid ${({ $tone }) => $tone === "running" ? "var(--color-main-primary)" : "var(--color-border)"};
  border-radius: var(--radius-panel);
  background: var(--color-surface);
  box-shadow: 0 4px 16px rgb(32 29 23 / 8%);
  opacity: ${({ $tone }) => $tone === "skipped" ? 0.72 : 1};
  .react-flow__node.selected > & { border-color: var(--color-main-primary); }
`;
const Header = styled.header`
  display: flex;
  height: 40px;
  flex: none;
  align-items: center;
  gap: 8px;
  padding: 0 12px;
  border-bottom: 1px solid var(--color-border);
  border-radius: var(--radius-panel) var(--radius-panel) 0 0;
  background: var(--color-main-neutral-light);
  cursor: grab;
  &:active { cursor: grabbing; }
  .step { display: grid; width: 20px; height: 20px; flex: none; place-items: center; border-radius: 50%; background: var(--color-main-primary); color: var(--color-surface); font-size: 11px; font-weight: 600; }
  h3 { flex: 1; min-width: 0; margin: 0; overflow: hidden; font-size: 13px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
`;
const Status = styled.span<{ $tone: NodeTone }>`
  flex: none;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  line-height: 16px;
  white-space: nowrap;
  background: ${({ $tone }) => $tone === "running" ? "var(--color-main-primary)" : $tone === "error" ? "#d9534f" : "var(--color-main-neutral)"};
  color: ${({ $tone }) => $tone === "running" || $tone === "error" ? "var(--color-surface)" : $tone === "done" || $tone === "ready" ? "var(--color-label-studio-black)" : "var(--color-label-studio-comment)"};
`;
const Body = styled.div`
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  cursor: default;
`;
const Port = styled.span<{ $side: "left" | "right"; $top: number }>`
  position: absolute;
  top: ${({ $top }) => $top}px;
  ${({ $side }) => $side === "left" ? "right: calc(100% + 10px);" : "left: calc(100% + 10px);"}
  transform: translateY(-50%);
  color: var(--color-label-studio-comment);
  font-size: 10px;
  white-space: nowrap;
  pointer-events: none;
`;

export type NodePort = { id: string; label: string };

/** Port positions: the first port sits beside the header, the rest step down from there. */
const portTop = (index: number) => 20 + index * 28;

/**
 * The shared shell of every node: a draggable header (step number, title, status chip),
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
  return <Frame $width={width} $tone={tone} aria-label={`${step}. ${title}`}>
    {inputs.map((port, index) => <span key={port.id}>
      <Handle type="target" id={port.id} position={Position.Left} isConnectable={false} style={{ top: portTop(index) }} />
      <Port $side="left" $top={portTop(index)}>{port.label}</Port>
    </span>)}
    <Header className="itda-node-drag">
      <span className="step">{step}</span>
      <h3>{title}</h3>
      {headerActions}
      <Status $tone={tone}>{status}</Status>
    </Header>
    <Body className="nodrag nowheel nopan">{children}</Body>
    {outputs.map((port, index) => <span key={port.id}>
      <Handle type="source" id={port.id} position={Position.Right} isConnectable={false} style={{ top: portTop(index) }} />
      <Port $side="right" $top={portTop(index)}>{port.label}</Port>
    </span>)}
  </Frame>;
}
