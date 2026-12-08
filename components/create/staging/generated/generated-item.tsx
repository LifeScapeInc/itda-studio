"use client";

import { Bookmark, CircleAlert, LoaderCircle, Sparkles } from "lucide-react";
import styled, { keyframes } from "styled-components";
import { LoadingImage } from "@/components/ui/loading-image";
import type { GenerationShot } from "@/system/create/generation-shots";
import { getRatioLabel } from "@/system/create/generation-shots";
import { getOverallScore } from "@/system/create/overall-score";
import { getGenerationBrand } from "@/system/create/generation-brand";
import { useCreateStore } from "@/stores/useCreateStore";

const shimmer = keyframes`
  0% { transform: translateX(-120%); }
  100% { transform: translateX(220%); }
`;

const Card = styled.button<{ $fill?: boolean }>`
  display: flex;
  width: 100%;
  min-width: 0;
  flex-direction: column;
  gap: var(--space-2xs);
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  cursor: pointer;
  text-align: left;
  ${({ $fill }) => $fill && "height: 100%; min-height: 0;"}

  &:disabled {
    cursor: default;
  }


`;

const Preview = styled.div<{
  $ratio: string;
  $status: GenerationShot["status"];
  $selected: boolean;
  $fill?: boolean;
}>`
  position: relative;
  display: grid;
  width: 100%;
  aspect-ratio: ${({ $ratio }) => $ratio};
  ${({ $fill }) => $fill && "flex: 1; min-height: 0; aspect-ratio: auto;"}
  place-items: center;
  border: 1px ${({ $status }) => (
    $status === "done" ? "solid" : "dashed"
  )} ${({ $status }) => (
    $status === "generating"
      ? "var(--color-main-primary)"
      : "var(--color-border)"
  )};
  border-radius: 8px;
  background: ${({ $status }) => (
    $status === "done"
      ? "linear-gradient(135deg, var(--color-main-neutral), var(--color-main-tertiary))"
      : "var(--color-main-neutral-light)"
  )};
  color: var(--color-main-secondary);
  outline: ${({ $selected }) => $selected
    ? "2px solid var(--color-main-primary)"
    : "none"};
  overflow: hidden;
  ${({ $fill }) => $fill && "background: transparent; border: 0;"}

  &::after {
    position: absolute;
    inset: 0 auto 0 0;
    display: ${({ $status }) => $status === "generating" ? "block" : "none"};
    width: 42%;
    background: linear-gradient(
      90deg,
      transparent,
      rgb(255 255 255 / 68%),
      transparent
    );
    content: "";
    animation: ${shimmer} 1.25s ease-in-out infinite;
  }
`;

const ScoreBadge = styled.span`
  position: absolute;
  z-index: 3;
  right: 8px;
  bottom: 8px;
  display: grid;
  width: 44px;
  height: 24px;
  place-items: center;
  border-radius: 4px;
  background: rgb(0 0 0 / 72%);
  color: #fff;
  font-size: 11px;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
`;

const BookmarkBadge = styled.span`
  position: absolute;
  z-index: 3;
  top: var(--space-2xs);
  right: var(--space-2xs);
  display: grid;
  width: 28px;
  height: 28px;
  place-items: center;
  border-radius: 8px;
  background: var(--color-surface);
  color: var(--color-main-primary);
  box-shadow: 0 3px 12px rgb(32 29 23 / 16%);
`;

const Status = styled.div`
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-2xs);
  color: var(--color-label-studio-comment);
  font-size: 12px;
`;

const Meta = styled.div`
  display: flex;
  min-width: 0;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-2xs);

  strong {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  & > span {
    flex: 0 0 auto;
    color: var(--color-label-studio-comment);
    font-size: 11px;
  }
`;

const ShotCopy = styled.div`
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: var(--space-3xs);

  span {
    color: var(--color-label-studio-comment);
    font-size: 10px;
  }
`;

function getAspectRatio(ratio: GenerationShot["ratio"]): string {
  const ratios: Record<GenerationShot["ratio"], string> = {
    "1:1": "1 / 1",
    "3:4": "3 / 4",
    "4:5": "4 / 5",
    "9:16": "9 / 16",
    "16:9": "16 / 9",
    "3:2": "3 / 2",
    original: "4 / 3",
  };

  return ratios[ratio];
}

function ShotStatus({
  status,
  error,
}: {
  status: GenerationShot["status"];
  error?: string;
}) {
  if (status === "generating") {
    return (
      <Status>
        <LoaderCircle size={24} className="animate-spin" />
        생성 중…
      </Status>
    );
  }

  if (status === "done") return null;

  if (status === "error") {
    return (
      <Status title={error}>
        <CircleAlert size={24} />
        생성 실패 · 클릭하여 다시 생성
      </Status>
    );
  }

  return (
    <Status>
      <Sparkles size={20} />
      대기 중
    </Status>
  );
}

export function GeneratedItem({
  shot,
  selected,
  onSelect,
  onOpenImage,
  onRetry,
  retryDisabled = false,
  fill = false,
}: {
  shot: GenerationShot;
  selected: boolean;
  onSelect?: (shotId: string, modifiers?: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }) => void;
  onOpenImage?: (shot: GenerationShot) => void;
  onRetry?: (shotId: string) => void;
  retryDisabled?: boolean;
  fill?: boolean;
}) {
  const hasBrand = useCreateStore(state => Boolean(getGenerationBrand(
    state.generationHistory.find(history => history.id === state.activeHistoryId)?.shots.find(item => item.id === shot.id)?.metadata,
  )));
  const score = getOverallScore(shot, hasBrand);
  const evaluating = useCreateStore(state => state.reevaluatingIds.includes(shot.id) || state.pendingEvaluationIds.includes(shot.id));
  const scoreLabel = score === undefined ? "-" : score.toFixed(1);
  // SR inputs and masks are kept for the record: visible, but not selectable and not scored.
  const recordOnly = shot.selectable === false;
  return (
    <Card
      $fill={fill}
      data-shot-id={shot.id}
      type="button"
      disabled={recordOnly || (shot.status !== "done" && !(shot.status === "error" && onRetry && !retryDisabled))}
      aria-pressed={selected}
      aria-label={`${shot.label}${recordOnly ? "" : shot.status === "error" ? " 다시 생성" : shot.status === "done" ? " 선택" : ""}`}
      onClick={event => shot.status === "error" ? onRetry?.(shot.id) : onSelect?.(shot.id, { shiftKey: event.shiftKey, ctrlKey: event.ctrlKey, metaKey: event.metaKey })}
      onDoubleClick={() => {
        if (shot.status === "done" && shot.imageUrl) onOpenImage?.(shot);
      }}
    >
      <Preview
        $fill={fill}
        $ratio={getAspectRatio(shot.ratio)}
        $selected={selected}
        $status={shot.status}
      >
        {shot.status === "done" && shot.imageUrl ? (
          <LoadingImage
            src={shot.imageUrl}
            alt={`${shot.label} 생성 결과`}
            fill
            unoptimized
            sizes="(max-width: 900px) 50vw, 240px"
            style={{ objectFit: "contain" }}
          />
        ) : (
          <ShotStatus status={shot.status} error={shot.error} />
        )}
        {"bookmarked" in shot && shot.bookmarked ? (
          <BookmarkBadge title="북마크됨">
            <Bookmark size={15} fill="currentColor" />
          </BookmarkBadge>
        ) : null}
        {shot.status === "done" && shot.imageUrl && !recordOnly ? (
          <ScoreBadge aria-label={evaluating ? "평가 중" : score === undefined ? "종합 점수 미측정" : `종합 점수 ${scoreLabel}점`} aria-busy={evaluating}>
            {evaluating ? <LoaderCircle size={13} className="animate-spin" /> : scoreLabel}
          </ScoreBadge>
        ) : null}
      </Preview>
      <Meta>
        <ShotCopy>
          <strong className="type-xsmall-thin">{shot.label}</strong>
          <span>{shot.resolution}</span>
        </ShotCopy>
        <span>{getRatioLabel(shot.ratio)}</span>
      </Meta>
    </Card>
  );
}
