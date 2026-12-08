"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import styled from "styled-components";
import { Layers, Trash2, X } from "lucide-react";
import { ModalCloseAction } from "@/components/ui/workbench";
import { TooltipIconAction } from "@/components/ui/tooltip-icon-action";
import { useDialogFocus } from "@/components/ui/use-dialog-focus";
import { useMaskCollectionStore } from "@/stores/useMaskCollectionStore";
import type { MaskCollectionEntry } from "@/system/create/mask-collection";

const Backdrop = styled.div`position: fixed; z-index: 100; inset: 0; display: grid; place-items: center; padding: 32px; background: rgb(32 29 23 / 32%);`;
const Modal = styled.section`display: flex; width: min(560px, 100%); height: min(640px, calc(100dvh - 64px)); min-height: 320px; flex-direction: column; border: 1px solid var(--color-border); border-radius: 7px; background: var(--color-surface); box-shadow: 0 16px 48px rgb(32 29 23 / 18%); overflow: hidden;`;
const Header = styled.header`display: flex; min-height: 45px; flex: 0 0 45px; align-items: center; justify-content: space-between; padding: 0 16px; background: var(--color-main-neutral-light); border-bottom: 1px solid var(--color-border); h2 { margin: 0; font-size: 16px; font-weight: 500; }`;
const List = styled.ul`display: flex; flex: 1; min-height: 0; flex-direction: column; gap: 8px; margin: 0; padding: 16px; overflow-y: auto; list-style: none; scrollbar-gutter: stable;`;
const Row = styled.li`display: flex; align-items: center; gap: 4px; border: 1px solid var(--color-border); border-radius: 6px; &:hover, &:focus-within { border-color: var(--color-main-primary); }`;
const Pick = styled.button`
  display: grid; flex: 1; min-width: 0; grid-template-columns: 96px 96px minmax(0, 1fr); align-items: center; gap: 12px;
  padding: 8px; border: 0; border-radius: 6px; background: transparent; color: inherit; text-align: left; cursor: pointer;
  &:focus-visible { outline: 2px solid var(--color-main-primary); outline-offset: 2px; }
  img, canvas { display: block; width: 96px; height: 96px; border-radius: 4px; background: #000; object-fit: contain; }
  strong { display: block; overflow: hidden; font-size: 13px; font-weight: 500; text-overflow: ellipsis; white-space: nowrap; }
  span { display: block; margin-top: 4px; color: var(--color-label-studio-comment); font-size: 11px; }
`;
const Remove = styled.span`flex: none; padding-right: 8px;`;
const Empty = styled.div`display: flex; flex: 1; flex-direction: column; align-items: center; justify-content: center; gap: 12px; padding: 24px; color: var(--color-label-studio-comment); font-size: 13px; text-align: center;`;

/** Draws a stored mask at its own resolution; CSS scales it into the thumbnail box. */
function MaskThumb({ mask, label }: { mask: MaskCollectionEntry["mask"]; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    canvas.width = mask.width;
    canvas.height = mask.height;
    const image = context.createImageData(mask.width, mask.height);
    const out = new Uint32Array(image.data.buffer);
    for (let index = 0; index < mask.pixels.length; index++) {
      const value = mask.pixels[index];
      out[index] = 0xff000000 | (value << 16) | (value << 8) | value;
    }
    context.putImageData(image, 0, 0);
  }, [mask]);
  return <canvas ref={ref} role="img" aria-label={`${label} 마스크`} />;
}

function EntryImage({ entry }: { entry: MaskCollectionEntry }) {
  const src = useMemo(() => URL.createObjectURL(entry.image), [entry.image]);
  useEffect(() => () => URL.revokeObjectURL(src), [src]);
  // eslint-disable-next-line @next/next/no-img-element -- a local object URL, not an optimizable asset.
  return <img src={src} alt={`${entry.name} 이미지`} />;
}

const dateFormat = new Intl.DateTimeFormat("ko-KR", { dateStyle: "short", timeStyle: "short" });

/** Lists saved image + mask pairs; choosing one replaces the current side's image and mask with it. */
export function MaskCollectionModal({ title, onClose, onSelect }: {
  title: string;
  onClose: () => void;
  onSelect: (entry: MaskCollectionEntry) => void;
}) {
  const ref = useRef<HTMLElement>(null);
  useDialogFocus(ref, onClose);
  const entries = useMaskCollectionStore(state => state.entries);
  const status = useMaskCollectionStore(state => state.status);
  const [error, setError] = useState("");
  useEffect(() => { void useMaskCollectionStore.getState().load(); }, []);
  const remove = async (entry: MaskCollectionEntry) => {
    setError("");
    try { await useMaskCollectionStore.getState().remove(entry.id); }
    catch { setError("마스크를 삭제하지 못했습니다."); }
  };
  return <Backdrop onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <Modal ref={ref} role="dialog" aria-modal="true" aria-labelledby="mask-collection-title">
      <Header><h2 id="mask-collection-title">마스크 모음 · {title}</h2><ModalCloseAction title="닫기" aria-label="마스크 모음 닫기" onClick={onClose}><X /></ModalCloseAction></Header>
      {error ? <Empty role="alert" style={{ flex: "none", padding: "12px 16px 0" }}>{error}</Empty> : null}
      {status === "error" ? <Empty role="alert">마스크 모음을 불러오지 못했습니다.</Empty>
        : !entries.length ? <Empty role="status"><Layers size={32} />{status === "ready" ? "저장된 마스크가 없습니다. 마스크 옆의 저장 버튼으로 이미지와 마스크를 추가해 주세요." : "불러오는 중…"}</Empty>
          : <List aria-label="저장된 이미지와 마스크">{entries.map(entry => <Row key={entry.id}>
            <Pick type="button" onClick={() => onSelect(entry)} aria-label={`${entry.name} 이미지와 마스크로 교체`}>
              <EntryImage entry={entry} />
              <MaskThumb mask={entry.mask} label={entry.name} />
              <div><strong title={entry.name}>{entry.name}</strong><span>{entry.side === "target" ? "대상 이미지" : "참고 이미지"} · {dateFormat.format(new Date(entry.createdAt))}</span></div>
            </Pick>
            <Remove><TooltipIconAction caption="마스크 모음에서 삭제" onClick={() => { void remove(entry); }}><Trash2 /></TooltipIconAction></Remove>
          </Row>)}</List>}
    </Modal>
  </Backdrop>;
}
