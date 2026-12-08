"use client";

import { useCallback } from "react";
import styled from "styled-components";
import { useShallow } from "zustand/react/shallow";
import { EMPTY_UPSCALE_DRAFT, useUpscaleStore } from "@/stores/useUpscaleStore";
import { useCreateStore } from "@/stores/useCreateStore";
import { GeneratedImageViewer } from "../staging/generated/generated-image-viewer";
import { UpscaleImageEditor } from "./upscale-image-editor";
import type { MaskBitmap } from "@/system/create/upscale-mask";
import { UpscaleResultViewer } from "./upscale-result-viewer";

const Images = styled.div`display: flex; flex: 1; min-width: 0; min-height: 0; width: 100%;`;

export function UpscaleStage({ sessionKey, src, title }: { sessionKey: string; src: string; title: string }) {
  const draft = useUpscaleStore(state => state.drafts[sessionKey] ?? EMPTY_UPSCALE_DRAFT);
  // Field-level subscription: re-render only when a selection option actually changes.
  const options = useUpscaleStore(useShallow(state => state.options));
  const setMask = useUpscaleStore(state => state.setMask);
  const result = useUpscaleStore(state => state.results[sessionKey]);
  const setTab = useCreateStore(state => state.setGenerationPanelTab);
  const back = useCallback(() => setTab("evaluation"), [setTab]);
  const changeTarget = useCallback((mask: MaskBitmap | null) => setMask(sessionKey, "target", mask), [setMask, sessionKey]);
  const changeReference = useCallback((mask: MaskBitmap | null) => setMask(sessionKey, "reference", mask), [setMask, sessionKey]);
  // A target imported from the mask collection replaces the selected shot in reference mode.
  const targetSrc = draft.useReference && draft.target ? draft.target.src : src;
  if (result?.status === "done" && result.open) return <UpscaleResultViewer key={result.run} original={targetSrc} result={result.src} title={title} onClose={() => useUpscaleStore.getState().closeResult(sessionKey)} />;
  if (!draft.useReference) {
    return <GeneratedImageViewer
      key={sessionKey}
      src={src}
      alt={`${title} 대상 이미지`}
      onBack={back}
    />;
  }
  return <Images>
    <UpscaleImageEditor key={`${sessionKey}:target:${draft.target?.id ?? "shot"}`} sessionKey={sessionKey} src={targetSrc} label="대상 이미지" side="target" mask={draft.targetMask} options={options} editable onChange={changeTarget} />
    {draft.reference && <UpscaleImageEditor key={draft.reference.id} sessionKey={sessionKey} src={draft.reference.src} label="참고 이미지" side="reference" mask={draft.referenceMask} options={options} editable onChange={changeReference} />}
  </Images>;
}
