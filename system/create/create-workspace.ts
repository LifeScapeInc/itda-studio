import type { BrandSelection } from "@/system/brand/brand-library";
import {
  cloneBatch,
  newMake,
  normalizeQuantity,
  type BatchEntry,
} from "@/system/create/generation-batch";
import {
  belongsToProject,
  type GenerationHistorySet,
  type LibraryGenerationShot,
} from "@/system/create/generation-library";
import {
  ANGLE_VARIATION_OPTIONS,
  CONTENT_SET_OPTIONS,
  EDIT_MODE_OPTIONS,
  QUALITY_OPTIONS,
  type AngleVariationId,
  type ContentSetId,
  type GenerationQuality,
} from "@/system/create/generation-options";
import type { GenerationPrompt } from "@/system/create/generation-prompt";
import type { GenerationShot } from "@/system/create/generation-shots";

/** Per-project create workspace state that is restored when switching project tabs. */
export type CreateWorkspaceSnapshot = {
  draftTitle: string;
  batchEntries: BatchEntry[];
  productImage: string | null;
  productCategory: string;
  referenceImage: string | null;
  brandSelection: BrandSelection | null;
  contentSet: ContentSetId | null;
  angleVariationIds: AngleVariationId[];
  freeCount: number;
  quality: GenerationQuality;
  editMode: string;
  light: string;
  mood: string;
  props: string[];
  prompt: string;
  generationRequested: boolean;
  generationMessage: string;
  lastGenerationPrompts: GenerationPrompt[];
  generationShots: GenerationShot[];
  activeHistoryId: string | null;
  selectedShotId: string | null;
  selectedShotIds: string[];
  selectionAnchorId: string | null;
};

const UNSCOPED_WORKSPACE_KEY = "__unscoped__";

export type ShotSelection = Pick<
  CreateWorkspaceSnapshot,
  "selectedShotId" | "selectedShotIds" | "selectionAnchorId"
>;

export function emptySelection(): ShotSelection {
  return { selectedShotId: null, selectedShotIds: [], selectionAnchorId: null };
}

export function getWorkspaceKey(projectId: string | null): string {
  return projectId ?? UNSCOPED_WORKSPACE_KEY;
}

export function historyMessage(history: GenerationHistorySet): string {
  return `${new Date(history.createdAt).toLocaleString("ko-KR")} 생성 결과`;
}

export function createEmptyWorkspace(): CreateWorkspaceSnapshot {
  return {
    draftTitle: "새 생성",
    batchEntries: [newMake("initial")],
    productImage: null,
    productCategory: "",
    referenceImage: null,
    brandSelection: null,
    contentSet: null,
    angleVariationIds: [],
    freeCount: 1,
    quality: "medium",
    editMode: "swap",
    light: "원본 유지",
    mood: "원본 유지",
    props: [],
    prompt: "",
    generationRequested: false,
    generationMessage: "",
    lastGenerationPrompts: [],
    generationShots: [],
    activeHistoryId: null,
    ...emptySelection(),
  };
}

export function captureWorkspace(state: CreateWorkspaceSnapshot): CreateWorkspaceSnapshot {
  return {
    draftTitle: state.draftTitle,
    batchEntries: cloneBatch(state.batchEntries),
    productImage: state.productImage,
    productCategory: state.productCategory,
    referenceImage: state.referenceImage,
    brandSelection: state.brandSelection ? { ...state.brandSelection } : null,
    contentSet: state.contentSet,
    angleVariationIds: [...state.angleVariationIds],
    freeCount: state.freeCount,
    quality: state.quality,
    editMode: state.editMode,
    light: state.light,
    mood: state.mood,
    props: [...state.props],
    prompt: state.prompt,
    generationRequested: state.generationRequested,
    generationMessage: state.generationMessage,
    lastGenerationPrompts: [...state.lastGenerationPrompts],
    generationShots: state.generationShots,
    activeHistoryId: state.activeHistoryId,
    selectedShotId: state.selectedShotId,
    selectedShotIds: [...state.selectedShotIds],
    selectionAnchorId: state.selectionAnchorId,
  };
}

/** Rebuilds the generation settings that produced a saved shot. */
export function historySettings(shot: LibraryGenerationShot): Partial<CreateWorkspaceSnapshot> {
  const metadata = shot.metadata;
  // SR images record the SR task, not generation settings: opening their history keeps the current settings.
  if (metadata.superResolution) return {};
  const snapshot = metadata.generationSettings;
  const productImage = metadata.inputImages?.find(
    (image) => image.kind === "product",
  )?.imageUrl ?? null;
  const referenceImage = metadata.inputImages?.find(
    (image) => image.kind === "reference",
  )?.imageUrl ?? null;
  const variationLabel = metadata.variationType.split(" · ")[0];
  const fallbackContentSet = CONTENT_SET_OPTIONS.find(
    (option) => option.label === variationLabel,
  )?.id ?? null;
  const fallbackAngle = variationLabel === "앵글 변주"
    ? ANGLE_VARIATION_OPTIONS.find(
      (option) => metadata.variationType.includes(option.label),
    )?.id
    : undefined;
  const fallbackQuality = QUALITY_OPTIONS.find(
    (option) => option.id === metadata.quality || option.label === metadata.quality,
  )?.id ?? "medium";
  const fallbackEditMode = EDIT_MODE_OPTIONS.find(
    (option) => option.id === metadata.editMode || option.label === metadata.editMode,
  )?.id;

  const fallbackBatchEntries = (): BatchEntry[] => {
    const presetId = fallbackAngle ? "angle" : snapshot?.contentSet ?? fallbackContentSet;
    return presetId && presetId !== "free"
      ? [{ id: crypto.randomUUID(), kind: "preset", presetId, quantity: 1 }]
      : [{ ...newMake(), quantity: normalizeQuantity(snapshot?.freeCount ?? 1) }];
  };

  return {
    batchEntries: snapshot?.batchEntries
      ? cloneBatch(snapshot.batchEntries)
      : fallbackBatchEntries(),
    productImage,
    productCategory: snapshot?.productCategory ?? metadata.productCategory ?? "임의 가구",
    referenceImage,
    brandSelection: snapshot?.brandSelection ? { ...snapshot.brandSelection } : null,
    contentSet: snapshot?.contentSet ?? fallbackContentSet,
    angleVariationIds: snapshot?.angleVariationIds
      ?? (fallbackAngle ? [fallbackAngle] : []),
    freeCount: snapshot?.freeCount ?? 1,
    quality: snapshot?.quality ?? fallbackQuality,
    editMode: snapshot?.editMode ?? fallbackEditMode ?? "swap",
    light: snapshot?.light ?? metadata.light,
    mood: snapshot?.mood ?? metadata.mood,
    props: [...(snapshot?.props ?? metadata.props)],
    prompt: snapshot?.prompt
      ?? (metadata.additionalDirection === "없음"
        ? ""
        : metadata.additionalDirection),
  };
}

/** Restores the active (or, when requested, latest) history of a project into a workspace. */
export function restoreLatestHistory(
  workspace: CreateWorkspaceSnapshot,
  history: GenerationHistorySet[],
  projectId: string | null,
  restoreProjectLatest = false,
): CreateWorkspaceSnapshot {
  const scopedHistory = history.filter(item => belongsToProject(item, projectId));
  const activeHistory = scopedHistory.find(
    item => item.id === workspace.activeHistoryId,
  ) ?? (workspace.generationRequested || restoreProjectLatest
    ? scopedHistory[0]
    : undefined);

  if (!activeHistory) return workspace;

  const restoreSettings = restoreProjectLatest
    && !workspace.activeHistoryId
    && activeHistory.shots[0];

  return {
    ...workspace,
    ...(restoreSettings
      ? { ...historySettings(activeHistory.shots[0]), draftTitle: activeHistory.title }
      : {}),
    generationRequested: true,
    generationShots: activeHistory.shots,
    selectedShotIds: workspace.selectedShotIds.filter(id => activeHistory.shots.some(
      shot => shot.id === id && shot.status === "done" && shot.imageUrl,
    )),
    activeHistoryId: activeHistory.id,
    selectedShotId: activeHistory.shots.find(
      shot => shot.id === workspace.selectedShotId && shot.status === "done",
    )?.id ?? null,
    generationMessage: historyMessage(activeHistory),
  };
}
