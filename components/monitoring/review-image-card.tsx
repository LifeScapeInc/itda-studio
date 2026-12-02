"use client";

import { Check, CircleCheck, CircleX, Clock3, CircleDashed, RotateCcw, type LucideIcon } from "lucide-react";
import styled from "styled-components";
import { LoadingImage } from "@/components/ui/loading-image";
import {
  REVIEW_LABEL_TEXT,
  type MonitoringItem,
  type ReviewDecision,
  type ReviewLabel,
} from "@/system/monitoring/review";

const BADGE: Record<ReviewLabel, { icon: LucideIcon; color: string }> = {
  accepted: { icon: CircleCheck, color: "var(--color-status-good)" },
  review: { icon: Clock3, color: "var(--color-status-warning)" },
  rejected: { icon: CircleX, color: "var(--color-status-critical)" },
  unscored: { icon: CircleDashed, color: "var(--color-label-studio-comment)" },
};

const Card = styled.article<{ $selected: boolean }>`
  display: flex;
  min-width: 0;
  flex-direction: column;
  border: 0;
  border-radius: 4px;
  background: ${({ $selected }) => $selected ? "var(--color-main-neutral)" : "transparent"};
  transition: background-color 120ms ease;
  @media (prefers-reduced-motion: reduce) { transition: none; }
`;
/** Selection shows as a ring and a check mark, not by the card tint alone. */
const ImageButton = styled.button<{ $selected: boolean }>`
  position: relative;
  display: block;
  width: 100%;
  aspect-ratio: 1;
  padding: 0;
  border: 0;
  border-radius: 4px;
  overflow: hidden;
  background: var(--color-main-neutral);
  cursor: pointer;
  &::after {
    position: absolute;
    inset: 0;
    border-radius: 4px;
    box-shadow: inset 0 0 0 ${({ $selected }) => $selected ? "2px var(--color-main-primary)" : "1px var(--color-border)"};
    content: "";
    pointer-events: none;
  }
  &:hover::after {
    box-shadow: inset 0 0 0 2px ${({ $selected }) => $selected ? "var(--color-main-primary)" : "var(--color-main-secondary)"};
  }
  &:focus-visible { outline: 2px solid var(--color-main-primary); outline-offset: 2px; }
`;
const SelectedMark = styled.span`
  position: absolute;
  z-index: 1;
  top: 6px;
  right: 6px;
  display: grid;
  width: 20px;
  height: 20px;
  place-items: center;
  border-radius: 4px;
  background: var(--color-main-primary);
  color: var(--color-surface);
  svg { width: 14px; height: 14px; }
`;
const Meta = styled.div`
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 4px;
  padding: 8px 2px;
`;
const Row = styled.div`
  display: flex;
  min-width: 0;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
`;
const Title = styled.span`
  min-width: 0;
  overflow: hidden;
  color: var(--color-label-studio-black);
  text-overflow: ellipsis;
  white-space: nowrap;
`;
const Sub = styled.span`
  min-width: 0;
  overflow: hidden;
  color: var(--color-label-studio-comment);
  text-overflow: ellipsis;
  white-space: nowrap;
`;
const Score = styled.span`
  flex: 0 0 auto;
  color: var(--color-label-studio-black);
  font-variant-numeric: tabular-nums;
`;
const Badge = styled.span`
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 4px;
  color: var(--color-label-studio-black);
  svg { width: 14px; height: 14px; }
`;
const Actions = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 0 2px 8px;
`;
const Action = styled.button<{ $tone: "good" | "critical" | "neutral" }>`
  display: inline-flex;
  min-width: 0;
  height: 28px;
  flex: 1 1 0;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 0 6px;
  border: 1px solid var(--color-border);
  border-radius: 4px;
  background: var(--color-surface);
  color: var(--color-label-studio-black);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  svg { width: 14px; height: 14px; color: ${({ $tone }) => $tone === "good" ? "var(--color-status-good)" : $tone === "critical" ? "var(--color-status-critical)" : "currentColor"}; }
  transition: background-color 120ms ease;
  &:hover { background: var(--color-main-neutral-light); }
  &:focus-visible { outline: 2px solid var(--color-main-primary); outline-offset: 1px; }
  @media (prefers-reduced-motion: reduce) { transition: none; }
`;

export function ReviewImageCard({
  item,
  projectName,
  selected,
  onSelect,
  onOpen,
  onDecide,
}: {
  item: MonitoringItem;
  projectName?: string;
  selected: boolean;
  onSelect: () => void;
  onOpen: () => void;
  onDecide: (decision: ReviewDecision | null) => void;
}) {
  const { icon: Icon, color } = BADGE[item.label];
  const scoreText = item.score === undefined ? "—" : item.score.toFixed(1);
  const labelText = `${REVIEW_LABEL_TEXT[item.label]}${item.manual ? " · 직접 판정" : ""}, 종합 점수 ${scoreText}`;
  // Only scored images can be labeled; the score band stays visible after a manual decision.
  const decidable = item.autoLabel !== "unscored";

  return (
    <Card $selected={selected}>
      <ImageButton
        $selected={selected}
        type="button"
        aria-pressed={selected}
        aria-label={`${item.shot.label} 선택, 더블클릭하여 크게 보기`}
        onClick={onSelect}
        onDoubleClick={onOpen}
        onKeyDown={event => {
          if (event.key === "Enter" && event.shiftKey) {
            event.preventDefault();
            onOpen();
          }
        }}
      >
        <LoadingImage
          src={item.shot.imageUrl!}
          alt={`${item.shot.label} 생성 결과`}
          fill
          unoptimized
          sizes="160px"
          style={{ objectFit: "contain" }}
        />
        {selected ? (
          <SelectedMark aria-hidden="true"><Check /></SelectedMark>
        ) : null}
      </ImageButton>
      <Meta>
        <Row>
          <Title className="type-xsmall-body" title={item.shot.label}>{item.shot.label}</Title>
          {/* Icon-only status; the label stays available as the accessible name and tooltip. */}
          <Badge role="img" aria-label={labelText} title={labelText}>
            <Score className="type-xsmall-body" aria-hidden="true">{scoreText}</Score>
            <Icon aria-hidden="true" style={{ color }} />
          </Badge>
        </Row>
        {projectName ? (
          <Sub className="type-xsmall-thin">{projectName}</Sub>
        ) : null}
      </Meta>
      {selected && decidable ? (
        <Actions role="group" aria-label={`${item.shot.label} 판정`}>
          {item.label !== "accepted" ? (
            <Action type="button" $tone="good" onClick={() => onDecide("accepted")}>
              <CircleCheck aria-hidden="true" />적합
            </Action>
          ) : null}
          {item.label !== "rejected" ? (
            <Action type="button" $tone="critical" onClick={() => onDecide("rejected")}>
              <CircleX aria-hidden="true" />부적합
            </Action>
          ) : null}
          {item.manual ? (
            <Action type="button" $tone="neutral" onClick={() => onDecide(null)}>
              <RotateCcw aria-hidden="true" />자동 판정
            </Action>
          ) : null}
        </Actions>
      ) : null}
    </Card>
  );
}
