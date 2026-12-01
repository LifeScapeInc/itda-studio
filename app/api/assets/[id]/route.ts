import { z } from "zod";
import { requireCloudSession, cloudResponseError } from "@/system/server/cloud-db";
import { getAsset } from "@/system/server/cloud-assets";
import { r2Request } from "@/system/server/r2";
export const runtime = "nodejs";
// An asset ID always refers to the same bytes, so browsers may keep it.
// `private` keeps it out of shared caches; the session is still checked on revalidation.
const IMMUTABLE_CACHE = "private, max-age=31536000, immutable";
export async function GET(request: Request, { params }: {
    params: Promise<{
        id: string;
    }>;
}) {
    try {
        await requireCloudSession();
        const { id } = await params;
        if (!z.uuid().safeParse(id).success)
            return new Response(null, { status: 404 });
        const etag = `"${id}"`;
        if (request.headers.get("if-none-match") === etag)
            return new Response(null, { status: 304, headers: { ETag: etag, "Cache-Control": IMMUTABLE_CACHE } });
        const asset = await getAsset(id);
        const response = await r2Request("GET", asset.bucket, asset.object_key);
        return new Response(response.body, { headers: { "Content-Type": asset.mime_type, "Cache-Control": IMMUTABLE_CACHE, ETag: etag, "X-Content-Type-Options": "nosniff",
                ...(!asset.mime_type.startsWith("image/") ? { "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(asset.filename)}` } : {}) } });
    }
    catch (error) {
        return cloudResponseError(error);
    }
}
