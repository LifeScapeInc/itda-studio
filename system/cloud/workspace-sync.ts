"use client";
import { useCreateStore, captureWorkspace as captureCreate, type CreateWorkspaceSnapshot } from "@/stores/useCreateStore";
import { useDetailPageStore, captureWorkspace as captureDetail, type DetailWorkspaceSnapshot } from "@/stores/useDetailPageStore";
import { cloudRequest, isCloudFile, portableState, restoreState } from "./client";
import { flushHistorySaves } from "@/system/create/generation-library";
import { reportCloudError, useCloudSyncStore } from "@/stores/useCloudSyncStore";
const workspaceFlushes = new Set<() => Promise<void>>();
export async function flushWorkspaceSaves() {
    await flushHistorySaves();
    await Promise.all([...workspaceFlushes].map(flush => flush()));
}
type Adapter = {
    kind: "studio_cut" | "detail_page";
    project: () => string | null;
    capture: () => unknown;
    apply: (id: string | null, state: unknown) => void;
    subscribe: (callback: () => void) => () => void;
};
type Slot = {
    projectId: string | null;
    version: number;
    loaded: boolean;
    loading?: Promise<void>;
    /** The latest unsaved snapshot with its already computed signature. */
    pending?: { value: unknown; signature: string };
    timer?: ReturnType<typeof setTimeout>;
    queue: Promise<void>;
    saving?: boolean;
    paused?: boolean;
    observed?: string;
    /** The capture behind `observed`; an identical capture skips re-serialising. */
    observedCapture?: Record<string, unknown>;
    saved?: string;
};
/** Captures are rebuilt on every store update; their fields keep identity until they change. */
function sameCapture(next: unknown, previous: Record<string, unknown> | undefined) {
    if (!previous || !next || typeof next !== "object")
        return false;
    const keys = Object.keys(next);
    return keys.length === Object.keys(previous).length
        && keys.every(key => key in previous && Object.is((next as Record<string, unknown>)[key], previous[key]));
}
function asCapture(value: unknown) {
    return value && typeof value === "object" ? value as Record<string, unknown> : undefined;
}
export type WorkspacePrefetch = Map<string, Promise<{ state: unknown; version: number }>>;
function workspacePath(kind: Adapter["kind"], projectId: string | null) {
    const search = new URLSearchParams({ kind });
    if (projectId)
        search.set("projectId", projectId);
    return `workspace?${search}`;
}
/**
 * Starts the workspace reads before the (slower) history load finishes.
 * installWorkspaceSync consumes a matching response instead of fetching again;
 * applying it still waits until the sync is installed, after histories load.
 */
export function prefetchWorkspaces(targets: { kind: Adapter["kind"]; projectId: string | null }[]): WorkspacePrefetch {
    const prefetched: WorkspacePrefetch = new Map();
    for (const { kind, projectId } of targets) {
        const task = cloudRequest<{ state: unknown; version: number }>(workspacePath(kind, projectId));
        void task.catch(() => undefined);
        prefetched.set(`${kind}|${projectId ?? ""}`, task);
    }
    return prefetched;
}
function knownState(value: unknown, example: unknown) {
    const source = value as Record<string, unknown>;
    return Object.fromEntries(Object.keys(example as object).filter(key => key in source).map(key => [key, source[key]]));
}
function durable(value: unknown): unknown {
    if (Array.isArray(value))
        return value.map(durable);
    if (isCloudFile(value))
        return value;
    if (value && typeof value === "object")
        return Object.fromEntries(Object.entries(value).filter(([k]) => !['isGenerating', 'isPlanning', 'isTemplatePlanning', 'isPageGenerating', 'planningProgressStage', 'planningStartedAt', 'templatePlanningStartedAt', 'pageGenerationStartedAt'].includes(k)).map(([k, v]) => [k, durable(v)]));
    return value;
}
export function installWorkspaceSync(prefetched?: WorkspacePrefetch) {
    const fileIds = new WeakMap<File, number>();
    let nextFileId = 0;
    const signature = (snapshot: unknown) => JSON.stringify(durable(snapshot), (_key, value) => {
        if (!(value instanceof File)) return value;
        if (!fileIds.has(value)) fileIds.set(value, ++nextFileId);
        return { file: fileIds.get(value) };
    });
    const adapters: Adapter[] = [{
            kind: "studio_cut", project: () => useCreateStore.getState().workspaceProjectId, capture: () => captureCreate(useCreateStore.getState()), subscribe: callback => useCreateStore.subscribe(callback),
            apply: (id, value) => {
                const snapshot = knownState(value, captureCreate(useCreateStore.getState())) as CreateWorkspaceSnapshot;
                snapshot.productCategory ??= snapshot.productImage ? "임의 가구" : "";
                const history = useCreateStore.getState().generationHistory.find(h => h.id === snapshot.activeHistoryId && (h.projectId ?? null) === id);
                if (snapshot.activeHistoryId) {
                    snapshot.activeHistoryId = history?.id ?? null;
                    snapshot.generationShots = history?.shots ?? [];
                    snapshot.selectedShotIds = (snapshot.selectedShotIds ?? []).filter(id => history?.shots.some(s => s.id === id));
                    if (!history?.shots.some(s => s.id === snapshot.selectedShotId))
                        snapshot.selectedShotId = null;
                }
                useCreateStore.setState(s => s.workspaceProjectId === id ? { ...snapshot } : { workspaceSnapshots: { ...s.workspaceSnapshots, [id ?? "__unscoped__"]: snapshot } });
            }
        }, {
            kind: "detail_page", project: () => useDetailPageStore.getState().workspaceProjectId, capture: () => captureDetail(useDetailPageStore.getState()), subscribe: callback => useDetailPageStore.subscribe(callback),
            apply: (id, value) => { const snapshot = { ...knownState(value, captureDetail(useDetailPageStore.getState())) as DetailWorkspaceSnapshot, isPlanning: false, isTemplatePlanning: false, isPageGenerating: false }; useDetailPageStore.setState(s => s.workspaceProjectId === id ? snapshot : { workspaceSnapshots: { ...s.workspaceSnapshots, [id ?? "__unscoped_detail_page__"]: snapshot } }); }
        }];
    const cleanups: (() => void)[] = [];
    const flushes: (() => void)[] = [];
    let disposed = false;
    for (const adapter of adapters) {
        const slots = new Map<string, Slot>();
        let applying = false;
        let previousId = adapter.project();
        const slotFor = (projectId: string | null) => {
            const key = projectId ?? "unscoped";
            if (!slots.has(key))
                slots.set(key, { projectId, version: 0, loaded: false, queue: Promise.resolve() });
            return slots.get(key)!;
        };
        const flush = (slot: Slot): Promise<void> => {
            if (slot.timer) {
                clearTimeout(slot.timer);
                slot.timer = undefined;
            }
            if (!slot.loaded || !slot.pending || slot.saving || slot.paused)
                return slot.queue;
            const pending = slot.pending;
            const { value: snapshot, signature: snapshotSignature } = pending;
            slot.pending = undefined;
            if (snapshotSignature === slot.saved) return slot.queue;
            slot.saving = true;
            const task = (async () => {
                await flushHistorySaves();
                const state = await portableState(durable(snapshot));
                const result = await cloudRequest<{
                    version: number;
                }>("workspace", { kind: adapter.kind, projectId: slot.projectId, state, version: slot.version });
                slot.version = result.version;
                slot.saved = snapshotSignature;
            })().catch(error => {
                slot.pending ??= pending;
                // A stale version must not be resubmitted on every store update.
                // Retain local edits and wait for the existing explicit retry UI.
                slot.paused = true;
                reportCloudError(error, () => { slot.paused = false; return flush(slot); });
                throw error;
            }).finally(() => {
                slot.saving = false;
                if (!disposed && !slot.paused && slot.pending) {
                    slot.timer = setTimeout(() => void flush(slot).catch(() => undefined), 600);
                }
            });
            slot.queue = task;
            void task.catch(() => undefined);
            return task;
        };
        const load = (projectId: string | null): Promise<void> => {
            const slot = slotFor(projectId);
            if (slot.loaded)
                return Promise.resolve();
            if (slot.loading)
                return slot.loading;
            useCloudSyncStore.setState(s => ({ restoring: s.restoring + 1 }));
            slot.loading = (async () => {
                const key = `${adapter.kind}|${projectId ?? ""}`;
                const early = prefetched?.get(key);
                prefetched?.delete(key);
                const response = await (early ?? cloudRequest<{
                    state: unknown;
                    version: number;
                }>(workspacePath(adapter.kind, projectId)));
                if (disposed)
                    return;
                const snapshot = response.state ? await restoreState(response.state) : null;
                slot.version = response.version;
                if (snapshot) {
                    applying = true;
                    try {
                        adapter.apply(projectId, snapshot);
                    }
                    finally {
                        applying = false;
                    }
                }
                slot.loaded = true;
                const current = adapter.project() === projectId ? adapter.capture() : snapshot;
                slot.observed = signature(current);
                slot.observedCapture = asCapture(current);
                slot.saved = slot.observed;
            })().catch(error => { reportCloudError(error, () => load(projectId)); throw error; }).finally(() => { slot.loading = undefined; useCloudSyncStore.setState(s => ({ restoring: Math.max(0, s.restoring - 1) })); });
            return slot.loading;
        };
        cleanups.push(adapter.subscribe(() => {
            if (applying || disposed)
                return;
            const projectId = adapter.project();
            if (previousId !== projectId) {
                void flush(slotFor(previousId)).catch(() => undefined);
                previousId = projectId;
                void load(projectId).catch(() => undefined);
                return;
            }
            const slot = slotFor(projectId);
            if (!slot.loaded)
                return;
            const snapshot = adapter.capture();
            // Most store updates touch fields outside the workspace snapshot.
            if (sameCapture(snapshot, slot.observedCapture)) return;
            slot.observedCapture = asCapture(snapshot);
            const nextSignature = signature(snapshot);
            if (nextSignature === slot.observed) return;
            slot.observed = nextSignature;
            slot.pending = { value: snapshot, signature: nextSignature };
            if (slot.paused) return;
            if (slot.timer)
                clearTimeout(slot.timer);
            slot.timer = setTimeout(() => void flush(slot).catch(() => undefined), 600);
        }));
        const flushPending = async () => {
            await Promise.all([...slots.values()].map(async slot => {
                if (slot.loading) await slot.loading;
                await flush(slot);
                // Flush the latest edit too when it arrived during an in-flight save.
                while (slot.pending && !slot.paused) await flush(slot);
            }));
        };
        workspaceFlushes.add(flushPending);
        cleanups.push(() => workspaceFlushes.delete(flushPending));
        void load(previousId).catch(() => undefined);
        flushes.push(() => {
            for (const slot of slots.values())
                void flush(slot).catch(() => undefined);
        });
    }
    const flushAll = () => flushes.forEach(flush => flush());
    const onVisibility = () => {
        if (document.visibilityState === "hidden")
            flushAll();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", flushAll);
    return () => { flushAll(); disposed = true; cleanups.forEach(clean => clean()); document.removeEventListener("visibilitychange", onVisibility); window.removeEventListener("pagehide", flushAll); };
}
