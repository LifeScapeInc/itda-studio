"use client";

import { memo, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import styled from "styled-components";
import { ChevronDown, ChevronRight } from "lucide-react";
import { PanelResizeHandle } from "@/components/layout/panel-resize-handle";
import { SETTINGS_PANEL_MAX_WIDTH, SETTINGS_PANEL_MIN_WIDTH } from "@/system/layout/workspace-layout";
import { useWorkspaceLayoutStore } from "@/stores/useWorkspaceLayoutStore";
import { useCreateStore } from "@/stores/useCreateStore";
import { PanelTabs, PanelTab, WorkbenchSectionHeader, handleTabKeys } from "@/components/ui/workbench";
import { BatchGenerationList } from "./batch-generation-list";
import { ExpertSettings } from "./expert-settings";
import { GenerationAction, RegenerationAction } from "./generation-action";
import { OverlayScroll } from "@/components/ui/overlay-scroll";
import { EditableTitle } from "@/components/ui/editable-title";
import { PromptPreview } from "./prompt-preview";
import { EvaluationScores } from "./evaluation-scores";
import { UpscaleControls } from "../upscale/upscale-controls";
import { upscaleSelection } from "@/stores/useUpscaleStore";

const Panel = styled.aside`position: relative; display: flex; min-width: 0; min-height: 0; flex-direction: column; border: 1px solid var(--color-border); border-radius: var(--radius-panel); background: var(--color-surface);`;
const Scroll = styled.div`display: flex; flex-direction: column; min-height: 0; flex: 1; padding: 16px 16px 16px; overflow: hidden;`;
const SettingsSection = styled.div`
  display: flex;
  flex: 1 1 0;
  min-height: 0;
  flex-direction: column;
  > section { display: flex; flex: 1; min-height: 0; flex-direction: column; }
`;
const ExpertBody = styled(OverlayScroll)`flex: 1; min-height: 0; overflow-y: auto;`;
const Preview = styled.div`display: flex; justify-content: space-between; align-items: center; gap: 8px; min-height: 28px; margin-bottom: 8px; flex-shrink: 0;`;
const Divider = styled.hr`flex-shrink: 0; margin: 0 -16px; border: 0; border-top: 1px solid var(--color-border);`;
const Empty = styled.div`display: grid; flex: 1; place-items: center; padding: 24px; color: var(--color-label-studio-comment); font-size: 14px; text-align: center;`;

const SettingsTitle = styled.div`flex: 1; min-width: 0; text-align: left; font-size: 14px; font-weight: 500; line-height: 1.4;`;

export const GenerationSettingsPanel = memo(function GenerationSettingsPanel() {
  const tab = useCreateStore(s => s.generationPanelTab);
  const setTab = useCreateStore(s => s.setGenerationPanelTab);
  const upscale = useCreateStore(useShallow(upscaleSelection));
  const [expertOpen, setExpertOpen] = useState(true);
  const width = useWorkspaceLayoutStore(s => s.settingsPanelWidth);
  const resize = useWorkspaceLayoutStore(s => s.resizeSettingsPanel);
  const history = useCreateStore(s => s.generationHistory);
  const activeHistoryId = useCreateStore(s => s.activeHistoryId);
  const draftTitle = useCreateStore(s => s.draftTitle);
  const renameDraft = useCreateStore(s => s.renameDraft);
  const renameHistory = useCreateStore(s => s.renameHistory);
  const renameShot = useCreateStore(s => s.renameShot);
  const activeHistory = history.find(item => item.id === activeHistoryId);
  return <Panel aria-label="생성 측면 패널">
    <PanelResizeHandle previewProperty="--settings-width" gap={8} edge="left" label="생성 설정 너비 조절" value={width} minimum={SETTINGS_PANEL_MIN_WIDTH} maximum={SETTINGS_PANEL_MAX_WIDTH} onResize={resize} />
    <PanelTabs role="tablist" aria-label="측면 패널" onKeyDown={handleTabKeys}>
      <PanelTab role="tab" id="generation-settings-tab" aria-controls="generation-settings-content" aria-selected={tab === "settings"} $active={tab === "settings"} onClick={() => setTab("settings")}>생성 설정</PanelTab>
      <PanelTab role="tab" id="evaluation-tab" aria-controls="evaluation-content" aria-selected={tab === "evaluation"} $active={tab === "evaluation"} onClick={() => setTab("evaluation")}>평가</PanelTab>
      <PanelTab role="tab" id="upscale-tab" aria-controls="upscale-content" aria-selected={tab === "upscale"} $active={tab === "upscale"} onClick={() => setTab("upscale")}>해상도 개선</PanelTab>
    </PanelTabs>
    {tab === "upscale" ? upscale ? <UpscaleControls key={upscale.key} sessionKey={upscale.key} shotId={upscale.shot.id} src={upscale.shot.imageUrl!} title={upscale.shot.label} onRename={title => { if (!upscale.uploaded) renameShot(upscale.shot.id, title); }} /> : <Empty role="tabpanel" id="upscale-content" aria-labelledby="upscale-tab">선택된 생성물이나 업로드한 제품 이미지가 없습니다</Empty> : tab === "settings" ? <><Scroll role="tabpanel" id="generation-settings-content" aria-labelledby="generation-settings-tab">
      <Preview><SettingsTitle><EditableTitle key={activeHistory?.id ?? "draft"} label="생성 제목" value={activeHistory?.title ?? draftTitle} onSave={title => activeHistory ? renameHistory(activeHistory.id, title) : renameDraft(title)} /></SettingsTitle><PromptPreview /></Preview>
      <SettingsSection><BatchGenerationList /></SettingsSection>
      <Divider />
      <SettingsSection><WorkbenchSectionHeader><button type="button" aria-expanded={expertOpen} onClick={() => setExpertOpen(value => !value)}>{expertOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}전문가 설정 (선택)</button></WorkbenchSectionHeader>
      {expertOpen && <ExpertBody><ExpertSettings /></ExpertBody>}</SettingsSection>
    </Scroll><GenerationAction /></> : <><EvaluationScores /><RegenerationAction /></>}
  </Panel>;
});
