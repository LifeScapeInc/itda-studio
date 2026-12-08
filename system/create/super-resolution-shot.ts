import type { GenerationHistorySet, LibraryGenerationShot } from "./generation-library";

/** A dedicated SR history has one result and its recorded source image. */
export function superResolutionComparison(shots: LibraryGenerationShot[]) {
  const result = shots.find(shot => shot.metadata?.superResolution?.role === "result");
  const source = shots.find(shot => shot.metadata?.superResolution?.role === "source");
  if (!result?.imageUrl || !source?.imageUrl || !shots.every(shot => shot.metadata?.superResolution?.sourceShotId === result.metadata.superResolution?.sourceShotId)) return null;
  return { source, result };
}

/** History label of a super-resolution result: `{original}_x{scale}`. */
export function superResolutionLabel(sourceLabel: string, scale: number): string {
  return `${sourceLabel}_x${scale}`;
}

export type SuperResolutionRole = "source" | "source-mask" | "reference" | "reference-mask" | "result";

const ROLE_LABELS: Record<Exclude<SuperResolutionRole, "result">, string> = {
  source: "원본 이미지",
  "source-mask": "원본 마스크",
  reference: "참고 이미지",
  "reference-mask": "참고 마스크",
};

/** A stored image of one SR run: an asset URL and its pixel size. */
export type SuperResolutionImage = { imageUrl: string; width: number; height: number };

/**
 * A history entry for a super-resolution result, derived from the shot it enhanced.
 * It keeps the source's generation inputs, settings and evaluation scores,
 * while starting without a manual review decision.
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
  role = "result",
  label,
}: {
  id: string;
  source: LibraryGenerationShot;
  imageUrl: string;
  scale: number;
  width: number;
  height: number;
  withReference: boolean;
  createdAt: string;
  role?: SuperResolutionRole;
  label?: string;
}): LibraryGenerationShot {
  const result = role === "result";
  return {
    id,
    label: label ?? (result ? superResolutionLabel(source.label, scale) : ROLE_LABELS[role]),
    // The reference and its mask are unrelated to the source's aspect ratio.
    ratio: role === "reference" || role === "reference-mask" ? "original" : source.ratio,
    resolution: `${width}×${height}`,
    status: "done",
    imageUrl,
    bookmarked: false,
    ...(result || role === "source" ? {
      fidelity: source.fidelity,
      technicalQuality: source.technicalQuality,
      brandFit: source.brandFit,
    } : {}),
    // Inputs are kept for the record only: they can be seen in the history but not selected.
    ...(result ? {} : { selectable: false }),
    metadata: {
      ...source.metadata,
      reviewDecision: undefined,
      generatedAt: createdAt,
      aiModel: result ? (withReference ? "AdaRefSR ref-sr" : "AdaRefSR sr") : source.metadata.aiModel,
      imageSize: `${width}×${height}`,
      superResolution: { sourceShotId: source.id, scale, withReference, role },
    },
  };
}

/**
 * A dedicated history for one SR run, independent of the history the source shot belongs to.
 * With a reference it holds five images in order: source, source mask, reference, reference mask, result.
 * Without one it holds the source and the result. Only the result can be selected.
 */
export function superResolutionHistory({
  id,
  projectId,
  source,
  scale,
  createdAt,
  images,
}: {
  id: string;
  projectId: string | null;
  source: LibraryGenerationShot;
  scale: number;
  createdAt: string;
  images: {
    source: SuperResolutionImage;
    sourceMask?: SuperResolutionImage;
    reference?: SuperResolutionImage & { name?: string };
    referenceMask?: SuperResolutionImage;
    result: SuperResolutionImage;
  };
}): GenerationHistorySet {
  const withReference = Boolean(images.reference);
  const shot = (role: SuperResolutionRole, image: SuperResolutionImage) => superResolutionShot({
    id: `${id}-${role}`, source, scale, withReference, createdAt, role, ...image,
  });
  const shots = [
    shot("source", images.source),
    ...(images.sourceMask ? [shot("source-mask", images.sourceMask)] : []),
    ...(images.reference ? [shot("reference", images.reference)] : []),
    ...(images.referenceMask ? [shot("reference-mask", images.referenceMask)] : []),
    shot("result", images.result),
  ];
  return { id, projectId, createdAt, title: superResolutionLabel(source.label, scale), shots };
}
