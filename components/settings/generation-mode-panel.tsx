"use client";

import { FlaskConical } from "lucide-react";
import styled from "styled-components";
import { useAppSettingsStore } from "@/stores/useAppSettingsStore";

const Content = styled.div`
  display: flex;
  width: 100%;
  flex-direction: column;
`;

const Section = styled.section`
  display: flex;
  flex-direction: column;
  gap: var(--space-sm);
`;

const SectionHeading = styled.div`
  display: flex;
  flex-direction: column;
  gap: var(--space-3xs);

  p {
    color: var(--color-label-studio-comment);
    line-height: 1.5;
  }
`;

const ModeOption = styled.label<{ $active: boolean }>`
  display: flex;
  align-items: flex-start;
  justify-content: flex-start;
  gap: var(--space-md);
  padding: var(--space-sm);
  border: 1px solid var(--color-border);
  border-radius: 4px;
  background: ${({ $active }) => $active ? "var(--color-main-neutral-light)" : "var(--color-surface)"};
  cursor: pointer;
`;

const ModeCopy = styled.span`
  display: flex;
  min-width: 0;
  align-items: flex-start;
  gap: var(--space-xs);

  svg {
    flex: 0 0 auto;
    color: var(--color-main-primary);
  }

  span {
    display: flex;
    flex-direction: column;
    gap: var(--space-3xs);
  }

  small {
    color: var(--color-label-studio-comment);
    line-height: 1.5;
  }
`;

const Checkbox = styled.input`
  position: relative;
  appearance: none;
  width: 32px;
  height: 18px;
  flex: 0 0 auto;
  margin: 0;
  border: 0;
  border-radius: 9px;
  background: var(--color-label-disabled);
  cursor: pointer;
  &::after { content: ""; position: absolute; width: 12px; height: 12px; left: 3px; top: 3px; border-radius: 50%; background: var(--color-surface); transition: transform 160ms ease; }
  &:checked { background: var(--color-main-primary); }
  &:checked::after { transform: translateX(14px); }
  @media (prefers-reduced-motion: reduce) { &::after { transition: none; } }
`;

const Note = styled.p`
  color: var(--color-label-studio-comment);
  line-height: 1.55;
`;

export function GenerationModePanel() {
  const status = useAppSettingsStore((state) => state.status);
  const mockMode = useAppSettingsStore((state) => state.mockMode);
  const setMockMode = useAppSettingsStore((state) => state.setMockMode);

  return (
    <Content>
      <Section>
        <SectionHeading>
          <h3 className="type-xsmall-body">생성 실행 방식</h3>
          <p className="type-xsmall-thin">
            외부 API를 사용하지 않고 화면 흐름과 목업 결과를 확인할 수 있습니다.
          </p>
        </SectionHeading>
        <ModeOption $active={mockMode}>
          <Checkbox
            type="checkbox"
            role="switch"
            checked={mockMode}
            onChange={(event) => setMockMode(event.target.checked)}
          />
          <ModeCopy>
            <FlaskConical size={18} />
            <span>
              <strong className="type-xsmall-body">목업 모드</strong>
              <small className="type-xsmall-thin">
                활성화하면 API 키가 연결되어 있어도 실제 생성 요청 없이 목업 결과를 사용합니다.
              </small>
            </span>
          </ModeCopy>
        </ModeOption>
        {!status?.hasOpenAiApiKey ? (
          <Note className="type-xsmall-thin">
            API 키가 연결되지 않은 상태에서는 이 설정과 관계없이 자동으로 목업 모드가 적용됩니다.
          </Note>
        ) : null}
      </Section>
    </Content>
  );
}
