/**
 * Mutable, non-rendered coordination state shared by the create store slices.
 * It lives outside Zustand because changes must never trigger re-renders.
 */
export const createRuntime = {
  /** Incremented to invalidate in-flight product category classification. */
  categoryRequest: 0,
  categoryAbort: null as AbortController | null,
  /** True while a batch started by `requestGeneration` is running. */
  batchRunning: false,
  /** Shot IDs whose retry is queued or running. */
  queuedRetries: new Set<string>(),
};

export function cancelCategoryRequest(): void {
  createRuntime.categoryRequest++;
  createRuntime.categoryAbort?.abort();
}

export function isAnyGenerationRunning(): boolean {
  return createRuntime.batchRunning || createRuntime.queuedRetries.size > 0;
}
