import type { GenerationShot } from "./generation-shots";

export function getOverallScore(shot: Pick<GenerationShot, "fidelity" | "technicalQuality" | "brandFit">, hasBrand: boolean): number | undefined {
  const { fidelity, technicalQuality, brandFit } = shot;
  if (fidelity?.status !== "scored" || technicalQuality?.status !== "scored") return undefined;
  if (hasBrand && brandFit?.status === "scored") return (fidelity.score + technicalQuality.score + brandFit.score) / 3;
  if (!hasBrand || brandFit?.status === "not_applicable") return (fidelity.score + technicalQuality.score) / 2;
  return undefined;
}
