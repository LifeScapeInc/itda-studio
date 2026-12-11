/**
 * The image model recorded as a generated cut's aiModel. The server calls the same model (IMAGE_MODEL), so the
 * label and the model actually used stay in step. NEXT_PUBLIC_ values are inlined at build time: change the
 * variable, then rebuild or restart the dev server.
 */
export const IMAGE_AI_MODEL = process.env.NEXT_PUBLIC_IMAGE_AI_MODEL?.trim() || "gpt-image-2.6-sunburst";
