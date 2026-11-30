/**
 * Fidelity, BrandFit and TQ share one result contract so that each metric
 * can report a score, a temporary failure or a deliberate non-application.
 */
export type MetricEvaluation =
  | { status: "scored"; score: number; modelVersion: string }
  | { status: "unavailable"; reason: string }
  | { status: "not_applicable"; reason: string };
