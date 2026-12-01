"use client";

import { useEffect } from "react";
import { ChartNoAxesCombined, UserRound } from "lucide-react";
import { PreferencesLayout, PreferencesSection } from "@/components/layout/preferences-layout";
import { useAppSettingsStore } from "@/stores/useAppSettingsStore";
import { useTokenUsageStore } from "@/stores/useTokenUsageStore";
import { AccountProfilePanel } from "./account-profile-panel";
import { TokenUsagePanel } from "./token-usage-panel";
import { AccountHeader } from "./account-header";

const sections = [{ id: "account-profile", label: "계정 정보", icon: UserRound }, { id: "token-usage", label: "토큰 사용량", icon: ChartNoAxesCombined }];
export function AccountWorkspace() {
  const loadStatus = useAppSettingsStore(state => state.loadStatus);
  const hydrateUsage = useTokenUsageStore(state => state.hydrate);
  useEffect(() => { void loadStatus(); hydrateUsage(); }, [hydrateUsage, loadStatus]);
  return <PreferencesLayout title="계정" description="스튜디오 계정과 월별 API 사용량을 확인합니다." sections={sections}>
    <PreferencesSection id="account-profile" aria-labelledby="account-profile-title">
      <AccountHeader id="account-profile-title">계정 정보</AccountHeader>
      <AccountProfilePanel />
    </PreferencesSection>
    <PreferencesSection id="token-usage" aria-labelledby="token-usage-title">
      <AccountHeader id="token-usage-title">토큰 사용량</AccountHeader>
      <TokenUsagePanel />
    </PreferencesSection>
  </PreferencesLayout>;
}
