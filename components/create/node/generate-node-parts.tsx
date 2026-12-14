"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import styled, { css } from "styled-components";
import { useShallow } from "zustand/react/shallow";
import { Check as CheckIcon, Layers, Minus, Plus, Trash2, X } from "lucide-react";
import { useCreateStore } from "@/stores/useCreateStore";
import { useAppSettingsStore } from "@/stores/useAppSettingsStore";
import {
  GENERATION_PRESETS,
  PRESET_ORDER,
  getBatchCount,
  isSameMake,
  mergePresetMakes,
  normalizeQuantity,
  type BatchEntry,
  type BatchRatio,
  type GenerationComposition,
  type GenerationMake,
  type GenerationPurpose,
  type MakeSettings,
  type PresetId,
} from "@/system/create/generation-batch";
import { LIGHT_OPTIONS, MOOD_OPTIONS, PROP_OPTIONS, QUALITY_OPTIONS, type GenerationQuality } from "@/system/create/generation-options";
import { PrimaryIconButton } from "@/components/ui/primary-icon-button";
import { PromptPreview } from "../settings/prompt-preview";

/* ───────────── Words and pictures for the options ─────────────
 * The stored ids and the labels used in history names stay as they are;
 * the node only explains them in plainer words. */

export const PURPOSE_UI: Record<GenerationPurpose, { label: string; hint: string; ratio?: BatchRatio }> = {
  general: { label: "기본 연출", hint: "제품 중심" },
  banner: { label: "배너", hint: "문구 자리", ratio: "16:9" },
  thumbnail: { label: "썸네일", hint: "작게도 선명", ratio: "1:1" },
  story: { label: "스토리", hint: "세로 꽉 참", ratio: "9:16" },
};
const PURPOSE_ORDER: GenerationPurpose[] = ["general", "banner", "thumbnail", "story"];

const RATIO_UI: { id: BatchRatio; hint: string }[] = [
  { id: "3:4", hint: "상세" }, { id: "4:5", hint: "피드" }, { id: "1:1", hint: "정사각" },
  { id: "9:16", hint: "스토리" }, { id: "16:9", hint: "배너" }, { id: "3:2", hint: "가로" },
];

export const COMPOSITION_UI: Record<GenerationComposition, { label: string; description: string }> = {
  standard: { label: "정면", description: "눈높이 정면에서 제품 전체를 반듯하게 담습니다." },
  three_quarter: { label: "45° 사선", description: "정면과 옆면이 함께 보여 부피감과 짜임이 드러납니다." },
  side: { label: "옆면", description: "정확히 옆에서 찍어 옆선과 두께를 보여 줍니다." },
  detail: { label: "디테일", description: "소재·마감·이음새를 가까이에서 담습니다." },
  environmental: { label: "공간 전체", description: "한 걸음 물러나 공간 속 크기와 배치를 보여 줍니다." },
  reverse: { label: "반대편에서", description: "방 반대편에서 원래 카메라 쪽을 바라보며 찍습니다." },
  low_angle: { label: "낮은 시점", description: "바닥 가까이에서 살짝 올려다보며 구조와 존재감을 강조합니다." },
};
const COMPOSITION_ORDER: GenerationComposition[] = ["standard", "three_quarter", "side", "detail", "environmental", "reverse", "low_angle"];

const QUALITY_UI: Record<GenerationQuality, string> = { low: "빠른 시안", medium: "기본", high: "고품질" };

const PRESET_UI: Record<PresetId, string> = {
  detail: "제품을 이해시키는 세로 컷",
  sns: "피드 4:5와 스토리",
  ad: "문구 자리가 있는 배너",
  lookbook: "공간 분위기, 가로 3:2",
  angle: "같은 공간, 다른 시점",
};

const LIGHT_SWATCH: Record<string, string> = {
  "아침 햇살": "linear-gradient(135deg, #fff3d6, #f6d9a8)",
  "한낮 자연광": "linear-gradient(135deg, #ffffff, #e5e9ee)",
  "흐린 날 확산광": "linear-gradient(135deg, #d6d9dc, #aeb3b8)",
  "노을빛": "linear-gradient(135deg, #ffb86b, #c8643a)",
  "블루아워": "linear-gradient(135deg, #3b4a7a, #e0a85a)",
  "부드러운 스튜디오": "linear-gradient(135deg, #f4f1ec, #d9d4cc)",
  "측면 채광": "linear-gradient(90deg, #fff6df, #6b6253)",
  "역광 실루엣": "radial-gradient(circle at 50% 35%, #fff4d8, #4a4237)",
  "따뜻한 간접조명": "linear-gradient(135deg, #f3c98b, #8a5a2b)",
  "드라마틱 대비": "linear-gradient(135deg, #f5f5f5 50%, #111111 50%)",
};

const KEEP = "원본 유지";

/** A top-down sketch of where the camera stands (side view for the low angle). */
export function CompositionGlyph({ id }: { id: GenerationComposition }) {
  const line = { fill: "none", stroke: "currentColor", strokeWidth: 1.4 } as const;
  const accent = "var(--color-main-primary)";
  const sofa = <g><rect x="15" y="11" width="18" height="9" rx="1.5" {...line} /><line x1="15" y1="13.5" x2="33" y2="13.5" {...line} /></g>;
  const camera = (x: number, y: number, rotate = 0) => <rect x={x} y={y} width="5" height="4" rx="1" fill={accent} transform={rotate ? `rotate(${rotate} ${x + 2.5} ${y + 2})` : undefined} />;
  const cone = (d: string) => <path d={d} fill={accent} fillOpacity={0.22} />;
  const shapes: Record<GenerationComposition, ReactNode> = {
    standard: <>{sofa}{cone("M24 22 L18 31 L30 31Z")}{camera(21.5, 29)}</>,
    three_quarter: <>{sofa}{cone("M31 21 L33 31 L41 25Z")}{camera(37, 27, -40)}</>,
    side: <>{sofa}{cone("M34 15.5 L44 10 L44 21Z")}{camera(41, 13.5)}</>,
    detail: <>{sofa}<circle cx="20" cy="17" r="5.5" fill="none" stroke={accent} strokeWidth={1.4} /><line x1="24" y1="21" x2="28" y2="26" stroke={accent} strokeWidth={1.4} /></>,
    environmental: <><rect x="5" y="3" width="38" height="22" rx="1" {...line} strokeDasharray="2 2" /><rect x="19" y="10" width="10" height="5" rx="1" {...line} />{cone("M24 17 L9 33 L39 33Z")}{camera(21.5, 29)}</>,
    reverse: <>{sofa}{cone("M24 10 L18 2 L30 2Z")}{camera(21.5, 0.5)}</>,
    low_angle: <><line x1="4" y1="28" x2="44" y2="28" {...line} /><path d="M20 28 V18 H34 V28 M20 22 H34" {...line} />{cone("M10 26 L22 14 L24 26Z")}{camera(6, 23.5)}</>,
  };
  return <svg viewBox="0 0 48 34" aria-hidden="true">{shapes[id]}</svg>;
}

function ratioBox(ratio: BatchRatio, maxWidth: number, maxHeight: number) {
  const [w, h] = ratio.split(":").map(Number);
  const scale = Math.min(maxWidth / w, maxHeight / h);
  return { width: Math.round(w * scale), height: Math.round(h * scale) };
}

/** Whether the list is still the untouched single cut every new workspace starts with. */
export function isPristineBatch(entries: BatchEntry[]): boolean {
  if (entries.length === 0) return true;
  const [only] = entries;
  return entries.length === 1 && only.id === "initial" && only.kind === "make"
    && only.purpose === "general" && only.composition === "standard" && only.ratio === "1:1" && only.quantity === 1;
}

/* ───────────── Shared styles ───────────── */

const focusRing = css`&:focus-visible { outline: 2px solid var(--color-main-primary); outline-offset: 2px; }`;
const hover = css`
  transition: background-color 120ms ease, border-color 120ms ease;
  @media (prefers-reduced-motion: reduce) { transition: none; }
`;
const SectionHead = styled.div`
  display: flex; min-height: 28px; align-items: center; justify-content: space-between; gap: var(--space-2xs);
  h4 { margin: 0; color: var(--color-label-studio-black); font-size: 13px; font-weight: 500; }
  h4 small { margin-left: var(--space-3xs); color: var(--color-label-studio-comment); font-size: 12px; font-weight: 400; }
`;
const TextButton = styled.button`
  display: inline-flex; height: 28px; flex: none; align-items: center; gap: var(--space-3xs); padding: 0 var(--space-2xs);
  border: 0; border-radius: 4px; background: transparent; color: var(--color-label-studio-comment); font: inherit; font-size: 12px; cursor: pointer;
  svg { width: 14px; height: 14px; }
  &:hover:not(:disabled) { background: var(--color-main-neutral-light); color: var(--color-label-studio-black); }
  &:disabled { opacity: .5; cursor: default; }
  ${focusRing} ${hover}
`;
const Hint = styled.p`margin: 0; color: var(--color-label-studio-comment); font-size: 12px; line-height: 1.5;`;

/* ───────────── 1. Set chooser: sets combine, identical cuts are kept once ───────────── */

const Sets = styled.div`display: flex; flex-direction: column; overflow: hidden; border: 1px solid var(--color-border); border-radius: 6px;`;
const SetOption = styled.button<{ $on: boolean }>`
  display: flex; min-height: 52px; align-items: center; gap: 10px; padding: 8px 10px; border: 0; border-bottom: 1px solid var(--color-border);
  background: ${({ $on }) => $on ? "var(--color-main-neutral)" : "var(--color-surface)"}; color: var(--color-label-studio-black);
  font: inherit; text-align: left; cursor: pointer;
  &:last-child { border-bottom: 0; }
  &:hover { background: ${({ $on }) => $on ? "var(--color-main-neutral)" : "var(--color-main-neutral-light)"}; }
  &:focus-visible { outline: 2px solid var(--color-main-primary); outline-offset: -2px; }
  ${hover}
  > span:nth-child(2) { display: flex; min-width: 0; flex: 1; flex-direction: column; gap: 2px; }
  b { font-size: 13px; font-weight: 500; }
  small { color: var(--color-label-studio-comment); font-size: 12px; }
`;
const Check = styled.i<{ $on: boolean }>`
  display: grid; width: 16px; height: 16px; flex: none; place-items: center; border-radius: 3px;
  border: 1.5px solid ${({ $on }) => $on ? "var(--color-main-primary)" : "var(--color-label-studio-comment)"};
  background: ${({ $on }) => $on ? "var(--color-main-primary)" : "transparent"}; color: var(--color-surface);
  svg { width: 12px; height: 12px; }
`;
const Shapes = styled.span`
  display: flex; flex: none; align-items: flex-end; gap: 3px; color: var(--color-label-studio-comment);
  i { display: block; border: 1.2px solid currentColor; border-radius: 1.5px; }
`;
const ChooserFoot = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: var(--space-2xs);
  > span { color: var(--color-label-studio-comment); font-size: 12px; }
`;
const ConfirmButton = styled.button`
  height: 30px; padding: 0 var(--space-xs); border: 0; border-radius: 5px; background: var(--color-main-primary); color: var(--color-surface);
  font: inherit; font-size: 12px; font-weight: 500; cursor: pointer;
  &:disabled { background: var(--color-main-neutral); color: var(--color-label-studio-comment); cursor: default; }
  ${focusRing}
`;

function SetChooser({ existing, onDone, onCustom, onCancel }: {
  existing: MakeSettings[]; onDone: (makes: MakeSettings[]) => void; onCustom: () => void; onCancel?: () => void;
}) {
  const [picked, setPicked] = useState<PresetId[]>([]);
  const ordered = PRESET_ORDER.filter(id => picked.includes(id));
  const merged = mergePresetMakes(ordered);
  const fresh = merged.filter(settings => !existing.some(other => isSameMake(other, settings)));
  const total = ordered.reduce((sum, id) => sum + GENERATION_PRESETS[id].makes.length, 0);
  const skipped = total - fresh.length;
  const toggle = (id: PresetId) => setPicked(current => current.includes(id) ? current.filter(other => other !== id) : [...current, id]);
  return <>
    <SectionHead>
      <Hint>{onCancel ? "추가할 세트를 고르세요" : "쓸 곳을 고르세요 · 여러 개 가능"}</Hint>
      {onCancel ? <TextButton type="button" onClick={onCancel}>취소</TextButton> : <TextButton type="button" onClick={onCustom}><Plus />직접 구성</TextButton>}
    </SectionHead>
    <Sets role="group" aria-label="컷 세트">
      {PRESET_ORDER.map(id => {
        const on = picked.includes(id);
        const preset = GENERATION_PRESETS[id];
        return <SetOption key={id} type="button" $on={on} aria-pressed={on} onClick={() => toggle(id)}>
          <Check $on={on} aria-hidden="true">{on && <CheckIcon />}</Check>
          <span><b>{preset.label} <small>{preset.makes.length}장</small></b><small>{PRESET_UI[id]}</small></span>
          <Shapes aria-hidden="true">{preset.makes.map((settings, index) => <i key={index} style={ratioBox(settings.ratio, 16, 16)} />)}</Shapes>
        </SetOption>;
      })}
    </Sets>
    <ChooserFoot>
      <span>{skipped > 0 ? `이미 있는 컷 ${skipped}장 제외` : ""}</span>
      <ConfirmButton type="button" disabled={fresh.length === 0} onClick={() => onDone(fresh)}>
        {fresh.length > 0 ? `${fresh.length}장 ${onCancel ? "추가" : "구성하기"}` : ordered.length > 0 ? "이미 있는 컷입니다" : "세트를 고르세요"}
      </ConfirmButton>
    </ChooserFoot>
  </>;
}

/* ───────────── 2. Cut rows ───────────── */

const Rows = styled.div`
  display: flex; max-height: 320px; flex-direction: column; overflow-y: auto; border: 1px solid var(--color-border); border-radius: 6px;
`;
const RowItem = styled.div<{ $selected: boolean }>`
  position: relative; display: flex; flex: none; align-items: center; border-bottom: 1px solid var(--color-border);
  background: ${({ $selected }) => $selected ? "var(--color-main-neutral)" : "var(--color-surface)"};
  &:last-child { border-bottom: 0; }
`;
const RowMain = styled.button`
  display: flex; min-width: 0; flex: 1; align-items: center; gap: 10px; padding: 6px 96px 6px 8px; border: 0; background: transparent;
  color: var(--color-label-studio-black); font: inherit; text-align: left; cursor: pointer;
  &:hover { background: var(--color-main-neutral-light); }
  &:focus-visible { outline: 2px solid var(--color-main-primary); outline-offset: -2px; }
  > span:last-child { display: flex; min-width: 0; flex-direction: column; gap: 2px; }
  b { overflow: hidden; font-size: 13px; font-weight: 500; text-overflow: ellipsis; white-space: nowrap; }
  small { overflow: hidden; color: var(--color-label-studio-comment); font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
`;
const Thumb = styled.span`
  display: grid; width: 44px; height: 44px; flex: none; place-items: center; border-radius: 4px; background: var(--color-main-neutral-light);
`;
const Frame = styled.span`
  display: grid; place-items: center; border: 1.5px solid var(--color-label-studio-comment); border-radius: 2px;
  background: var(--color-surface); color: var(--color-label-studio-comment);
  svg { width: 90%; height: auto; }
`;
const Stepper = styled.span`
  position: absolute; right: 8px; display: flex; height: 26px; align-items: center; border: 1px solid var(--color-border); border-radius: 4px;
  background: var(--color-surface);
  button { display: grid; width: 22px; height: 24px; place-items: center; padding: 0; border: 0; background: transparent; color: var(--color-label-studio-comment); cursor: pointer; }
  button:hover:not(:disabled) { color: var(--color-label-studio-black); }
  button:disabled { opacity: .4; cursor: default; }
  button:focus-visible { outline: 2px solid var(--color-main-primary); outline-offset: -2px; border-radius: 4px; }
  svg { width: 12px; height: 12px; }
  output { min-width: 18px; font: 12px Inter, sans-serif; font-variant-numeric: tabular-nums; text-align: center; }
`;
const ListActions = styled.div`display: flex; justify-content: space-between; > span { display: flex; }`;

function QuantityStepper({ entry, label }: { entry: BatchEntry; label: string }) {
  const setQuantity = useCreateStore(state => state.setEntryQuantity);
  return <Stepper>
    <button type="button" aria-label={`${label} 한 장 줄이기`} disabled={entry.quantity <= 1} onClick={() => setQuantity(entry.id, entry.quantity - 1)}><Minus /></button>
    <output aria-label={`${label} 장 수`}>{entry.quantity}</output>
    <button type="button" aria-label={`${label} 한 장 늘리기`} disabled={entry.quantity >= 20} onClick={() => setQuantity(entry.id, normalizeQuantity(entry.quantity + 1))}><Plus /></button>
  </Stepper>;
}

function CutRow({ entry, index, selected, onOpen }: { entry: GenerationMake; index: number; selected: boolean; onOpen: () => void }) {
  const ui = COMPOSITION_UI[entry.composition];
  const label = `컷 ${index}`;
  return <RowItem $selected={selected} data-cut-card>
    <RowMain type="button" aria-haspopup="dialog" aria-expanded={selected} aria-label={`${label} 편집: ${ui.label}, ${PURPOSE_UI[entry.purpose].label}, ${entry.ratio}`} onClick={onOpen}>
      <Thumb aria-hidden="true"><Frame style={ratioBox(entry.ratio, 36, 36)}><CompositionGlyph id={entry.composition} /></Frame></Thumb>
      <span><b>{ui.label}</b><small>{PURPOSE_UI[entry.purpose].label} · {entry.ratio}</small></span>
    </RowMain>
    <QuantityStepper entry={entry} label={label} />
  </RowItem>;
}

/** A set added from the panel view (or restored from history) stays one entry until it is opened up. */
function PresetRow({ entry }: { entry: Extract<BatchEntry, { kind: "preset" }> }) {
  const expand = useCreateStore(state => state.expandPresetEntry);
  const preset = GENERATION_PRESETS[entry.presetId];
  return <RowItem $selected={false}>
    <RowMain type="button" onClick={() => expand(entry.id)} title="컷별로 펼쳐서 고칩니다">
      <Thumb aria-hidden="true"><Layers size={18} /></Thumb>
      <span><b>{preset.label} 세트</b><small>{preset.makes.length}장 · 눌러서 컷별로 펼치기</small></span>
    </RowMain>
    <QuantityStepper entry={entry} label={`${preset.label} 세트`} />
  </RowItem>;
}

/* ───────────── 3. Editing one cut ───────────── */

const Popover = styled.section`
  position: absolute; z-index: 10; top: 56px; left: calc(100% + 12px); display: flex; width: 340px; flex-direction: column;
  border: 1px solid var(--color-border); border-radius: var(--radius-panel); background: var(--color-surface);
  box-shadow: 0 12px 32px rgb(0 0 0 / 24%); cursor: default;
`;
const PopoverHead = styled.header`
  display: flex; height: 44px; align-items: center; justify-content: space-between; gap: var(--space-2xs); padding: 0 var(--space-2xs) 0 var(--space-xs);
  border-bottom: 1px solid var(--color-border);
  h4 { margin: 0; font-size: 13px; font-weight: 500; }
  > span { display: flex; }
`;
const PopoverBody = styled.div`display: flex; flex-direction: column; gap: var(--space-sm); padding: var(--space-xs);`;
const Question = styled.div`
  display: flex; flex-direction: column; gap: 6px;
  > div:first-child { display: flex; justify-content: space-between; gap: var(--space-2xs); font-size: 13px; font-weight: 500; }
  > div:first-child span { color: var(--color-label-studio-comment); font-size: 12px; font-weight: 400; }
`;
const Tiles = styled.div<{ $columns: number }>`display: grid; grid-template-columns: repeat(${({ $columns }) => $columns}, minmax(0, 1fr)); gap: 6px;`;
const Tile = styled.button<{ $on: boolean }>`
  display: flex; min-width: 0; flex-direction: column; align-items: center; justify-content: center; gap: 4px; padding: 7px 4px;
  border: 1px solid ${({ $on }) => $on ? "var(--color-main-primary)" : "var(--color-border)"}; border-radius: 5px;
  background: ${({ $on }) => $on ? "var(--color-main-neutral)" : "var(--color-surface)"};
  color: var(--color-label-studio-black); font: inherit; font-size: 12px; text-align: center; cursor: pointer;
  ${({ $on }) => $on && css`font-weight: 500;`}
  small { color: var(--color-label-studio-comment); font-size: 12px; font-weight: 400; white-space: nowrap; }
  &:hover { border-color: var(--color-main-primary); }
  ${focusRing} ${hover}
`;
const RatioShape = styled.i<{ $on: boolean }>`
  display: block; border: 1.5px solid ${({ $on }) => $on ? "var(--color-main-primary)" : "var(--color-label-studio-comment)"}; border-radius: 2px;
`;
const AngleTile = styled(Tile)`
  padding: 0 0 5px; overflow: hidden;
  > span { display: grid; width: 100%; height: 48px; place-items: center; background: ${({ $on }) => $on ? "var(--color-main-neutral)" : "var(--color-main-neutral-light)"}; color: var(--color-label-studio-comment); }
  svg { width: 56px; height: 40px; }
`;
const Description = styled.p`
  margin: 0; padding: var(--space-2xs) 10px; border-radius: 5px; background: var(--color-main-neutral-light);
  color: var(--color-label-studio-comment); font-size: 12px; line-height: 1.5;
  b { color: var(--color-label-studio-black); font-weight: 500; }
`;

function CutEditor({ entry, index, onClose }: { entry: GenerationMake; index: number; onClose: () => void }) {
  const update = useCreateStore(state => state.updateMake);
  const remove = useCreateStore(state => state.removeEntry);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    const onDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (!ref.current?.contains(target) && !target?.closest("[data-cut-card]")) onClose();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("pointerdown", onDown); };
  }, [onClose]);
  const ui = COMPOSITION_UI[entry.composition];
  return <Popover ref={ref} role="dialog" aria-label={`컷 ${index} 편집`} className="nodrag nowheel nopan" data-node-popover>
    <PopoverHead>
      <h4>컷 {index} 편집</h4>
      <span>
        <TextButton type="button" onClick={() => { remove(entry.id); onClose(); }}><Trash2 />삭제</TextButton>
        <TextButton type="button" aria-label="편집 닫기" onClick={onClose}><X /></TextButton>
      </span>
    </PopoverHead>
    <PopoverBody>
      <Question>
        <div>어디에 쓰나요?</div>
        <Tiles $columns={4} role="radiogroup" aria-label="쓰임새">
          {PURPOSE_ORDER.map(id => <Tile key={id} type="button" role="radio" aria-checked={entry.purpose === id} $on={entry.purpose === id}
            onClick={() => update(entry.id, { purpose: id, ...(PURPOSE_UI[id].ratio ? { ratio: PURPOSE_UI[id].ratio } : {}) })}>
            {PURPOSE_UI[id].label}<small>{PURPOSE_UI[id].hint}</small>
          </Tile>)}
        </Tiles>
      </Question>
      <Question>
        <div>비율<span>쓰임새를 고르면 맞는 비율로 바뀝니다</span></div>
        <Tiles $columns={6} role="radiogroup" aria-label="비율">
          {RATIO_UI.map(({ id, hint }) => <Tile key={id} type="button" role="radio" aria-checked={entry.ratio === id} $on={entry.ratio === id} onClick={() => update(entry.id, { ratio: id })}>
            <RatioShape $on={entry.ratio === id} style={ratioBox(id, 20, 20)} aria-hidden="true" />{id}<small>{hint}</small>
          </Tile>)}
        </Tiles>
      </Question>
      <Question>
        <div>어떻게 찍을까요?<span>카메라 위치</span></div>
        <Tiles $columns={4} role="radiogroup" aria-label="구도">
          {COMPOSITION_ORDER.map(id => <AngleTile key={id} type="button" role="radio" aria-checked={entry.composition === id} $on={entry.composition === id} onClick={() => update(entry.id, { composition: id })}>
            <span><CompositionGlyph id={id} /></span>{COMPOSITION_UI[id].label}
          </AngleTile>)}
        </Tiles>
      </Question>
      <Description><b>{ui.label}</b> — {ui.description}</Description>
    </PopoverBody>
  </Popover>;
}

/* ───────────── 4. 컷 구성 node body ───────────── */

export function CutsBody() {
  const entries = useCreateStore(state => state.batchEntries);
  const setBatchMakes = useCreateStore(state => state.setBatchMakes);
  const addBatchMakes = useCreateStore(state => state.addBatchMakes);
  const addMake = useCreateStore(state => state.addMake);
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const pristine = isPristineBatch(entries);
  const editing = entries.find((entry): entry is GenerationMake => entry.id === editingId && entry.kind === "make");
  const existing = entries.filter((entry): entry is GenerationMake => entry.kind === "make");

  const startWith = (makes: MakeSettings[]) => {
    setBatchMakes(makes);
    const next = useCreateStore.getState().batchEntries;
    setEditingId(makes.length === 1 ? next[0]?.id ?? null : null);
  };

  if (pristine) {
    return <SetChooser existing={[]} onDone={startWith} onCustom={() => startWith([{ purpose: "general", composition: "standard", ratio: "1:1" }])} />;
  }
  if (adding) {
    return <SetChooser existing={existing} onDone={makes => { addBatchMakes(makes); setAdding(false); }} onCustom={() => undefined} onCancel={() => setAdding(false)} />;
  }

  return <>
    <Rows>
      {entries.map((entry, i) => entry.kind === "preset"
        ? <PresetRow key={entry.id} entry={entry} />
        : <CutRow key={entry.id} entry={entry} index={i + 1} selected={editingId === entry.id}
          onOpen={() => setEditingId(current => current === entry.id ? null : entry.id)} />)}
    </Rows>
    <ListActions>
      <span>
        <TextButton type="button" data-cut-card onClick={() => {
          addMake();
          const next = useCreateStore.getState().batchEntries;
          setEditingId(next[next.length - 1]?.id ?? null);
        }}><Plus />컷 추가</TextButton>
        <TextButton type="button" onClick={() => { setEditingId(null); setAdding(true); }}><Layers />세트 추가</TextButton>
      </span>
      <TextButton type="button" onClick={() => { setEditingId(null); setBatchMakes([]); }}>비우기</TextButton>
    </ListActions>
    {editing && <CutEditor entry={editing} index={entries.indexOf(editing) + 1} onClose={() => setEditingId(null)} />}
  </>;
}

/* ───────────── 5. 연출 node body ───────────── */

const Group = styled.div`
  display: flex; flex-direction: column; gap: 6px;
  > div:first-child { display: flex; justify-content: space-between; font-size: 13px; font-weight: 500; }
  > div:first-child span { color: var(--color-label-studio-comment); font-size: 12px; font-weight: 400; }
`;
const Pills = styled.div`display: flex; flex-wrap: wrap; gap: var(--space-3xs);`;
const Pill = styled.button<{ $on: boolean; $keep?: boolean }>`
  display: inline-flex; height: 28px; align-items: center; gap: 6px; padding: 0 9px; border: 1px ${({ $keep }) => $keep ? "dashed" : "solid"} ${({ $on }) => $on ? "var(--color-label-studio-comment)" : "var(--color-border)"};
  border-radius: 4px; background: ${({ $on }) => $on ? "var(--color-main-neutral)" : "var(--color-surface)"};
  color: ${({ $on }) => $on ? "var(--color-label-studio-black)" : "var(--color-label-studio-comment)"}; font: inherit; font-size: 12px; cursor: pointer;
  svg { width: 12px; height: 12px; }
  &:hover { color: var(--color-label-studio-black); }
  ${focusRing} ${hover}
`;
const Swatch = styled.i`width: 12px; height: 12px; flex: none; border: 1px solid var(--color-border); border-radius: 2px;`;
const Direction = styled.textarea`
  width: 100%; min-height: 56px; padding: var(--space-2xs) 10px; resize: vertical; border: 1px solid var(--color-border); border-radius: 6px;
  background: var(--color-surface); color: var(--color-label-studio-black); font: inherit; font-size: 12px; line-height: 1.5;
  &::placeholder { color: var(--color-label-studio-comment); }
  &:focus-visible { outline: 2px solid var(--color-main-primary); outline-offset: -1px; }
`;

const VISIBLE_OPTIONS = 6;

function OptionGroup({ title, options, isOn, onPick, keep, swatch, multi }: {
  title: string; options: string[]; isOn: (option: string) => boolean; onPick: (option: string) => void;
  keep?: string; swatch?: boolean; multi?: boolean;
}) {
  const [more, setMore] = useState(false);
  const selectedHidden = options.slice(VISIBLE_OPTIONS).some(isOn);
  const shown = more || selectedHidden ? options : options.slice(0, VISIBLE_OPTIONS);
  return <Group>
    <div>{title}{multi && <span>여러 개</span>}</div>
    <Pills role={multi ? "group" : "radiogroup"} aria-label={title}>
      {shown.map(option => <Pill key={option} type="button" $on={isOn(option)} $keep={option === keep}
        role={multi ? undefined : "radio"} aria-checked={multi ? undefined : isOn(option)} aria-pressed={multi ? isOn(option) : undefined}
        onClick={() => onPick(option)}>
        {multi && isOn(option) && <CheckIcon aria-hidden="true" />}
        {swatch && LIGHT_SWATCH[option] && <Swatch style={{ background: LIGHT_SWATCH[option] }} aria-hidden="true" />}
        {option}
      </Pill>)}
      {!more && !selectedHidden && options.length > VISIBLE_OPTIONS && <TextButton type="button" onClick={() => setMore(true)}>+{options.length - VISIBLE_OPTIONS}</TextButton>}
    </Pills>
  </Group>;
}

/** How many of the four styling controls differ from "keep the original". */
export function useStyleChangeCount(): number {
  return useCreateStore(state => [state.light !== KEEP, state.mood !== KEEP, state.props.length > 0, state.prompt.trim().length > 0].filter(Boolean).length);
}

export function StyleBody() {
  const { light, mood, props, prompt } = useCreateStore(useShallow(state => ({ light: state.light, mood: state.mood, props: state.props, prompt: state.prompt })));
  const setLight = useCreateStore(state => state.setLight);
  const setMood = useCreateStore(state => state.setMood);
  const toggleProp = useCreateStore(state => state.toggleProp);
  const setPrompt = useCreateStore(state => state.setPrompt);
  const changed = useStyleChangeCount() > 0;
  const reset = () => {
    setLight(KEEP);
    setMood(KEEP);
    props.forEach(toggleProp);
    setPrompt("");
  };
  return <>
    <OptionGroup title="채광" options={LIGHT_OPTIONS} keep={KEEP} swatch isOn={option => light === option} onPick={setLight} />
    <OptionGroup title="무드" options={MOOD_OPTIONS} keep={KEEP} isOn={option => mood === option} onPick={setMood} />
    <OptionGroup title="소품" options={PROP_OPTIONS} multi isOn={option => props.includes(option)} onPick={toggleProp} />
    <Group>
      <div>추가 디렉션</div>
      <Direction aria-label="추가 디렉션" placeholder="예: 바닥을 밝은 우드톤으로" value={prompt} onChange={event => setPrompt(event.target.value)} />
    </Group>
    {changed && <ListActions><span /><TextButton type="button" onClick={reset}>모두 원본으로</TextButton></ListActions>}
  </>;
}

/* ───────────── 6. 생성 node body: quality next to the button it affects ───────────── */

const Segments = styled.div`
  display: grid; grid-template-columns: repeat(3, 1fr); overflow: hidden; border: 1px solid var(--color-border); border-radius: 6px;
`;
const Segment = styled.button<{ $on: boolean }>`
  height: 30px; border: 0; border-right: 1px solid var(--color-border); background: ${({ $on }) => $on ? "var(--color-main-neutral)" : "transparent"};
  color: ${({ $on }) => $on ? "var(--color-label-studio-black)" : "var(--color-label-studio-comment)"}; font: inherit; font-size: 12px;
  font-weight: ${({ $on }) => $on ? 500 : 400}; cursor: pointer;
  &:last-child { border-right: 0; }
  &:hover { color: var(--color-label-studio-black); }
  &:focus-visible { outline: 2px solid var(--color-main-primary); outline-offset: -2px; }
  ${hover}
`;

export function GenerateBody() {
  const quality = useCreateStore(state => state.quality);
  const setQuality = useCreateStore(state => state.setQuality);
  const isGenerating = useCreateStore(state => state.isGenerating);
  const hasProduct = useCreateStore(state => Boolean(state.productImage));
  const pristine = useCreateStore(state => isPristineBatch(state.batchEntries));
  const count = useCreateStore(state => getBatchCount(state.batchEntries));
  const requestGeneration = useCreateStore(state => state.requestGeneration);
  const mockMode = useAppSettingsStore(settings => settings.mockMode);
  const blocked = !hasProduct ? "제품 이미지 필요" : pristine ? "컷 구성 필요" : !count ? "컷을 추가해 주세요" : null;
  return <>
    <Group>
      <div id="node-quality-label">품질</div>
      <Segments role="radiogroup" aria-labelledby="node-quality-label">
        {QUALITY_OPTIONS.map(option => <Segment key={option.id} type="button" role="radio" aria-checked={quality === option.id} $on={quality === option.id}
          title={option.description} onClick={() => setQuality(option.id)}>{QUALITY_UI[option.id]}</Segment>)}
      </Segments>
    </Group>
    <PrimaryIconButton type="button" fullWidth height={42} labelClassName="type-xsmall-body"
      disabled={Boolean(blocked) || isGenerating} onClick={() => void requestGeneration(mockMode)}>
      {isGenerating ? "생성 중..." : blocked ?? `${count}장 생성하기`}
    </PrimaryIconButton>
    <ListActions><PromptPreview variant="link" /><span /></ListActions>
  </>;
}
