"use client";

import { useEffect } from "react";
import { KeyRound, SlidersHorizontal } from "lucide-react";
import { PreferencesLayout, PreferencesSection } from "@/components/layout/preferences-layout";
import { useAppSettingsStore } from "@/stores/useAppSettingsStore";
import { ApiSettingsPanel } from "./api-settings-panel";
import { GenerationModePanel } from "./generation-mode-panel";

const sections = [{ id: "api-settings", label: "OpenAI API", icon: KeyRound }, { id: "generation-mode", label: "생성 모드", icon: SlidersHorizontal }];
export function SettingsWorkspace() {
  const loadStatus = useAppSettingsStore(state => state.loadStatus);
  useEffect(() => { void loadStatus(); }, [loadStatus]);
  return <PreferencesLayout title="설정" description="생성 API 연결과 스튜디오 실행 방식을 관리합니다." sections={sections}>
    <PreferencesSection id="api-settings" aria-labelledby="api-settings-title">
      <header><h2 id="api-settings-title">OpenAI API 설정</h2><p>생성 요청에 사용할 API 키와 연결 상태를 관리합니다.</p></header>
      <ApiSettingsPanel />
    </PreferencesSection>
    <PreferencesSection id="generation-mode" aria-labelledby="generation-mode-title">
      <header><h2 id="generation-mode-title">생성 모드</h2><p>실제 API 호출과 목업 실행 방식을 전환합니다.</p></header>
      <GenerationModePanel />
    </PreferencesSection>
  </PreferencesLayout>;
}
