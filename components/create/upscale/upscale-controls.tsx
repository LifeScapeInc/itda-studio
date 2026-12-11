"use client";

import { useCallback, useEffect, useId, useRef, useState, type ComponentProps, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import styled from "styled-components";
import { FolderOpen, Save, X } from "lucide-react";
import { TooltipCaption, TooltipIconAction } from "@/components/ui/tooltip-icon-action";
import { PrimaryIconButton } from "@/components/ui/primary-icon-button";
import { OverlayScroll } from "@/components/ui/overlay-scroll";import { EditableTitle } from "@/components/ui/editable-title";
import { EMPTY_UPSCALE_DRAFT, upscaleBlocker, useUpscaleStore } from "@/stores/useUpscaleStore";
import { maskHasSelection, SELECTION_TOOLS, selectionMode, type MaskBitmap } from "@/system/create/upscale-mask";
import { decodeStoredMask, type MaskCollectionEntry } from "@/system/create/mask-collection";
import { useAppSettingsStore } from "@/stores/useAppSettingsStore";
import { useMaskCollectionStore } from "@/stores/useMaskCollectionStore";
import { MaskCollectionModal } from "./mask-collection-modal";
import { ScaleDropdown } from "./scale-dropdown";

export const UpscaleIcon = styled.span<{ $name: string }>`
  display: inline-block; width: 20px; height: 20px; flex: none; background: currentColor;
  mask: url('/assets/upscale/${({ $name }) => $name}.svg') center / contain no-repeat;
`;
const Segments = styled.div`
  display: flex; min-width: 0; border: 1px solid var(--color-border); border-radius: 4px;
  > button { flex: 1; width: auto; height: 30px; flex-basis: auto; border-radius: 0; color: var(--color-main-primary); }
  > button + button { border-left: 1px solid var(--color-border); }
  > button:first-child { border-radius: 3px 0 0 3px; }
  > button:last-child { border-radius: 0 3px 3px 0; }
  > button[aria-checked='true'], > button[aria-checked='true']:hover { background: var(--color-main-primary); color: var(--color-main-neutral-light); }
  > button:focus-visible { outline: 2px solid var(--color-main-primary); outline-offset: 2px; z-index: 1; }
`;
const SEGMENT_STYLE_4: CSSProperties = { width: 140, flexShrink: 0 };
const SEGMENT_STYLE_2: CSSProperties = { width: 68, flexShrink: 0 };
function SegmentPicker<T extends string>({ label, value, items, onChange, describedBy }: {
  label: string; value: T; items: readonly { value: T; label: string; icon: string }[]; onChange: (value: T) => void; describedBy?: string;
}) {
  return <Segments role="radiogroup" aria-label={label} aria-describedby={describedBy} style={items.length === 4 ? SEGMENT_STYLE_4 : items.length === 2 ? SEGMENT_STYLE_2 : undefined} onKeyDown={event => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const index = items.findIndex(item => item.value === value);
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (index + (event.key === "ArrowRight" ? 1 : -1) + items.length) % items.length;
    onChange(items[next].value);
    event.currentTarget.querySelectorAll<HTMLButtonElement>('button')[next]?.focus();
  }}>{items.map(item => <TooltipIconAction key={item.value} type="button" caption={item.label} role="radio" aria-checked={value === item.value} tabIndex={value === item.value ? 0 : -1} onClick={() => onChange(item.value)}><UpscaleIcon $name={item.icon} /></TooltipIconAction>)}</Segments>;
}
const Check = styled.label`
  display: inline-flex; min-width: 0; align-items: center; gap: 8px; font-size: 13px; font-weight: 500; line-height: 20px; cursor: pointer;
  input { width: 16px; height: 16px; margin: 0; flex: none; accent-color: var(--color-main-primary); cursor: inherit; }
`;
/**
 * Shows `caption` as a hover/focus tooltip under the anchor (an option's label text), left-aligned with it,
 * like TooltipIconAction.
 */
function useCaption<T extends HTMLElement>(caption: string) {
  const ref = useRef<T>(null);
  const id = useId();
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const show = () => {
    const rect = ref.current?.getBoundingClientRect();
    if (rect) setPosition({ top: rect.bottom + 6, left: Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - 288)) });
  };
  const hide = () => setPosition(null);
  useEffect(() => {
    if (!position) return;
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") hide(); };
    window.addEventListener("keydown", escape); window.addEventListener("resize", hide); window.addEventListener("scroll", hide, true);
    return () => { window.removeEventListener("keydown", escape); window.removeEventListener("resize", hide); window.removeEventListener("scroll", hide, true); };
  }, [position]);
  return {
    ref,
    hover: { onMouseEnter: show, onMouseLeave: hide },
    focus: { onFocus: show, onBlur: hide },
    describedBy: id,
    // Always in the DOM for aria-describedby; shown as a tooltip only while hovered or focused.
    tooltip: <>
      <span id={id} hidden>{caption}</span>
      {position && createPortal(<TooltipCaption $multiline role="tooltip" style={position}>{caption}</TooltipCaption>, document.body)}
    </>,
  };
}
/**
 * An option row (label left, control right) whose label shows `caption` on hover. Keyboard focus does not
 * show it: the segment buttons and the 배율 menu open their own tooltip or list there. The control gets the
 * caption through aria-describedby instead.
 */
function CaptionedRow({ label, caption, children }: { label: string; caption: string; children: (describedBy: string) => ReactNode }) {
  const { ref, hover, describedBy, tooltip } = useCaption<HTMLSpanElement>(caption);
  return <OptionRow>
    <CaptionLabel ref={ref} {...hover}>{label}</CaptionLabel>
    {children(describedBy)}{tooltip}
  </OptionRow>;
}
/** A tool-option checkbox (box left, label right) that shows `caption` on hover and focus. */
function CaptionedCheckbox({ caption, children, ...props }: ComponentProps<"input"> & { caption: string }) {
  // Hovering the label text shows the caption; the box itself does not. Keyboard focus still shows it.
  const { ref, hover, focus, describedBy, tooltip } = useCaption<HTMLSpanElement>(caption);
  return <><Check {...focus}><input {...props} type="checkbox" aria-describedby={describedBy} /><CaptionLabel ref={ref} {...hover}>{children}</CaptionLabel></Check>{tooltip}</>;
}
const Body = styled.div`display: flex; flex: 1; min-height: 0; flex-direction: column;`;
/** Only the options between the title and the run button scroll; both stay in place. */
const Scroll = styled(OverlayScroll)`display: flex; flex: 1; min-height: 0; flex-direction: column; overflow-y: auto;`;
const Heading = styled.h3`
  display: flex; min-height: 28px; flex-shrink: 0; align-items: center; justify-content: center;
  margin: 16px 16px 8px; padding: 0 36px;
  font-size: 14px; font-weight: 500; line-height: 1.4; text-align: center; overflow-wrap: anywhere;
`;
const Section = styled.section`
  display: flex; flex-direction: column; gap: 12px; padding: 16px;
  & + & { border-top: 1px solid var(--color-border); }
  h4 { margin: 0; font-size: 13px; font-weight: 500; }
`;
/** Label left, the 참고 이미지 슬롯 (when on) in the middle, and the checkbox at the right end. */
const ReferenceRow = styled.div`
  display: flex; align-items: center; gap: 8px; min-height: 28px;
  > label { flex: none; }
`;
const ReferenceLabel = styled.label`margin-right: auto; font-size: 13px; font-weight: 500; line-height: 20px; cursor: pointer;`;
const ReferenceToggle = styled.input`width: 16px; height: 16px; margin: 0 6px 0 0; flex: none; accent-color: var(--color-main-primary); cursor: pointer;`;
const Slot = styled.div`
  display: flex; height: 26px; flex: 1; align-items: center; min-width: 0; padding-left: 8px;
  border: 1px solid var(--color-border); border-radius: 4px; background: var(--color-surface);
  > span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
  > button { width: 28px; height: 24px; flex-basis: 28px; border-left: 1px solid var(--color-border); border-radius: 0; background: var(--color-main-neutral-light); }
  > button:last-child { border-radius: 0 3px 3px 0; }
`;
const OptionRow = styled.div`display: flex; align-items: center; justify-content: space-between; gap: 12px; min-width: 0; > span { color: var(--color-label-studio-comment); font-size: 12px; }`;
/** An option label that explains itself on hover (see useCaption). */
const CaptionLabel = styled.span`cursor: help;`;
/** An option row whose label sits left and whose checkbox sits where the 배율 dropdown does. */
const CheckRow = styled.label`
  display: flex; align-items: center; justify-content: space-between; gap: 12px; min-width: 0; min-height: 28px; cursor: pointer;
  > span { color: var(--color-label-studio-comment); font-size: 12px; }
  input { width: 16px; height: 16px; margin: 0 6px 0 0; flex: none; accent-color: var(--color-main-primary); cursor: inherit; }
  &[data-disabled] { cursor: default; > span { color: var(--color-label-disabled); } }
`;
/** A checkbox option that shows its caption as a hover/focus tooltip, like TooltipIconAction. */
function CaptionedCheck({ label, caption, ...props }: Omit<ComponentProps<"input">, "type"> & { label: string; caption: string }) {
  // Hovering the label text shows the caption; the box itself does not. Keyboard focus still shows it.
  const { ref, hover, focus, describedBy, tooltip } = useCaption<HTMLSpanElement>(caption);
  return <>
    <CheckRow {...focus} data-disabled={props.disabled || undefined}>
      <CaptionLabel ref={ref} {...hover}>{label}</CaptionLabel>
      <input {...props} type="checkbox" aria-describedby={describedBy} />
    </CheckRow>
    {tooltip}
  </>;
}
const Options = styled.div`display: flex; flex-direction: column; gap: 12px; min-height: 146px; > label { font-weight: 400; }`;
const Tolerance = styled.div`
  display: flex; flex-direction: column; gap: 8px; color: var(--color-label-studio-comment); font-size: 12px;
  > span { display: flex; justify-content: space-between; }
  input[type='range'] { appearance: none; width: 100%; height: 12px; padding: 0; margin: 0; border: 0; border-radius: 0; background: transparent; box-shadow: none; cursor: pointer; }
  input[type='range']::-webkit-slider-runnable-track { height: 2px; border: 0; border-radius: 1px; background: linear-gradient(to right, var(--color-main-primary) var(--tolerance-progress), var(--color-main-neutral) var(--tolerance-progress)); }
  input[type='range']::-moz-range-track { height: 2px; border: 0; border-radius: 1px; background: linear-gradient(to right, var(--color-main-primary) var(--tolerance-progress), var(--color-main-neutral) var(--tolerance-progress)); }
  input[type='range']::-webkit-slider-thumb { appearance: none; width: 10px; height: 10px; margin-top: -4px; border: 1px solid var(--color-main-primary); border-radius: 50%; background: var(--color-surface); }
  input[type='range']::-moz-range-thumb { width: 8px; height: 8px; border: 1px solid var(--color-main-primary); border-radius: 50%; background: var(--color-surface); }
  input[type='range']:focus-visible { outline: 1px solid var(--color-main-primary); outline-offset: 3px; }
`;
const ToleranceValue = styled.button`width: 48px; min-height: 20px; padding: 0; border: 0; background: transparent; color: var(--color-label-studio-black); font: inherit; text-align: right; cursor: text; font-variant-numeric: tabular-nums;`;
const ToleranceInput = styled.input`width: 56px; height: 20px; padding: 0 3px; border: 1px solid var(--color-main-primary); border-radius: 3px; background: var(--color-surface); color: var(--color-label-studio-black); font: inherit; text-align: right; appearance: textfield; &::-webkit-inner-spin-button, &::-webkit-outer-spin-button { appearance: none; margin: 0; }`;

function ColorTolerance({ value, onChange, caption }: { value: number; onChange: (value: number) => void; caption: string }) {
  const { ref, hover, focus, describedBy, tooltip } = useCaption<HTMLSpanElement>(caption);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const commit = () => {
    if (draft.trim() && Number.isFinite(Number(draft))) onChange(Math.max(0, Math.min(255, Math.round(Number(draft)))));
    setEditing(false);
  };
  return <Tolerance {...focus}><span><CaptionLabel ref={ref} {...hover}>색의 오차</CaptionLabel>{editing
    ? <ToleranceInput autoFocus type="number" min={0} max={255} step={1} aria-label="색의 오차 직접 입력" value={draft} onFocus={event => event.currentTarget.select()} onChange={event => setDraft(event.target.value)} onBlur={commit} onKeyDown={event => { event.stopPropagation(); if (event.key === "Enter") { event.preventDefault(); commit(); } if (event.key === "Escape") { event.preventDefault(); setEditing(false); } }} />
    : <ToleranceValue type="button" aria-label={`색의 오차 ${value}, 직접 입력`} onClick={() => { setDraft(String(value)); setEditing(true); }}>{value.toFixed(1)}</ToleranceValue>}
  </span><input type="range" aria-label="색의 오차" aria-describedby={describedBy} min="0" max="255" step="1" value={value} style={{ "--tolerance-progress": `${value / 255 * 100}%` } as CSSProperties} onChange={event => onChange(Number(event.target.value))} />{tooltip}</Tolerance>;
}
const Masks = styled.div`display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; figure { margin: 0; min-width: 0; } figcaption { display: flex; min-height: 28px; align-items: center; justify-content: space-between; gap: 4px; margin-bottom: 8px; font-size: 12px; } figcaption > span:first-child { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } canvas { display: block; width: 100%; aspect-ratio: 1; background: #000; border-radius: 4px; object-fit: contain; }`;
const MaskActions = styled.span`display: flex; flex: none; align-items: center; > button { width: 24px; height: 24px; flex-basis: 24px; } svg { width: 15px; height: 15px; }`;
const ErrorMessage = styled.p`margin: 0; font-size: 12px; color: var(--color-label-studio-comment);`;
const Footer = styled.div`display: flex; flex: none; flex-direction: column; gap: 8px; padding: 16px; margin-top: auto;`;
const ResultMessage = styled.p`margin: 0; font-size: 12px; line-height: 1.5; color: var(--color-label-studio-comment); overflow-wrap: anywhere;`;
const SecondaryAction = styled.button`
  height: 32px; padding: 0 12px; border: 1px solid var(--color-border); border-radius: var(--radius-panel);
  background: var(--color-surface); color: var(--color-main-primary); font-size: 12px; cursor: pointer;
  &:hover { background: var(--color-main-neutral-light); }
  &:focus-visible { outline: 2px solid var(--color-main-primary); outline-offset: 2px; }
`;
const Guide = styled.div`
  display: flex; flex-direction: column; gap: 6px; color: var(--color-label-studio-comment); font-size: 12px; line-height: 1.6;
  p { margin: 0; overflow-wrap: anywhere; }
  strong { color: var(--color-label-studio-black); font-weight: 500; }
`;
/** A short introduction of the selected SR mode for people new to it. */
function ModeGuide({ mode }: { mode: "plain" | "reference" }) {
  if (mode === "plain") return <Guide aria-label="기능 소개">
    <p>참고 자료 없이 선택한 이미지만으로 해상도를 키웁니다. 전체 이미지를 고르게 선명하게 만들 때 사용하세요.</p>
  </Guide>;
  return <Guide aria-label="기능 소개">
    <p>원본 소재가 선명하게 찍힌 <strong>참고 이미지</strong>를 함께 주면, 그 디테일을 참고해 더 정확하게 복원합니다.</p>
    <p><strong>대상 이미지 마스크</strong>는 결과물에서 개선할 영역을, <strong>참고 이미지 마스크</strong>는 참고 이미지에서 반영할 부분을 지정합니다.</p>
  </Guide>;
}
const tools = SELECTION_TOOLS;
const modes = [
  { value: "new", label: "신규", icon: "new" }, { value: "add", label: "추가", icon: "add" },
  { value: "subtract", label: "해제", icon: "subtract" }, { value: "intersect", label: "부분 선택", icon: "intersect" },
] as const;
const lassoMethods = [{ value: "single", label: "한 번에 조작", icon: "single" }, { value: "multiple", label: "여러 번 조작", icon: "multiple" }] as const;
/** Hover captions of the selection tool options and 배율. */
const CAPTIONS = {
  mode: "새로 그린 영역을 기존 선택에 대체·추가·해제하거나 겹치는 부분만 남깁니다.",
  lassoMethod: "한 번의 드래그로 그릴지, 여러 번 이어 그린 뒤 확정할지 정합니다.",
  antialias: "선택 영역의 가장자리를 부드럽게 처리해 계단 현상을 줄입니다.",
  tolerance: "값이 클수록 클릭한 색과 덜 비슷한 색까지 함께 선택합니다.",
  contiguous: "켜면 클릭한 지점과 이어진 비슷한 색만, 끄면 이미지 전체의 비슷한 색을 선택합니다.",
  rotateAfter: "영역을 그린 뒤 마우스로 각도를 돌려 맞출 수 있습니다.",
  scale: "결과 이미지를 원본보다 몇 배 크게 만들지 정합니다.",
} as const;

const PREVIEW_SIZE = 148;
const REFERENCE_MAX_EDGE = 2048;

/** Decodes once, shrinks to REFERENCE_MAX_EDGE on the long side, and returns a Blob for an object URL (never a data URL). */
async function prepareReferenceImage(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, REFERENCE_MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    if (scale === 1) return file;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("이미지를 처리할 수 없습니다.");
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/webp", 0.92));
    canvas.width = canvas.height = 0;
    if (!blob) throw new Error("이미지를 처리할 수 없습니다.");
    return blob;
  } finally { bitmap.close(); }
}

function referenceId() {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/** Box-filters the mask straight into a preview-sized ImageData instead of allocating a full-resolution one. */
export function MaskPreview({ mask, label, actions }: { mask: MaskBitmap | null; label: string; actions?: ReactNode }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const size = Math.max(1, Math.round((canvas.clientWidth || PREVIEW_SIZE) * (window.devicePixelRatio || 1)));
    if (canvas.width !== size) canvas.width = size;
    if (canvas.height !== size) canvas.height = size;
    const context = canvas.getContext("2d");
    if (!context) return;
    context.fillStyle = "black"; context.fillRect(0, 0, size, size);
    if (!mask || !maskHasSelection(mask)) return;
    const scale = Math.min(size / mask.width, size / mask.height);
    const width = Math.max(1, Math.round(mask.width * scale)), height = Math.max(1, Math.round(mask.height * scale));
    const xStart = new Int32Array(width + 1);
    for (let x = 0; x <= width; x++) xStart[x] = Math.min(mask.width, Math.floor(x * mask.width / width));
    const image = context.createImageData(width, height);
    const out = new Uint32Array(image.data.buffer);
    for (let y = 0; y < height; y++) {
      const y0 = Math.floor(y * mask.height / height), y1 = Math.max(y0 + 1, Math.floor((y + 1) * mask.height / height));
      for (let x = 0; x < width; x++) {
        const x0 = xStart[x], x1 = Math.max(x0 + 1, xStart[x + 1]);
        let sum = 0;
        for (let sy = y0; sy < y1; sy++) { const row = sy * mask.width; for (let sx = x0; sx < x1; sx++) sum += mask.pixels[row + sx]; }
        const value = Math.round(sum / ((y1 - y0) * (x1 - x0)));
        out[y * width + x] = 0xff000000 | (value << 16) | (value << 8) | value;
      }
    }
    context.putImageData(image, Math.floor((size - width) / 2), Math.floor((size - height) / 2));
  }, [mask]);
  return <figure><figcaption><span>{label}</span>{actions ? <MaskActions>{actions}</MaskActions> : null}</figcaption><canvas ref={ref} role="img" aria-label={`${label} 마스크 · ${maskHasSelection(mask) ? "영역 지정 완료" : "영역 미지정"}`} /></figure>;
}

export function UpscaleControls({ sessionKey, shotId, src, title, onRename }: { sessionKey: string; shotId: string; src: string; title: string; onRename: (title: string) => void }) {
  const draft = useUpscaleStore(state => state.drafts[sessionKey] ?? EMPTY_UPSCALE_DRAFT);
  const result = useUpscaleStore(state => state.results[sessionKey]);
  const runSuperResolution = useUpscaleStore(state => state.runSuperResolution);
  const running = result?.status === "running";
  const blocker = upscaleBlocker(draft);
  const mockMode = useAppSettingsStore(state => state.mockMode);
  // Without a reference the selected image goes to /sr; with one, image + reference + both masks go to /ref-sr.
  const improve = () => { void runSuperResolution(sessionKey, src, mockMode, shotId); };
  const options = useUpscaleStore(state => state.options);
  const scale = useUpscaleStore(state => state.scale);
  const setScale = useUpscaleStore(state => state.setScale);
  const outsideBlur = useUpscaleStore(state => state.outsideBlur);
  const setOutsideBlur = useUpscaleStore(state => state.setOutsideBlur);
  const setOptions = useUpscaleStore(state => state.setOptions);
  const ctrl = useUpscaleStore(state => state.modifiers.ctrl);
  const shift = useUpscaleStore(state => state.modifiers.shift);
  const effectiveMode = selectionMode(options.mode, options.tool, ctrl, shift);
  const setUseReference = useUpscaleStore(state => state.setUseReference);
  const setReference = useUpscaleStore(state => state.setReference);
  const [error, setError] = useState("");
  const [uploading, setUploading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [maskStatus, setMaskStatus] = useState<{ message: string; error?: boolean } | null>(null);
  const [savingSide, setSavingSide] = useState<"target" | "reference" | null>(null);
  const [collectionSide, setCollectionSide] = useState<"target" | "reference" | null>(null);
  const closeCollection = useCallback(() => setCollectionSide(null), []);
  const input = useRef<HTMLInputElement>(null);
  const useReferenceId = useId();
  const ticket = useRef(0);
  useEffect(() => () => { ticket.current++; }, []);
  useEffect(() => { useUpscaleStore.getState().touchSession(sessionKey); }, [sessionKey]);
  useEffect(() => {
    const store = useUpscaleStore.getState;
    const reset = () => store().setModifiers({ ctrl: false, shift: false, space: false });
    const keydown = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('input:not([type="checkbox"]), textarea, select, [contenteditable="true"]')) return;
      const isSpace = event.code === "Space" || event.key === " ";
      store().setModifiers({ ctrl: event.ctrlKey, shift: event.shiftKey, ...(isSpace ? { space: true } : {}) });
      if (isSpace && target?.closest('[data-upscale-viewport]')) event.preventDefault();
      // Cmd on macOS, Ctrl elsewhere. modifiers.ctrl stays Ctrl-only because it switches the selection mode.
      const command = event.ctrlKey || event.metaKey;
      if (command && (event.code === "KeyZ" || event.key.toLowerCase() === "z")) {
        event.preventDefault();
        if (event.shiftKey) store().redo(sessionKey); else store().undo(sessionKey);
        return;
      }
      if (!store().drafts[sessionKey]?.useReference) return;
      if (command && event.shiftKey && (event.code === "KeyI" || event.key.toLowerCase() === "i")) {
        event.preventDefault(); store().invertSelection(sessionKey); return;
      }
      if (command && (event.code === "KeyD" || event.key.toLowerCase() === "d")) {
        event.preventDefault(); store().clearSelection(sessionKey); return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const key = event.code.startsWith("Key") ? event.code.slice(3).toLowerCase() : event.key.toLowerCase();
      const tool = tools.find(tool => tool.key === key);
      if (tool) { event.preventDefault(); store().setOptions({ tool: tool.value }); }
    };
    const keyup = (event: KeyboardEvent) => store().setModifiers({ ctrl: event.ctrlKey, shift: event.shiftKey, ...(event.code === "Space" || event.key === " " ? { space: false } : {}) });
    window.addEventListener("keydown", keydown); window.addEventListener("keyup", keyup); window.addEventListener("blur", reset);
    return () => { window.removeEventListener("keydown", keydown); window.removeEventListener("keyup", keyup); window.removeEventListener("blur", reset); reset(); };
  }, [sessionKey]);
  async function saveMask(side: "target" | "reference") {
    const mask = side === "target" ? draft.targetMask : draft.referenceMask;
    if (side === "reference" && !draft.reference) return;
    setSavingSide(side);
    setMaskStatus(null);
    try {
      const target = draft.target;
      const saved = await useMaskCollectionStore.getState().save(side === "target"
        ? target ? { side, name: target.name, image: target.original, src: target.src, mask } : { side, name: title, src, mask }
        : { side, name: draft.reference!.name, image: draft.reference!.original, src: draft.reference!.src, mask });
      setMaskStatus(saved ? { message: `${side === "target" ? "대상" : "참고"} 이미지와 마스크를 마스크 모음에 저장했습니다.` } : { message: "저장할 마스크 영역이 없습니다.", error: true });
    } catch {
      setMaskStatus({ message: "마스크를 저장하지 못했습니다.", error: true });
    } finally {
      setSavingSide(null);
    }
  }
  const maskActions = (side: "target" | "reference") => {
    const mask = side === "target" ? draft.targetMask : draft.referenceMask;
    const ready = maskHasSelection(mask) && (side === "target" || Boolean(draft.reference));
    return <><TooltipIconAction caption={`마스크 모음에서 ${side === "target" ? "대상" : "참고"} 이미지와 마스크 가져오기`} disabled={importing} onClick={() => setCollectionSide(side)}><FolderOpen /></TooltipIconAction><TooltipIconAction caption={`${side === "target" ? "대상" : "참고"} 이미지와 마스크 저장`} disabled={!ready || savingSide !== null} aria-busy={savingSide === side} onClick={() => { void saveMask(side); }}><Save /></TooltipIconAction></>;
  };
  async function importPair(side: "target" | "reference", entry: MaskCollectionEntry) {
    setCollectionSide(null);
    setMaskStatus(null);
    setImporting(true);
    const current = ++ticket.current;
    try {
      const response = await fetch(entry.imageUrl, { credentials: "same-origin" });
      if (!response.ok) throw new Error("저장된 이미지를 불러오지 못했습니다.");
      const original = await response.blob();
      // Same reduced editor copy as an uploaded reference; SR still sends the stored original.
      const [blob, mask] = await Promise.all([prepareReferenceImage(original), decodeStoredMask(entry)]);
      if (ticket.current !== current) return;
      useUpscaleStore.getState().importMaskPair(sessionKey, side, { id: referenceId(), src: URL.createObjectURL(blob), name: entry.name, original }, mask);
      setMaskStatus({ message: `${side === "target" ? "대상" : "참고"} 이미지와 마스크를 '${entry.name}'(으)로 교체했습니다.` });
    } catch {
      if (ticket.current === current) setMaskStatus({ message: "저장된 이미지를 열지 못했습니다.", error: true });
    } finally {
      if (ticket.current === current) setImporting(false);
    }
  }
  async function upload(file?: File) {
    if (!file) return;
    const current = ++ticket.current;
    setError("");
    if (!/^image\/(png|jpeg|webp|avif|gif)$/.test(file.type)) { setError("PNG, JPG, WebP, AVIF 또는 GIF 이미지를 선택해주세요."); return; }
    if (file.size > 20 * 1024 * 1024) { setError("20MB 이하의 이미지를 선택해주세요."); return; }
    setUploading(true);
    try {
      const blob = await prepareReferenceImage(file);
      if (ticket.current !== current) return;
      // The store revokes this URL once no draft or undo entry references it.
      // The editor uses the reduced copy; ref-sr sends the original file at full resolution.
      setReference(sessionKey, { id: referenceId(), src: URL.createObjectURL(blob), name: file.name, original: file });
    } catch { if (ticket.current === current) setError("이미지를 열지 못했습니다. 다른 파일을 선택해주세요."); }
    finally { if (ticket.current === current) setUploading(false); }
  }
  return <Body role="tabpanel" id="upscale-content" aria-labelledby="upscale-tab">
    <Heading><EditableTitle label="이미지 제목" value={title} onSave={onRename} /></Heading>
    <Scroll>
    <Section aria-label="참고 이미지"><ReferenceRow>
      <ReferenceLabel htmlFor={useReferenceId}>참고 이미지 사용</ReferenceLabel>
      {draft.useReference && <Slot><span title={draft.reference?.name}>{uploading ? "불러오는 중…" : draft.reference?.name ?? "이미지 선택"}</span>
        <TooltipIconAction caption={draft.reference ? "참고 이미지 교체" : "참고 이미지 업로드"} disabled={uploading} onClick={() => input.current?.click()}><UpscaleIcon $name="album" /></TooltipIconAction>
        <TooltipIconAction caption="참고 이미지 삭제" disabled={!draft.reference || uploading} onClick={() => { ticket.current++; setReference(sessionKey, null); setError(""); }}><X /></TooltipIconAction>
      </Slot>}
      <ReferenceToggle id={useReferenceId} type="checkbox" checked={draft.useReference} onChange={event => setUseReference(sessionKey, event.target.checked)} />
    </ReferenceRow><input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/avif,image/gif" hidden aria-label="참고 이미지 파일 선택" onChange={event => { void upload(event.target.files?.[0]); event.target.value = ""; }} />
      {error && <ErrorMessage role="alert">{error}</ErrorMessage>}
      <ModeGuide mode={draft.useReference ? "reference" : "plain"} />
    </Section>
    {draft.useReference && <>
      <Section aria-label="선택 도구"><h4>선택 도구</h4><SegmentPicker label="선택 도구" value={options.tool} items={tools} onChange={tool => setOptions({ tool })} />
        <Options>{options.tool !== "pan" && <>
          <CaptionedRow label="작성 방법" caption={CAPTIONS.mode}>{describedBy => <SegmentPicker label="작성 방법" describedBy={describedBy} value={effectiveMode} items={modes} onChange={mode => setOptions({ mode })} />}</CaptionedRow>
          {options.tool === "lasso" && <CaptionedRow label="영역 작성 방법" caption={CAPTIONS.lassoMethod}>{describedBy => <SegmentPicker label="영역 작성 방법" describedBy={describedBy} value={options.lassoMethod} items={lassoMethods} onChange={lassoMethod => setOptions({ lassoMethod })} />}</CaptionedRow>}
          {(options.tool === "rectangle" || options.tool === "ellipse") && <CaptionedCheckbox caption={CAPTIONS.rotateAfter} checked={options.rotateAfter} onChange={event => setOptions({ rotateAfter: event.target.checked })}>확정 후 각도 조정</CaptionedCheckbox>}
          {options.tool === "wand" && <><ColorTolerance caption={CAPTIONS.tolerance} value={options.tolerance} onChange={tolerance => setOptions({ tolerance })} /><CaptionedCheckbox caption={CAPTIONS.contiguous} checked={options.contiguous} onChange={event => setOptions({ contiguous: event.target.checked })}>인접 픽셀 선택</CaptionedCheckbox></>}
          <CaptionedCheckbox caption={CAPTIONS.antialias} checked={options.antialias} onChange={event => setOptions({ antialias: event.target.checked })}>안티앨리어싱</CaptionedCheckbox>
        </>}</Options>
      </Section>
      <Section aria-label="마스크"><h4>마스크</h4><Masks><MaskPreview mask={draft.targetMask} label="대상 이미지" actions={maskActions("target")} /><MaskPreview mask={draft.referenceMask} label="참고 이미지" actions={maskActions("reference")} /></Masks>
        {collectionSide ? <MaskCollectionModal title={collectionSide === "target" ? "대상 이미지" : "참고 이미지"} onClose={closeCollection} onSelect={entry => { void importPair(collectionSide, entry); }} /> : null}
        {maskStatus ? <ResultMessage role={maskStatus.error ? "alert" : "status"}>{maskStatus.message}</ResultMessage> : null}
      </Section>
    </>}
    {/* Below the masks in reference mode, right after the introduction otherwise; Section adds the divider. */}
    <Section aria-label="배율"><CaptionedRow label="배율" caption={CAPTIONS.scale}>{describedBy => <ScaleDropdown label="해상도 개선 배율" describedBy={describedBy} value={scale} disabled={running} onChange={setScale} />}</CaptionedRow>
      {/* ref-sr's outside_blur works on the area outside the target mask, so it applies only with a reference. */}
      <CaptionedCheck label="배경 부드럽게" checked={outsideBlur} disabled={running || !draft.useReference} onChange={event => setOutsideBlur(event.target.checked)}
        caption={`선택한 제품 외 영역의 지저분한 질감을 살짝 누그러뜨립니다. 배경의 실제 무늬도 약간 부드러워질 수 있습니다.${draft.useReference ? "" : " 참고 이미지를 사용할 때 적용됩니다."}`} />
    </Section>
    </Scroll>
    <Footer>
      {result?.status === "error" ? <ResultMessage role="alert">{result.message}</ResultMessage> : null}
      {result?.status === "done" && result.open && mockMode ? <ResultMessage role="status">목업 해상도 개선 결과를 표시하고 있습니다.</ResultMessage> : null}
      {!running && blocker ? <ResultMessage role="status">{blocker}</ResultMessage> : null}
      {result?.status === "done" && !result.open ? <SecondaryAction type="button" onClick={() => useUpscaleStore.getState().openResult(sessionKey)}>마지막 개선 결과 보기</SecondaryAction> : null}
      {running ? <SecondaryAction type="button" onClick={() => useUpscaleStore.getState().cancelSuperResolution(sessionKey)}>해상도 개선 취소</SecondaryAction> : null}
      {/* Same primary button as 생성하기 / 다시 생성 / 재평가, including its hover and disabled states. */}
      <PrimaryIconButton type="button" fullWidth height={42} labelClassName="type-xsmall-body" aria-busy={running} disabled={uploading || importing || running || Boolean(blocker)} onClick={improve}>
        {running ? "해상도 개선 중..." : "해상도 개선"}
      </PrimaryIconButton>
    </Footer>
  </Body>;
}
