import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import sharp from "sharp";
import OpenAI, { toFile } from "openai";
import ts from "typescript";

const imports = {
  "node:fs/promises": {},
  "node:path": path,
  openai: { default: OpenAI, toFile, __esModule: true },
  sharp,
  "./cloud-assets": { assetId: () => null },
  "@/system/server/app-settings": {},
  "@/system/server/image-settings": {},
};
const compiled = { exports: {} };
const source = ts.transpileModule(readFileSync(new URL("../system/server/openai-image.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText;
vm.runInNewContext(`(function(require,module,exports){${source}\n})`, { Buffer, process })(
  name => { assert.ok(name in imports, name); return imports[name]; }, compiled, compiled.exports,
);
const { resolveImage } = compiled.exports;
const image = () => sharp({ create: { width: 64, height: 48, channels: 3, background: "#bfa387" } });
const dataUrl = (bytes, format) => `data:image/${format};base64,${bytes.toString("base64")}`;

for (const format of ["jpeg", "webp"]) {
  test(`evaluation preserves existing ${format} bytes without recompression`, async () => {
    const bytes = await image()[format]().toBuffer();
    const file = await resolveImage(dataUrl(bytes, format), "image", true);
    assert.equal(file.type, `image/${format}`);
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), bytes);
  });
}

test("default generation preparation continues to produce PNG", async () => {
  const bytes = await image().jpeg().toBuffer();
  const file = await resolveImage(dataUrl(bytes, "jpeg"), "image");
  assert.equal(file.type, "image/png");
});

test("oversized evaluation images retain the normalization and size limit", async () => {
  const bytes = await image().resize(2200, 1650).webp().toBuffer();
  const file = await resolveImage(dataUrl(bytes, "webp"), "image", true);
  assert.equal(file.type, "image/png");
  const metadata = await sharp(Buffer.from(await file.arrayBuffer())).metadata();
  assert.equal(metadata.width, 2048);
  assert.ok(metadata.height <= 2048);
});

test("evaluation applies EXIF rotation when necessary", async () => {
  const bytes = await image().jpeg().withMetadata({ orientation: 6 }).toBuffer();
  const file = await resolveImage(dataUrl(bytes, "jpeg"), "image", true);
  const metadata = await sharp(Buffer.from(await file.arrayBuffer())).metadata();
  assert.equal(file.type, "image/png");
  assert.equal(metadata.width, 48);
  assert.equal(metadata.height, 64);
});
