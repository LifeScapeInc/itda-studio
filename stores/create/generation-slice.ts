import { reportCloudError } from "@/stores/useCloudSyncStore";
import { getGenerationBrand } from "@/system/create/generation-brand";
import { IMAGE_AI_MODEL } from "@/system/create/ai-models";
import { useProjectStore } from "@/stores/useProjectStore";
import { useTokenUsageStore } from "@/stores/useTokenUsageStore";
import { emptySelection } from "@/system/create/create-workspace";
import type {
  GenerationApiError,
  GenerationApiResponse,
} from "@/system/create/generation-api";
import { cloneBatch, getBatchLabel } from "@/system/create/generation-batch";
import {
  saveGenerationHistory,
  type LibraryGenerationShot,
} from "@/system/create/generation-library";
import { EDIT_MODE_OPTIONS, QUALITY_OPTIONS } from "@/system/create/generation-options";
import { buildGenerationPrompts } from "@/system/create/generation-prompt";
import {
  FREE_GENERATION_CONCURRENCY,
  runGenerationQueue,
  scheduleGeneration,
} from "@/system/create/generation-runner";
import { createGenerationShots } from "@/system/create/generation-shots";
import { optimizeImageDataUrl } from "@/system/create/image-files";
import { cutGenerationUsageContext } from "@/system/usage/token-usage-context";
import { createRuntime, isAnyGenerationRunning } from "./create-runtime";
import type {
  CreateSlice,
  CreateStore,
  GenerationRunResult,
  GenerationSlice,
} from "./create-store-types";

const DEFAULT_CATEGORY = "임의 가구";
const MOCK_RESULT_DELAY_MS = 450;
const EMPTY_RUN: GenerationRunResult = {
  usedActualGeneration: false,
  actualCompleted: 0,
  completed: 0,
  failed: 0,
};

type GenerateRequest = {
  productImage: string;
  productCategory: string;
  referenceImages: string[];
  prompt: string;
  quality: string;
  ratio: string;
  mockMode: boolean;
  brandId?: string;
};

/** Calls `/api/generate` and returns a successful response or throws a user-facing error. */
async function requestImage(
  body: GenerateRequest,
  fallbackError: string,
  invalidResponseError: (status: number) => string,
): Promise<GenerationApiResponse> {
  const response = await fetch("/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({
    error: invalidResponseError(response.status),
  })) as GenerationApiResponse | GenerationApiError;

  if (!response.ok || !("images" in result) || !result.images[0]) {
    if (response.status === 401 && "code" in result && result.code === "AUTH_REQUIRED") {
      window.location.assign("/login");
    }
    throw new Error("error" in result ? result.error : fallbackError);
  }
  return result;
}

const invalidResponse = (status: number) => `서버가 올바르지 않은 응답을 반환했습니다. (${status})`;

/**
 * Applies `updateShots` to one history run, and mirrors it into the staging
 * canvas when that run is still the one being viewed in the same project.
 */
function updateRun(
  state: CreateStore,
  runId: string,
  projectId: string | null,
  fallbackShots: LibraryGenerationShot[],
  updateShots: (shots: LibraryGenerationShot[]) => LibraryGenerationShot[],
  visiblePatch: (shots: LibraryGenerationShot[]) => Partial<CreateStore> = () => ({}),
): Partial<CreateStore> {
  const runHistory = state.generationHistory.find(history => history.id === runId);
  const runShots = updateShots(runHistory?.shots ?? fallbackShots);
  const generationHistory = state.generationHistory.map(history => (
    history.id === runId ? { ...history, shots: runShots } : history
  ));
  const showingRun = state.workspaceProjectId === projectId && state.activeHistoryId === runId;
  return {
    generationHistory,
    ...(showingRun ? { generationShots: runShots, ...visiblePatch(runShots) } : {}),
  };
}

export const createGenerationSlice: CreateSlice<GenerationSlice> = (set, get) => ({
  isGenerating: false,

  retryShot: async (shotId, mockMode, regenerate = false) => {
    const current = get();
    if (createRuntime.queuedRetries.has(shotId)) return;
    const history = current.generationHistory.find(item => item.id === current.activeHistoryId);
    const shot = history?.shots.find(item => (
      item.id === shotId && (item.status === "error" || (regenerate && item.status === "done"))
    ));
    // An SR image has no generation settings to regenerate from.
    if (!history || !shot || shot.metadata.superResolution) return;

    const metadata = shot.metadata;
    const product = metadata.inputImages?.find(image => image.kind === "product")?.imageUrl;
    const reference = metadata.inputImages?.find(image => image.kind === "reference")?.imageUrl;
    const retryCategory = (current.productImage === product ? current.productCategory : undefined)
      || metadata.productCategory
      || metadata.generationSettings?.productCategory
      || DEFAULT_CATEGORY;
    const quality = metadata.generationSettings?.quality
      ?? QUALITY_OPTIONS.find(option => (
        option.id === metadata.quality || option.label === metadata.quality
      ))?.id
      ?? "medium";
    const updateShot = (patch: Partial<LibraryGenerationShot>, message: string) => set(state => (
      updateRun(
        state,
        history.id,
        current.workspaceProjectId,
        history.shots,
        shots => shots.map(image => (image.id === shotId ? { ...image, ...patch } : image)),
        () => ({ generationMessage: message }),
      )
    ));

    if (!product || !metadata.finalPrompt) {
      updateShot(
        { error: "다시 생성에 필요한 원본 이미지 또는 프롬프트가 저장되어 있지 않습니다." },
        "다시 생성에 필요한 원본 정보를 찾지 못했습니다.",
      );
      return;
    }

    createRuntime.queuedRetries.add(shotId);
    set({ isGenerating: true });
    updateShot({ status: "pending", error: undefined }, `${shot.label} 다시 생성 대기 중…`);
    await scheduleGeneration(async () => {
      updateShot({ status: "generating", error: undefined }, `${shot.label} 다시 생성 중…`);
      try {
        const [productImage, referenceImage] = await Promise.all([
          optimizeImageDataUrl(product),
          reference ? optimizeImageDataUrl(reference) : Promise.resolve(null),
        ]);
        const result = await requestImage({
          productImage,
          referenceImages: referenceImage ? [referenceImage] : [],
          prompt: metadata.finalPrompt,
          quality,
          ratio: shot.ratio,
          mockMode,
          productCategory: retryCategory,
          brandId: getGenerationBrand(metadata)?.id,
        }, "이미지를 다시 생성하지 못했습니다.", invalidResponse);

        if (!result.mock && result.tokenUsage) {
          useTokenUsageStore.getState().recordUsage(result.tokenUsage, cutGenerationUsageContext({
            model: result.metadata?.model ?? "unknown-image-model",
            contentSet: metadata.generationSettings?.contentSet ?? null,
            batchEntries: metadata.generationSettings?.batchEntries,
            shotId,
            shotLabel: shot.label,
            ratio: shot.ratio,
            quality,
            hasReference: Boolean(referenceImage),
          }));
        }
        if (!result.mock) set(state => ({ pendingEvaluationIds: [...state.pendingEvaluationIds, shotId] }));
        updateShot({
          status: "done",
          imageUrl: result.images[0],
          fidelity: result.fidelityEvaluations?.[0],
          brandFit: result.brandFitEvaluations?.[0],
          technicalQuality: result.technicalQualityEvaluations?.[0],
          error: undefined,
          metadata: {
            ...metadata,
            // A new image needs a new review; drop the previous manual label.
            reviewDecision: undefined,
            productCategory: retryCategory,
            ...(metadata.generationSettings ? {
              generationSettings: { ...metadata.generationSettings, productCategory: retryCategory },
            } : {}),
            generatedAt: new Date().toISOString(),
          },
        }, "다시 생성이 완료되었습니다.");
        // The new result must be saved before it can be evaluated.
        await saveGenerationHistory(get().generationHistory);
        if (!result.mock) await get().reevaluateShot(shotId, true);
      } catch (error) {
        const message = error instanceof Error ? error.message : "이미지를 다시 생성하지 못했습니다.";
        updateShot({ status: shot.imageUrl ? "done" : "error", error: message }, message);
      } finally {
        set(state => ({ pendingEvaluationIds: state.pendingEvaluationIds.filter(id => id !== shotId) }));
        createRuntime.queuedRetries.delete(shotId);
        set({ isGenerating: isAnyGenerationRunning() });
        await saveGenerationHistory(get().generationHistory).catch(() => undefined);
      }
    });
  },

  requestGeneration: async (mockMode) => {
    const current = get();
    if (current.isGenerating) return { ...EMPTY_RUN };
    const runProjectId = current.workspaceProjectId;
    const lastGenerationPrompts = buildGenerationPrompts(current);
    const runCreatedAt = new Date().toISOString();
    const runId = crypto.randomUUID();
    const editModeLabel = EDIT_MODE_OPTIONS.find(
      (option) => option.id === current.editMode,
    )?.label ?? "기본";
    const qualityLabel = QUALITY_OPTIONS.find(
      (option) => option.id === current.quality,
    )?.label ?? current.quality;
    const variationType = getBatchLabel(current.batchEntries);
    const shotDrafts = createGenerationShots(current);

    if (shotDrafts.length === 0 || !current.productImage || lastGenerationPrompts.length === 0) {
      return { ...EMPTY_RUN };
    }

    const productImage = current.productImage;
    createRuntime.batchRunning = true;
    set({ isGenerating: true });
    let requestProductImage: string;
    let requestReferenceImage: string | null;
    try {
      [requestProductImage, requestReferenceImage] = await Promise.all([
        optimizeImageDataUrl(productImage),
        current.referenceImage ? optimizeImageDataUrl(current.referenceImage) : Promise.resolve(null),
      ]);
    } catch (error) {
      createRuntime.batchRunning = false;
      set({
        isGenerating: isAnyGenerationRunning(),
        generationMessage: error instanceof Error ? error.message : "입력 이미지를 처리하지 못했습니다.",
      });
      return { ...EMPTY_RUN, failed: shotDrafts.length };
    }

    const generationShots: LibraryGenerationShot[] = shotDrafts.map((shot) => {
      const shotPrompt = lastGenerationPrompts.find((item) => item.id === shot.id)
        ?? lastGenerationPrompts[0];
      return {
        ...shot,
        id: `${runId}-${shot.id}`,
        bookmarked: false,
        metadata: {
          brandSelection: current.brandSelection ? { ...current.brandSelection } : null,
          finalPrompt: shotPrompt?.prompt ?? "",
          generatedAt: runCreatedAt,
          aiModel: IMAGE_AI_MODEL,
          variationType: `${variationType} · ${shot.label}`,
          quality: qualityLabel,
          editMode: current.referenceImage ? editModeLabel : "기본",
          light: current.light,
          mood: current.mood,
          props: current.props,
          additionalDirection: current.prompt.trim() || "없음",
          imageSize: shot.resolution,
          inputImages: [
            {
              kind: "product",
              label: "내 제품 이미지",
              imageUrl: productImage,
            },
            ...(current.referenceImage ? [{
              kind: "reference" as const,
              label: "레퍼런스 이미지",
              imageUrl: current.referenceImage,
            }] : []),
          ],
          generationSettings: {
            productCategory: current.productCategory,
            brandSelection: current.brandSelection ? { ...current.brandSelection } : null,
            batchEntries: cloneBatch(current.batchEntries),
            contentSet: current.contentSet,
            angleVariationIds: [...current.angleVariationIds],
            freeCount: current.freeCount,
            quality: current.quality,
            ...(current.referenceImage ? { editMode: current.editMode } : {}),
            light: current.light,
            mood: current.mood,
            props: [...current.props],
            prompt: current.prompt,
          },
        },
      };
    });

    set({
      isGenerating: true,
      generationRequested: true,
      lastGenerationPrompts,
      generationShots,
      activeHistoryId: runId,
      ...emptySelection(),
      generationHistory: [
        {
          id: runId,
          projectId: runProjectId,
          createdAt: runCreatedAt,
          title: current.generationHistory.find(
            history => history.id === current.activeHistoryId,
          )?.title ?? current.draftTitle,
          shots: generationShots,
        },
        ...current.generationHistory,
      ],
      generationMessage: "생성 작업을 준비하고 있습니다.",
    });

    if (runProjectId) {
      useProjectStore.getState().recordGenerationSet(runProjectId, runId, runCreatedAt);
    }

    const updateThisRun = (
      updateShots: (shots: LibraryGenerationShot[]) => LibraryGenerationShot[],
      visiblePatch?: (shots: LibraryGenerationShot[]) => Partial<CreateStore>,
    ) => set(state => updateRun(
      state,
      runId,
      runProjectId,
      generationShots,
      updateShots,
      visiblePatch,
    ));

    let usedActualGeneration = false;
    const evaluationIds: string[] = [];
    let actualCompleted = 0;
    let completed = 0;
    let failed = 0;

    try {
      await saveGenerationHistory(get().generationHistory);
    } catch (error) {
      createRuntime.batchRunning = false;
      const message = error instanceof Error ? error.message : "생성 준비를 저장하지 못했습니다.";
      const failedShots: LibraryGenerationShot[] = generationShots.map(shot => ({
        ...shot,
        status: "error",
        error: message,
      }));
      set(state => ({
        isGenerating: isAnyGenerationRunning(),
        ...updateRun(
          state,
          runId,
          runProjectId,
          generationShots,
          () => failedShots,
          () => ({ generationMessage: message }),
        ),
      }));
      return { ...EMPTY_RUN, failed: generationShots.length };
    }

    await runGenerationQueue(generationShots, FREE_GENERATION_CONCURRENCY, async (shot) => {
      updateThisRun(
        shots => shots.map((item) => ({
          ...item,
          status: item.id === shot.id ? "generating" : item.status,
          error: item.id === shot.id ? undefined : item.error,
        })),
        (shots) => {
          const generatingCount = shots.filter((item) => item.status === "generating").length;
          return {
            generationMessage: generatingCount > 1
              ? `${generatingCount}개 이미지를 동시에 생성하고 있습니다.`
              : `${shot.label} 이미지를 생성하고 있습니다.`,
          };
        },
      );

      try {
        const result = await requestImage({
          productImage: requestProductImage,
          productCategory: current.productCategory,
          referenceImages: requestReferenceImage ? [requestReferenceImage] : [],
          prompt: shot.metadata.finalPrompt,
          quality: current.quality,
          ratio: shot.ratio,
          mockMode,
          brandId: current.brandSelection?.id,
        }, "이미지를 생성하지 못했습니다.", status => (status === 500
          ? "Netlify Function이 요청을 처리하지 못했습니다. 이미지 용량 또는 실행 시간 제한을 확인해 주세요."
          : invalidResponse(status)));

        if (result.mock) {
          await new Promise((resolve) => window.setTimeout(resolve, MOCK_RESULT_DELAY_MS));
        } else {
          usedActualGeneration = true;
          actualCompleted += 1;
          evaluationIds.push(shot.id);
          set(state => ({ pendingEvaluationIds: [...state.pendingEvaluationIds, shot.id] }));
          if (result.tokenUsage) {
            useTokenUsageStore.getState().recordUsage(
              result.tokenUsage,
              cutGenerationUsageContext({
                model: result.metadata?.model ?? "unknown-image-model",
                contentSet: current.contentSet,
                batchEntries: current.batchEntries,
                shotId: shot.id,
                shotLabel: shot.label,
                ratio: shot.ratio,
                quality: current.quality,
                hasReference: Boolean(requestReferenceImage),
              }),
            );
          }
        }
        completed += 1;

        updateThisRun(
          shots => shots.map((item) => (item.id === shot.id
            ? {
              ...item,
              status: "done",
              imageUrl: result.images[0],
              fidelity: result.fidelityEvaluations?.[0],
              brandFit: result.brandFitEvaluations?.[0],
              technicalQuality: result.technicalQualityEvaluations?.[0],
            }
            : item)),
          () => ({ generationMessage: result.note }),
        );
      } catch (error) {
        failed += 1;
        const message = error instanceof Error ? error.message : "이미지를 생성하지 못했습니다.";
        updateThisRun(
          shots => shots.map((item) => (item.id === shot.id
            ? { ...item, status: "error", error: message }
            : item)),
          () => ({ generationMessage: message }),
        );
      }
    });

    // Every generated result must be committed before any evaluation starts.
    try {
      await saveGenerationHistory(get().generationHistory);
      await runGenerationQueue(evaluationIds, FREE_GENERATION_CONCURRENCY, async id => {
        await get().reevaluateShot(id, true);
      });
    } catch (error) {
      reportCloudError(error);
    } finally {
      set(state => ({ pendingEvaluationIds: state.pendingEvaluationIds.filter(id => !evaluationIds.includes(id)) }));
    }
    createRuntime.batchRunning = false;
    set(state => ({
      isGenerating: isAnyGenerationRunning(),
      ...(state.workspaceProjectId === runProjectId && state.activeHistoryId === runId ? {
        generationMessage: failed > 0
          ? `${completed}개 완료, ${failed}개 실패했습니다.`
          : `${completed}개 이미지 생성을 완료했습니다.`,
      } : {}),
    }));

    await saveGenerationHistory(get().generationHistory).catch(() => undefined);

    return {
      usedActualGeneration,
      actualCompleted,
      completed,
      failed,
    };
  },
});
