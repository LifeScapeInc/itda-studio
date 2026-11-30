import { z } from "zod";
import { evaluateSavedImage } from "@/system/server/evaluate-saved-image";
import {
  checkMutationOrigin,
  cloudResponseError,
  requireCloudSession,
} from "@/system/server/cloud-db";

export const maxDuration = 300;

const MAX_CATEGORY_LENGTH = 80;

type EvaluateRequestBody = {
  originalImage?: unknown;
  generatedImage?: unknown;
  brandId?: unknown;
  productCategory?: unknown;
};

export async function POST(request: Request) {
  try {
    await requireCloudSession();
    checkMutationOrigin(request);

    const body = await request.json().catch(() => null) as EvaluateRequestBody | null;
    if (
      !body
      || typeof body.originalImage !== "string"
      || !body.originalImage
      || typeof body.generatedImage !== "string"
      || !body.generatedImage
    ) {
      return Response.json(
        { error: "평가할 원본 이미지와 생성 이미지가 필요합니다." },
        { status: 400 },
      );
    }
    if (body.brandId != null && !z.uuid().safeParse(body.brandId).success) {
      return Response.json({ error: "브랜드 ID가 올바르지 않습니다." }, { status: 400 });
    }
    if (
      body.productCategory != null
      && (typeof body.productCategory !== "string"
        || body.productCategory.length > MAX_CATEGORY_LENGTH)
    ) {
      return Response.json({ error: "제품 범주가 올바르지 않습니다." }, { status: 400 });
    }

    const result = await evaluateSavedImage(
      body.originalImage,
      body.generatedImage,
      body.productCategory as string | undefined,
      body.brandId as string | null | undefined,
    );
    return Response.json(result);
  } catch (error) {
    return cloudResponseError(error);
  }
}
