import type { GenerationQuality } from "@/system/create/generation-options";
import type { GenerationRatio } from "@/system/create/generation-shots";
import type { TokenUsage } from "@/system/usage/token-usage";
import type { MetricEvaluation } from "./metric-evaluation";

export type GenerationApiRequest = {
  productImage: string;
  productCategory?: string;
  referenceImages?: string[];
  prompt: string;
  quality: GenerationQuality;
  ratio: GenerationRatio;
  mockMode?: boolean;
  brandId?: string | null;
};

export type GenerationApiResponse = {
  mock: boolean;
  prompt: string;
  images: string[];
  fidelityEvaluations?: MetricEvaluation[];
  brandFitEvaluations?: MetricEvaluation[];
  technicalQualityEvaluations?: MetricEvaluation[];
  note: string;
  tokenUsage?: TokenUsage;
  metadata?: {
    model: string;
  };
};

export type GenerationApiError = {
  error: string;
  code?: "AUTH_REQUIRED";
};
