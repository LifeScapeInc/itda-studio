"use client";

/* Full-resolution comparison must display the source pixels without Next image optimization. */
/* eslint-disable @next/next/no-img-element */

import { useEffect, useRef, useState } from "react";
import { RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import styled from "styled-components";
import { TooltipIconAction } from "@/components/ui/tooltip-icon-action";

const Viewport = styled.div`
  position: relative; flex: 1; min-width: 0; min-height: 0; overflow: hidden;
  touch-action: none; outline: none; cursor: grab;
  &:active { cursor: grabbing; }
`;
/**
 * Covers the whole viewport so zoomed images can grow past their fitted size;
 * only the viewport clips them. The split is measured across this frame.
 */
const Frame = styled.div`
  position: absolute; inset: 0;
`;
const Layer = styled.div`
  position: absolute; inset: 0; overflow: hidden; pointer-events: none;
  img { position: absolute; left: 50%; top: 50%; display: block; max-width: none; user-select: none; }
`;
const Label = styled.span<{ $right?: boolean }>`
  position: absolute; top: 12px; ${({ $right }) => $right ? "right: 12px" : "left: 12px"};
  padding: 4px 6px; border-radius: 4px; background: var(--color-surface);
  color: var(--color-text); font-size: 12px; pointer-events: none;
`;
const Divider = styled.div`
  position: absolute; top: 0; bottom: 0; width: 24px; transform: translateX(-50%);
  cursor: ew-resize; touch-action: none; outline-offset: -3px;
  &::before { content: ""; position: absolute; left: 50%; height: 100%; width: 1px; background: #fff; box-shadow: 0 0 1px #333; }
  &::after { content: ""; position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); width: 15px; height: 37px; border: 1px solid var(--color-border); border-radius: 5px; background: var(--color-surface); box-shadow: 0 1px 3px #0002; }
`;
const Tools = styled.div`
  position: absolute; right: 12px; bottom: 12px; display: flex; align-items: center;
  gap: 4px; padding: 4px; border: 1px solid var(--color-border); border-radius: 6px;
  background: var(--color-surface); font-size: 12px; cursor: default;
`;
const limit = (scale: number) => Math.max(.25, Math.min(8, scale));
const clampSplit = (value: number) => Math.max(0, Math.min(100, value));

/** Both images share one display geometry; clipping and the slider stay outside the zoom/pan transform. */
export function UpscaleResultViewer({ original, result, title, onClose }: { original: string; result: string; title: string; onClose: () => void }) {
  const viewport = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const [bounds, setBounds] = useState({ width: 0, height: 0 });
  const [image, setImage] = useState({ width: 1, height: 1 });
  const [split, setSplit] = useState(50);
  const [view, setView] = useState({ scale: 1, x: 0, y: 0 });
  const [failed, setFailed] = useState(false);
  const reset = () => setView({ scale: 1, x: 0, y: 0 });
  const zoom = (factor: number) => setView(previous => ({ ...previous, scale: limit(previous.scale * factor) }));
  const fit = Math.max(0, Math.min((bounds.width - 48) / image.width, (bounds.height - 72) / image.height));
  const size = { width: image.width * fit, height: image.height * fit };
  // Centered at the viewport center, then panned and zoomed around the image center (matches the wheel anchor math).
  const imageStyle = {
    width: size.width,
    height: size.height,
    transform: `translate(-50%, -50%) translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
  };
  useEffect(() => {
    const node = viewport.current;
    if (!node) return;
    const observer = new ResizeObserver(() => setBounds({ width: node.clientWidth, height: node.clientHeight }));
    observer.observe(node);
    const wheel = (event: WheelEvent) => {
      if ((event.target as HTMLElement).closest("button")) return;
      event.preventDefault();
      const rect = node.getBoundingClientRect();
      const x = event.clientX - rect.left - rect.width / 2, y = event.clientY - rect.top - rect.height / 2;
      setView(previous => {
        const scale = limit(previous.scale * Math.exp(-event.deltaY * .002));
        const ratio = scale / previous.scale;
        return { scale, x: x - (x - previous.x) * ratio, y: y - (y - previous.y) * ratio };
      });
    };
    node.addEventListener("wheel", wheel, { passive: false });
    return () => { observer.disconnect(); node.removeEventListener("wheel", wheel); };
  }, []);
  const moveSplit = (clientX: number) => {
    const rect = frame.current?.getBoundingClientRect();
    if (rect?.width) setSplit(clampSplit((clientX - rect.left) / rect.width * 100));
  };
  return <Viewport ref={viewport} tabIndex={0} aria-label="개선 결과 비교"
    onPointerDown={event => {
      if (event.button !== 0 || (event.target as HTMLElement).closest('button, [role="slider"]')) return;
      drag.current = { x: event.clientX, y: event.clientY };
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={event => {
      if (!drag.current) return;
      const x = event.clientX - drag.current.x, y = event.clientY - drag.current.y;
      drag.current = { x: event.clientX, y: event.clientY };
      setView(previous => ({ ...previous, x: previous.x + x, y: previous.y + y }));
    }}
    onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }} onLostPointerCapture={() => { drag.current = null; }}
    onKeyDown={event => {
      if (event.key === "Escape") { event.stopPropagation(); onClose(); }
      if ((event.target as HTMLElement).closest('button, [role="slider"]')) return;
      if (event.key === "0") reset();
      if (["+", "=", "-"].includes(event.key)) zoom(event.key === "-" ? 1 / 1.2 : 1.2);
    }}>
    <Frame ref={frame}>
      <Layer style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}><img src={original} alt={`${title} 원본`} draggable={false} onLoad={event => setImage({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} style={imageStyle} onError={() => setFailed(true)} /></Layer>
      <Layer style={{ clipPath: `inset(0 0 0 ${split}%)` }}><img src={result} alt={`${title} 결과`} draggable={false} style={imageStyle} onError={() => setFailed(true)} /></Layer>
      <Label>원본</Label><Label $right>결과</Label>
      <Divider role="slider" tabIndex={0} aria-label="원본·결과 비교 위치" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(split)} aria-valuetext={`원본 ${Math.round(split)}%, 결과 ${Math.round(100 - split)}%`} style={{ left: `${split}%` }}
        onPointerDown={event => { if (event.button !== 0) return; event.stopPropagation(); event.currentTarget.focus(); event.currentTarget.setPointerCapture(event.pointerId); moveSplit(event.clientX); }}
        onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) moveSplit(event.clientX); }}
        onPointerUp={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }}
        onKeyDown={event => {
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
          event.preventDefault(); event.stopPropagation();
          setSplit(previous => event.key === "Home" ? 0 : event.key === "End" ? 100 : clampSplit(previous + (event.key === "ArrowLeft" ? -1 : 1) * (event.shiftKey ? 10 : 1)));
        }} />
    </Frame>
    {failed && <span role="alert">비교 이미지를 불러오지 못했습니다. 닫은 뒤 다시 시도해 주세요.</span>}
    <Tools>
      <TooltipIconAction caption="축소" onClick={() => zoom(1 / 1.2)}><ZoomOut /></TooltipIconAction>
      <span>{Math.round(view.scale * 100)}%</span>
      <TooltipIconAction caption="확대" onClick={() => zoom(1.2)}><ZoomIn /></TooltipIconAction>
      <TooltipIconAction caption="화면에 맞추기" onClick={reset}><RotateCcw /></TooltipIconAction>
    </Tools>
  </Viewport>;
}
