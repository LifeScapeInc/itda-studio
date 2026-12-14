"use client";

import "@xyflow/react/dist/style.css";
import { useCallback, useEffect, useMemo, useState } from "react";
import styled from "styled-components";
import { Background, Controls, ReactFlow, ReactFlowProvider, applyNodeChanges, useReactFlow, type Edge, type Node, type NodeChange } from "@xyflow/react";
import { LayoutTemplate } from "lucide-react";
import { useCreateStore } from "@/stores/useCreateStore";
import { useThemeStore } from "@/stores/useThemeStore";
import { useCreateViewStore, type NodePosition } from "@/stores/useCreateViewStore";
import type { ReferenceLibraryData } from "@/system/create/reference-library";
import { ReferenceLibraryModal } from "../preparation/reference-library-modal";
import { GeneratedImageLightbox } from "../staging/generated/generated-image-lightbox";
import { isPristineBatch, useStyleChangeCount } from "./generate-node-parts";
import { BrandNode, CreateNodeContext, CutsNode, EvaluationNode, GenerateNode, ProductNode, ReferenceNode, ResultsNode, StyleNode, UpscaleNode, type CreateNodeActions } from "./create-nodes";

const FIT_VIEW = { padding: 0.08, maxZoom: 1 };

const NODE_TYPES = {
  product: ProductNode,
  reference: ReferenceNode,
  brand: BrandNode,
  cuts: CutsNode,
  style: StyleNode,
  generate: GenerateNode,
  results: ResultsNode,
  evaluation: EvaluationNode,
  upscale: UpscaleNode,
};

/**
 * Left to right: images in → run → results → evaluation / upscale.
 * The run column stacks what to make above the run node and how it looks below it, wired through the top and bottom
 * ports, so the image inputs reach the run node without passing behind another card.
 * Settings nodes keep a bounded height (long lists scroll inside) so the stack never overlaps.
 */
const DEFAULT_POSITIONS: Record<keyof typeof NODE_TYPES, NodePosition> = {
  product: { x: 0, y: 0 },
  reference: { x: 0, y: 400 },
  brand: { x: 0, y: 860 },
  cuts: { x: 380, y: 0 },
  generate: { x: 380, y: 500 },
  style: { x: 380, y: 780 },
  results: { x: 840, y: 0 },
  evaluation: { x: 1580, y: 0 },
  upscale: { x: 1580, y: 480 },
};

const Canvas = styled.section`
  position: relative;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-panel);
  /* A layer below the cards so they stand out: the app background in light, the deeper workspace tone in dark. */
  --node-canvas-background: var(--color-main-neutral);
  :root.dark & { --node-canvas-background: var(--color-background-workspace); }
  background: var(--node-canvas-background);

  /* React Flow paints its own background in dark mode; use ours in both themes. */
  .react-flow { --xy-background-color: var(--node-canvas-background); --xy-background-pattern-color: var(--color-label-disabled); }

  .react-flow__node { cursor: default; }
  /* A node with an open popover (cut editor) sits above its neighbours so the popover is not covered. */
  .react-flow__node:has([data-node-popover]) { z-index: 2000 !important; }
  /* Ports are small squares (no new circles), drawn in the neutral ink rather than the brand colour. */
  .react-flow__handle { width: 8px; height: 8px; border: 1px solid var(--color-label-studio-comment); border-radius: 2px; background: var(--color-surface); }
  .react-flow__edge-path { stroke-width: 1.5; }
  .react-flow__controls { box-shadow: none; border: 1px solid var(--color-border); border-radius: 4px; overflow: hidden; }
  .react-flow__controls-button { border-color: var(--color-border); background: var(--color-surface); color: var(--color-label-studio-black); fill: currentColor; }
  .react-flow__controls-button:hover { background: var(--color-main-neutral-light); }
  @media (prefers-reduced-motion: reduce) { .react-flow__edge.animated path { animation: none; } }
`;
const Toolbar = styled.div`
  position: absolute; z-index: 5; top: 12px; left: 12px;
  display: flex; align-items: center; gap: var(--space-xs);
  p { margin: 0; color: var(--color-label-studio-comment); font-size: 12px; }
  button {
    display: inline-flex; align-items: center; gap: var(--space-2xs); height: 28px; padding: 0 var(--space-xs); border: 1px solid var(--color-border);
    border-radius: 4px; background: var(--color-surface); color: var(--color-label-studio-black); font: inherit; font-size: 13px; cursor: pointer;
    transition: background-color 120ms ease;
    svg { width: 14px; height: 14px; }
    &:hover { background: var(--color-main-neutral-light); }
    &:focus-visible { outline: 2px solid var(--color-main-primary); outline-offset: 2px; }
    @media (prefers-reduced-motion: reduce) { transition: none; }
  }
`;

function edgeStyle(active: boolean) {
  return active
    ? { stroke: "var(--color-label-studio-comment)" }
    : { stroke: "var(--color-label-disabled)", strokeDasharray: "4 4" };
}

function NodeCanvasInner({ library, projectId }: { library: ReferenceLibraryData; projectId: string | null }) {
  const positions = useCreateViewStore(state => state.positions);
  const setPosition = useCreateViewStore(state => state.setPosition);
  const resetPositions = useCreateViewStore(state => state.resetPositions);
  const setMode = useCreateViewStore(state => state.setMode);
  const theme = useThemeStore(state => state.theme);
  const hydrateLibrary = useCreateStore(state => state.hydrateLibrary);
  const setGenerationPanelTab = useCreateStore(state => state.setGenerationPanelTab);
  const referenceImage = useCreateStore(state => state.referenceImage);
  const setReferenceImage = useCreateStore(state => state.setReferenceImage);
  const hasProduct = useCreateStore(state => Boolean(state.productImage));
  const hasReference = Boolean(referenceImage);
  const hasBrand = useCreateStore(state => Boolean(state.brandSelection));
  const hasCuts = useCreateStore(state => !isPristineBatch(state.batchEntries));
  const hasStyle = useStyleChangeCount() > 0;
  const isGenerating = useCreateStore(state => state.isGenerating);
  const hasShots = useCreateStore(state => state.generationShots.length > 0);
  const hasSelection = useCreateStore(state => state.selectedShotIds.length > 0);
  const { fitView } = useReactFlow();
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [lightbox, setLightbox] = useState<{ imageUrl: string; alt: string } | null>(null);

  // The panel view's staging canvas loads saved history; the node view replaces it, so it does the same.
  useEffect(() => { void hydrateLibrary().catch(() => undefined); }, [hydrateLibrary]);

  const [nodes, setNodes] = useState<Node[]>(() => (Object.keys(NODE_TYPES) as (keyof typeof NODE_TYPES)[]).map(id => ({
    id, type: id, position: positions[id] ?? DEFAULT_POSITIONS[id], data: {}, dragHandle: ".itda-node-drag",
  })));
  const resetLayout = useCallback(() => {
    resetPositions();
    setNodes(current => current.map(node => ({ ...node, position: DEFAULT_POSITIONS[node.id as keyof typeof NODE_TYPES] })));
    // Bring the whole workflow back into view once the nodes have moved.
    requestAnimationFrame(() => { void fitView(FIT_VIEW); });
  }, [fitView, resetPositions]);
  const onNodesChange = useCallback((changes: NodeChange[]) => {
    setNodes(current => applyNodeChanges(changes, current));
    for (const change of changes) {
      if (change.type === "position" && change.position && change.dragging === false) setPosition(change.id, change.position);
    }
  }, [setPosition]);

  const edges = useMemo<Edge[]>(() => [
    { id: "product-generate", source: "product", sourceHandle: "product", target: "generate", targetHandle: "product", style: edgeStyle(hasProduct) },
    { id: "reference-generate", source: "reference", sourceHandle: "reference", target: "generate", targetHandle: "reference", style: edgeStyle(hasReference) },
    { id: "brand-generate", source: "brand", sourceHandle: "brand", target: "generate", targetHandle: "brand", style: edgeStyle(hasBrand) },
    { id: "cuts-generate", source: "cuts", sourceHandle: "cuts", target: "generate", targetHandle: "cuts", style: edgeStyle(hasCuts) },
    { id: "style-generate", source: "style", sourceHandle: "style", target: "generate", targetHandle: "style", style: edgeStyle(hasStyle) },
    { id: "generate-results", source: "generate", sourceHandle: "cuts", target: "results", targetHandle: "cuts", animated: isGenerating, style: edgeStyle(isGenerating || hasShots) },
    { id: "results-evaluation", source: "results", sourceHandle: "selected", target: "evaluation", targetHandle: "selected", style: edgeStyle(hasSelection) },
    { id: "results-upscale", source: "results", sourceHandle: "selected", target: "upscale", targetHandle: "selected", style: edgeStyle(hasSelection) },
  ], [hasProduct, hasReference, hasBrand, hasCuts, hasStyle, isGenerating, hasShots, hasSelection]);

  const actions = useMemo<CreateNodeActions>(() => ({
    projectId,
    openReferenceLibrary: () => setLibraryOpen(true),
    openImage: (imageUrl, alt) => setLightbox({ imageUrl, alt }),
    openPanelView: tab => { if (tab) setGenerationPanelTab(tab); setMode("panel"); },
  }), [projectId, setGenerationPanelTab, setMode]);

  return <CreateNodeContext.Provider value={actions}>
    <Canvas aria-label="노드 작업 화면">
      <Toolbar>
        <button type="button" onClick={resetLayout}><LayoutTemplate />배치 초기화</button>
        <p>제목줄을 끌어 노드를 옮기고, 빈 곳을 끌어 화면을 이동합니다. 휠로 확대·축소합니다.</p>
      </Toolbar>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        onNodesChange={onNodesChange}
        colorMode={theme}
        fitView
        fitViewOptions={FIT_VIEW}
        minZoom={0.3}
        maxZoom={1.5}
        nodesConnectable={false}
        edgesFocusable={false}
        deleteKeyCode={null}
      >
        <Background gap={24} size={1} />
        <Controls showInteractive={false} position="bottom-left" />
      </ReactFlow>
    </Canvas>
    {libraryOpen && <ReferenceLibraryModal library={library} selectedImage={referenceImage} onClose={() => setLibraryOpen(false)} onSelect={setReferenceImage} />}
    {lightbox && <GeneratedImageLightbox imageUrl={lightbox.imageUrl} alt={lightbox.alt} onClose={() => setLightbox(null)} />}
  </CreateNodeContext.Provider>;
}

export function CreateNodeCanvas(props: { library: ReferenceLibraryData; projectId: string | null }) {
  return <ReactFlowProvider><NodeCanvasInner {...props} /></ReactFlowProvider>;
}
