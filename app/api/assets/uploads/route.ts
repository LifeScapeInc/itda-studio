import { z } from "zod";
import { checkMutationOrigin, cloudResponseError, requireCloudSession } from "@/system/server/cloud-db";
import { finishAssetUpload, uploadAssetChunk } from "@/system/server/cloud-assets";
export const runtime = "nodejs";
export const maxDuration = 300;
const finishSchema = z.object({ id: z.uuid(), parts: z.number().int().min(1).max(25), type: z.string().max(200), name: z.string().max(300) });
/** One chunk of a file over the host's request body limit; stored in a temporary R2 key. */
export async function PUT(request: Request) {
    try {
        checkMutationOrigin(request);
        await requireCloudSession();
        await uploadAssetChunk(request);
        return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
    }
    catch (error) {
        return cloudResponseError(error);
    }
}
/** Joins the chunks and stores them as an asset, the same way as a single /api/assets upload. */
export async function POST(request: Request) {
    try {
        checkMutationOrigin(request);
        await requireCloudSession();
        const body = finishSchema.parse(await request.json());
        return Response.json({ url: await finishAssetUpload(body) });
    }
    catch (error) {
        return error instanceof z.ZodError ? Response.json({ error: "업로드 정보를 확인해 주세요." }, { status: 400 }) : cloudResponseError(error);
    }
}
