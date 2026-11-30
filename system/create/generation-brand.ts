import type { GenerationImageMetadata } from "./generation-library";

export function getGenerationBrand(metadata?: GenerationImageMetadata) {
  if (metadata?.brandSelection !== undefined) return metadata.brandSelection;
  return metadata?.generationSettings?.brandSelection ?? null;
}
