import { addTokenUsage, EMPTY_TOKEN_USAGE, type TokenUsage, type TokenUsageContext, type TokenUsageRecord } from "./token-usage";
import { GENERATION_PRESETS, type PresetId } from "@/system/create/generation-batch";

export type TokenUsageAverage = { context: TokenUsageContext; count: number; average: TokenUsage };

export function usageAverages(records: TokenUsageRecord[]): TokenUsageAverage[] {
  return groupRecords(records, record => ({ id: record.context.key, label: record.context.label }))
    .map(group => ({ context: group.records[group.records.length - 1].context, count: group.records.length, average: averageUsage(group.records) }))
    .sort((left, right) => right.count - left.count || right.average.total - left.average.total || left.context.label.localeCompare(right.context.label, "ko"));
}

export type UsageTreeNode = {
  id: string;
  label: string;
  detail?: string;
  model?: string;
  records: TokenUsageRecord[];
  children?: UsageTreeNode[];
};

export function averageUsage(records: TokenUsageRecord[]): TokenUsage {
  const total = addTokenUsage(
    EMPTY_TOKEN_USAGE,
    ...records.map(record => record.usage),
  );
  const divisor = Math.max(1, records.length);

  return {
    total: Math.round(total.total / divisor),
    inputText: Math.round(total.inputText / divisor),
    inputImage: Math.round(total.inputImage / divisor),
    outputText: Math.round(total.outputText / divisor),
    outputImage: Math.round(total.outputImage / divisor),
  };
}

function groupRecords(
  records: TokenUsageRecord[],
  getGroup: (record: TokenUsageRecord) => {
    id: string;
    label: string;
  },
): Array<{ id: string; label: string; records: TokenUsageRecord[] }> {
  const groups = new Map<
    string,
    { id: string; label: string; records: TokenUsageRecord[] }
  >();

  records.forEach((record) => {
    const group = getGroup(record);
    const current = groups.get(group.id);
    if (current) {
      current.records.push(record);
      return;
    }
    groups.set(group.id, { ...group, records: [record] });
  });

  return Array.from(groups.values());
}

function contextLeaves(records: TokenUsageRecord[]): UsageTreeNode[] {
  return groupRecords(records, record => ({
    id: record.context.key,
    label: record.context.label,
  })).map(group => {
    const context = group.records[0].context;
    return {
      ...group,
      detail: context.detail,
      model: context.model,
    };
  });
}

function cutContextLeaves(
  records: TokenUsageRecord[],
  categoryId: PresetId | "free",
): UsageTreeNode[] {
  const prefix = categoryId === "free" ? "자유 생성 · " : `프리셋 · ${GENERATION_PRESETS[categoryId].label} · `;

  return contextLeaves(records).map(node => ({
    ...node,
    label: node.label.startsWith(prefix)
      ? node.label.slice(prefix.length)
      : node.label.replace(/^앵글 변주 · |^콘텐츠 세트 · (?:상세페이지|SNS|광고|룩북|기타) · /, ""),
    detail: undefined,
    model: undefined,
  }));
}

function detailStage(record: TokenUsageRecord): { id: string; label: string } {
  const label = record.context.label;
  if (label.includes("기획안 생성")) {
    return { id: "planning", label: "기획안 생성 평균" };
  }
  if (label.includes("템플릿 초안 생성")) {
    return { id: "template", label: "템플릿 초안 생성 평균" };
  }
  if (label.includes("레이아웃")) {
    return { id: "layout", label: "최종 레이아웃 생성 평균" };
  }
  if (label.includes("이미지")) {
    return { id: "images", label: "최종 이미지 생성 평균" };
  }
  return { id: "other", label: "기타 상세페이지 호출 평균" };
}

/** Explicit saved provenance wins; legacy labels are only used when unambiguous. */
export function cutCategory(record: TokenUsageRecord): PresetId | "free" | undefined {
  const { key, label } = record.context;
  const preset = /:preset:(detail|sns|ad|lookbook|angle):/.exec(key)?.[1];
  if (preset) return preset as PresetId;
  if (key.includes(":make:") || key.includes(":content:free")) return "free";
  if (key.includes(":angle:") || label.startsWith("앵글 변주 · ")) return "angle";
  const legacy = /:content:(detail|sns|ad|lookbook):/.exec(key)?.[1];
  if (legacy) return legacy as PresetId;
  for (const [id, preset] of Object.entries(GENERATION_PRESETS)) {
    if (label.startsWith(`프리셋 · ${preset.label} · `) || label.startsWith(`콘텐츠 세트 · ${preset.label} · `)
      || label.startsWith(`콘텐츠 세트 · 기타 · ${preset.label.replace(/\s/g, "")}_`)) return id as PresetId;
  }
  if (label.startsWith("자유 생성 · ") || /^콘텐츠 세트 · (?:자유 생성|기타 · (?:자유 생성|(?:일반(?: 이미지)?|배너|썸네일|스토리)_))/.test(label)) return "free";
  return undefined;
}

export function usageTree(records: TokenUsageRecord[]): UsageTreeNode[] {
  const detailRecords = records.filter(record => record.context.key.startsWith("detail:"));
  const cutRecords = records.filter(record => record.context.key.startsWith("cut:"));
  const classifiedIds = new Set([...detailRecords, ...cutRecords].map(record => record.id));
  const unclassifiedRecords = records.filter(record => !classifiedIds.has(record.id));
  const roots: UsageTreeNode[] = [];

  if (detailRecords.length) {
    const children = groupRecords(detailRecords, detailStage).map(group => {
      const leaves = contextLeaves(group.records);
      return {
        ...group,
        children: leaves.length > 1 ? leaves : undefined,
      };
    });
    roots.push({
      id: "detail",
      label: "상세페이지 전체 평균",
      records: detailRecords,
      children,
    });
  }

  if (cutRecords.length) {
    const categories = [...Object.entries(GENERATION_PRESETS).map(([id, preset]) => ({ id: id as PresetId | "free", label: `${preset.label} 평균` })), { id: "free" as const, label: "자유 생성 평균" }];
    const children = categories.map(category => {
      const records = cutRecords.filter(record => cutCategory(record) === category.id);
      return { ...category, records, children: cutContextLeaves(records, category.id) };
    });
    const unknown = cutRecords.filter(record => cutCategory(record) === undefined).length;
    roots.push({
      id: "cut",
      label: "컷 생성 평균",
      detail: unknown ? `분류를 확인할 수 없는 과거 호출 ${unknown}건 포함` : undefined,
      records: cutRecords,
      children,
    });
  }

  if (unclassifiedRecords.length) {
    roots.push({
      id: "other",
      label: "기타 API 호출 평균",
      records: unclassifiedRecords,
      children: contextLeaves(unclassifiedRecords),
    });
  }

  return roots;
}
