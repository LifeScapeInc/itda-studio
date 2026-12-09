// Pre-generates webp thumbnails for the static images in public/assets,
// so the app can show small images without Next's image optimizer.
//   node scripts/generate-reference-thumbnails.mjs        create missing or outdated thumbnails
//   node scripts/generate-reference-thumbnails.mjs --force  recreate every thumbnail
// Writes public/**/_thumbs/{name}.w{N}.webp and system/images/static-thumbnails.json (src → original width).
// Keep WIDTHS in sync with IMAGE_WIDTHS in system/images/image-widths.ts.
import { mkdir, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const WIDTHS = [64, 128, 256, 384, 640, 1080, 1920];
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC = path.join(ROOT, "public");
const SOURCES = ["assets"];
const MANIFEST = path.join(ROOT, "system/images/static-thumbnails.json");
const force = process.argv.includes("--force");

async function* images(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory() && entry.name !== "_thumbs") yield* images(full);
    else if (entry.isFile() && /\.(png|jpe?g|webp)$/i.test(entry.name)) yield full;
  }
}

const mtime = file => stat(file).then(s => s.mtimeMs, () => 0);
const manifest = {};
let created = 0;
for (const source of SOURCES) {
  for await (const file of images(path.join(PUBLIC, source))) {
    const src = "/" + path.relative(PUBLIC, file).split(path.sep).join("/");
    const meta = await sharp(file).metadata();
    // EXIF orientations 5–8 swap the displayed width and height.
    const width = (meta.orientation ?? 1) >= 5 ? meta.height : meta.width;
    if (!width) continue;
    const thumbs = path.join(path.dirname(file), "_thumbs");
    const name = path.basename(file).replace(/\.[^.]+$/, "");
    const sourceTime = await mtime(file);
    for (const target of WIDTHS.filter(w => w < width)) {
      const out = path.join(thumbs, `${name}.w${target}.webp`);
      if (!force && (await mtime(out)) >= sourceTime) continue;
      await mkdir(thumbs, { recursive: true });
      await sharp(file, { limitInputPixels: false }).rotate().resize({ width: target }).webp({ quality: 80 }).toFile(out);
      created++;
    }
    manifest[src] = width;
  }
}
const sorted = Object.fromEntries(Object.entries(manifest).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
await writeFile(MANIFEST, JSON.stringify(sorted, null, 2) + "\n");
console.log(`${Object.keys(sorted).length} images, ${created} thumbnails written`);
