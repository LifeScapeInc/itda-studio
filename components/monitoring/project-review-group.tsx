"use client";

import { CircleCheck, CircleDashed, CircleX, Clock3, type LucideIcon } from "lucide-react";
import { useId, useRef, type KeyboardEvent } from "react";
import styled from "styled-components";
import {
  REVIEW_LABEL_TEXT,
  summarizeReview,
  type MonitoringItem,
  type ReviewDecision,
  type ReviewLabel,
} from "@/system/monitoring/review";
import { ReviewImageCard } from "./review-image-card";

/** Groups shown for the selected project; review items live in the top section. */
const PANEL_GROUPS: ReviewLabel[] = ["accepted", "rejected", "unscored"];
const GROUP_META: Partial<Record<ReviewLabel, { icon: LucideIcon; color: string; empty: string }>> = {
  accepted: {
    icon: CircleCheck,
    color: "var(--color-status-good)",
    empty: "자동 채택되었거나 적합으로 판정한 이미지가 여기에 모입니다.",
  },
  rejected: {
    icon: CircleX,
    color: "var(--color-status-critical)",
    empty: "자동 반려되었거나 부적합으로 판정한 이미지가 여기에 모입니다.",
  },
  unscored: {
    icon: CircleDashed,
    color: "var(--color-label-studio-comment)",
    empty: "",
  },
};

export type ProjectReviewGroup = {
  key: string;
  name: string;
  items: MonitoringItem[];
};

/** Tabs and the album panel share one edge, like folder tabs attached to their sheet. */
const Layout = styled.div`
  display: grid;
  grid-template-columns: 220px minmax(0, 1fr);
  align-items: stretch;
`;
/** Stays in view while the selected project's images scroll. */
const TabList = styled.div`
  position: sticky;
  z-index: 1;
  top: 0;
  display: flex;
  align-self: start;
  flex-direction: column;
  gap: 4px;
`;
/**
 * The active tab merges into the panel: it covers the panel's left border with the
 * panel color, so it reads as one shape with the album and does not rely on color alone.
 */
const Tab = styled.button<{ $active: boolean }>`
  position: relative;
  display: flex;
  min-width: 0;
  min-height: 52px;
  flex-direction: column;
  justify-content: center;
  gap: 4px;
  margin-right: -1px;
  padding: 8px 12px;
  border: 1px solid ${({ $active }) => $active ? "var(--color-border)" : "transparent"};
  border-right-color: ${({ $active }) => $active ? "var(--color-surface)" : "transparent"};
  border-radius: 4px 0 0 4px;
  background: ${({ $active }) => $active ? "var(--color-surface)" : "transparent"};
  color: var(--color-label-studio-black);
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background-color 120ms ease, border-color 120ms ease;
  &:hover { background: ${({ $active }) => $active ? "var(--color-surface)" : "var(--color-main-neutral-light)"}; }
  &:focus-visible { outline: 2px solid var(--color-main-primary); outline-offset: -2px; }
  @media (prefers-reduced-motion: reduce) { transition: none; }
`;
const TabTop = styled.span`
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 8px;
`;
const TabName = styled.span<{ $active: boolean }>`
  min-width: 0;
  flex: 1;
  overflow: hidden;
  font-weight: ${({ $active }) => $active ? 500 : 400};
  text-overflow: ellipsis;
  white-space: nowrap;
`;
const TabTotal = styled.span`
  flex: 0 0 auto;
  color: var(--color-label-studio-comment);
  font-variant-numeric: tabular-nums;
`;
/** Icon-only per-label counts; each count keeps its label as the accessible name. */
const TAB_COUNTS: Array<{ label: "accepted" | "review" | "rejected"; icon: LucideIcon; color: string }> = [
  { label: "accepted", icon: CircleCheck, color: "var(--color-status-good)" },
  { label: "review", icon: Clock3, color: "var(--color-status-warning)" },
  { label: "rejected", icon: CircleX, color: "var(--color-status-critical)" },
];
const TabCounts = styled.span`
  display: flex;
  gap: 12px;
  color: var(--color-label-studio-comment);
  font-variant-numeric: tabular-nums;
`;
const TabCount = styled.span`
  display: inline-flex;
  align-items: center;
  gap: 3px;
  svg { width: 13px; height: 13px; flex: 0 0 13px; }
`;
/** Shares the active tab's color and border; the tab overlaps its left edge. */
const Panel = styled.div`
  display: flex;
  min-width: 0;
  min-height: 100%;
  flex-direction: column;
  gap: var(--space-xl);
  padding: var(--space-lg);
  border: 1px solid var(--color-border);
  /* Square top-left corner: the tab rail starts flush with the panel's top edge. */
  border-radius: 0 var(--radius-panel) var(--radius-panel) var(--radius-panel);
  background: var(--color-surface);
`;
/** Repeats the selected project's name so the panel keeps its context after a tab change. */
const PanelHeader = styled.div`
  display: flex;
  min-width: 0;
  align-items: baseline;
  gap: var(--space-2xs);
  h3 {
    min-width: 0;
    margin: 0;
    overflow: hidden;
    color: var(--color-label-studio-black);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  span { flex: 0 0 auto; color: var(--color-label-studio-comment); font-variant-numeric: tabular-nums; }
`;
const SubHeading = styled.h4`
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 0 var(--space-sm);
  color: var(--color-label-studio-black);
  svg { width: 16px; height: 16px; flex: 0 0 16px; }
  span { color: var(--color-label-studio-comment); font-variant-numeric: tabular-nums; }
`;
export const ImageGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(140px, 160px));
  gap: 16px 12px;
`;
const Empty = styled.p`
  margin: 0;
  padding: var(--space-sm);
  border: 1px dashed var(--color-border);
  border-radius: 4px;
  color: var(--color-label-studio-comment);
`;

export function ProjectReviewTabs({
  groups,
  activeKey,
  selectedId,
  onActivate,
  onSelect,
  onOpen,
  onDecide,
}: {
  groups: ProjectReviewGroup[];
  activeKey: string;
  selectedId: string | null;
  onActivate: (key: string) => void;
  onSelect: (item: MonitoringItem) => void;
  onOpen: (item: MonitoringItem) => void;
  onDecide: (item: MonitoringItem, decision: ReviewDecision | null) => void;
}) {
  const baseId = useId();
  const tabRefs = useRef(new Map<string, HTMLButtonElement>());
  const active = groups.find(group => group.key === activeKey) ?? groups[0];
  if (!active) return null;
  const tabId = (key: string) => `${baseId}-tab-${key}`;
  const panelId = `${baseId}-panel`;
  const summary = summarizeReview(active.items);
  const visibleGroups = PANEL_GROUPS.filter(label => label !== "unscored" || summary.unscored > 0);

  // Arrow keys move between tabs and select them (automatic activation).
  const moveFocus = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = groups.findIndex(group => group.key === active.key);
    const next = event.key === "ArrowDown" ? index + 1
      : event.key === "ArrowUp" ? index - 1
        : event.key === "Home" ? 0
          : event.key === "End" ? groups.length - 1
            : null;
    if (next === null) return;
    event.preventDefault();
    const target = groups[(next + groups.length) % groups.length];
    onActivate(target.key);
    tabRefs.current.get(target.key)?.focus();
  };

  return (
    <Layout>
      <TabList role="tablist" aria-orientation="vertical" aria-label="프로젝트" onKeyDown={moveFocus}>
        {groups.map(group => {
          const counts = summarizeReview(group.items);
          const selected = group.key === active.key;
          return (
            <Tab
              key={group.key}
              ref={element => {
                if (element) tabRefs.current.set(group.key, element);
                else tabRefs.current.delete(group.key);
              }}
              id={tabId(group.key)}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={panelId}
              tabIndex={selected ? 0 : -1}
              $active={selected}
              onClick={() => onActivate(group.key)}
            >
              <TabTop>
                <TabName className="type-xsmall-body" $active={selected} title={group.name}>
                  {group.name}
                </TabName>
                <TabTotal className="type-xsmall-thin" aria-label={`전체 ${group.items.length}장`}>
                  {group.items.length}
                </TabTotal>
              </TabTop>
              <TabCounts className="type-xsmall-thin">
                {TAB_COUNTS.map(({ label, icon: CountIcon, color }) => (
                  <TabCount
                    key={label}
                    role="img"
                    aria-label={`${REVIEW_LABEL_TEXT[label]} ${counts[label]}장`}
                    title={`${REVIEW_LABEL_TEXT[label]} ${counts[label]}장`}
                  >
                    <span aria-hidden="true">{counts[label]}</span>
                    <CountIcon aria-hidden="true" style={{ color }} />
                  </TabCount>
                ))}
              </TabCounts>
            </Tab>
          );
        })}
      </TabList>
      <Panel id={panelId} role="tabpanel" aria-labelledby={tabId(active.key)}>
        <PanelHeader>
          <h3 className="type-small-head" title={active.name}>{active.name}</h3>
        </PanelHeader>
        {visibleGroups.map(label => {
          const groupItems = active.items.filter(item => item.label === label);
          const { icon: Icon, color, empty } = GROUP_META[label]!;
          return (
            <section key={label} aria-label={REVIEW_LABEL_TEXT[label]}>
              <SubHeading className="type-xsmall-body">
                <Icon aria-hidden="true" style={{ color }} />
                {REVIEW_LABEL_TEXT[label]}
                <span>{groupItems.length}</span>
              </SubHeading>
              {groupItems.length ? (
                <ImageGrid>
                  {groupItems.map(item => (
                    <ReviewImageCard
                      key={item.shot.id}
                      item={item}
                      selected={selectedId === item.shot.id}
                      onSelect={() => onSelect(item)}
                      onOpen={() => onOpen(item)}
                      onDecide={decision => onDecide(item, decision)}
                    />
                  ))}
                </ImageGrid>
              ) : (
                <Empty className="type-xsmall-thin">
                  {REVIEW_LABEL_TEXT[label]} 이미지가 없습니다. {empty}
                </Empty>
              )}
            </section>
          );
        })}
      </Panel>
    </Layout>
  );
}
