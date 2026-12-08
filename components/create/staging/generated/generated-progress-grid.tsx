"use client";

import styled from "styled-components";
import type { GenerationShot } from "@/system/create/generation-shots";
import { GeneratedItem } from "./generated-item";
import type { LibraryGenerationShot } from "@/system/create/generation-library";
import { superResolutionComparison } from "@/system/create/super-resolution-shot";

const SrGrid = styled.div`
  display: grid;
  width: 100%;
  min-height: 100%;
  padding: var(--space-lg);
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: var(--space-lg);
`;
const Inputs = styled.div<{ $paired: boolean }>`
  display: grid;
  min-width: 0;
  grid-template-columns: ${({ $paired }) => $paired ? "repeat(2, minmax(0, 1fr))" : "minmax(0, 1fr)"};
  grid-auto-rows: minmax(160px, 1fr);
  gap: var(--space-sm);
`;
const Result = styled.div`min-width: 0; min-height: 320px; padding-left: var(--space-lg); border-left: 1px solid var(--color-border);`;

const Grid = styled.div`
  display: grid;
  width: 100%;
  min-height: 100%;
  margin: 0 auto;
  padding: var(--space-lg);
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 240px), 1fr));
  align-content: start;
  align-items: start;
  gap: var(--space-sm);
`;

export function GeneratedProgressGrid({
  shots,
  selectedShotIds,
  onSelect,
  onOpenImage,
  onRetry,
  retryDisabled = false,
}: {
  shots: GenerationShot[];
  selectedShotIds: string[];
  onSelect?: (shotId: string, modifiers?: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }) => void;
  onOpenImage?: (shot: GenerationShot) => void;
  onRetry?: (shotId: string) => void;
  retryDisabled?: boolean;
}) {
  const srShots = shots as LibraryGenerationShot[];
  const comparison = superResolutionComparison(srShots);
  if (comparison) {
    const { result } = comparison;
    const inputs = ["source", "source-mask", "reference", "reference-mask"].flatMap(role =>
      srShots.filter(shot => shot.metadata?.superResolution?.role === role),
    );
    return <SrGrid aria-label="해상도 개선 히스토리">
      <Inputs $paired={inputs.length > 1} role="group" aria-label="입력 이미지와 마스크">
        {inputs.map(shot => <GeneratedItem key={shot.id} shot={{ ...shot, selectable: false }} selected={false} fill />)}
      </Inputs>
      <Result role="group" aria-label="해상도 개선 결과">
        <GeneratedItem shot={result} selected={selectedShotIds.includes(result.id)} onSelect={onSelect} onOpenImage={onOpenImage} fill />
      </Result>
    </SrGrid>;
  }
  return (
    <Grid>
      {shots.map((shot) => (
        <GeneratedItem
          shot={shot}
          selected={selectedShotIds.includes(shot.id)}
          onSelect={onSelect}
          onOpenImage={onOpenImage}
          onRetry={onRetry}
          retryDisabled={retryDisabled}
          key={shot.id}
        />
      ))}
    </Grid>
  );
}
