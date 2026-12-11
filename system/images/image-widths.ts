/**
 * Fixed widths for resized images. Both the asset route and the pre-generated
 * static thumbnails use only these widths, so a small set of variants is cached
 * per image instead of one per requested width.
 */
export const IMAGE_WIDTHS = [64, 128, 256, 384, 640, 1080, 1920] as const;

/** The smallest fixed width that covers `width`, or null when only the original is large enough. */
export function snapImageWidth(width: number): number | null {
  return IMAGE_WIDTHS.find(bucket => bucket >= width) ?? null;
}

/** Path of a pre-generated static thumbnail: `/a/b/name.png` → `/a/b/_thumbs/name.w256.webp`. */
export function staticThumbnailPath(src: string, width: number) {
  const slash = src.lastIndexOf("/");
  const name = src.slice(slash + 1).replace(/\.[^.]+$/, "");
  return `${src.slice(0, slash)}/_thumbs/${name}.w${width}.webp`;
}

/** Whether `src` is a stored asset path (`/api/assets/{uuid}`) that the asset route can resize. */
export function isAssetImagePath(src: string) {
  return /^\/api\/assets\/[0-9a-f-]{36}$/.test(src);
}

/** `/api/assets/{id}` → the resized variant served by the asset route. */
export function assetImageUrl(src: string, width: number) {
  const bucket = snapImageWidth(width);
  return bucket ? `${src}?w=${bucket}` : src;
}

/**
 * A static image listed in the thumbnail manifest (src → original width) gets the
 * smallest thumbnail that covers `width`. Thumbnails exist only for widths below the
 * original's, so anything larger falls back to the original file.
 */
export function staticImageUrl(src: string, width: number, originalWidth: number) {
  const bucket = snapImageWidth(width);
  return bucket && bucket < originalWidth ? staticThumbnailPath(src, bucket) : src;
}
