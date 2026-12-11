import { cloudRequest, portableState } from "@/system/cloud/client";
import { reportCloudError } from "@/stores/useCloudSyncStore";
import type { BrandSelection } from "@/system/brand/brand-library";
import type { GenerationShot } from "@/system/create/generation-shots";
import { cloneBatch, type BatchEntry } from "./generation-batch";
import type { AngleVariationId, ContentSetId, GenerationQuality, } from "@/system/create/generation-options";
/** The images one super-resolution run sent: lq_image, lq_mask, ref_image and ref_mask. */
export type SuperResolutionInputKind = "sr-source" | "sr-source-mask" | "sr-reference" | "sr-reference-mask";
export type GenerationInputImage = {
    kind: "product" | "reference" | SuperResolutionInputKind;
    label: string;
    imageUrl: string;
};
export type GenerationSettingsSnapshot = {
    productCategory?: string;
    brandSelection?: BrandSelection | null;
    batchEntries?: BatchEntry[];
    contentSet: ContentSetId | null;
    angleVariationIds: AngleVariationId[];
    freeCount: number;
    quality: GenerationQuality;
    editMode?: string;
    light: string;
    mood: string;
    props: string[];
    prompt: string;
};
export type GenerationImageMetadata = {
    productCategory?: string;
    brandSelection?: BrandSelection | null;
    finalPrompt: string;
    generatedAt: string;
    aiModel: string;
    variationType: string;
    quality: string;
    editMode: string;
    light: string;
    mood: string;
    props: string[];
    additionalDirection: string;
    imageSize: string;
    inputImages?: GenerationInputImage[];
    generationSettings?: GenerationSettingsSnapshot;
    /** A reviewer's manual label from the monitoring page; it overrides the score band. */
    reviewDecision?: {
        label: "accepted" | "rejected";
        decidedAt: string;
    };
    /** Set on a super-resolution result added to history; points at the shot it enhanced. */
    superResolution?: {
        sourceShotId: string;
        scale: number;
        withReference: boolean;
        /** Which image of the SR run this is; only "result" is selectable. */
        role?: "source" | "source-mask" | "reference" | "reference-mask" | "result";
        /** ref-sr's outside_blur (배경 부드럽게); only sent with a reference. */
        outsideBlur?: boolean;
        /** Label of the enhanced image when the run happened. */
        sourceLabel?: string;
        /** Pixel size of the image sent as lq_image, "W×H". */
        sourceImageSize?: string;
        referenceName?: string;
        /** Share of each mask that was selected, 0–1. */
        targetMaskCoverage?: number;
        referenceMaskCoverage?: number;
        /**
         * The product image the enhanced cut was generated from. SR inputs replace the cut's generation
         * inputs, so this keeps the original for fidelity scores and re-evaluation.
         */
        productImageUrl?: string;
    };
};
export type LibraryGenerationShot = GenerationShot & {
    metadata: GenerationImageMetadata;
    bookmarked: boolean;
};
export type GenerationHistorySet = {
    version?: number;
    id: string;
    projectId?: string | null;
    createdAt: string;
    title: string;
    shots: LibraryGenerationShot[];
};
export function belongsToProject(history: GenerationHistorySet, projectId: string | null): boolean {
    return (history.projectId ?? null) === projectId;
}
// Normalize retired free-generation presets when loading or saving older history.
function normalizeHistory(history: GenerationHistorySet[]): GenerationHistorySet[] {
    const shotsById = new Map(history.flatMap(set => set.shots.map(shot => [shot.id, shot] as const)));
    // Older SR histories omitted scores. Resolve their original (including nested SR runs),
    // falling back to the recorded source when the original history has been deleted.
    const inheritScores = (shot: LibraryGenerationShot, set: GenerationHistorySet, visited = new Set<string>()): LibraryGenerationShot => {
        const sr = shot.metadata.superResolution;
        if (!sr || (sr.role && sr.role !== "result") || visited.has(shot.id)) return shot;
        visited.add(shot.id);
        const source = shotsById.get(sr.sourceShotId) ?? set.shots.find(item => item.metadata.superResolution?.role === "source" && item.metadata.superResolution.sourceShotId === sr.sourceShotId);
        if (!source || visited.has(source.id)) return shot;
        const sourceSet = history.find(item => item.shots.includes(source)) ?? set;
        const scored = inheritScores(source, sourceSet, visited);
        return { ...shot, fidelity: scored.fidelity, technicalQuality: scored.technicalQuality, brandFit: scored.brandFit };
    };
    return history.map(set => ({ ...set, shots: set.shots.map(shot => {
            shot = inheritScores(shot, set);
            const settings = shot.metadata.generationSettings;
            return settings?.batchEntries ? { ...shot, metadata: { ...shot.metadata, generationSettings: {
                        ...settings, batchEntries: cloneBatch(settings.batchEntries),
                    } } } : shot;
        }) }));
}
let queue: Promise<void> = Promise.resolve();
const baseline = new Map<string, string>();
const versions = new Map<string, number>();
const deleted = new Set<string>();
let latestSnapshot: GenerationHistorySet[] = [];
let loading: Promise<GenerationHistorySet[]> | null = null;
export function loadGenerationHistory(): Promise<GenerationHistorySet[]> {
    if (loading)
        return loading;
    loading = cloudRequest<GenerationHistorySet[]>("histories").then(rows => {
        const history = normalizeHistory(rows);
        for (const h of history) {
            versions.set(h.id, h.version ?? 1);
            baseline.set(h.id, JSON.stringify({ ...h, version: undefined }));
        }
        return history;
    }).finally(() => { loading = null; });
    return loading;
}
export function saveGenerationHistory(history: GenerationHistorySet[]): Promise<void> {
    const snapshot = structuredClone(history);
    latestSnapshot = snapshot;
    const operation = async () => {
        for (const h of normalizeHistory(snapshot)) {
            if (deleted.has(h.id))
                continue;
            const signature = JSON.stringify({ ...h, version: undefined });
            if (baseline.get(h.id) === signature)
                continue;
            const portable = await portableState({ ...h, version: versions.get(h.id) ?? h.version ?? 0 }) as GenerationHistorySet;
            const result = await cloudRequest<{
                version: number;
            }>("histories", portable);
            versions.set(h.id, result.version);
            baseline.set(h.id, signature);
        }
    };
    const task = queue.catch(() => undefined).then(operation);
    queue = task;
    void task.catch(error => reportCloudError(error, () => saveGenerationHistory(latestSnapshot)));
    return task;
}
export async function flushHistorySaves() {
    try { await queue; }
    catch { await saveGenerationHistory(latestSnapshot); }
}
export async function deleteGenerationHistory(id: string) {
    deleted.add(id);
    await queue.catch(() => undefined);
    try {
        await cloudRequest("delete-history", { id });
        baseline.delete(id);
        versions.delete(id);
    }
    catch (error) {
        deleted.delete(id);
        throw error;
    }
}
export async function loadBookmarkedImages() { await queue.catch(() => undefined); return cloudRequest<LibraryGenerationShot[]>("bookmarks"); }
export function getBookmarkedImages(history: GenerationHistorySet[]): LibraryGenerationShot[] {
    return history.flatMap((set) => set.shots).filter((shot) => shot.bookmarked && shot.status === "done" && shot.imageUrl);
}
