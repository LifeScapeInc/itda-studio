import { z } from "zod";
import OpenAI from "openai";
import { getOpenAIApiKey } from "@/system/server/app-settings";
import { requireCloudSession, checkMutationOrigin, cloudResponseError } from "@/system/server/cloud-db";
import { inferProductCategory } from "@/system/server/product-category";
import { assetId, getAsset } from "@/system/server/cloud-assets";

export const maxDuration = 60;
export async function POST(request: Request) {
  try {
    await requireCloudSession();
    checkMutationOrigin(request);
    const { image } = z.object({ image: z.string().min(1).max(15_000_000) }).parse(await request.json());
    const id = assetId(image);
    if (id) {
      const asset = await getAsset(id);
      if (asset.product_category && asset.product_category !== "임의 가구") return Response.json({ category: asset.product_category });
    }
    const apiKey = await getOpenAIApiKey();
    if (!apiKey) return Response.json({ error: "자동 분류에 사용할 API 키가 없습니다. 제품 범주를 직접 입력해 주세요." }, { status: 503 });
    return Response.json(await inferProductCategory(image, apiKey));
  } catch (error) {
    if (error instanceof z.ZodError) return Response.json({ error: "제품 이미지 또는 분류 결과가 올바르지 않습니다." }, { status: 400 });
    if (error instanceof OpenAI.APIError) {
      // Log diagnostic identifiers only, never keys, images or raw provider errors.
      console.error("Product classification API failed", { status: error.status, code: error.code, param: error.param, requestId: error.requestID });
      const model = process.env.OPENAI_PRODUCT_CATEGORY_MODEL?.trim() || "gpt-4.1-mini";
      const message = error.code === "model_not_found" || error.param === "model" || error.status === 404
        ? `자동 분류 모델(${model})을 사용할 수 없습니다. 모델 이름과 API 프로젝트의 접근 권한을 확인해 주세요.`
        : error.status === 401 || error.status === 403
          ? "자동 분류 API 키 또는 접근 권한을 확인해 주세요."
          : error.status === 429
            ? "자동 분류 API의 사용 한도 또는 잔액을 확인해 주세요."
            : error instanceof OpenAI.APIConnectionTimeoutError
              ? "자동 분류 요청 시간이 초과되었습니다. 다시 업로드하거나 직접 입력해 주세요."
              : error.status === 400
                ? "자동 분류 API가 요청 형식을 거부했습니다. 서버의 분류 요청 설정을 확인해 주세요."
                : "자동 분류 서버에 연결하지 못했습니다. 직접 입력하거나 잠시 후 다시 시도해 주세요.";
      return Response.json({ error: message }, { status: 502 });
    }
    return cloudResponseError(error);
  }
}
