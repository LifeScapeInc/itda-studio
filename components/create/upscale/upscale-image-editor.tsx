"use client";

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import styled from "styled-components";
import { TooltipIconAction } from "@/components/ui/tooltip-icon-action";
import { appendLassoPoint, combineMasks, maskHasSelection, maskSize, maskOutline, pointInImage, selectColor, selectionCursor, selectionMode, shapeBounds, snapPolygon, type ImagePoint, type MaskBitmap, type SelectionMode } from "@/system/create/upscale-mask";
import { drawMaskOverlay, rasterSelection, type SelectionShape } from "@/system/create/upscale-canvas";
import { useUpscaleStore, type SelectionOptions } from "@/stores/useUpscaleStore";

const Column = styled.section`display: flex; flex-direction: column; flex: 1; min-width: 0; min-height: 0; > h3 { font-size: 12px; font-weight: 500; margin: 18px 24px 0; } & + & { border-left: 1px solid var(--color-border); }`;
const Viewport = styled.div<{ $cursor: string }>`position: relative; flex: 1; min-width: 0; min-height: 180px; overflow: hidden; touch-action: none; cursor: ${({ $cursor }) => $cursor}; border: 0; outline: none; &:focus, &:focus-visible { outline: none; box-shadow: none; }`;
const Plane = styled.div`position: absolute; left: 0; top: 0; transform-origin: 0 0; pointer-events: none; img, canvas, svg { position: absolute; inset: 0; width: 100%; height: 100%; } img { user-select: none; }`;
const OutlineCanvas = styled.canvas`position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none;`;
const Footer = styled.footer`display: grid; grid-template-columns: 132px minmax(0, 1fr) 132px; align-items: center; box-sizing: border-box; height: 40px; min-height: 40px; max-height: 40px; flex: 0 0 40px; gap: 4px; padding: 4px 8px 8px;`;
const Tools = styled.div`grid-column: 3; display: flex; align-items: center; justify-content: flex-end; justify-self: end; gap: 4px; font-size: 12px;`;
const Hint = styled.p`grid-column: 2; min-width: 0; margin: 0; padding: 4px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: 11px; color: var(--color-label-studio-comment); pointer-events: none; text-align: center;`;
const Message = styled.div`display: grid; flex: 1; place-items: center; padding: 24px; color: var(--color-label-studio-comment); font-size: 13px; text-align: center;`;

type Gesture = SelectionShape & { phase: "draw" | "polygon" | "ready" | "rotate"; startAngle: number; hover?: ImagePoint; snapped?: boolean; anchor?: ImagePoint; mode: SelectionMode; base: MaskBitmap | null; historyRevision: number };
type View = { scale: number; x: number; y: number };
const limit = (scale: number) => Math.max(.25, Math.min(8, scale));
const distance = (a: ImagePoint, b: ImagePoint) => Math.hypot(a.x - b.x, a.y - b.y);
const readOptions = () => useUpscaleStore.getState().options;
const ACCESS_ERROR = "이미지를 편집할 수 없습니다. 이미지 접근 권한을 확인해주세요.";

/* ── 이미지 캐시: src당 한 번만 fetch·디코드, rgba는 요술봉 첫 사용 시 생성 ── */

type EditorImage = { width: number; height: number; image: HTMLImageElement; rgba?: Uint8ClampedArray };
const IMAGE_CACHE_LIMIT = 4;
const imageCache = new Map<string, Promise<EditorImage>>();

function loadEditorImage(src: string): Promise<EditorImage> {
  const cached = imageCache.get(src);
  if (cached) { imageCache.delete(src); imageCache.set(src, cached); return cached; }
  const promise = new Promise<EditorImage>((resolve, reject) => {
    // <img>와 같은 crossOrigin 모드라 브라우저 캐시 항목을 공유한다.
    const image = new Image(); image.crossOrigin = "anonymous"; image.decoding = "async";
    image.onload = () => resolve({ ...maskSize(image.naturalWidth, image.naturalHeight), image });
    image.onerror = () => reject(new Error("image load failed"));
    image.src = src;
  });
  promise.catch(() => { if (imageCache.get(src) === promise) imageCache.delete(src); });
  imageCache.set(src, promise);
  while (imageCache.size > IMAGE_CACHE_LIMIT) {
    const [oldest, evicted] = imageCache.entries().next().value!;
    imageCache.delete(oldest);
    evicted.then(entry => { entry.rgba = undefined; }, () => undefined);
  }
  return promise;
}

function editorRgba(entry: EditorImage): Uint8ClampedArray {
  if (entry.rgba) return entry.rgba;
  const canvas = document.createElement("canvas"); canvas.width = entry.width; canvas.height = entry.height;
  try {
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    context.drawImage(entry.image, 0, 0, entry.width, entry.height);
    entry.rgba = context.getImageData(0, 0, entry.width, entry.height).data;
    return entry.rgba;
  } finally { canvas.width = 0; canvas.height = 0; }
}

/* ── 점선(marching ants): 두 편집기가 rAF 하나를 ~10fps로 공유, 탭이 숨겨지면 정지 ── */

const ANTS_INTERVAL = 100, ANTS_SPEED = 14 / 2000, ANTS_PERIOD = 14;
/** 이 이상이면 매 프레임 다시 그리는 비용이 커서 점선을 멈춰 둔다. */
const ANTS_MAX_SEGMENTS = 20000;
const antsListeners = new Set<(offset: number) => void>();
let antsFrame = 0, antsLast = 0;
const antsOffset = (time: number) => -((time * ANTS_SPEED) % ANTS_PERIOD);
function antsTick(time: number) {
  antsFrame = 0;
  if (document.hidden || !antsListeners.size) return;
  if (time - antsLast >= ANTS_INTERVAL) { antsLast = time; const offset = antsOffset(time); antsListeners.forEach(listener => listener(offset)); }
  antsFrame = requestAnimationFrame(antsTick);
}
function antsVisibility() {
  if (document.hidden) { if (antsFrame) cancelAnimationFrame(antsFrame); antsFrame = 0; }
  else if (!antsFrame && antsListeners.size) antsFrame = requestAnimationFrame(antsTick);
}
function subscribeAnts(listener: (offset: number) => void) {
  antsListeners.add(listener);
  if (antsListeners.size === 1) document.addEventListener("visibilitychange", antsVisibility);
  antsVisibility();
  return () => {
    antsListeners.delete(listener);
    if (antsListeners.size) return;
    document.removeEventListener("visibilitychange", antsVisibility);
    if (antsFrame) cancelAnimationFrame(antsFrame);
    antsFrame = 0;
  };
}
const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
function countSegments(path: string) {
  let count = 0;
  for (let i = 0; i < path.length; i++) { const c = path.charCodeAt(i); if (c === 76 /* L */ || c === 77 /* M */) count++; }
  return count;
}

/* ── 편집기 ── */

type EditorProps = {
  sessionKey: string; src: string; label: string; side: "target" | "reference"; mask: MaskBitmap | null;
  /** 호환용으로 받기만 한다. 편집기는 필요한 옵션 필드만 스토어에서 직접 구독한다. */
  options?: SelectionOptions;
  editable: boolean; onChange: (mask: MaskBitmap | null) => void;
};

function UpscaleImageEditorBase({ sessionKey, src, label, side, mask, editable, onChange }: EditorProps) {
  const [result, setResult] = useState<{ src: string; image?: EditorImage; error?: string } | null>(null);
  useEffect(() => {
    let active = true;
    loadEditorImage(src).then(image => { if (active) setResult({ src, image }); }, () => { if (active) setResult({ src, error: "이미지를 불러오지 못했습니다." }); });
    return () => { active = false; };
  }, [src]);
  const current = result?.src === src ? result : null, loaded = current?.image, error = current?.error;
  const onError = (message: string) => setResult({ src, error: message });
  return <Column aria-label={`${label} 영역 편집`}><h3>{label}</h3>{error ? <Message role="alert">{error}</Message> : loaded ? <EditorSurface sessionKey={sessionKey} src={src} label={label} side={side} loaded={loaded} mask={mask} editable={editable} onChange={onChange} onError={onError} /> : <Message role="status">이미지를 불러오는 중…</Message>}</Column>;
}

// options는 필드 셀렉터로 직접 구독하고, onChange는 같은 세션·같은 면이면 동작이 같으므로
// (UpscaleStage가 렌더마다 새 화살표 함수를 만듦) 두 prop의 새 참조만으로는 다시 렌더하지 않는다.
export const UpscaleImageEditor = memo(UpscaleImageEditorBase, (a, b) =>
  a.sessionKey === b.sessionKey && a.src === b.src && a.label === b.label && a.side === b.side && a.mask === b.mask && a.editable === b.editable);

const selectionStroke = { stroke: "var(--color-main-neutral-light)", strokeWidth: 2, strokeDasharray: "8 6", vectorEffect: "non-scaling-stroke" as const };
const pointList = (points: ImagePoint[]) => points.map(p => `${p.x},${p.y}`).join(" ");

function DraftShape({ gesture, scale, polylineRef }: { gesture: Gesture; scale: number; polylineRef: RefObject<SVGPolylineElement | null> }) {
  const style = { fill: "rgb(255 255 255 / 8%)", ...selectionStroke }, points = gesture.points;
  if ((gesture.tool === "rectangle" || gesture.tool === "ellipse") && points.length > 1) {
    const a = points[0], b = points.at(-1)!, cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
    return <g transform={`rotate(${gesture.angle * 180 / Math.PI} ${cx} ${cy})`}>{gesture.tool === "rectangle" ? <rect x={Math.min(a.x, b.x)} y={Math.min(a.y, b.y)} width={Math.abs(a.x - b.x)} height={Math.abs(a.y - b.y)} {...style} /> : <ellipse cx={cx} cy={cy} rx={Math.abs(a.x - b.x) / 2} ry={Math.abs(a.y - b.y) / 2} {...style} />}</g>;
  }
  const line = gesture.hover ? [...points, gesture.hover] : points;
  return <>{gesture.paths.map((path, i) => <polygon key={i} points={pointList(path)} {...style} />)}<polyline ref={polylineRef} points={pointList(line)} {...style} />{gesture.snapped && points[0] && <circle cx={points[0].x} cy={points[0].y} r={4 / scale} fill="var(--color-main-neutral-light)" />}</>;
}

/** 진행 중인 올가미 점. 상태 대신 여기에 쌓고 rAF마다 polyline 속성만 갱신한다. */
type LiveLasso = { points: ImagePoint[]; text: string; drawn: number };
type Size = { width: number; height: number };
function originOf(viewport: Size, image: Size, view: View) {
  const scale = Math.max(.001, Math.min((viewport.width - 48) / image.width, (viewport.height - 48) / image.height)) * view.scale;
  return { scale, x: viewport.width / 2 + view.x - image.width * scale / 2, y: viewport.height / 2 + view.y - image.height * scale / 2 };
}
const planeTransform = (o: ReturnType<typeof originOf>) => `translate(${o.x}px, ${o.y}px) scale(${o.scale})`;
const groupTransform = (o: ReturnType<typeof originOf>) => `translate(${o.x} ${o.y}) scale(${o.scale})`;
const noop = () => undefined;

function EditorSurface({ sessionKey, src, label, side, loaded, mask, editable, onChange, onError }: {
  sessionKey: string; src: string; label: string; side: "target" | "reference"; loaded: EditorImage; mask: MaskBitmap | null; editable: boolean; onChange: (mask: MaskBitmap | null) => void; onError: (message: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null), overlay = useRef<HTMLCanvasElement>(null), outlineCanvas = useRef<HTMLCanvasElement>(null);
  const plane = useRef<HTMLDivElement>(null), draftGroup = useRef<SVGGElement>(null), zoomLabel = useRef<HTMLSpanElement>(null), polyline = useRef<SVGPolylineElement>(null);

  // 필드 단위 구독: 허용 오차·안티앨리어싱 등은 이벤트 시점에 getState()로 읽는다.
  const tool = useUpscaleStore(state => state.options.tool);
  const baseMode = useUpscaleStore(state => state.options.mode);
  const lassoMethod = useUpscaleStore(state => state.options.lassoMethod);
  const space = useUpscaleStore(state => state.modifiers.space);
  const ctrl = useUpscaleStore(state => state.modifiers.ctrl);
  const shift = useUpscaleStore(state => state.modifiers.shift);
  const historyRevision = useUpscaleStore(state => state.historyRevision);

  const [viewport, setViewport] = useState({ width: 1, height: 1 });
  const viewportRef = useRef(viewport);
  // 렌더는 view 상태로, 줌·팬 도중에는 viewRef를 rAF로 DOM에 직접 반영하고 멈추면 상태에 커밋한다.
  const [view, setViewState] = useState<View>({ scale: 1, x: 0, y: 0 });
  const viewRef = useRef(view);
  const [pending, setPendingState] = useState<Gesture | null>(null);
  const gesture = editable && pending?.tool === tool && pending.base === mask && pending.historyRevision === historyRevision ? pending : null;
  const lasso = useRef<LiveLasso | null>(null);
  const queued = useRef<Gesture | null | undefined>(undefined);
  const frame = useRef(0);
  const drag = useRef<ImagePoint | null>(null);
  const lastPointer = useRef<ImagePoint | null>(null);
  const panSession = useRef(false);
  const [dragging, setDragging] = useState(false);

  const liveOrigin = () => originOf(viewportRef.current, loaded, viewRef.current);
  const currentScale = () => liveOrigin().scale;

  /* 선택 경계: 화면 해상도 canvas에 그린다. */
  const outline = useMemo(() => {
    const d = maskOutline(mask);
    return d ? { path: new Path2D(d), animate: countSegments(d) <= ANTS_MAX_SEGMENTS } : null;
  }, [mask]);
  const ants = useRef({ offset: 0, color: "" });
  const drawn = useRef<{ outline: typeof outline; key: string } | null>(null);
  const drawOutline = () => {
    const canvas = outlineCanvas.current; if (!canvas) return;
    const dpr = window.devicePixelRatio || 1, size = viewportRef.current, o = liveOrigin();
    const key = `${size.width}x${size.height}@${dpr}|${o.scale},${o.x},${o.y}|${ants.current.offset}`;
    if (drawn.current?.outline === outline && drawn.current.key === key) return;
    drawn.current = { outline, key };
    const width = Math.max(1, Math.round(size.width * dpr)), height = Math.max(1, Math.round(size.height * dpr));
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    const context = canvas.getContext("2d")!;
    context.setTransform(1, 0, 0, 1, 0, 0); context.clearRect(0, 0, width, height);
    if (!outline) return;
    if (!ants.current.color) ants.current.color = getComputedStyle(canvas).getPropertyValue("--color-main-neutral-light").trim() || "#fff";
    context.setTransform(dpr * o.scale, 0, 0, dpr * o.scale, dpr * o.x, dpr * o.y);
    // 변환 뒤 사용자 좌표 단위라 화면상 2px·8/6 점선이 되도록 scale로 나눈다(non-scaling-stroke와 같음).
    context.lineWidth = 2 / o.scale; context.setLineDash([8 / o.scale, 6 / o.scale]); context.lineDashOffset = ants.current.offset / o.scale;
    context.strokeStyle = ants.current.color; context.stroke(outline.path);
  };
  const drawOutlineRef = useRef<() => void>(noop);
  useEffect(() => {
    ants.current.color = "";
    drawOutlineRef.current();
    if (!outline?.animate || reducedMotion()) return;
    return subscribeAnts(offset => { ants.current.offset = offset; drawOutlineRef.current(); });
  }, [outline]);

  /* 뷰(줌·팬): 이벤트마다 리렌더하지 않고 rAF 한 번에 transform만 갱신, 입력이 멈추면 상태에 커밋한다. */
  const viewFrame = useRef(0), viewSettle = useRef(0);
  const applyView = () => {
    const o = liveOrigin();
    if (plane.current) plane.current.style.transform = planeTransform(o);
    draftGroup.current?.setAttribute("transform", groupTransform(o));
    if (zoomLabel.current) zoomLabel.current.textContent = `${Math.round(viewRef.current.scale * 100)}%`;
    drawOutline();
  };
  const applyViewRef = useRef<() => void>(noop);
  const setView = (update: (previous: View) => View) => {
    viewRef.current = update(viewRef.current);
    if (!viewFrame.current) viewFrame.current = requestAnimationFrame(() => { viewFrame.current = 0; applyViewRef.current(); });
    clearTimeout(viewSettle.current);
    viewSettle.current = window.setTimeout(() => setViewState(viewRef.current), 150);
  };

  /* 제스처 상태: 이동 중 갱신은 프레임당 한 번만 커밋한다. */
  const flushFrame = () => {
    frame.current = 0;
    const live = lasso.current;
    if (live && polyline.current && live.drawn !== live.points.length) {
      for (let i = live.drawn; i < live.points.length; i++) live.text += ` ${live.points[i].x},${live.points[i].y}`;
      live.drawn = live.points.length;
    }
    if (live && polyline.current && polyline.current.getAttribute("points") !== live.text) {
      polyline.current.setAttribute("points", live.text);
    }
    if (queued.current !== undefined) { const next = queued.current; queued.current = undefined; setPendingState(next); }
  };
  const flushRef = useRef<() => void>(noop);
  // 렌더 밖(rAF·타이머)에서 쓰는 콜백과 값을 최신으로 맞추고, 상태보다 앞선 뷰를 DOM에 다시 반영한다.
  useLayoutEffect(() => {
    viewportRef.current = viewport;
    drawOutlineRef.current = drawOutline; applyViewRef.current = applyView; flushRef.current = flushFrame;
    applyView();
  });
  const schedule = () => { if (!frame.current) frame.current = requestAnimationFrame(() => flushRef.current()); };
  const queuePending = (next: Gesture | null) => { queued.current = next; schedule(); };
  const setPending = (next: Gesture | null) => { queued.current = undefined; if (!next || next.phase !== "draw" || next.tool !== "lasso") lasso.current = null; setPendingState(next); };
  const startLasso = (points: ImagePoint[]) => { lasso.current = { points, text: pointList(points), drawn: points.length }; };
  const livePoints = (g: Gesture) => g.phase === "draw" && g.tool === "lasso" && lasso.current ? lasso.current.points : g.points;
  useEffect(() => () => { cancelAnimationFrame(frame.current); cancelAnimationFrame(viewFrame.current); clearTimeout(viewSettle.current); }, []);

  useEffect(() => { useUpscaleStore.getState().setImageSize(sessionKey, side, { src, width: loaded.width, height: loaded.height }); }, [sessionKey, side, src, loaded.width, loaded.height]);
  useEffect(() => {
    const node = ref.current; if (!node) return;
    const observer = new ResizeObserver(() => setViewport(previous => previous.width === node.clientWidth && previous.height === node.clientHeight ? previous : { width: node.clientWidth, height: node.clientHeight }));
    observer.observe(node);
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = node.getBoundingClientRect();
      const x = event.clientX - rect.left - rect.width / 2, y = event.clientY - rect.top - rect.height / 2;
      setView(previous => { const next = limit(previous.scale * Math.exp(-event.deltaY * .002)), ratio = next / previous.scale; return { scale: next, x: x - (x - previous.x) * ratio, y: y - (y - previous.y) * ratio }; });
    };
    node.addEventListener("wheel", wheel, { passive: false });
    return () => { observer.disconnect(); node.removeEventListener("wheel", wheel); };
    // setView는 ref와 안정적인 setter만 다루므로 최초 핸들러로 충분하다.
  }, []);

  // 마스크 오버레이: 선택이 없던 상태에서 계속 없으면(bbox로 O(1) 판정) 캔버스를 다시 할당하지 않고 숨겨 둔다.
  const selected = maskHasSelection(mask);
  const overlayEmpty = useRef(false);
  useEffect(() => {
    if (!overlay.current || (!selected && overlayEmpty.current)) return;
    drawMaskOverlay(overlay.current, mask, loaded.width, loaded.height); overlayEmpty.current = !selected;
  }, [mask, selected, loaded, editable]);

  const imagePoint = (rect: DOMRect, clientX: number, clientY: number): ImagePoint => pointInImage({ x: clientX - rect.left, y: clientY - rect.top }, viewportRef.current, loaded, viewRef.current);
  const point = (event: ReactPointerEvent<HTMLDivElement>) => imagePoint(event.currentTarget.getBoundingClientRect(), event.clientX, event.clientY);
  const inside = (p: ImagePoint) => p.x >= 0 && p.x < loaded.width && p.y >= 0 && p.y < loaded.height;
  const clamp = (p: ImagePoint) => ({ x: Math.max(0, Math.min(loaded.width, p.x)), y: Math.max(0, Math.min(loaded.height, p.y)) });
  const commit = (shape: SelectionShape & { mode?: SelectionMode }) => {
    const options = readOptions();
    const next = rasterSelection(shape, loaded.width, loaded.height, options.antialias);
    onChange(combineMasks(mask, next, shape.mode ?? options.mode)); setPending(null);
  };
  const resetView = () => setView(() => ({ scale: 1, x: 0, y: 0 }));
  const modeFor = (event: { ctrlKey: boolean; shiftKey: boolean }) => selectionMode(baseMode, tool, event.ctrlKey, event.shiftKey);
  const drawingSelection = gesture?.phase === "draw";
  const toolCursor = selectionCursor(tool, selectionMode(baseMode, tool, ctrl, shift));
  const cursor = space && !drawingSelection ? dragging ? "grabbing" : "grab" : !editable || tool === "pan" ? "default" : toolCursor;
  const drawPoints = (g: Gesture, p: ImagePoint, ctrlKey: boolean, shiftKey: boolean) => shapeBounds(g.anchor ?? g.points[0], p, ctrlKey, shiftKey);
  const multipleLasso = tool === "lasso" && lassoMethod === "multiple";
  const help = gesture?.phase === "rotate" ? "마우스로 각도 조정 · 클릭 또는 Enter로 확정"
    : tool === "polygon" ? "클릭 추가 · 우클릭 되돌리기 · Enter/시작점 확정 · Esc 취소"
    : multipleLasso ? "드래그로 이어 그리기 · Enter/시작점 확정 · Esc 취소" : null;
  const rendered = originOf(viewport, loaded, view);
  return <><Viewport ref={ref} $cursor={cursor} data-upscale-viewport tabIndex={0} aria-label={`${label} · 확대 및 영역 선택`}
    onFocus={() => useUpscaleStore.getState().setActiveSide(side)}
    onPointerDown={event => {
      if (event.button !== 0) return;
      event.preventDefault(); event.currentTarget.focus();
      lastPointer.current = { x: event.clientX, y: event.clientY };
      panSession.current = false;
      if (useUpscaleStore.getState().modifiers.space && !drawingSelection) {
        panSession.current = true;
        drag.current = { x: event.clientX, y: event.clientY }; setDragging(true); event.currentTarget.setPointerCapture(event.pointerId); return;
      }
      if (!editable || tool === "pan") return;
      const p = point(event); if (!inside(p)) return;
      if (gesture?.phase === "rotate") { commit(queued.current ?? gesture); return; }
      if (tool === "wand") {
        const options = readOptions(), mode = modeFor(event);
        let rgba: Uint8ClampedArray;
        try { rgba = editorRgba(loaded); } catch { onError(ACCESS_ERROR); return; }
        onChange(combineMasks(mask, selectColor(rgba, loaded.width, loaded.height, p.x, p.y, options.tolerance, options.contiguous, options.antialias), mode)); return;
      }
      if (tool === "polygon") {
        const snapped = snapPolygon(gesture?.points ?? [], p, currentScale());
        if (gesture && snapped === gesture.points[0]) { commit({ ...gesture, mode: modeFor(event) }); return; }
        setPending({ tool: "polygon", phase: "polygon", points: [...(gesture?.points ?? []), p], paths: [], angle: 0, startAngle: 0, mode: modeFor(event), base: mask, historyRevision }); return;
      }
      if (multipleLasso && gesture?.phase === "ready") {
        const snapped = snapPolygon(gesture.points, p, currentScale());
        if (snapped === gesture.points[0]) { commit({ ...gesture, mode: modeFor(event) }); return; }
        const points = appendLassoPoint(gesture.points, p);
        setPending({ ...gesture, phase: "draw", points, hover: undefined, snapped: false }); startLasso(points.slice());
      } else {
        setPending({ tool, phase: "draw", points: [p], anchor: p, paths: [], angle: 0, startAngle: 0, mode: modeFor(event), base: mask, historyRevision });
        if (tool === "lasso") startLasso([p]);
      }
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={event => {
      const pointer = { x: event.clientX, y: event.clientY };
      const previousPointer = lastPointer.current;
      lastPointer.current = pointer;
      // A selection drag keeps ownership until release; Space only pans outside it.
      if (!drawingSelection && useUpscaleStore.getState().modifiers.space && (event.buttons & 1)) {
        const start = drag.current ?? previousPointer ?? pointer;
        drag.current = pointer; panSession.current = true; if (!dragging) setDragging(true);
        event.currentTarget.setPointerCapture(event.pointerId);
        setView(previous => ({ ...previous, x: previous.x + pointer.x - start.x, y: previous.y + pointer.y - start.y }));
        return;
      }
      if (drag.current) { drag.current = null; setDragging(false); return; }
      const current = queued.current === undefined ? gesture : queued.current;
      if (!current) return;
      if (current.phase === "draw" && current.tool === "lasso" && lasso.current) {
        // 진행 중인 올가미: 점은 ref에 쌓고 화면은 rAF에서 polyline 속성만 갱신한다.
        const live = lasso.current, rect = event.currentTarget.getBoundingClientRect();
        const samples = event.nativeEvent.getCoalescedEvents?.() ?? [];
        let snapped = false;
        for (const sample of samples.length ? samples : [event.nativeEvent]) {
          const p = clamp(imagePoint(rect, sample.clientX, sample.clientY));
          const next = multipleLasso ? snapPolygon(live.points, p, currentScale()) : p;
          if (distance(next, live.points.at(-1)!) < .5 / currentScale()) continue;
          live.points.push(next); snapped = multipleLasso && next === live.points[0];
        }
        if (snapped !== Boolean(current.snapped)) queuePending({ ...current, snapped });
        schedule(); return;
      }
      const p = clamp(point(event));
      if (current.phase === "polygon" || (multipleLasso && current.phase === "ready")) { const hover = snapPolygon(current.points, p, currentScale()); queuePending({ ...current, hover, snapped: hover === current.points[0] }); return; }
      if (current.phase === "rotate") {
        const a = current.points[0], b = current.points.at(-1)!;
        queuePending({ ...current, angle: Math.atan2(p.y - (a.y + b.y) / 2, p.x - (a.x + b.x) / 2) - current.startAngle }); return;
      }
      if (current.phase === "draw" && current.tool !== "lasso") queuePending({ ...current, points: drawPoints(current, p, event.ctrlKey, event.shiftKey) });
    }}
    onPointerUp={event => {
      if (panSession.current || drag.current || dragging) { panSession.current = false; drag.current = null; setDragging(false); return; }
      if (!gesture || gesture.phase !== "draw") return;
      const p = clamp(point(event));
      const points = livePoints(gesture);
      const endpoint = multipleLasso ? snapPolygon(points, p, currentScale()) : p;
      const finished = { ...gesture, mode: modeFor(event), points: gesture.tool === "lasso" ? appendLassoPoint(points, endpoint) : drawPoints(gesture, p, event.ctrlKey, event.shiftKey) };
      if (gesture.tool === "lasso") {
        if (multipleLasso) {
          if (points.length >= 3 && endpoint === points[0]) commit(finished);
          else setPending({ ...finished, phase: "ready", hover: undefined, snapped: false });
          return;
        }
        if (finished.points.length < 3) { setPending(null); return; }
        commit(finished);
      } else {
        const a = finished.points[0], b = finished.points[1];
        if (Math.abs(a.x - b.x) < 1 || Math.abs(a.y - b.y) < 1) { setPending(null); return; }
        if (readOptions().rotateAfter) setPending({ ...finished, phase: "rotate", startAngle: Math.atan2(b.y - a.y, b.x - a.x) });
        else commit(finished);
      }
    }}
    onPointerCancel={() => { panSession.current = false; lastPointer.current = null; drag.current = null; setDragging(false); setPending(null); }}
    onLostPointerCapture={() => { drag.current = null; setDragging(false); }}
    onContextMenu={event => { if (tool === "polygon") { event.preventDefault(); event.stopPropagation(); if (gesture?.phase === "polygon") setPending({ ...gesture, points: gesture.points.slice(0, -1), hover: undefined, snapped: false }); } }}
    onDoubleClick={event => { if (gesture?.tool === "polygon" && gesture.points.length >= 3) commit({ ...gesture, mode: modeFor(event) }); }}
    onBlur={() => { drag.current = null; setDragging(false); }}
    onKeyUp={event => { if (event.code === "Space") { drag.current = null; setDragging(false); } }}
    onKeyDown={event => {
      if ((event.ctrlKey || event.metaKey) && (event.code === "KeyD" || event.key.toLowerCase() === "d")) { event.preventDefault(); event.stopPropagation(); setPending(null); onChange(null); }
      else if (event.code === "Space" || event.key === " ") { event.preventDefault(); const store = useUpscaleStore.getState(); if (!store.modifiers.space) store.setModifiers({ space: true }); }
      else if (event.key === "Escape") { event.stopPropagation(); setPending(null); }
      else if (event.key === "Enter" && gesture) { event.preventDefault(); const points = livePoints(gesture); if (points.length >= 3 || gesture.paths.length || gesture.phase === "rotate") commit({ ...gesture, points: points.slice(), mode: modeFor(event) }); }
      else if (event.key === "Backspace" && gesture?.phase === "polygon") { event.preventDefault(); setPending({ ...gesture, points: gesture.points.slice(0, -1) }); }
      else if (event.key === "0") resetView();
      else if (["+", "=", "-"].includes(event.key)) setView(previous => ({ ...previous, scale: limit(previous.scale * (event.key === "-" ? 1 / 1.2 : 1.2)) }));
    }}>
    <Plane ref={plane} style={{ width: loaded.width, height: loaded.height, transform: planeTransform(rendered) }}>
      {/* API-provided image, not a static design asset. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={label} crossOrigin="anonymous" draggable={false} />
      {editable && <canvas ref={overlay} style={selected ? undefined : { visibility: "hidden" }} />}
    </Plane>
    <OutlineCanvas ref={outlineCanvas} aria-hidden style={outline ? undefined : { display: "none" }} />
    {gesture && <svg viewBox={`0 0 ${viewport.width} ${viewport.height}`} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}>
      <g ref={draftGroup} transform={groupTransform(rendered)}>
        <DraftShape gesture={gesture} scale={rendered.scale} polylineRef={polyline} />
      </g>
    </svg>}
  </Viewport><Footer>
    {help && <Hint role="status">{help}</Hint>}
    <Tools><TooltipIconAction caption={`${label} 축소`} onClick={() => setView(previous => ({ ...previous, scale: limit(previous.scale / 1.2) }))}><ZoomOut /></TooltipIconAction><span ref={zoomLabel} /><TooltipIconAction caption={`${label} 확대`} onClick={() => setView(previous => ({ ...previous, scale: limit(previous.scale * 1.2) }))}><ZoomIn /></TooltipIconAction><TooltipIconAction caption={`${label} 화면에 맞추기`} onClick={resetView}><RotateCcw /></TooltipIconAction></Tools>
  </Footer></>;
}
