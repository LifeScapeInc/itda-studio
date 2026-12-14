"use client";

import styled from "styled-components";
import { ChevronLeft, ChevronRight, CircleHelp } from "lucide-react";
import { getGenerationBrand } from "@/system/create/generation-brand";
import { getOverallScore } from "@/system/create/overall-score";
import { useCreateStore } from "@/stores/useCreateStore";
import { TooltipIconAction } from "@/components/ui/tooltip-icon-action";
import { OverlayScroll } from "@/components/ui/overlay-scroll";
import { EditableTitle } from "@/components/ui/editable-title";

const Empty = styled.div`display: grid; flex: 1; place-items: center; padding: 24px; color: var(--color-label-studio-comment); font-size: 14px; text-align: center;`;
const Evaluation = styled(OverlayScroll)`
  display: flex; flex: 1; min-height: 0; overflow-y: auto; flex-direction: column; gap: 8px; padding: 16px 16px 16px;
  > section + section { margin-top: 16px; }
  h3 { margin: 0 0 12px; font-size: 14px; font-weight: 500; }
  .score { font-size: 40px; line-height: 48px; font-weight: 500; font-variant-numeric: tabular-nums; }
  .out-of { margin-left: 8px; font-size: 13px; color: var(--color-label-studio-comment); }
  .score-row { display: flex; align-items: center; justify-content: space-between; }
  .score-row h3 { margin: 0; }
  .gauge { height: 8px; margin-top: 12px; border-radius: 4px; background: var(--color-main-neutral); }
  .gauge-fill { height: 100%; border-radius: 4px; background: var(--color-primary, #608b70); }
  .range { display: flex; justify-content: space-between; margin-top: 6px; font-size: 11px; color: var(--color-label-studio-comment); }
  p { color: var(--color-label-studio-comment); font-size: 11px; }
`;
const EvaluationTitle = styled.div`display: flex; align-items: center; gap: 4px; h3 { margin: 0; }`;
const ImageHeading = styled.div`min-height: 28px; flex-shrink: 0; display: flex; align-items: center; justify-content: space-between; gap: 8px; h3 { flex: 1; min-width: 0; margin: 0; line-height: 1.4; text-align: center; overflow-wrap: anywhere; }`;
const EVALUATION_ITEMS = [
  { label: "객체 무결성", description: "생성된 이미지 속 제품이 원본 제품의 형태, 부품, 색상과 디테일을 얼마나 잘 유지하고 있는지 보여줍니다." },
  { label: "기술적 품질", description: "제품이 선명하게 보이는지, 색이 지나치게 진하거나 밝고 어두운 부분이 과해 제품의 디테일이 사라지지 않았는지 보여줍니다." },
  { label: "브랜드 적합성", description: "이미지의 공간, 색감, 조명과 소품이 선택한 브랜드 참고 이미지의 분위기 및 제품 스타일과 얼마나 잘 어울리는지 보여줍니다." },
];

/** The selected shot's overall and per-metric scores (Fidelity / TQ / BrandFit). Used by the side panel and the node view. */
export function EvaluationScores() {
  const selectedId = useCreateStore(s => s.selectedShotId);
  const selected = useCreateStore(s => s.generationShots.find(shot => shot.id === selectedId && shot.status === "done" && shot.imageUrl));
  const selectedIds = useCreateStore(s => s.selectedShotIds);
  const shots = useCreateStore(s => s.generationShots);
  const navigateSelection = useCreateStore(s => s.navigateSelection);
  const history = useCreateStore(s => s.generationHistory);
  const activeHistoryId = useCreateStore(s => s.activeHistoryId);
  const renameShot = useCreateStore(s => s.renameShot);
  const selectedShots = shots.filter(shot => selectedIds.includes(shot.id) && shot.status === "done" && shot.imageUrl);
  const currentIndex = selectedShots.findIndex(shot => shot.id === selectedId);
  const activeHistory = history.find(item => item.id === activeHistoryId);
  const fidelity = selected?.fidelity;
  const selectedMetadata = activeHistory?.shots.find(shot => shot.id === selected?.id)?.metadata;
  const selectedBrand = getGenerationBrand(selectedMetadata);
  const brandFit = selectedBrand ? selected?.brandFit : undefined;
  const technicalQuality = selected?.technicalQuality;
  const evaluationUnavailable = fidelity?.status === "unavailable" || brandFit?.status === "unavailable" || technicalQuality?.status === "unavailable";
  const technicalQualityScore = technicalQuality?.status === "scored" ? technicalQuality.score : undefined;
  const fidelityScore = fidelity?.status === "scored" ? fidelity.score : undefined;
  const brandFitScore = brandFit?.status === "scored" ? brandFit.score : undefined;
  const overallScore = selected ? getOverallScore(selected, Boolean(selectedBrand)) : undefined;
  const scoreLabel = overallScore === undefined ? "—" : overallScore.toFixed(1);
  const evaluationMessage = fidelity?.status === "not_applicable"
      ? fidelity.reason
      : overallScore !== undefined
        ? ""
        : "평가 점수가 없습니다.";
  if (evaluationUnavailable) return <Empty role="tabpanel" id="evaluation-content" aria-labelledby="evaluation-tab">서버가 정상적으로 연결되어 있지 않습니다</Empty>;
  if (!selected) return <Empty role="tabpanel" id="evaluation-content" aria-labelledby="evaluation-tab">선택된 생성물이 없습니다</Empty>;
  return <Evaluation role="tabpanel" id="evaluation-content" aria-labelledby="evaluation-tab">
    <ImageHeading><TooltipIconAction caption="이전 이미지" disabled={currentIndex <= 0} onClick={() => navigateSelection(-1)}><ChevronLeft /></TooltipIconAction><h3><EditableTitle key={selected.id} label="이미지 제목" value={selected.label} onSave={title => renameShot(selected.id, title)} /></h3><TooltipIconAction caption="다음 이미지" disabled={currentIndex < 0 || currentIndex >= selectedShots.length - 1} onClick={() => navigateSelection(1)}><ChevronRight /></TooltipIconAction></ImageHeading>
    <section><EvaluationTitle><h3>종합 점수</h3><TooltipIconAction type="button" multiline aria-label="종합 점수 설명" caption="객체 무결성, 기술적 품질, 브랜드 적합성 점수를 각각 같은 비중으로 더한 평균입니다. 브랜드 평가 미적용 시 나머지 두 지표의 평균을 표시합니다."><CircleHelp /></TooltipIconAction></EvaluationTitle><span className="score">{scoreLabel}</span><span className="out-of">/ 100</span><p>{evaluationMessage}</p></section>
    {EVALUATION_ITEMS.map(({ label, description }) => {
      const score = label === "객체 무결성" ? fidelityScore : label === "브랜드 적합성" ? brandFitScore : technicalQualityScore;
      return <section key={label}><div className="score-row"><EvaluationTitle><h3>{label}</h3><TooltipIconAction type="button" multiline aria-label={`${label} 설명`} caption={description}><CircleHelp /></TooltipIconAction></EvaluationTitle><span>{score === undefined ? "—" : score.toFixed(1)} <span className="out-of">/ 100</span></span></div><div className="gauge" aria-label={score === undefined ? `${label} 점수 없음` : `${label} ${score.toFixed(1)}점`}>{score !== undefined && <div className="gauge-fill" style={{ width: `${score}%`, background: score < 33 ? "#d9534f" : score < 67 ? "#e69536" : undefined }} />}</div><div className="range"><span>0</span><span>100</span></div></section>;
    })}
  </Evaluation>;
}
