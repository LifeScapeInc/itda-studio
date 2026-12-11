import type { GenerationHistorySet, GenerationImageMetadata, GenerationInputImage, LibraryGenerationShot } from "./generation-library";

// aiModel of SR results. Read here rather than imported (tests load this module without mocks).
// NEXT_PUBLIC_ values are inlined at build time: change the variable, then rebuild or restart the dev server.
const REF_SR_AI_MODEL = process.env.NEXT_PUBLIC_REF_SR_AI_MODEL?.trim() || "AdaRefSR ref-sr";
const SR_AI_MODEL = process.env.NEXT_PUBLIC_SR_AI_MODEL?.trim() || "AdaRefSR sr";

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

/** The settings of one SR run, recorded on every image of its history. */
export type SuperResolutionSettings = {
  scale: number;
  outsideBlur?: boolean;
  targetMaskCoverage?: number;
  referenceMaskCoverage?: number;
};

type RunImages = {
  source: SuperResolutionImage;
  sourceMask?: SuperResolutionImage;
  reference?: SuperResolutionImage & { name?: string };
  referenceMask?: SuperResolutionImage;
  result: SuperResolutionImage;
};

/** The images the run sent, in request order: lq_image, lq_mask, ref_image, ref_mask. */
export function superResolutionInputs(images: Omit<RunImages, "result">): GenerationInputImage[] {
  return [
    { kind: "sr-source", label: ROLE_LABELS.source, imageUrl: images.source.imageUrl },
    ...(images.sourceMask ? [{ kind: "sr-source-mask" as const, label: ROLE_LABELS["source-mask"], imageUrl: images.sourceMask.imageUrl }] : []),
    ...(images.reference ? [{ kind: "sr-reference" as const, label: ROLE_LABELS.reference, imageUrl: images.reference.imageUrl }] : []),
    ...(images.referenceMask ? [{ kind: "sr-reference-mask" as const, label: ROLE_LABELS["reference-mask"], imageUrl: images.referenceMask.imageUrl }] : []),
  ];
}

/** The product image a shot was generated from, following earlier SR runs back to the generated cut. */
export function originalProductImage(metadata: GenerationImageMetadata | undefined): string | undefined {
  return metadata?.inputImages?.find(image => image.kind === "product")?.imageUrl ?? metadata?.superResolution?.productImageUrl;
}

const percent = (value: number | undefined) => value === undefined ? "기록 없음" : `${(value * 100).toFixed(1)}%`;

/**
 * The info rows of an SR image: the SR task's model and settings, not the enhanced cut's generation settings.
 * Older SR records lack some fields and show "기록 없음" for them.
 */
export function superResolutionEntries(metadata: GenerationImageMetadata): [string, string][] {
  const sr = metadata.superResolution!;
  const brand = metadata.brandSelection !== undefined ? metadata.brandSelection : metadata.generationSettings?.brandSelection ?? null;
  return [
    ["AI 모델", metadata.aiModel],
    ["작업", sr.withReference ? "참고 이미지 기반 해상도 개선 (ref-sr)" : "해상도 개선 (sr)"],
    ["처리 시각", new Date(metadata.generatedAt).toLocaleString("ko-KR")],
    ["원본 이미지", sr.sourceLabel ?? "기록 없음"],
    ["배율", `x${sr.scale}`],
    ...(sr.withReference ? [
      ["대상 마스크", `선택 영역 ${percent(sr.targetMaskCoverage)}`],
      ["참고 이미지", sr.referenceName ?? "기록 없음"],
      ["참고 마스크", `선택 영역 ${percent(sr.referenceMaskCoverage)}`],
      ["배경 부드럽게", sr.outsideBlur === undefined ? "기록 없음" : sr.outsideBlur ? "사용" : "사용 안 함"],
    ] as [string, string][] : [
      ["마스크", "사용 안 함"],
      ["배경 부드럽게", "해당 없음 (참고 이미지 사용 시 적용)"],
    ] as [string, string][]),
    ["지정 브랜드", brand?.name ?? "미지정"],
    ["이미지 크기", sr.sourceImageSize && sr.role === "result" ? `${sr.sourceImageSize} → ${metadata.imageSize}` : metadata.imageSize],
  ];
}

/**
 * A history entry of a super-resolution run, derived from the shot it enhanced.
 * Its metadata describes the SR task (model, scale, masks, 배경 부드럽게) and its inputs are the
 * images the run sent, not the cut's generation settings and inputs. The product, its category and
 * brand stay so evaluation keeps working; the result and source keep the source's scores.
 */
export function superResolutionShot({
  id,
  source,
  imageUrl,
  width,
  height,
  withReference,
  createdAt,
  role = "result",
  label,
  settings,
  inputImages,
  sourceImageSize,
  referenceName,
}: {
  id: string;
  source: LibraryGenerationShot;
  imageUrl: string;
  width: number;
  height: number;
  withReference: boolean;
  createdAt: string;
  role?: SuperResolutionRole;
  label?: string;
  settings: SuperResolutionSettings;
  inputImages?: GenerationInputImage[];
  sourceImageSize?: string;
  referenceName?: string;
}): LibraryGenerationShot {
  const result = role === "result";
  const { scale } = settings;
  const productImageUrl = originalProductImage(source.metadata);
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
      productCategory: source.metadata.productCategory ?? source.metadata.generationSettings?.productCategory,
      // Same rule as getGenerationBrand: an explicit selection (even null) wins over the settings snapshot.
      brandSelection: source.metadata.brandSelection !== undefined ? source.metadata.brandSelection : source.metadata.generationSettings?.brandSelection ?? null,
      finalPrompt: "",
      generatedAt: createdAt,
      aiModel: withReference ? REF_SR_AI_MODEL : SR_AI_MODEL,
      variationType: "해상도 개선",
      quality: `x${scale}`,
      editMode: withReference ? "참고 이미지 기반 복원" : "단일 이미지 확대",
      light: "",
      mood: "",
      props: [],
      additionalDirection: "",
      imageSize: `${width}×${height}`,
      inputImages,
      superResolution: {
        sourceShotId: source.id,
        scale,
        withReference,
        role,
        ...(withReference ? {
          outsideBlur: settings.outsideBlur ?? false,
          targetMaskCoverage: settings.targetMaskCoverage,
          referenceMaskCoverage: settings.referenceMaskCoverage,
          referenceName,
        } : {}),
        sourceLabel: source.label,
        sourceImageSize,
        productImageUrl,
      },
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
  createdAt,
  images,
  settings,
}: {
  id: string;
  projectId: string | null;
  source: LibraryGenerationShot;
  createdAt: string;
  images: RunImages;
  settings: SuperResolutionSettings;
}): GenerationHistorySet {
  const withReference = Boolean(images.reference);
  const inputImages = superResolutionInputs(images);
  const sourceImageSize = `${images.source.width}×${images.source.height}`;
  const shot = (role: SuperResolutionRole, image: SuperResolutionImage) => superResolutionShot({
    id: `${id}-${role}`, source, withReference, createdAt, role, settings, inputImages, sourceImageSize,
    referenceName: images.reference?.name, imageUrl: image.imageUrl, width: image.width, height: image.height,
  });
  const shots = [
    shot("source", images.source),
    ...(images.sourceMask ? [shot("source-mask", images.sourceMask)] : []),
    ...(images.reference ? [shot("reference", images.reference)] : []),
    ...(images.referenceMask ? [shot("reference-mask", images.referenceMask)] : []),
    shot("result", images.result),
  ];
  return { id, projectId, createdAt, title: superResolutionLabel(source.label, settings.scale), shots };
}
