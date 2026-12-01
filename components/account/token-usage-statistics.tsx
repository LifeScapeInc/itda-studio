"use client";

import { ChevronDown, ChevronRight } from "lucide-react";
import { useState } from "react";
import styled from "styled-components";
import type { TokenUsageRecord } from "@/system/usage/token-usage";
import { averageUsage, usageTree, type UsageTreeNode } from "@/system/usage/token-usage-statistics";
import { AccountSubHeader } from "./account-subheader";

const Section = styled.section`
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: var(--space-sm);
  padding-top: var(--space-lg);
  border-top: 1px solid var(--color-border);
`;

const Tree = styled.div`
  display: flex;
  min-width: 820px;
  flex-direction: column;
`;

const StatisticsViewport = styled.div`
  min-width: 0;
  overflow-x: auto;
`;

const ColumnHeader = styled.div`
  display: grid;
  min-width: 820px;
  grid-template-columns: minmax(260px, 1.8fr) 72px repeat(4, minmax(92px, 1fr));
  gap: var(--space-xs);
  padding: var(--space-xs) var(--space-sm);
  background: var(--color-main-neutral-light);
  border-bottom: 1px solid var(--color-border);
  color: var(--color-label-studio-comment);
  font-size: 11px;
  font-weight: 400;
`;

const ColumnLabel = styled.span`
  text-align: center;
  white-space: nowrap;
`;

const Node = styled.div`
  display: flex;
  min-width: 0;
  flex-direction: column;
`;

const NodeSummary = styled.button`
  display: grid;
  width: 100%;
  min-width: 0;
  grid-template-columns: minmax(260px, 1.8fr) 72px repeat(4, minmax(92px, 1fr));
  align-items: center;
  gap: var(--space-xs);
  padding: var(--space-xs) var(--space-sm);
  border: 0;
  border-bottom: 1px solid var(--color-border);
  background: transparent;
  color: inherit;
  font-size: 11px;
  font-weight: 400;
  text-align: left;
  cursor: pointer;

  &:hover {
    background: var(--color-main-neutral-light);
    outline: none;
  }

  &:disabled {
    cursor: default;
  }

  &:disabled:hover {
    background: transparent;
  }
`;

const NodeIdentity = styled.div<{ $depth: number }>`
  display: grid;
  min-width: 0;
  grid-template-columns: 18px minmax(0, 1fr);
  align-items: start;
  gap: var(--space-2xs);
  padding-left: ${({ $depth }) => `${$depth * 20}px`};
`;

const IdentityCopy = styled.div`
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: var(--space-3xs);

  span {
    font-size: 11px;
    font-weight: 400;
    line-height: 1.45;
  }

  span {
    color: var(--color-label-studio-comment);
  }

  span:first-child {
    color: var(--color-label-studio-black);
    font-size: 12px;
  }
`;

const Model = styled.span`
  color: var(--color-main-primary) !important;
`;

const MetricValue = styled.span`
  min-width: 0;
  color: var(--color-label-studio-black);
  font-size: 12px;
  font-weight: 400;
  line-height: 1.2;
  text-align: center;
  font-variant-numeric: tabular-nums;
`;

const Children = styled.div`
  display: flex;
  min-width: 0;
  flex-direction: column;
`;

const Empty = styled.div`
  display: grid;
  min-height: 112px;
  place-items: center;
  padding: var(--space-md);
  color: var(--color-label-studio-comment);
  text-align: center;
`;

const METRICS = [
  { key: "inputText", label: "입력 텍스트" },
  { key: "inputImage", label: "입력 이미지" },
  { key: "outputText", label: "출력 텍스트" },
  { key: "outputImage", label: "출력 이미지" },
] as const;

function StatisticsNode({
  node,
  depth,
}: {
  node: UsageTreeNode;
  depth: number;
}) {
  const [open, setOpen] = useState(depth === 0);
  const hasChildren = Boolean(node.children?.length);
  const average = averageUsage(node.records);

  return (
    <Node>
      <NodeSummary
        type="button"
        disabled={!hasChildren}
        aria-expanded={hasChildren ? open : undefined}
        onClick={() => hasChildren && setOpen(value => !value)}
      >
        <NodeIdentity $depth={depth}>
          {hasChildren ? (
            open ? <ChevronDown size={14} /> : <ChevronRight size={14} />
          ) : <span aria-hidden="true" />}
          <IdentityCopy>
            <span>{node.label}</span>
            {node.model ? (
              <Model className="type-xsmall-thin">{node.model}</Model>
            ) : null}
            {node.detail ? (
              <span className="type-xsmall-thin">{node.detail}</span>
            ) : null}
          </IdentityCopy>
        </NodeIdentity>
        <MetricValue>{node.records.length.toLocaleString("ko-KR")}</MetricValue>
        {METRICS.map(metric => (
          <MetricValue key={metric.key}>
            {node.records.length ? average[metric.key].toLocaleString("ko-KR") : "-"}
          </MetricValue>
        ))}
      </NodeSummary>
      {hasChildren && open ? (
        <Children>
          {node.children?.map(child => (
            <StatisticsNode node={child} depth={depth + 1} key={child.id} />
          ))}
        </Children>
      ) : null}
    </Node>
  );
}

export function TokenUsageStatistics({
  records,
}: {
  records: TokenUsageRecord[];
}) {
  const tree = usageTree(records);

  return (
    <Section>
      <AccountSubHeader
        title="통계 더보기"
        description="상위 평균을 선택해 단계와 생성 항목별 평균까지 내려가 확인합니다."
      />
      {tree.length ? (
        <StatisticsViewport>
          <ColumnHeader className="type-xsmall-thin">
            <span />
            <ColumnLabel>호출 수</ColumnLabel>
            {METRICS.map(metric => (
              <ColumnLabel key={metric.key}>{metric.label}</ColumnLabel>
            ))}
          </ColumnHeader>
          <Tree>
            {tree.map(node => <StatisticsNode node={node} depth={0} key={node.id} />)}
          </Tree>
        </StatisticsViewport>
      ) : (
        <Empty className="type-xsmall-thin">
          유형별 평균을 계산할 실제 API 호출 기록이 없습니다.
        </Empty>
      )}
    </Section>
  );
}
