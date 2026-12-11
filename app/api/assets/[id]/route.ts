import { z } from "zod";
import { requireCloudSession, cloudResponseError } from "@/system/server/cloud-db";
import { getAsset, readAssetVariant } from "@/system/server/cloud-assets";
import { snapImageWidth } from "@/system/images/image-widths";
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
        // `?w=N` asks for a resized copy; N snaps up to a fixed width so few variants exist per asset.
        const requestedWidth = new URL(request.url).searchParams.get("w");
        let width: number | null = null;
        if (requestedWidth !== null) {
            const value = Number(requestedWidth);
            if (!Number.isInteger(value) || value < 1)
                return new Response(null, { status: 400 });
            width = snapImageWidth(value);
        }
        const etag = width ? `"${id}-w${width}"` : `"${id}"`;
        if (request.headers.get("if-none-match") === etag)
            return new Response(null, { status: 304, headers: { ETag: etag, "Cache-Control": IMMUTABLE_CACHE } });
        const variant = width ? await readAssetVariant(id, width) : null;
        if (variant)
            return new Response(new Uint8Array(variant), { headers: { "Content-Type": "image/webp", "Cache-Control": IMMUTABLE_CACHE, ETag: etag, "X-Content-Type-Options": "nosniff" } });
        // No variant (not resizable, or already small): the original, as before.
        const asset = await getAsset(id);
        const response = await r2Request("GET", asset.bucket, asset.object_key);
        return new Response(response.body, { headers: { "Content-Type": asset.mime_type, "Cache-Control": IMMUTABLE_CACHE, ETag: etag, "X-Content-Type-Options": "nosniff",
                ...(!asset.mime_type.startsWith("image/") ? { "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(asset.filename)}` } : {}) } });
    }
    catch (error) {
        return cloudResponseError(error);
    }
}
