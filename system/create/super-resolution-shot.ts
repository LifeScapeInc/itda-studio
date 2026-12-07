import type { LibraryGenerationShot } from "./generation-library";

/** History label of a super-resolution result: `{original}_x{scale}`. */
export function superResolutionLabel(sourceLabel: string, scale: number): string {
  return `${sourceLabel}_x${scale}`;
}

/**
 * A history entry for a super-resolution result, derived from the shot it enhanced.
 * It keeps the source's generation inputs and settings, has no evaluation scores
 * (it is a new image) and no manual review decision.
 */
export function superResolutionShot({
  id,
  source,
  imageUrl,
  scale,
  width,
  height,
  withReference,
  createdAt,
}: {
  id: string;
  source: LibraryGenerationShot;
  imageUrl: string;
  scale: number;
  width: number;
  height: number;
  withReference: boolean;
  createdAt: string;
}): LibraryGenerationShot {
  return {
    id,
    label: superResolutionLabel(source.label, scale),
    ratio: source.ratio,
    resolution: `${width}×${height}`,
    status: "done",
    imageUrl,
    bookmarked: false,
    metadata: {
      ...source.metadata,
      reviewDecision: undefined,
      generatedAt: createdAt,
      aiModel: withReference ? "AdaRefSR ref-sr" : "AdaRefSR sr",
      imageSize: `${width}×${height}`,
      superResolution: { sourceShotId: source.id, scale, withReference },
    },
  };
}
