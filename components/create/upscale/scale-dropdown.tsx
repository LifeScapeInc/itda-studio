"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown } from "lucide-react";
import styled from "styled-components";
import { SUPER_RESOLUTION_SCALES, type SuperResolutionScale } from "@/system/create/super-resolution";

const Trigger = styled.button`
  display: flex; align-items: center; justify-content: space-between; gap: 4px;
  width: 96px; height: 28px; padding: 0 6px 0 8px; border: 1px solid var(--color-border); border-radius: 4px;
  background: var(--color-surface); color: inherit; font: inherit; font-size: 12px; cursor: pointer;
  &:hover:not(:disabled) { background: var(--color-main-neutral-light); }
  &:focus-visible { outline: 2px solid var(--color-main-primary); outline-offset: 2px; }
  &:disabled { cursor: default; opacity: .5; }
  svg { width: 10px; height: 10px; color: var(--color-label-studio-comment); }
`;
const Menu = styled.div`
  position: fixed; z-index: 200; width: 96px; padding: 4px;
  display: flex; flex-direction: column; gap: 2px;
  border: 1px solid var(--color-border); border-radius: 4px; background: var(--color-surface);
  box-shadow: 0 4px 16px rgb(32 29 23 / 16%);
`;
const Option = styled.div<{ $active: boolean }>`
  display: flex; height: 28px; align-items: center; padding: 0 8px; border-radius: 4px; font-size: 12px; cursor: pointer;
  background: ${({ $active }) => $active ? "var(--color-main-neutral-light)" : "transparent"};
  &[aria-selected='true'] { font-weight: 500; color: var(--color-main-primary); }
`;
const OPTION_HEIGHT = 30;
const MENU_HEIGHT = SUPER_RESOLUTION_SCALES.length * OPTION_HEIGHT + 8;

/** Output scale picker (x1/x2/x4), same listbox behaviour as the batch generation dropdowns. */
export function ScaleDropdown({ value, onChange, disabled = false, label, describedBy }: { value: SuperResolutionScale; onChange: (value: SuperResolutionScale) => void; disabled?: boolean; label: string; describedBy?: string }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const id = useId();
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const [active, setActive] = useState(0);
  const close = () => setPosition(null);
  const choose = (index: number) => { onChange(SUPER_RESOLUTION_SCALES[index]); close(); trigger.current?.focus(); };
  const open = () => {
    if (!trigger.current || disabled) return;
    const rect = trigger.current.getBoundingClientRect();
    setActive(SUPER_RESOLUTION_SCALES.indexOf(value));
    setPosition({ left: Math.max(8, Math.min(window.innerWidth - 104, rect.right - 96)), top: rect.bottom + MENU_HEIGHT + 4 <= window.innerHeight ? rect.bottom + 4 : Math.max(8, rect.top - MENU_HEIGHT - 4) });
  };
  useEffect(() => {
    if (!position) return;
    const outside = (event: PointerEvent) => { if (!trigger.current?.contains(event.target as Node) && !menu.current?.contains(event.target as Node)) close(); };
    const scroll = (event: Event) => { if (!menu.current?.contains(event.target as Node)) close(); };
    document.addEventListener("pointerdown", outside);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", scroll, true);
    return () => { document.removeEventListener("pointerdown", outside); window.removeEventListener("resize", close); window.removeEventListener("scroll", scroll, true); };
  }, [position]);
  const last = SUPER_RESOLUTION_SCALES.length - 1;
  return <>
    <Trigger ref={trigger} type="button" role="combobox" aria-label={label} aria-expanded={Boolean(position)} aria-controls={position ? id : undefined} aria-activedescendant={position ? `${id}-${active}` : undefined} aria-haspopup="listbox" aria-describedby={describedBy} disabled={disabled}
      onClick={() => position ? close() : open()} onBlur={close}
      onKeyDown={event => {
        if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
          event.preventDefault();
          if (!position) open();
          else setActive(index => event.key === "Home" ? 0 : event.key === "End" ? last : Math.max(0, Math.min(last, index + (event.key === "ArrowDown" ? 1 : -1))));
        } else if (event.key === "Escape") { event.stopPropagation(); close(); }
        else if (position && ["Enter", " "].includes(event.key)) { event.preventDefault(); choose(active); }
      }}><span>x{value}</span><ChevronDown /></Trigger>
    {position && createPortal(<Menu ref={menu} id={id} role="listbox" aria-label={label} style={position} onMouseDown={event => event.preventDefault()}>
      {SUPER_RESOLUTION_SCALES.map((scale, index) => <Option key={scale} id={`${id}-${index}`} role="option" aria-selected={scale === value} $active={active === index} onMouseEnter={() => setActive(index)} onClick={() => choose(index)}>x{scale}</Option>)}
    </Menu>, document.body)}
  </>;
}
