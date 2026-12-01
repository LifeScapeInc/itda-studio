"use client";

/** Match server preparation: EXIF orientation, at most 2048px, opaque sRGB PNG. */
export async function prepareEvaluationImage(blob: Blob): Promise<Blob> {
  const image = await createImageBitmap(blob, { imageOrientation: "from-image" });
  try {
    const scale = Math.min(1, 2048 / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext("2d", { colorSpace: "srgb" });
    if (!context) throw new Error("평가 이미지를 준비하지 못했습니다.");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(result => result ? resolve(result) : reject(new Error("평가 이미지를 준비하지 못했습니다.")), "image/png"));
  } finally { image.close(); }
}
