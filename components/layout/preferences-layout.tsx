"use client";

import { useRef, useState, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import styled from "styled-components";
import { NavigationLeft } from "./navigation-left";
import { NavigationTop } from "./navigation-top";
import { LabelTitle } from "@/components/ui/label-title";
import { StudioShell, WorkspaceContent } from "@/system/styles/layout";

const Frame = styled.div`
  display: grid;
  grid-template-columns: 172px minmax(0, 1fr);
  width: 100%;
  min-height: 0;
  flex: 1;
  margin-top: 24px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-panel);
  background: var(--color-surface);
  overflow: hidden;
  @media (max-width: 1100px) { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); }
`;
const Index = styled.nav`
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 12px;
  border-right: 1px solid var(--color-border);
  a { display: flex; min-height: 34px; align-items: center; gap: 8px; padding: 6px 10px; border-radius: 4px; color: var(--color-label-studio-comment); font-size: 12px; }
  a:hover { background: var(--color-main-neutral-light); color: var(--color-label-studio-black); }
  a[aria-current] { background: var(--color-main-neutral); color: var(--color-label-studio-black); font-weight: 500; }
  svg { width: 15px; height: 15px; flex-shrink: 0; }
  @media (max-width: 1100px) { flex-direction: row; padding: 8px; border-right: 0; border-bottom: 1px solid var(--color-border); }
`;
const Scroll = styled.div`
  min-height: 0;
  min-width: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: var(--color-border) transparent;
`;
export const PreferencesSection = styled.section`
  min-width: 0;
  padding: 24px;
  > * { max-width: 958px; }
  scroll-margin-top: 0;
  & + & { border-top: 1px solid var(--color-border); }
  h2 { margin: 0; font-size: 14px; font-weight: 500; line-height: 1.4; }
  > header { display: flex; flex-direction: column; gap: 6px; margin-bottom: 24px; }
  > header p { color: var(--color-label-studio-comment); font-size: 12px; line-height: 1.5; }
  @media (max-width: 1100px) { padding: 20px; }
`;

export function PreferencesLayout({ title, description, sections, children }: {
  title: string;
  description: string;
  sections: { id: string; label: string; icon: LucideIcon }[];
  children: ReactNode;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(sections[0]?.id ?? "");
  const updateActive = () => {
    const root = scroll.current;
    if (!root) return;
    if (root.scrollHeight > root.clientHeight && root.scrollTop + root.clientHeight >= root.scrollHeight - 2) {
      setActive(sections.at(-1)?.id ?? "");
      return;
    }
    const top = root.getBoundingClientRect().top;
    const current = sections.filter(section => {
      const element = root.querySelector<HTMLElement>(`#${section.id}`);
      return element && element.getBoundingClientRect().top <= top + 48;
    }).at(-1);
    setActive(current?.id ?? sections[0]?.id);
  };
  return <StudioShell>
    <NavigationTop /><NavigationLeft />
    <WorkspaceContent>
      <LabelTitle title={title} description={description} />
      <Frame>
        <Index aria-label={`${title} 섹션`}>
          {sections.map(({ id, label, icon: Icon }) => <a key={id} href={`#${id}`} aria-current={active === id ? "location" : undefined} onClick={() => setActive(id)}><Icon aria-hidden="true" />{label}</a>)}
        </Index>
        <Scroll ref={scroll} onScroll={updateActive}>{children}</Scroll>
      </Frame>
    </WorkspaceContent>
  </StudioShell>;
}
