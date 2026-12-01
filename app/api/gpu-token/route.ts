import { createGpuToken } from "@/system/server/gpu-auth";
import { checkMutationOrigin, cloudResponseError, requireCloudSession } from "@/system/server/cloud-db";

export const runtime = "nodejs";
export async function POST(request: Request) {
  try {
    checkMutationOrigin(request);
    await requireCloudSession();
    return Response.json(createGpuToken(), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const response = cloudResponseError(error);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
