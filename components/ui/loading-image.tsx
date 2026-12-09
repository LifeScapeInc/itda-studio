"use client";

import { useState } from "react";
import Image, { type ImageLoader, type ImageProps } from "next/image";
import { LoaderCircle } from "lucide-react";
import styled, { keyframes } from "styled-components";
import { assetImageUrl, isAssetImagePath, staticImageUrl } from "@/system/images/image-widths";
import staticThumbnails from "@/system/images/static-thumbnails.json";

const rotate = keyframes`
  from {
    transform: rotate(0deg);
  }

  to {
    transform: rotate(360deg);
  }
`;

const Root = styled.span`
  position: relative;
  display: block;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  border-radius: inherit;
  overflow: hidden;
`;

const Placeholder = styled.span<{ $visible: boolean }>`
  position: absolute;
  z-index: 0;
  inset: 0;
  display: grid;
  place-items: center;
  border-radius: inherit;
  background: var(--color-main-neutral);
  opacity: ${({ $visible }) => ($visible ? 1 : 0)};
  pointer-events: none;
  transition: opacity 180ms ease;
`;

const Spinner = styled(LoaderCircle)<{ $visible: boolean }>`
  display: ${({ $visible }) => ($visible ? "block" : "none")};
  color: var(--color-label-studio-comment);
  animation: ${rotate} 850ms linear infinite;

  @media (prefers-reduced-motion: reduce) {
    animation: none;
  }
`;

const ContentImage = styled(Image)<{ $visible: boolean }>`
  z-index: 1;
  opacity: ${({ $visible }) => ($visible ? 1 : 0)};
  transition: opacity 180ms ease;
`;

type LoadingImageProps = ImageProps & { showPlaceholder?: boolean };

function getSourceKey(src: ImageProps["src"]): string {
  if (typeof src === "string") {
    return src;
  }

  if ("src" in src) {
    return src.src;
  }

  return src.default.src;
}

const staticWidths: Record<string, number> = staticThumbnails;
// Stable loader identities keep next/image from recomputing props on every render.
const assetLoader: ImageLoader = ({ src, width }) => assetImageUrl(src, width);
const staticLoader: ImageLoader = ({ src, width }) => staticImageUrl(src, width, staticWidths[src]);

/**
 * Picks a loader that serves a resized image for each srcset width, without Next's optimizer:
 * - `/api/assets/{id}`: the asset route resizes on `?w=` (Next's optimizer cannot send the session cookie).
 * - static images in the thumbnail manifest: pre-generated `_thumbs/*.webp` files.
 * Other sources (data:, blob:, SVG icons) keep the caller's settings.
 */
function resizingLoader(src: ImageProps["src"]): ImageLoader | undefined {
  if (typeof src !== "string") return undefined;
  if (isAssetImagePath(src)) return assetLoader;
  if (src in staticWidths) return staticLoader;
  return undefined;
}

export function LoadingImage({
  src,
  alt,
  onLoad,
  onError,
  showPlaceholder = true,
  ...props
}: LoadingImageProps) {
  const loader = resizingLoader(src);
  // Authenticated asset routes cannot be fetched by Next's cookie-less optimizer.
  const privateAsset = typeof src === "string" && src.startsWith("/api/assets/");
  const sourceKey = getSourceKey(src);
  const [result, setResult] = useState<{
    sourceKey: string;
    status: "loaded" | "error";
  } | null>(null);
  const status = result?.sourceKey === sourceKey
    ? result.status
    : "loading";

  return (
    <Root>
      {showPlaceholder && <Placeholder
        $visible={status !== "loaded"}
        aria-hidden="true"
      >
        <Spinner
          $visible={status === "loading"}
          size={24}
          strokeWidth={1.8}
        />
      </Placeholder>}
      <ContentImage
        {...props}
        {...(loader
          ? { loader, unoptimized: false }
          : { unoptimized: props.unoptimized || privateAsset })}
        src={src}
        alt={alt}
        $visible={status === "loaded"}
        onLoad={(event) => {
          setResult({ sourceKey, status: "loaded" });
          onLoad?.(event);
        }}
        onError={(event) => {
          setResult({ sourceKey, status: "error" });
          onError?.(event);
        }}
      />
    </Root>
  );
}
