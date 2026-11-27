"use client";
import { LoaderCircle } from "lucide-react";
import styled, { keyframes } from "styled-components";
import { useCreateStore } from "@/stores/useCreateStore";

const spin = keyframes`to { transform: rotate(360deg); }`;
const Field = styled.div`
  display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 6px 8px; margin: 8px;
  label { font-size: 12px; color: var(--color-label-studio-comment); }
  > div { display: flex; align-items: center; gap: 6px; padding: 0 10px; height: 28px; border-radius: 4px; background: var(--color-main-neutral-light); }
  input { min-width: 0; width: 100%; height: 24px; padding: 0; border: 0; outline: none; background: transparent; color: inherit; font: inherit; font-size: 13px; }
  input::placeholder { color: var(--color-label-studio-comment); }
  input::selection { background: var(--color-primary); color: var(--color-surface); }
  svg { flex-shrink: 0; color: var(--color-label-studio-comment); animation: ${spin} 850ms linear infinite; }
  p { grid-column: 2; margin: 0; font-size: 11px; color: var(--color-label-studio-comment); }
  @media (prefers-reduced-motion: reduce) { svg { animation: none; } }
`;
export function ProductCategoryField() {
  const category = useCreateStore(state => state.productCategory);
  const status = useCreateStore(state => state.productCategoryStatus);
  const error = useCreateStore(state => state.productCategoryError);
  const setCategory = useCreateStore(state => state.setProductCategory);
  return <Field>
    <label htmlFor="product-category">범주</label>
    <div>
      <input id="product-category" value={category} maxLength={80} onChange={event => setCategory(event.target.value)} onBlur={() => { if (!category.trim() && status !== "loading") setCategory("임의 가구"); }} placeholder={status === "loading" ? "제품 범주 확인 중…" : "예: 소파, 식탁, 수납장"} aria-busy={status === "loading"} aria-describedby={status === "error" ? "product-category-error" : undefined} />
      {status === "loading" && <LoaderCircle size={14} aria-label="제품 범주 추론 중" />}
    </div>
    {status === "error" && <p id="product-category-error" role="status">{error ?? "자동 분류하지 못했습니다. 직접 입력해 주세요."}</p>}
  </Field>;
}
