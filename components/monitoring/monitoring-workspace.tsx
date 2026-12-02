"use client";

import { useEffect, useMemo, useState } from "react";
import styled from "styled-components";
import { GeneratedImageLightbox } from "@/components/create/staging/generated/generated-image-lightbox";
import { NavigationLeft } from "@/components/layout/navigation-left";
import { NavigationTop } from "@/components/layout/navigation-top";
import { LabelTitle } from "@/components/ui/label-title";
import { useCreateStore } from "@/stores/useCreateStore";
import { useProjectStore } from "@/stores/useProjectStore";
import {
  collectMonitoringItems,
  summarizeReview,
  type MonitoringItem,
  type ReviewDecision,
} from "@/system/monitoring/review";
import { HiddenScrollbar, StudioShell, WorkspaceContent } from "@/system/styles/layout";
import { ImageGrid, ProjectReviewTabs, type ProjectReviewGroup } from "./project-review-group";
import { ReviewImageCard } from "./review-image-card";
import { ReviewSummary } from "./review-summary";

const UNASSIGNED_KEY = "__unassigned__";

const Scroll = styled(HiddenScrollbar)`
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  gap: var(--space-xl);
  margin-top: 24px;
  overflow: auto;
  padding-block: var(--space-3xs) 96px;
`;
/** The review and project areas are each grouped in their own panel box. */
const SectionBox = styled.section`
  display: flex;
  flex-direction: column;
  gap: var(--space-md);
  padding: var(--space-lg);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-panel);
  background: var(--color-surface);
`;
const SectionHeading = styled.h2`
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin: 0;
  color: var(--color-label-studio-black);
  small { color: var(--color-label-studio-comment); font-size: 13px; font-weight: 400; font-variant-numeric: tabular-nums; }
`;
const Hint = styled.p`
  margin: 0;
  color: var(--color-label-studio-comment);
`;
const Status = styled.p`
  margin: 0;
  color: var(--color-label-studio-comment);
  padding: 32px 0;
`;

export function MonitoringWorkspace() {
  const projects = useProjectStore(state => state.projects);
  const hydrateProjects = useProjectStore(state => state.hydrate);
  const projectsHydrated = useProjectStore(state => state.hydrated);
  const generationHistory = useCreateStore(state => state.generationHistory);
  const libraryHydrated = useCreateStore(state => state.libraryHydrated);
  const hydrateLibrary = useCreateStore(state => state.hydrateLibrary);
  const setReviewDecision = useCreateStore(state => state.setReviewDecision);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeProjectKey, setActiveProjectKey] = useState<string | null>(null);
  const [viewing, setViewing] = useState<MonitoringItem | null>(null);

  useEffect(() => {
    void hydrateProjects().catch(() => undefined);
  }, [hydrateProjects]);
  useEffect(() => {
    void hydrateLibrary().catch(() => undefined);
  }, [hydrateLibrary]);

  const items = useMemo(() => collectMonitoringItems(generationHistory), [generationHistory]);
  const summary = useMemo(() => summarizeReview(items), [items]);
  const projectNames = useMemo(
    () => new Map(projects.map(project => [project.id, project.projectName])),
    [projects],
  );
  const reviewItems = items.filter(item => item.label === "review");
  // Images without a project first, then known projects in their listed order.
  const groups = useMemo<ProjectReviewGroup[]>(() => {
    const byProject = new Map<string, MonitoringItem[]>();
    for (const item of items) {
      const key = item.projectId ?? UNASSIGNED_KEY;
      byProject.set(key, [...(byProject.get(key) ?? []), item]);
    }
    const ordered = projects
      .filter(project => byProject.has(project.id))
      .map(project => ({ key: project.id, name: project.projectName, items: byProject.get(project.id)! }));
    const unassigned = byProject.get(UNASSIGNED_KEY);
    return unassigned ? [{ key: UNASSIGNED_KEY, name: "프로젝트 미지정", items: unassigned }, ...ordered] : ordered;
  }, [items, projects]);

  const select = (item: MonitoringItem) => {
    setSelectedId(current => current === item.shot.id ? null : item.shot.id);
  };
  const decide = (item: MonitoringItem, decision: ReviewDecision | null) => {
    setReviewDecision(item.shot.id, decision);
    setSelectedId(null);
  };
  const loading = !libraryHydrated || !projectsHydrated;

  return (
    <StudioShell>
      <NavigationTop />
      <NavigationLeft />
      <WorkspaceContent>
        <LabelTitle
          title="관제"
          description="생성 이미지의 평가 결과를 확인하고, 검토가 필요한 이미지를 판정합니다."
        />
        <Scroll>
          <ReviewSummary summary={summary} />
          <SectionBox aria-labelledby="review-heading">
            <SectionHeading id="review-heading" className="type-small-body">
              검토대기
              <small>{reviewItems.length}장</small>
            </SectionHeading>
            {loading && !items.length ? (
              <Status role="status" className="type-xsmall-thin">이미지를 불러오는 중…</Status>
            ) : reviewItems.length ? (
              <ImageGrid>
                {reviewItems.map(item => (
                  <ReviewImageCard
                    key={item.shot.id}
                    item={item}
                    projectName={item.projectId ? projectNames.get(item.projectId) ?? "프로젝트" : "프로젝트 미지정"}
                    selected={selectedId === item.shot.id}
                    onSelect={() => select(item)}
                    onOpen={() => setViewing(item)}
                    onDecide={decision => decide(item, decision)}
                  />
                ))}
              </ImageGrid>
            ) : (
              <Status className="type-xsmall-thin">검토가 필요한 이미지가 없습니다.</Status>
            )}
          </SectionBox>
          <SectionBox aria-labelledby="projects-heading">
            <SectionHeading id="projects-heading" className="type-small-body">
              프로젝트
              <small>{groups.length}개</small>
            </SectionHeading>
            {!loading && !groups.length ? (
              <Status className="type-xsmall-thin">생성된 이미지가 있는 프로젝트가 없습니다.</Status>
            ) : null}
            {groups.length ? (
              <ProjectReviewTabs
                groups={groups}
                activeKey={activeProjectKey ?? groups[0].key}
                selectedId={selectedId}
                onActivate={setActiveProjectKey}
                onSelect={select}
                onOpen={setViewing}
                onDecide={decide}
              />
            ) : null}
          </SectionBox>
        </Scroll>
      </WorkspaceContent>
      {viewing?.shot.imageUrl ? (
        <GeneratedImageLightbox
          imageUrl={viewing.shot.imageUrl}
          alt={`${viewing.shot.label} 생성 결과`}
          onClose={() => setViewing(null)}
        />
      ) : null}
    </StudioShell>
  );
}
