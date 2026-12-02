"use client";

import styled from "styled-components";
import { ACCEPT_MIN_SCORE, REJECT_MAX_SCORE, REVIEW_LABEL_TEXT, type ReviewSummary as Summary } from "@/system/monitoring/review";

const Strip = styled.section`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 20px 32px;
  padding: 16px 0;
  border-top: 1px solid var(--color-border);
  border-bottom: 1px solid var(--color-border);
  font-size: 12px;
  dl { display: flex; flex-wrap: wrap; gap: 24px; margin: 0; }
  dl > div { display: flex; align-items: center; gap: 8px; }
  dt { color: var(--color-label-studio-comment); }
  dd { margin: 0; font-weight: 500; font-variant-numeric: tabular-nums; }
  p { margin-left: auto; color: var(--color-label-studio-comment); font-size: 11px; }
`;
const Distribution = styled.div`
  display: flex;
  flex: 0 0 100%;
  height: 24px;
  gap: 2px;
  overflow: hidden;
  border-radius: 4px;
  background: var(--color-main-neutral);
`;
const Segment = styled.span`
  display: flex;
  min-width: 0;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  font-size: 11px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
`;
const bands = [
  { id: "accepted", color: "var(--color-status-good)", ink: "#fff" },
  { id: "review", color: "var(--color-status-warning)", ink: "var(--color-status-on-warning)" },
  { id: "rejected", color: "var(--color-status-critical)", ink: "#fff" },
] as const;

export function ReviewSummary({ summary }: { summary: Summary }) {
  const total = summary.scored;
  const description = total ? bands.map(({ id }) => `${REVIEW_LABEL_TEXT[id]} ${summary[id]}장 (${Math.round(summary[id] / total * 100)}%)`).join(", ") : "평가된 이미지가 없습니다.";
  return <Strip aria-label="판정 요약">
    <dl>{(["review", "accepted", "rejected", "unscored"] as const).map(label => <div key={label}><dt>{REVIEW_LABEL_TEXT[label]}</dt><dd>{summary[label].toLocaleString("ko-KR")}장</dd></div>)}</dl>
    <p>자동 판정 기준 · {REJECT_MAX_SCORE.toFixed(1)}점 이하 부적합 / {ACCEPT_MIN_SCORE.toFixed(1)}점 이상 적합</p>
    <Distribution role="img" aria-label={`판정 비율: ${description}${summary.unscored ? ` · 미평가 ${summary.unscored}장은 제외` : ""}`}>
      {total > 0 && bands.filter(({ id }) => summary[id] > 0).map(({ id, color, ink }) => {
        const share = summary[id] / total;
        const caption = `${REVIEW_LABEL_TEXT[id]} ${summary[id]}장 · ${Math.round(share * 100)}%`;
        return <Segment key={id} title={caption} style={{ flex: `${summary[id]} 1 0`, background: color, color: ink }}>
          {share >= .08 ? `${Math.round(share * 100)}%` : null}
        </Segment>;
      })}
    </Distribution>
  </Strip>;
}
