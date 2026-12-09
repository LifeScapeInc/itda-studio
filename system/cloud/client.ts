"use client";
export async function cloudRequest<T>(resource: string, body?: unknown, method = "POST"): Promise<T> {
    const response = await fetch(`/api/studio/${resource}`, { method: body === undefined ? "GET" : method, cache: "no-store", headers: body === undefined ? {} : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await response.json();
    if (!response.ok)
        throw new Error(data.error || "클라우드 저장에 실패했습니다.");
    return data as T;
}
const fileUploads = new WeakMap<Blob, Promise<string>>();
/** Must match ASSET_CHUNK_BYTES on the server; keeps each request below the host's ~4.5 MB body limit. */
const UPLOAD_CHUNK_BYTES = 1024 * 1024;
/** Files over this go up in chunks (stored in R2 and joined on the server), like segmentation uploads. */
export const CHUNKED_UPLOAD_BYTES = 4 * 1024 * 1024;
const MAX_UPLOAD_BYTES = 25 * UPLOAD_CHUNK_BYTES;
async function uploadInChunks(file: Blob, name: string): Promise<string> {
    if (file.size > MAX_UPLOAD_BYTES)
        throw new Error("파일은 25MB 이하여야 합니다.");
    const id = crypto.randomUUID();
    const parts = Math.ceil(file.size / UPLOAD_CHUNK_BYTES);
    for (let part = 0; part < parts; part++) {
        const response = await fetch("/api/assets/uploads", {
            method: "PUT",
            headers: { "Content-Type": "application/octet-stream", "x-studio-upload-id": id, "x-studio-chunk": String(part) },
            body: file.slice(part * UPLOAD_CHUNK_BYTES, (part + 1) * UPLOAD_CHUNK_BYTES),
        });
        if (!response.ok)
            throw new Error(((await response.json().catch(() => ({}))) as { error?: string }).error || "파일 업로드에 실패했습니다.");
    }
    const response = await fetch("/api/assets/uploads", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, parts, type: file.type, name }) });
    const data = await response.json().catch(() => ({})) as { url?: string; error?: string };
    if (!response.ok || !data.url)
        throw new Error(data.error || "파일 업로드에 실패했습니다.");
    return data.url;
}
export async function uploadFile(file: Blob, name = "image.webp"): Promise<string> {
    if (fileUploads.has(file))
        return fileUploads.get(file)!;
    const task = (async () => {
        if (file.size > CHUNKED_UPLOAD_BYTES)
            return uploadInChunks(file, name);
        const form = new FormData();
        form.append("file", file, name);
        const response = await fetch("/api/assets", { method: "POST", body: form });
        const data = await response.json();
        if (!response.ok)
            throw new Error(data.error || "파일 업로드에 실패했습니다.");
        return data.url as string;
    })();
    fileUploads.set(file, task);
    void task.catch(() => fileUploads.delete(file));
    return task;
}
const uploads = new Map<string, Promise<string>>();
export async function cloudImage(source: string) {
    if (/^\/api\/assets\/[0-9a-f-]{36}$/.test(source))
        return source;
    if (!source.startsWith("data:image/") && !source.startsWith("blob:"))
        return source;
    if (!uploads.has(source))
        uploads.set(source, (async () => {
            try {
                const response = await fetch(source);
                return await uploadFile(await response.blob());
            }
            catch (error) {
                uploads.delete(source);
                throw error;
            }
        })());
    return uploads.get(source)!;
}
export async function portableState(value: unknown): Promise<unknown> {
    if (value instanceof File)
        return { __cloudFile: true, name: value.name, type: value.type, size: value.size, url: await uploadFile(value, value.name) };
    // Already stored: keep the reference without downloading or uploading it again.
    if (value instanceof CloudFileRef)
        return { __cloudFile: true, name: value.name, type: value.type, size: value.size, url: value.url };
    if (typeof value === "string")
        return cloudImage(value);
    if (Array.isArray(value))
        return Promise.all(value.map(portableState));
    if (value && typeof value === "object")
        return Object.fromEntries(await Promise.all(Object.entries(value).filter(([, v]) => typeof v !== "function").map(async ([k, v]) => [k, await portableState(v)])));
    return value;
}
/**
 * A saved attachment restored from the cloud. Its bytes are downloaded only when
 * {@link resolveCloudFile} is called, so entering the app does not fetch every
 * attachment of every restored workspace.
 */
export class CloudFileRef {
    constructor(readonly url: string, readonly name: string, readonly type: string, readonly size: number) { }
}
export function isCloudFile(value: unknown): value is File | CloudFileRef {
    return value instanceof File || value instanceof CloudFileRef;
}
const downloads = new Map<string, Promise<File>>();
/** Returns the attachment as a File, downloading a restored one at most once per URL. */
export function resolveCloudFile(file: File | CloudFileRef): Promise<File> {
    if (file instanceof File)
        return Promise.resolve(file);
    if (!downloads.has(file.url)) {
        const task = (async () => {
            const response = await fetch(file.url);
            if (!response.ok)
                throw new Error("저장된 첨부 파일을 불러오지 못했습니다.");
            const restored = new File([await response.blob()], file.name, { type: file.type });
            fileUploads.set(restored, Promise.resolve(file.url));
            return restored;
        })();
        downloads.set(file.url, task);
        void task.catch(() => downloads.delete(file.url));
    }
    return downloads.get(file.url)!;
}
export async function restoreState(value: unknown): Promise<unknown> {
    if (value && typeof value === "object" && "__cloudFile" in value) {
        const v = value as unknown as {
            url: string;
            name: string;
            type: string;
            size?: number;
        };
        return new CloudFileRef(v.url, v.name, v.type, v.size ?? 0);
    }
    if (Array.isArray(value))
        return Promise.all(value.map(restoreState));
    if (value && typeof value === "object")
        return Object.fromEntries(await Promise.all(Object.entries(value).map(async ([k, v]) => [k, await restoreState(v)])));
    return value;
}
