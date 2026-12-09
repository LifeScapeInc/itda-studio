"use client";

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import styled from "styled-components";
import { useAppSettingsStore } from "@/stores/useAppSettingsStore";
import { useCreateStore } from "@/stores/useCreateStore";
import {
  belongsToProject,
  type LibraryGenerationShot,
} from "@/system/create/generation-library";
import { GenerationHistoryGallery } from "./history/generation-history-gallery";
import { GeneratedImageLightbox } from "./generated/generated-image-lightbox";
import { GeneratedMetadataModal } from "./generated/generated-metadata-modal";
import { GeneratedNavigation } from "./generated/generated-navigation";
import { ResultContextMenuController, type ResultContextMenuHandle } from "./generated/result-context-menu-controller";
import { GeneratedImageViewer } from "./generated/generated-image-viewer";
import { GeneratedProgressGrid } from "./generated/generated-progress-grid";
import { StagingAreaResizeHandle } from "./staging-area-resize-handle";
import { StagingEmptyState } from "./staging-empty-state";
import { Undo2, Redo2, Contrast, SquareDashed, X, Download } from "lucide-react";
import { downloadSuperResolutionImage } from "@/system/create/download-images";
import { TooltipIconAction } from "@/components/ui/tooltip-icon-action";
import { EMPTY_UPSCALE_HISTORY, getInvertTarget, upscaleSelection, useUpscaleStore } from "@/stores/useUpscaleStore";
import { UpscaleStage } from "../upscale/upscale-stage";
import { UpscaleResultViewer } from "../upscale/upscale-result-viewer";
import { superResolutionComparison } from "@/system/create/super-resolution-shot";

const Canvas = styled.section`
  display: flex;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
  background: transparent;
`;

const Header = styled.header`
  position: relative;
  display: flex;
  min-height: 40px;
  flex: 0 0 40px;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-2xs);
  padding: 0 6px;
  border-bottom: 0;
  background: var(--color-surface);
`;

const HeaderText = styled.div`
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
`;

/** How long collapsing or expanding the history panel animates. */
const HISTORY_TOGGLE_MS = 220;

const SplitStage = styled.div<{ $historyHeight: number }>`
  display: grid;
  min-height: 0;
  flex: 1;
  grid-template-rows: minmax(0, 1fr) 8px ${({ $historyHeight }) => $historyHeight}px;
  transition: grid-template-rows ${HISTORY_TOGGLE_MS}ms cubic-bezier(0.2, 0.8, 0.2, 1);

  /* A drag follows the pointer directly; only collapsing or expanding animates, even mid-drag. */
  &[data-resizing] { transition: none; }
  @media (prefers-reduced-motion: reduce) { transition: none; }
`;

const Stage = styled.div`display: flex; flex-direction: column; min-width: 0; min-height: 0; border: 1px solid var(--color-border); border-radius: 6px; background: var(--color-surface); overflow: hidden;`;

const CurrentArea = styled.div`
  display: flex;
  min-height: 0;
  flex: 1;
  align-items: stretch;
  justify-content: center;
  background: var(--color-surface);
  overflow: auto;
  scrollbar-width: thin;
  /* The empty state's previews size themselves to this area. */
  container-type: size;
`;

const HISTORY_DEFAULT_HEIGHT = 220;
const HISTORY_MIN_HEIGHT = 142;
/** Dragging this far below the minimum height collapses the history panel to its tab row. */
const HISTORY_COLLAPSE_OVERSHOOT = 48;
/** The tab row (36px) plus the panel's 1px borders. */
const HISTORY_COLLAPSED_HEIGHT = 38;
const CURRENT_MIN_HEIGHT = 180;
const RESIZE_HANDLE_HEIGHT = 8;

export const StagingCanvas = memo(function StagingCanvas({
  projectId,
  projectName,
}: {
  projectId: string | null;
  projectName?: string;
}) {
  const state = useCreateStore();
  const mockMode = useAppSettingsStore(s => s.mockMode);
  const { selectedShotIds, selectedShotId, generationShots, workspaceProjectId, activeHistoryId, productImage, productCategory, generationRequested } = state;
  // StagingCanvas subscribes to the whole create store; only recompute the session key when its inputs change.
  // Without a selected result, the empty staging canvas offers the uploaded product image instead.
  const upscale = useMemo(
    () => upscaleSelection({ selectedShotIds, selectedShotId, generationShots, workspaceProjectId, activeHistoryId, productImage, productCategory, generationRequested }),
    [selectedShotIds, selectedShotId, generationShots, workspaceProjectId, activeHistoryId, productImage, productCategory, generationRequested],
  );
  const upscaleActive = state.generationPanelTab === "upscale" && Boolean(upscale);
  const upscaleResult = useUpscaleStore(s => s.results[upscale?.key ?? ""]);
  const resultActive = upscaleActive && upscaleResult?.status === "done" && upscaleResult.open;
  const upscaleHistory = useUpscaleStore(s => s.histories[upscale?.key ?? ""] ?? EMPTY_UPSCALE_HISTORY);
  const upscaleEditing = useUpscaleStore(s => s.drafts[upscale?.key ?? ""]?.useReference ?? false);
  const canInvert = useUpscaleStore(s => Boolean(getInvertTarget(s, upscale?.key ?? "")));
  const hydrateLibrary = state.hydrateLibrary;
  const splitStageRef = useRef<HTMLDivElement>(null);
  const [historyHeight, setHistoryHeight] = useState(HISTORY_DEFAULT_HEIGHT);
  const [maximumHistoryHeight, setMaximumHistoryHeight] = useState(
    HISTORY_DEFAULT_HEIGHT,
  );
  const contextMenuRef = useRef<ResultContextMenuHandle>(null);
  const [metadataShots, setMetadataShots] = useState<LibraryGenerationShot[]>([]);
  const [lightboxImage, setLightboxImage] = useState<{
    imageUrl: string;
    alt: string;
  } | null>(null);

  const [focusedImage, setFocusedImage] = useState<{ id: string; historyId: string | null } | null>(null);
  const focusedShot = focusedImage?.historyId === state.activeHistoryId ? state.generationShots.find(shot => shot.id === focusedImage?.id && shot.imageUrl) : undefined;

  const [historyMinimized, setHistoryMinimizedState] = useState(false);
  const [historyResizing, setHistoryResizing] = useState(false);
  // True while the panel animates between collapsed and expanded.
  const [historyToggling, setHistoryToggling] = useState(false);
  const toggleTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(toggleTimer.current), []);
  const setHistoryMinimized = useCallback((minimized: boolean) => {
    if (panelState.current.minimized === minimized) return;
    panelState.current = { ...panelState.current, minimized };
    setHistoryMinimizedState(minimized);
    setHistoryToggling(true);
    window.clearTimeout(toggleTimer.current);
    toggleTimer.current = window.setTimeout(() => setHistoryToggling(false), HISTORY_TOGGLE_MS);
  }, []);
  // The unclamped height a drag has reached, so pulling past the minimum can still collapse the panel.
  const dragHeight = useRef(HISTORY_DEFAULT_HEIGHT);
  const panelState = useRef({ minimized: false, height: HISTORY_DEFAULT_HEIGHT, maximum: HISTORY_DEFAULT_HEIGHT });
  useLayoutEffect(() => {
    panelState.current = { minimized: historyMinimized, height: historyHeight, maximum: maximumHistoryHeight };
  }, [historyMinimized, historyHeight, maximumHistoryHeight]);

  const startHistoryResize = useCallback(() => {
    const { minimized, height } = panelState.current;
    dragHeight.current = minimized ? HISTORY_COLLAPSED_HEIGHT : height;
    setHistoryResizing(true);
    window.addEventListener("mouseup", () => setHistoryResizing(false), { once: true });
  }, []);

  const resizeHistory = useCallback((delta: number, source: "pointer" | "keyboard") => {
    const { minimized, height, maximum } = panelState.current;
    const clamp = (value: number) => Math.min(maximum, Math.max(HISTORY_MIN_HEIGHT, value));
    if (source === "keyboard") {
      // ↓ at the minimum height collapses; ↑ while collapsed restores the previous height.
      if (minimized) {
        if (delta > 0) setHistoryMinimized(false);
      } else if (delta < 0 && height <= HISTORY_MIN_HEIGHT) {
        setHistoryMinimized(true);
      } else {
        setHistoryHeight(clamp(height + delta));
      }
      return;
    }
    dragHeight.current += delta;
    if (dragHeight.current < HISTORY_MIN_HEIGHT - HISTORY_COLLAPSE_OVERSHOOT) {
      setHistoryMinimized(true);
      return;
    }
    setHistoryMinimized(false);
    setHistoryHeight(clamp(dragHeight.current));
  }, [setHistoryMinimized]);

  useEffect(() => {
    void hydrateLibrary().catch(() => undefined);
  }, [hydrateLibrary]);

  useEffect(() => {
    const stage = splitStageRef.current;
    if (!stage) return;

    const observer = new ResizeObserver(() => {
      const nextMaximum = Math.max(
        HISTORY_MIN_HEIGHT,
        stage.clientHeight - CURRENT_MIN_HEIGHT - RESIZE_HANDLE_HEIGHT,
      );
      setMaximumHistoryHeight(nextMaximum);
      setHistoryHeight((current) => Math.min(
        nextMaximum,
        Math.max(HISTORY_MIN_HEIGHT, current),
      ));
    });
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  const selectedShots = state.generationShots.filter(shot => state.selectedShotIds.includes(shot.id) && shot.status === "done" && shot.imageUrl) as LibraryGenerationShot[];
  const scopedHistory = state.generationHistory.filter(history => (
    belongsToProject(history, projectId)
  ));
  const activeSet = scopedHistory.find(
    (history) => history.id === state.activeHistoryId,
  );
  const comparison = superResolutionComparison(state.generationShots as LibraryGenerationShot[]);
  const [compareHistoryId, setCompareHistoryId] = useState<string | null>(null);
  const comparing = Boolean(comparison && compareHistoryId !== null && compareHistoryId === state.activeHistoryId);
  const openComparison = comparison ? () => {
    state.setGenerationPanelTab("evaluation");
    setCompareHistoryId(state.activeHistoryId);
  } : undefined;

  return (
    <Canvas>
      <SplitStage ref={splitStageRef} $historyHeight={historyMinimized ? HISTORY_COLLAPSED_HEIGHT : historyHeight} data-resizing={(historyResizing && !historyToggling) || undefined}>
      <Stage>
      <Header>
        <HeaderText>
          <h2 className="type-xsmall-body">
            {resultActive || comparing ? "개선 결과" : upscaleActive ? "해상도 개선" : state.generationRequested ? "생성 결과" : "스테이징 캔버스"}
          </h2>
        </HeaderText>
        {resultActive && upscale && upscaleResult.status === "done" ? <>
          <TooltipIconAction caption="다운로드" onClick={() => downloadSuperResolutionImage(upscaleResult.src, upscaleResult.scale, upscale.shot.label)}><Download /></TooltipIconAction>
          <TooltipIconAction caption="개선 결과 닫기" onClick={() => useUpscaleStore.getState().closeResult(upscale.key)}><X /></TooltipIconAction>
        </> : upscaleActive && upscale ? <>
          <TooltipIconAction caption="행동 되돌리기 (Ctrl+Z)" disabled={!upscaleHistory.past.length} onClick={() => useUpscaleStore.getState().undo(upscale.key)}><Undo2 /></TooltipIconAction>
          <TooltipIconAction caption="행동 복구 (Ctrl+Shift+Z)" disabled={!upscaleHistory.future.length} onClick={() => useUpscaleStore.getState().redo(upscale.key)}><Redo2 /></TooltipIconAction>
          <TooltipIconAction caption="선택영역 반전 (Ctrl+Shift+I)" disabled={!canInvert} onClick={() => useUpscaleStore.getState().invertSelection(upscale.key)}><Contrast /></TooltipIconAction>
          <TooltipIconAction caption="선택영역 해제 (Ctrl+D)" disabled={!upscaleEditing} onClick={() => useUpscaleStore.getState().clearSelection(upscale.key)}><SquareDashed /></TooltipIconAction>
          <TooltipIconAction caption="해상도 개선 닫기" onClick={() => state.setGenerationPanelTab("evaluation")}><X /></TooltipIconAction>
        </> : state.generationRequested ? (
          <GeneratedNavigation
            detailView={Boolean(focusedShot?.imageUrl) || comparing}
            hasActiveHistory={Boolean(activeSet)}
            closeDisabled={false}
            onClear={comparing ? () => setCompareHistoryId(null) : focusedShot ? () => setFocusedImage(null) : state.clearStaging}
            selectedShots={comparison ? [comparison.result] : selectedShots}
            onCompare={openComparison}
            shots={state.generationShots as LibraryGenerationShot[]}
            setTitle={activeSet?.title ?? "itda-image-set"}
            onSetBookmarks={state.setBookmarks}
            onShowInfo={setMetadataShots}
          />
        ) : null}
      </Header>
        <CurrentArea onContextMenu={event => {
          if (upscaleActive) return;
          const id = (event.target as HTMLElement).closest<HTMLElement>("[data-shot-id]")?.dataset.shotId ?? (comparing ? comparison?.result.id : focusedShot?.id);
          const shot = state.generationShots.find(item => item.id === id && item.status === "done" && item.imageUrl && item.selectable !== false);
          if (!shot) return;
          if (comparison && shot.id !== comparison.result.id) { event.preventDefault(); return; }
          event.preventDefault();
          contextMenuRef.current?.open(shot.id, event.clientX, event.clientY);
        }} onClick={event => { if (!upscaleActive && event.target === event.currentTarget) state.selectShot(null); }} onKeyDown={event => { if (!upscaleActive && event.key === "Escape") state.selectShot(null); }}>
          {upscaleActive && upscale?.shot.imageUrl ? <UpscaleStage key={upscale.key} sessionKey={upscale.key} src={upscale.shot.imageUrl} title={upscale.shot.label} /> : comparing && comparison ? <UpscaleResultViewer key={comparison.result.id} original={comparison.source.imageUrl!} result={comparison.result.imageUrl!} title={comparison.result.label} onClose={() => setCompareHistoryId(null)} /> : state.generationRequested ? focusedShot?.imageUrl ? (
            <GeneratedImageViewer key={focusedShot.id} src={focusedShot.imageUrl} alt={`${focusedShot.label} 생성 결과`} onBack={() => setFocusedImage(null)} />
          ) : (
            <GeneratedProgressGrid
              shots={state.generationShots}
              selectedShotIds={state.selectedShotIds}
              onSelect={state.selectShot}
              onRetry={id => void state.retryShot(id, mockMode)}
              onOpenImage={(shot) => {
                if (!shot.imageUrl) return;
                state.selectShot(shot.id);
                setFocusedImage({ id: shot.id, historyId: state.activeHistoryId });
              }}
            />
          ) : (
            <StagingEmptyState
              productImage={state.productImage}
              referenceImage={state.referenceImage}
              onOpenImage={(imageUrl, alt) => {
                setLightboxImage({ imageUrl, alt });
              }}
            />
          )}
        </CurrentArea>
      </Stage>
        <StagingAreaResizeHandle
          value={historyMinimized ? 0 : historyHeight}
          minimum={0}
          maximum={maximumHistoryHeight}
          onResize={resizeHistory}
          onResizeStart={startHistoryResize}
        />
        <GenerationHistoryGallery
          history={scopedHistory}
          projectName={projectName}
          activeHistoryId={state.activeHistoryId}
          onRestore={id => { setCompareHistoryId(null); setFocusedImage(null); state.restoreHistory(id); }}
          onDelete={state.deleteHistory}
          // While collapsing, the content fades out as the panel closes; the tab-only row shows once it has.
          minimized={historyMinimized && !historyToggling}
          fading={historyMinimized}
          onExpand={() => setHistoryMinimized(false)}
        />
      </SplitStage>
      <ResultContextMenuController ref={contextMenuRef} onShowInfo={setMetadataShots} onCompare={openComparison} />
      {metadataShots.length ? (
        <GeneratedMetadataModal
          shots={metadataShots}
          onClose={() => setMetadataShots([])}
        />
      ) : null}
      {lightboxImage ? (
        <GeneratedImageLightbox
          imageUrl={lightboxImage.imageUrl}
          alt={lightboxImage.alt}
          onClose={() => setLightboxImage(null)}
        />
      ) : null}
    </Canvas>
  );
});
