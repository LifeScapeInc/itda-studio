"use client";

import "@xyflow/react/dist/style.css";
import { useCallback, useEffect, useMemo, useState } from "react";
import styled from "styled-components";
import { Background, Controls, ReactFlow, ReactFlowProvider, applyNodeChanges, type Edge, type Node, type NodeChange } from "@xyflow/react";
import { LayoutTemplate } from "lucide-react";
import { useCreateStore } from "@/stores/useCreateStore";
import { useThemeStore } from "@/stores/useThemeStore";
import { useCreateViewStore, type NodePosition } from "@/stores/useCreateViewStore";
import type { ReferenceLibraryData } from "@/system/create/reference-library";
import { ReferenceLibraryModal } from "../preparation/reference-library-modal";
import { GeneratedImageLightbox } from "../staging/generated/generated-image-lightbox";
import { BrandNode, CreateNodeContext, EvaluationNode, GenerateNode, ProductNode, ReferenceNode, ResultsNode, UpscaleNode, type CreateNodeActions } from "./create-nodes";

const NODE_TYPES = {
  product: ProductNode,
  reference: ReferenceNode,
  brand: BrandNode,
  generate: GenerateNode,
  results: ResultsNode,
  evaluation: EvaluationNode,
  upscale: UpscaleNode,
};

/** Left to right: inputs → settings → results → evaluation / upscale. */
const DEFAULT_POSITIONS: Record<keyof typeof NODE_TYPES, NodePosition> = {
  product: { x: 0, y: 0 },
  reference: { x: 0, y: 400 },
  brand: { x: 0, y: 770 },
  generate: { x: 380, y: 140 },
  results: { x: 880, y: 0 },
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
  background: var(--color-main-neutral-light);

  .react-flow__node { cursor: default; }
  .react-flow__handle { width: 10px; height: 10px; border: 2px solid var(--color-surface); background: var(--color-main-primary); }
  .react-flow__edge-path { stroke-width: 2; }
  .react-flow__controls { box-shadow: none; border: 1px solid var(--color-border); border-radius: 4px; overflow: hidden; }
`;
const Toolbar = styled.div`
  position: absolute; z-index: 5; top: 12px; left: 12px;
  display: flex; align-items: center; gap: 8px;
  p { margin: 0; color: var(--color-label-studio-comment); font-size: 11px; }
  button {
    display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 10px; border: 1px solid var(--color-border);
    border-radius: 4px; background: var(--color-surface); color: var(--color-label-studio-black); font: inherit; font-size: 12px; cursor: pointer;
    svg { width: 14px; height: 14px; }
    &:hover { border-color: var(--color-main-primary); }
  }
`;

function edgeStyle(active: boolean) {
  return active
    ? { stroke: "var(--color-main-primary)" }
    : { stroke: "var(--color-label-studio-comment)", strokeOpacity: 0.45, strokeDasharray: "6 6" };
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
  const isGenerating = useCreateStore(state => state.isGenerating);
  const hasShots = useCreateStore(state => state.generationShots.length > 0);
  const hasSelection = useCreateStore(state => state.selectedShotIds.length > 0);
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
  }, [resetPositions]);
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
    { id: "generate-results", source: "generate", sourceHandle: "cuts", target: "results", targetHandle: "cuts", animated: isGenerating, style: edgeStyle(isGenerating || hasShots) },
    { id: "results-evaluation", source: "results", sourceHandle: "selected", target: "evaluation", targetHandle: "selected", style: edgeStyle(hasSelection) },
    { id: "results-upscale", source: "results", sourceHandle: "selected", target: "upscale", targetHandle: "selected", style: edgeStyle(hasSelection) },
  ], [hasProduct, hasReference, hasBrand, isGenerating, hasShots, hasSelection]);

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
        <p>노드 위쪽 제목줄을 잡고 옮길 수 있어요 · 빈 곳을 끌면 화면 이동 · 휠로 확대/축소</p>
      </Toolbar>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        onNodesChange={onNodesChange}
        colorMode={theme}
        fitView
        fitViewOptions={{ padding: 0.08, maxZoom: 1 }}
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
