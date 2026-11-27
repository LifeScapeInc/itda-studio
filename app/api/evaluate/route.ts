import { z } from "zod";
import { evaluateSavedImage } from "@/system/server/evaluate-saved-image";
import { requireCloudSession, checkMutationOrigin, cloudResponseError } from "@/system/server/cloud-db";

export const maxDuration = 300;

export async function POST(request: Request) {
  try {
  await requireCloudSession(); checkMutationOrigin(request);
  const body = await request.json().catch(() => null) as { originalImage?: unknown; generatedImage?: unknown; brandId?: unknown; productCategory?: unknown } | null;
  if (!body || typeof body.originalImage !== "string" || !body.originalImage || typeof body.generatedImage !== "string" || !body.generatedImage) {
    return Response.json({ error: "평가할 원본 이미지와 생성 이미지가 필요합니다." }, { status: 400 });
  }
  if (body.brandId != null && !z.uuid().safeParse(body.brandId).success) {
    return Response.json({ error: "브랜드 ID가 올바르지 않습니다." }, { status: 400 });
  }
  if (body.productCategory != null && (typeof body.productCategory !== "string" || body.productCategory.length > 80)) {
    return Response.json({ error: "제품 범주가 올바르지 않습니다." }, { status: 400 });
  }
  return Response.json(await evaluateSavedImage(body.originalImage, body.generatedImage, body.productCategory as string | undefined, body.brandId as string | null | undefined));
  } catch (error) { return cloudResponseError(error); }
}
