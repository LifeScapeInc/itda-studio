import { z } from "zod";

export const metricEvaluationSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("scored"), score: z.number().finite().min(0).max(100), modelVersion: z.string().trim().min(1).max(200) }),
  z.object({ status: z.literal("unavailable"), reason: z.string().min(1).max(1000) }),
  z.object({ status: z.literal("not_applicable"), reason: z.string().min(1).max(1000) }),
]);
export const imageEvaluationsSchema = z.object({ fidelity: metricEvaluationSchema, brandFit: metricEvaluationSchema, technicalQuality: metricEvaluationSchema });
export type ImageEvaluations = z.infer<typeof imageEvaluationsSchema>;
export type BrowserEvaluationRequest = { originalImage: string; generatedImage: string; brandId?: string; productCategory?: string };
export type EvaluationPreparation = {
  context: string;
  originalImage: string;
  generatedImage: string;
  category: string;
  brandId: string | null;
  segmentation: { state: "ready"; image: string } | { state: "waiting" } | { state: "claimed"; ticket: string; method: string } | { state: "unavailable"; reason: string };
};
