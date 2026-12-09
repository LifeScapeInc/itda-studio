"use client";

import { ImageIcon } from "lucide-react";
import styled from "styled-components";
import { LoadingImage } from "@/components/ui/loading-image";

const Empty = styled.div`
  display: flex;
  width: min(100%, 880px);
  margin: auto;
  flex-direction: column;
  align-items: center;
  gap: var(--space-sm);
  color: var(--color-label-studio-comment);
  text-align: center;
`;

const Materials = styled.div`
  display: flex;
  max-width: 100%;
  align-items: center;
  justify-content: center;
  gap: var(--space-2xs);
`;

/**
 * Previews grow with the staging area (its query container): its height minus room for the caption,
 * half its width for the pair, between 160px and 400px. Shrinking the history panel enlarges them.
 */
const MaterialPreview = styled.span`
  position: relative;
  display: grid;
  width: clamp(160px, min(100cqh - 80px, (100cqw - 72px) / 2), 400px);
  aspect-ratio: 1;
  flex: 0 0 auto;
  place-items: center;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-main-neutral-light);
  overflow: hidden;

  img {
    object-fit: cover;
  }
`;

export function StagingEmptyState({
  productImage,
  referenceImage,
  onOpenImage,
}: {
  productImage: string | null;
  referenceImage: string | null;
  onOpenImage?: (imageUrl: string, label: string) => void;
}) {
  if (!productImage && !referenceImage) {
    return (
      <Empty>
        <ImageIcon size={42} strokeWidth={1.3} />
        <strong>생성할 재료를 준비해 주세요.</strong>
        <p className="type-xsmall-thin">
          내 제품 이미지를 등록하면 미리보기가 표시됩니다.
        </p>
      </Empty>
    );
  }

  return (
    <Empty>
      <Materials>
        <MaterialPreview
          onDoubleClick={() => {
            if (productImage) onOpenImage?.(productImage, "내 제품");
          }}
        >
          {productImage ? (
            <LoadingImage
              src={productImage}
              alt="내 제품"
              fill
              unoptimized
              sizes="400px"
            />
          ) : (
            <ImageIcon />
          )}
        </MaterialPreview>
        <span>+</span>
        <MaterialPreview
          onDoubleClick={() => {
            if (referenceImage) onOpenImage?.(referenceImage, "레퍼런스");
          }}
        >
          {referenceImage ? (
            <LoadingImage
              src={referenceImage}
              alt="레퍼런스"
              fill
              unoptimized
              sizes="400px"
            />
          ) : (
            <ImageIcon />
          )}
        </MaterialPreview>
      </Materials>
      <p className="type-xsmall-thin">
        우측에서 생성 설정을 진행해주세요.
      </p>
    </Empty>
  );
}
