"use client";

import { useEffect, useRef, type ComponentProps } from "react";
import styled from "styled-components";

/** Takes the scroll area's place in its flex parent, so the viewport keeps its own flex/min-height rules. */
const Frame = styled.div`position: relative; display: flex; min-width: 0; min-height: 0; flex: 1; flex-direction: column;`;
const Viewport = styled.div`
  scrollbar-width: none;
  &::-webkit-scrollbar { display: none; }
`;
/** Drawn over the content instead of beside it, and translucent so it does not hide what is under it. */
const Thumb = styled.div`
  position: absolute; top: 0; right: 2px; z-index: 2; width: 6px; border-radius: 3px;
  background: var(--color-label-disabled); opacity: .45; cursor: default; touch-action: none;
  transition: opacity .15s ease, width .15s ease;
  &[hidden] { display: none; }
  &:hover, &[data-dragging] { width: 8px; opacity: .75; }
`;

const MIN_THUMB = 24;

/**
 * A vertical scroll area whose scrollbar takes no layout space: the native bar is hidden and a translucent
 * thumb is positioned over the right edge. Styles and props given to it (also through styled(OverlayScroll))
 * apply to the scrolling element itself.
 */
export function OverlayScroll({ className, children, ...props }: ComponentProps<"div">) {
  const viewport = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const view = viewport.current;
    const bar = thumb.current;
    if (!view || !bar) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const { clientHeight, scrollHeight, scrollTop } = view;
      const scrollable = scrollHeight - clientHeight > 1;
      bar.hidden = !scrollable;
      if (!scrollable) return;
      const height = Math.max(MIN_THUMB, clientHeight * clientHeight / scrollHeight);
      const top = scrollTop / (scrollHeight - clientHeight) * (clientHeight - height);
      bar.style.height = `${height}px`;
      bar.style.transform = `translateY(${top}px)`;
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    // Content can grow without the viewport resizing, so its children are observed too.
    const resize = new ResizeObserver(schedule);
    const observeChildren = () => { resize.disconnect(); resize.observe(view); for (const child of view.children) resize.observe(child); schedule(); };
    const mutation = new MutationObserver(observeChildren);
    observeChildren();
    mutation.observe(view, { childList: true });
    view.addEventListener("scroll", schedule, { passive: true });

    let drag: { pointer: number; startY: number; startScroll: number } | null = null;
    const down = (event: PointerEvent) => {
      event.preventDefault();
      drag = { pointer: event.pointerId, startY: event.clientY, startScroll: view.scrollTop };
      bar.setPointerCapture(event.pointerId);
      bar.dataset.dragging = "";
    };
    const move = (event: PointerEvent) => {
      if (drag?.pointer !== event.pointerId) return;
      const { clientHeight, scrollHeight } = view;
      const track = clientHeight - bar.offsetHeight;
      if (track > 0) view.scrollTop = drag.startScroll + (event.clientY - drag.startY) * (scrollHeight - clientHeight) / track;
    };
    const up = (event: PointerEvent) => {
      if (drag?.pointer !== event.pointerId) return;
      drag = null;
      delete bar.dataset.dragging;
    };
    bar.addEventListener("pointerdown", down);
    bar.addEventListener("pointermove", move);
    bar.addEventListener("pointerup", up);
    bar.addEventListener("pointercancel", up);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect(); mutation.disconnect();
      view.removeEventListener("scroll", schedule);
      bar.removeEventListener("pointerdown", down);
      bar.removeEventListener("pointermove", move);
      bar.removeEventListener("pointerup", up);
      bar.removeEventListener("pointercancel", up);
    };
  }, []);

  return <Frame>
    <Viewport ref={viewport} className={className} {...props}>{children}</Viewport>
    <Thumb ref={thumb} hidden aria-hidden="true" />
  </Frame>;
}
