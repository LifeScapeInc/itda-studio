import { loadTs } from "./load-ts.mjs";

/**
 * Default mocks for the upscale store's history integration, so store tests that do not
 * exercise it only need to mock what they test. Spread first; a test's own entries win.
 */
export function upscaleStoreDeps(overrides = {}) {
  return {
    "@/system/create/super-resolution-shot": loadTs("system/create/super-resolution-shot.ts"),
    "@/system/cloud/client": { uploadFile: async () => "/api/assets/00000000-0000-4000-a000-000000000000" },
    "@/stores/useCloudSyncStore": { reportCloudError() {} },
    "@/stores/useCreateStore": { useCreateStore: { getState: () => ({ generationHistory: [], addDerivedShot: () => false }) } },
    ...overrides,
  };
}
