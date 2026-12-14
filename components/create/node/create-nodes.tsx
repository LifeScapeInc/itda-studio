"use client";

import { createContext, useContext, useEffect, useRef } from "react";
import styled from "styled-components";
import { useShallow } from "zustand/react/shallow";
import { Database, Download, PanelsTopLeft, Upload, X } from "lucide-react";
import { useCreateStore } from "@/stores/useCreateStore";
import { useAppSettingsStore } from "@/stores/useAppSettingsStore";
import { useBrandStore } from "@/stores/useBrandStore";
import { EMPTY_UPSCALE_DRAFT, upscaleSelection, useUpscaleStore } from "@/stores/useUpscaleStore";
import { getBatchCount } from "@/system/create/generation-batch";
import { belongsToProject } from "@/system/create/generation-library";
import { getOverallScore } from "@/system/create/overall-score";
import { getGenerationBrand } from "@/system/create/generation-brand";
import { labelForScore, REVIEW_LABEL_TEXT } from "@/system/monitoring/review";
import { readImageFile } from "@/system/create/image-files";
import { downloadSuperResolutionImage } from "@/system/create/download-images";
import { LoadingImage } from "@/components/ui/loading-image";
import { ImageUploadCard } from "../preparation/image-upload-card";
import { ProductCategoryField } from "../preparation/product-category-field";
import { RegenerationAction } from "../settings/generation-action";
import { EvaluationScores } from "../settings/evaluation-scores";
import { GeneratedProgressGrid } from "../staging/generated/generated-progress-grid";
import { UpscaleControls } from "../upscale/upscale-controls";
import { NodeFrame, type NodeTone } from "./node-frame";
import { CutsBody, GenerateBody, StyleBody, isPristineBatch, useStyleChangeCount } from "./generate-node-parts";

/** Things nodes ask the canvas to do: dialogs live outside the zoomed canvas, and the panel view is one click away. */
export type CreateNodeActions = {
  projectId: string | null;
  openReferenceLibrary: () => void;
  openImage: (imageUrl: string, alt: string) => void;
  openPanelView: (tab?: "settings" | "evaluation" | "upscale") => void;
};
export const CreateNodeContext = createContext<CreateNodeActions | null>(null);
function useNodeActions() {
  const actions = useContext(CreateNodeContext);
  if (!actions) throw new Error("CreateNodeContext missing");
  return actions;
}

export const NODE_WIDTH = { product: 280, reference: 280, brand: 280, cuts: 340, style: 340, generate: 340, results: 560, evaluation: 320, upscale: 360 } as const;

const Hint = styled.p`margin: 0; color: var(--color-label-studio-comment); font-size: 12px; line-height: 1.5;`;
const Row = styled.div`display: flex; align-items: center; justify-content: space-between; gap: var(--space-2xs);`;
const Select = styled.select`
  width: 100%; height: 32px; padding: 0 var(--space-2xs); border: 1px solid var(--color-border); border-radius: 4px;
  background: var(--color-surface); color: var(--color-label-studio-black); font: inherit; font-size: 13px;
  &:focus-visible { outline: 2px solid var(--color-main-primary); outline-offset: -1px; }
`;
const Thumbs = styled.div`
  display: flex; gap: var(--space-2xs);
  > div { position: relative; flex: 1; min-width: 0; aspect-ratio: 1; overflow: hidden; border-radius: 4px; background: var(--color-main-neutral); }
  img { object-fit: cover; }
`;
/** Upload previews are square in the side panel; in a node a 4:3 box keeps the column short enough to read at a glance. */
const UploadBox = styled.div`display: flex; > div > label { aspect-ratio: 4 / 3; }`;
const Flush = styled.div`margin: 0 calc(-1 * var(--space-xs)) calc(-1 * var(--space-xs)); > footer { border-radius: 0 0 var(--radius-panel) var(--radius-panel); }`;
const ResultsBox = styled.div`max-height: 640px; margin: 0 calc(-1 * var(--space-xs)); overflow-y: auto;`;
const EvaluationBox = styled.div`display: flex; min-height: 120px; max-height: 520px; margin: calc(-1 * var(--space-xs)) calc(-1 * var(--space-xs)) 0; flex-direction: column;`;
const UpscaleBox = styled.div`
  display: flex; max-height: 560px; margin: calc(-1 * var(--space-xs)) calc(-1 * var(--space-xs)) 0; flex-direction: column; overflow-y: auto;
  > * { flex: none; }
`;
const ResultImage = styled.button`
  position: relative; width: 100%; aspect-ratio: 1; padding: 0; overflow: hidden; border: 1px solid var(--color-border);
  border-radius: 4px; background: var(--color-main-neutral); cursor: zoom-in;
  &:focus-visible { outline: 2px solid var(--color-main-primary); outline-offset: 2px; }
  img { width: 100%; height: 100%; object-fit: contain; }
`;
const LinkButton = styled.button`
  display: inline-flex; flex: none; align-items: center; gap: var(--space-2xs); height: 28px; padding: 0 var(--space-xs); border: 1px solid var(--color-border);
  border-radius: 4px; background: var(--color-surface); color: var(--color-label-studio-black); font: inherit; font-size: 13px; cursor: pointer;
  transition: background-color 120ms ease;
  &:hover { background: var(--color-main-neutral-light); }
  &:focus-visible { outline: 2px solid var(--color-main-primary); outline-offset: 2px; }
  svg { width: 14px; height: 14px; }
  @media (prefers-reduced-motion: reduce) { transition: none; }
`;

/* ───────────── 1. 제품 이미지 ───────────── */
export function ProductNode() {
  const productImage = useCreateStore(state => state.productImage);
  const setProductImage = useCreateStore(state => state.setProductImage);
  return <NodeFrame step={1} title="제품 이미지" width={NODE_WIDTH.product}
    status="필수" tone="required"
    outputs={[{ id: "product", label: "제품" }]}>
    <UploadBox><ImageUploadCard image={productImage} emptyLabel="가구 이미지 업로드" onChange={setProductImage} /></UploadBox>
    {productImage ? <ProductCategoryField /> : <Hint>연출할 가구 사진 한 장을 올려 주세요. 범주는 자동으로 채워집니다.</Hint>}
  </NodeFrame>;
}

/* ───────────── 2. 레퍼런스 (선택) ───────────── */
/** The two ways in, side by side as plain buttons: a dashed drop box would read as "upload" for both. */
const Choices = styled.div<{ $compact: boolean }>`
  display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-2xs);
  button {
    display: flex; height: ${({ $compact }) => $compact ? "32px" : "84px"};
    flex-direction: ${({ $compact }) => $compact ? "row" : "column"};
    align-items: center; justify-content: center; gap: var(--space-2xs); padding: 0 var(--space-2xs);
    border: 1px solid var(--color-border); border-radius: 4px; background: var(--color-surface);
    color: var(--color-label-studio-black); font: inherit; font-size: 13px; cursor: pointer;
    transition: background-color 120ms ease;
    svg { width: ${({ $compact }) => $compact ? "14px" : "20px"}; height: ${({ $compact }) => $compact ? "14px" : "20px"}; flex: none; color: var(--color-label-studio-comment); }
    &:hover { background: var(--color-main-neutral-light); }
    &:focus-visible { outline: 2px solid var(--color-main-primary); outline-offset: 2px; }
    @media (prefers-reduced-motion: reduce) { transition: none; }
  }
`;
const ReferencePreview = styled.div`
  position: relative; width: 100%; aspect-ratio: 4 / 3; overflow: hidden; border-radius: 4px; background: var(--color-main-neutral);
  img { object-fit: cover; }
  button {
    position: absolute; top: var(--space-2xs); right: var(--space-2xs); display: grid; width: 24px; height: 24px; place-items: center;
    padding: 0; border: 1px solid var(--color-border); border-radius: 4px; background: var(--color-surface); color: var(--color-label-studio-black); cursor: pointer;
    svg { width: 14px; height: 14px; }
    &:hover { background: var(--color-main-neutral-light); }
    &:focus-visible { outline: 2px solid var(--color-main-primary); outline-offset: 2px; }
  }
`;

/** What the reference photo is for, chosen right under the photo (it used to hide in the generate node's expert settings). */
const REFERENCE_ROLES = [
  { id: "swap", label: "공간에 넣기", description: "이 사진의 배경·조명·소품은 그대로 두고 가구만 제품으로 바꿉니다." },
  { id: "mood", label: "분위기만", description: "빛과 색감만 빌려 새 공간을 연출합니다." },
  { id: "material", label: "재질·색상만", description: "제품 형태는 두고 표면의 재질과 색상만 바꿉니다." },
] as const;
const Roles = styled.div`display: flex; flex-direction: column; gap: 6px;`;
const RoleTitle = styled.p`margin: 0; color: var(--color-label-studio-black); font-size: 13px; font-weight: 500;`;
const RoleSegments = styled.div`display: grid; grid-template-columns: repeat(3, 1fr); overflow: hidden; border: 1px solid var(--color-border); border-radius: 6px;`;
const RoleSegment = styled.button<{ $on: boolean }>`
  height: 32px; padding: 0 4px; border: 0; border-right: 1px solid var(--color-border); cursor: pointer; white-space: nowrap;
  background: ${({ $on }) => $on ? "var(--color-main-neutral)" : "transparent"};
  color: ${({ $on }) => $on ? "var(--color-label-studio-black)" : "var(--color-label-studio-comment)"};
  font: inherit; font-size: 12px; font-weight: ${({ $on }) => $on ? 500 : 400};
  transition: background-color 120ms ease;
  &:last-child { border-right: 0; }
  &:hover { color: var(--color-label-studio-black); }
  &:focus-visible { outline: 2px solid var(--color-main-primary); outline-offset: -2px; }
  @media (prefers-reduced-motion: reduce) { transition: none; }
`;
function ReferenceRole() {
  const editMode = useCreateStore(state => state.editMode);
  const setEditMode = useCreateStore(state => state.setEditMode);
  const current = REFERENCE_ROLES.find(role => role.id === editMode) ?? REFERENCE_ROLES[0];
  return <Roles>
    <RoleTitle id="reference-role-title">이 사진을 어떻게 쓸까요?</RoleTitle>
    <RoleSegments role="radiogroup" aria-labelledby="reference-role-title">
      {REFERENCE_ROLES.map(role => <RoleSegment key={role.id} type="button" role="radio" aria-checked={current.id === role.id} $on={current.id === role.id}
        onClick={() => setEditMode(role.id)}>{role.label}</RoleSegment>)}
    </RoleSegments>
    <Hint>{current.description}</Hint>
  </Roles>;
}

export function ReferenceNode() {
  const { openReferenceLibrary } = useNodeActions();
  const referenceImage = useCreateStore(state => state.referenceImage);
  const setReferenceImage = useCreateStore(state => state.setReferenceImage);
  const input = useRef<HTMLInputElement>(null);
  return <NodeFrame step={2} title="레퍼런스" width={NODE_WIDTH.reference}
    status="선택" tone="optional"
    outputs={[{ id: "reference", label: "레퍼런스" }]}>
    {referenceImage && <ReferencePreview>
      <LoadingImage src={referenceImage} alt="레퍼런스 이미지" fill unoptimized sizes="280px" />
      <button type="button" aria-label="레퍼런스 빼기" title="레퍼런스 빼기" onClick={() => setReferenceImage(null)}><X /></button>
    </ReferencePreview>}
    <Choices $compact={Boolean(referenceImage)}>
      <button type="button" onClick={openReferenceLibrary}><Database />{referenceImage ? "DB에서 바꾸기" : "DB에서 고르기"}</button>
      <button type="button" onClick={() => input.current?.click()}><Upload />{referenceImage ? "PC에서 바꾸기" : "PC에서 올리기"}</button>
    </Choices>
    {referenceImage ? <ReferenceRole /> : <Hint>원하는 공간 분위기의 사진을 넣으면 참고해서 연출합니다.</Hint>}
    <input ref={input} hidden type="file" accept="image/*" onChange={async event => {
      const file = event.target.files?.[0];
      if (file) setReferenceImage(await readImageFile(file));
      event.target.value = "";
    }} />
  </NodeFrame>;
}

/* ───────────── 3. 브랜드 (선택) ───────────── */
export function BrandNode() {
  const brands = useBrandStore(state => state.brands);
  const loaded = useBrandStore(state => state.loaded);
  const failed = useBrandStore(state => Boolean(state.error));
  const hydrate = useBrandStore(state => state.hydrate);
  const selected = useCreateStore(state => state.brandSelection);
  const setSelected = useCreateStore(state => state.setBrandSelection);
  useEffect(() => { void hydrate(); }, [hydrate]);
  const brand = brands.find(item => item.id === selected?.id);
  const previews = brand?.images.filter(image => image.caseType !== "negative").slice(0, 3) ?? [];
  return <NodeFrame step={3} title="브랜드" width={NODE_WIDTH.brand}
    status="선택" tone="optional"
    outputs={[{ id: "brand", label: "브랜드" }]}>
    <Select aria-label="브랜드 자료 모음 선택" value={selected?.id ?? ""} disabled={!loaded || failed} onChange={event => {
      const next = brands.find(item => item.id === event.target.value);
      setSelected(next ? { id: next.id, name: next.name, version: next.version } : null);
    }}>
      <option value="">{loaded ? "브랜드 지정 안 함" : "브랜드 불러오는 중"}</option>
      {selected && !brand && <option value={selected.id}>{selected.name} · 저장된 지정</option>}
      {brands.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </Select>
    {previews.length > 0 && <Thumbs>{previews.map(image => <div key={image.id}><LoadingImage src={image.imageUrl} alt={image.name} fill unoptimized sizes="120px" /></div>)}</Thumbs>}
    <Hint>{failed ? "브랜드 자료를 불러오지 못했습니다." : "지정하면 평가에 브랜드 적합도(BrandFit)가 더해집니다."}</Hint>
  </NodeFrame>;
}

/* ───────────── 4. 컷 구성 ───────────── */
export function CutsNode() {
  const pristine = useCreateStore(state => isPristineBatch(state.batchEntries));
  const cutCount = useCreateStore(state => getBatchCount(state.batchEntries));
  return <NodeFrame step={4} title="컷 구성" width={NODE_WIDTH.cuts}
    status={pristine ? "필수" : `${cutCount}장`} tone={pristine ? "required" : "done"}
    outputs={[{ id: "cuts", label: "컷 구성", side: "bottom" }]}>
    <CutsBody />
  </NodeFrame>;
}

/* ───────────── 5. 연출 (선택) ───────────── */
export function StyleNode() {
  const changes = useStyleChangeCount();
  return <NodeFrame step={5} title="연출" width={NODE_WIDTH.style}
    status={changes ? `${changes}개 변경` : "선택"} tone={changes ? "done" : "optional"}
    outputs={[{ id: "style", label: "연출", side: "bottom" }]}>
    <StyleBody />
  </NodeFrame>;
}

/* ───────────── 6. 생성 ───────────── */
export function GenerateNode() {
  const isGenerating = useCreateStore(state => state.isGenerating);
  const ready = useCreateStore(state => Boolean(state.productImage) && !isPristineBatch(state.batchEntries) && getBatchCount(state.batchEntries) > 0);
  const cutCount = useCreateStore(state => getBatchCount(state.batchEntries));
  return <NodeFrame step={6} title="생성" width={NODE_WIDTH.generate}
    status={isGenerating ? "생성 중..." : ready ? `${cutCount}장 준비` : "대기"} tone={isGenerating ? "running" : ready ? "ready" : "idle"}
    inputs={[{ id: "product", label: "제품" }, { id: "reference", label: "레퍼런스" }, { id: "brand", label: "브랜드" }, { id: "cuts", label: "컷 구성", side: "top", offset: 30 }, { id: "style", label: "연출", side: "top", offset: 70 }]}
    outputs={[{ id: "cuts", label: "컷" }]}>
    <GenerateBody />
  </NodeFrame>;
}

/* ───────────── 7. 결과 ───────────── */
export function ResultsNode() {
  const { projectId, openImage } = useNodeActions();
  const mockMode = useAppSettingsStore(state => state.mockMode);
  const shots = useCreateStore(state => state.generationShots);
  const selectedShotIds = useCreateStore(state => state.selectedShotIds);
  const selectShot = useCreateStore(state => state.selectShot);
  const retryShot = useCreateStore(state => state.retryShot);
  const requested = useCreateStore(state => state.generationRequested);
  const isGenerating = useCreateStore(state => state.isGenerating);
  const activeHistoryId = useCreateStore(state => state.activeHistoryId);
  const restoreHistory = useCreateStore(state => state.restoreHistory);
  const history = useCreateStore(useShallow(state => state.generationHistory.filter(item => belongsToProject(item, projectId))));
  const done = shots.filter(shot => shot.status === "done").length;
  const failed = shots.filter(shot => shot.status === "error").length;
  const status = isGenerating ? `생성 중... ${done}/${shots.length}` : shots.length ? `${done}장${failed ? ` · 실패 ${failed}장` : ""}` : "대기";
  return <NodeFrame step={7} title="결과" width={NODE_WIDTH.results}
    status={status} tone={isGenerating ? "running" : failed ? "error" : shots.length ? "done" : "idle"}
    inputs={[{ id: "cuts", label: "컷" }]}
    outputs={[{ id: "selected", label: "선택한 컷" }]}>
    <Select aria-label="생성 히스토리 불러오기" value={activeHistoryId ?? ""} onChange={event => { if (event.target.value) restoreHistory(event.target.value); }}>
      <option value="">{history.length ? `지난 생성 불러오기 (${history.length}개)` : "지난 생성 없음"}</option>
      {history.map(item => <option key={item.id} value={item.id}>{item.title} · {new Date(item.createdAt).toLocaleDateString("ko-KR")} · {item.shots.length}컷</option>)}
    </Select>
    {requested && shots.length ? <ResultsBox>
      <GeneratedProgressGrid shots={shots} selectedShotIds={selectedShotIds} onSelect={selectShot}
        onRetry={id => void retryShot(id, mockMode)}
        onOpenImage={shot => { if (shot.imageUrl) { selectShot(shot.id); openImage(shot.imageUrl, `${shot.label} 생성 결과`); } }} />
    </ResultsBox> : <Hint>생성하기를 누르면 컷이 여기에 나타납니다. 컷을 클릭해 고르면 평가와 해상도 개선으로 이어집니다. 여러 장은 Shift · Ctrl을 누른 채 골라 주세요.</Hint>}
  </NodeFrame>;
}

/* ───────────── 8. 평가 ───────────── */
export function EvaluationNode() {
  const selectedId = useCreateStore(state => state.selectedShotId);
  const selected = useCreateStore(state => state.generationShots.find(shot => shot.id === selectedId && shot.status === "done" && shot.imageUrl));
  const pending = useCreateStore(state => Boolean(selectedId && (state.pendingEvaluationIds.includes(selectedId) || state.reevaluatingIds.includes(selectedId))));
  const activeHistory = useCreateStore(state => state.generationHistory.find(item => item.id === state.activeHistoryId));
  const metadata = activeHistory?.shots.find(shot => shot.id === selected?.id)?.metadata;
  const overall = selected ? getOverallScore(selected, Boolean(getGenerationBrand(metadata))) : undefined;
  const label = overall === undefined ? "unscored" : labelForScore(overall);
  const status = !selected ? "컷 선택 대기" : pending ? "평가 중..." : overall === undefined ? REVIEW_LABEL_TEXT.unscored : `${REVIEW_LABEL_TEXT[label]} · ${overall.toFixed(1)}`;
  return <NodeFrame step={8} title="평가" width={NODE_WIDTH.evaluation}
    status={status} tone={!selected ? "idle" : pending ? "running" : label === "unscored" ? "idle" : label}
    inputs={[{ id: "selected", label: "선택한 컷" }]}>
    <EvaluationBox><EvaluationScores /></EvaluationBox>
    <Flush><RegenerationAction /></Flush>
  </NodeFrame>;
}

/* ───────────── 9. 해상도 개선 ───────────── */
export function UpscaleNode() {
  const { openImage, openPanelView } = useNodeActions();
  const upscale = useCreateStore(useShallow(upscaleSelection));
  const renameShot = useCreateStore(state => state.renameShot);
  const result = useUpscaleStore(state => upscale ? state.results[upscale.key] : undefined);
  const useReference = useUpscaleStore(state => upscale ? (state.drafts[upscale.key] ?? EMPTY_UPSCALE_DRAFT).useReference : false);
  const status = !upscale ? "컷 1장 선택" : result?.status === "running" ? "해상도 개선 중..." : result?.status === "done" ? `완료 · ${result.scale}배` : result?.status === "error" ? "실패" : upscale.uploaded ? "업로드 이미지" : "준비됨";
  const tone: NodeTone = !upscale ? "idle" : result?.status === "running" ? "running" : result?.status === "done" ? "done" : result?.status === "error" ? "error" : "ready";
  return <NodeFrame step={9} title="해상도 개선" width={NODE_WIDTH.upscale} status={status} tone={tone}
    inputs={[{ id: "selected", label: "선택한 컷" }]}>
    {upscale?.shot.imageUrl ? <>
      <UpscaleBox>
        <UpscaleControls key={upscale.key} sessionKey={upscale.key} shotId={upscale.shot.id} src={upscale.shot.imageUrl} title={upscale.shot.label}
          onRename={title => { if (!upscale.uploaded) renameShot(upscale.shot.id, title); }} />
      </UpscaleBox>
      {useReference && <Row><Hint>참고 이미지 영역 지정은 큰 화면에서 해 주세요.</Hint><LinkButton type="button" onClick={() => openPanelView("upscale")}><PanelsTopLeft />패널에서 열기</LinkButton></Row>}
      {result?.status === "done" && <>
        <ResultImage type="button" aria-label="개선 결과 크게 보기" onClick={() => openImage(result.src, `${upscale.shot.label} 개선 결과`)}>
          {/* eslint-disable-next-line @next/next/no-img-element -- object URL from the SR server */}
          <img src={result.src} alt={`${upscale.shot.label} 개선 결과`} />
        </ResultImage>
        <Row><Hint>{result.scale}배로 개선했습니다.</Hint><LinkButton type="button" onClick={() => downloadSuperResolutionImage(result.src, result.scale, upscale.shot.label)}><Download />다운로드</LinkButton></Row>
      </>}
    </> : <Hint>결과에서 컷을 한 장만 고르면 여기서 바로 해상도를 개선합니다. 생성 전이라면 올린 제품 이미지를 개선합니다.</Hint>}
  </NodeFrame>;
}
