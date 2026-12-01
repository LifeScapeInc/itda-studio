import { finishBrowserSegmentation, uploadSegmentationChunk } from "@/system/server/browser-evaluation";
import { evaluationJsonRoute } from "@/system/server/evaluation-route";
import { checkMutationOrigin, cloudResponseError, requireCloudSession } from "@/system/server/cloud-db";
export const runtime = "nodejs";
export const maxDuration = 300;
export const POST = evaluationJsonRoute(finishBrowserSegmentation);
export async function PUT(request: Request) {
  try {
    checkMutationOrigin(request);
    await requireCloudSession();
    await uploadSegmentationChunk(request);
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  } catch (error) { return cloudResponseError(error); }
}
