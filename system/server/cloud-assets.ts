import "server-only";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { cloudConfig, CloudError, db, list } from "./cloud-db";
import { r2Request } from "./r2";
export type AssetRow = {
    id: string;
    bucket: string;
    object_key: string;
    filename: string;
    mime_type: string;
    byte_size: number;
    width: number | null;
    height: number | null;
    product_category: string;
};
export const assetUrl = (id: string) => `/api/assets/${id}`;
export function assetId(source: string) { return /^\/api\/assets\/([0-9a-f-]{36})$/.exec(source)?.[1] ?? null; }
// Asset rows are immutable once ready: new content always gets a new ID.
// A short per-instance cache stops every image request and evaluation step
// from re-reading the same row. The TTL bounds how long a soft-deleted asset
// can still be resolved by this instance.
const ASSET_CACHE_TTL_MS = 60_000;
const ASSET_CACHE_MAX = 1000;
const assetCache = new Map<string, { row: AssetRow; expires: number }>();
const assetLookups = new Map<string, Promise<AssetRow>>();
export async function getAsset(id: string) {
    const key = `${cloudConfig().workspace}:${id}`;
    const cached = assetCache.get(key);
    if (cached && cached.expires > Date.now())
        return cached.row;
    assetCache.delete(key);
    // Concurrent requests for the same asset share one database lookup.
    const pending = assetLookups.get(key);
    if (pending)
        return pending;
    const lookup = (async () => {
        const rows = await list<AssetRow>("assets", `id=eq.${id}&status=eq.ready&deleted_at=is.null`);
        if (!rows[0])
            throw new CloudError("파일을 찾을 수 없습니다.", 404);
        if (assetCache.size >= ASSET_CACHE_MAX)
            assetCache.delete(assetCache.keys().next().value!);
        assetCache.set(key, { row: rows[0], expires: Date.now() + ASSET_CACHE_TTL_MS });
        return rows[0];
    })().finally(() => assetLookups.delete(key));
    assetLookups.set(key, lookup);
    return lookup;
}
export async function readAsset(id: string) {
    const row = await getAsset(id);
    const response = await r2Request("GET", row.bucket, row.object_key);
    return { row, bytes: Buffer.from(await response.arrayBuffer()) };
}
// Formats sharp re-encodes as a still webp; GIF (animation) and anything else stay original.
const RESIZABLE_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/avif"]);
const variantJobs = new Map<string, Promise<Buffer>>();
/**
 * A webp copy of an image asset, `width` pixels wide, for thumbnails.
 * Variants are cached next to the original in R2 (`{object_key}.w{width}.webp`); concurrent
 * requests for one variant share one resize. Returns null when the original should be
 * served instead: not a resizable image, or not wider than `width`.
 */
export async function readAssetVariant(id: string, width: number) {
    const row = await getAsset(id);
    if (!RESIZABLE_IMAGE_TYPES.has(row.mime_type) || (row.width !== null && row.width <= width))
        return null;
    const key = `${row.object_key}.w${width}.webp`;
    const pending = variantJobs.get(key);
    if (pending)
        return pending;
    const job = (async () => {
        try {
            return Buffer.from(await (await r2Request("GET", row.bucket, key)).arrayBuffer());
        }
        catch {
            // Not cached yet; create it below.
        }
        const original = Buffer.from(await (await r2Request("GET", row.bucket, row.object_key)).arrayBuffer());
        const bytes = await sharp(original, { limitInputPixels: 50000000 }).rotate()
            .resize({ width, withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
        // A failed cache write only means the next request resizes again.
        await r2Request("PUT", row.bucket, key, bytes, "image/webp").catch(() => undefined);
        return bytes;
    })().finally(() => variantJobs.delete(key));
    variantJobs.set(key, job);
    return job;
}
export async function storeAsset(bytes: Buffer, mimeType: string, filename: string) {
    const { workspace, owner } = cloudConfig();
    if (bytes.length > 25 * 1024 * 1024)
        throw new CloudError("파일은 25MB 이하여야 합니다.", 413);
    let width: number | null = null, height: number | null = null;
    if (mimeType.startsWith("image/")) {
        try {
            const metadata = await sharp(bytes, { limitInputPixels: 50000000 }).metadata();
            width = metadata.width ?? null;
            height = metadata.height ?? null;
            // Rasterize SVGs, including mock output; never serve uploaded active SVG content.
            if (metadata.format === "svg") {
                bytes = await sharp(bytes).webp().toBuffer();
                mimeType = "image/webp";
                filename = "image.webp";
            }
            else
                mimeType = ({ jpeg: "image/jpeg", png: "image/png", webp: "image/webp", avif: "image/avif", gif: "image/gif" } as Record<string, string>)[metadata.format ?? ""] ?? "";
            if (!mimeType)
                throw new Error("Unsupported image");
        }
        catch {
            throw new CloudError("지원하는 이미지 파일을 확인해 주세요.", 400);
        }
    }
    else if (!["application/pdf", "text/plain", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/msword"].includes(mimeType)) {
        throw new CloudError("지원하지 않는 파일 형식입니다.", 400);
    }
    const checksum = createHash("sha256").update(bytes).digest("hex");
    const existing = await list<AssetRow>("assets", `checksum=eq.${checksum}&status=eq.ready&deleted_at=is.null`);
    if (existing[0])
        return assetUrl(existing[0].id);
    const id = crypto.randomUUID();
    const bucket = process.env.R2_BUCKET_NAME;
    if (!bucket)
        throw new CloudError("R2_BUCKET_NAME 환경 변수가 필요합니다.", 503);
    const objectKey = `workspaces/${workspace}/assets/${id}/original`;
    await db("assets", { method: "POST", body: JSON.stringify({ id, workspace_id: workspace, created_by: owner, bucket, object_key: objectKey, filename, mime_type: mimeType, byte_size: bytes.length, width, height, checksum, status: "pending" }) });
    try {
        await r2Request("PUT", bucket, objectKey, bytes, mimeType);
        const head = await r2Request("HEAD", bucket, objectKey);
        if (Number(head.headers.get("content-length")) !== bytes.length)
            throw new CloudError("업로드한 파일 크기를 확인하지 못했습니다.", 502);
        await db(`assets?id=eq.${id}&workspace_id=eq.${workspace}`, { method: "PATCH", body: JSON.stringify({ status: "ready" }) });
    }
    catch (error) {
        await db(`assets?id=eq.${id}&workspace_id=eq.${workspace}`, { method: "PATCH", body: JSON.stringify({ status: "failed" }) }).catch(() => undefined);
        throw error;
    }
    return assetUrl(id);
}
/** Same bounded chunks as segmentation uploads: each request stays below the host's ~4.5 MB body limit. */
export const ASSET_CHUNK_BYTES = 1024 * 1024;
const MAX_ASSET_CHUNKS = 25;
const uploadKey = (workspace: string, id: string, part: number) => `asset-uploads/${workspace}/${id}/${part}`;
function uploadBucket() {
    if (!process.env.R2_BUCKET_NAME)
        throw new CloudError("R2_BUCKET_NAME 환경 변수가 필요합니다.", 503);
    return process.env.R2_BUCKET_NAME;
}
/**
 * Stores one chunk of a file too large for a single /api/assets request in a temporary R2 key,
 * like the segmentation upload. finishAssetUpload joins the chunks and stores them with storeAsset.
 */
export async function uploadAssetChunk(request: Request) {
    const id = request.headers.get("x-studio-upload-id") ?? "";
    const part = Number(request.headers.get("x-studio-chunk"));
    if (!/^[0-9a-f-]{36}$/.test(id))
        throw new CloudError("업로드 정보가 올바르지 않습니다.", 400);
    if (!request.headers.has("x-studio-chunk") || !Number.isInteger(part) || part < 0 || part >= MAX_ASSET_CHUNKS)
        throw new CloudError("파일 조각 번호가 올바르지 않습니다.", 400);
    const reader = request.body?.getReader();
    if (!reader)
        throw new CloudError("파일이 필요합니다.", 400);
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done)
                break;
            length += value.byteLength;
            if (length > ASSET_CHUNK_BYTES) {
                await reader.cancel();
                throw new CloudError("파일 조각이 너무 큽니다.", 413);
            }
            chunks.push(value);
        }
    }
    finally {
        reader.releaseLock();
    }
    if (!length)
        throw new CloudError("빈 파일은 저장할 수 없습니다.", 400);
    await r2Request("PUT", uploadBucket(), uploadKey(cloudConfig().workspace, id, part), Buffer.concat(chunks), "application/octet-stream");
}
/** Joins the uploaded chunks, stores the file through storeAsset and removes the temporary chunks. */
export async function finishAssetUpload({ id, parts, type, name }: { id: string; parts: number; type: string; name: string }) {
    const { workspace } = cloudConfig();
    const bucket = uploadBucket();
    try {
        const chunks: Buffer[] = [];
        let total = 0;
        for (let part = 0; part < parts; part++) {
            const bytes = Buffer.from(await (await r2Request("GET", bucket, uploadKey(workspace, id, part))).arrayBuffer());
            total += bytes.length;
            if (bytes.length > ASSET_CHUNK_BYTES || total > MAX_ASSET_CHUNKS * ASSET_CHUNK_BYTES)
                throw new CloudError("파일은 25MB 이하여야 합니다.", 413);
            chunks.push(bytes);
        }
        return await storeAsset(Buffer.concat(chunks), type, name);
    }
    finally {
        // Remove every possible chunk, on success and on failure alike.
        await Promise.all(Array.from({ length: MAX_ASSET_CHUNKS }, (_, part) => r2Request("DELETE", bucket, uploadKey(workspace, id, part)).catch(() => undefined)));
    }
}
export async function persistImage(source: string) {
    const id = assetId(source);
    if (id) {
        await getAsset(id);
        return source;
    }
    const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/.exec(source);
    if (!match)
        throw new CloudError("클라우드에 저장한 이미지 또는 업로드 이미지가 필요합니다.", 400);
    return storeAsset(Buffer.from(match[2], "base64"), match[1], "image");
}
export async function imageDataUrl(source: string) {
    const id = assetId(source);
    if (!id)
        return source;
    const { row, bytes } = await readAsset(id);
    if (!row.mime_type.startsWith("image/"))
        throw new CloudError("이미지 파일이 필요합니다.", 400);
    return `data:${row.mime_type};base64,${bytes.toString("base64")}`;
}
