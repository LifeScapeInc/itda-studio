"use client";
import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { useProjectStore } from "@/stores/useProjectStore";
import { useCreateStore } from "@/stores/useCreateStore";
import { useDetailPageStore } from "@/stores/useDetailPageStore";
import { installWorkspaceSync, prefetchWorkspaces } from "@/system/cloud/workspace-sync";
import { saveGenerationHistory } from "@/system/create/generation-library";
import { reportCloudError, useCloudSyncStore } from "@/stores/useCloudSyncStore";
/** The workspace each store will open: the page's ?projectId= for its own store, otherwise the store's current one. */
function expectedWorkspaces() {
    const { pathname, search } = window.location;
    const requested = new URLSearchParams(search).get("projectId");
    const pick = (path: string, current: string | null) => pathname === path ? requested : current;
    return [
        { kind: "studio_cut" as const, projectId: pick("/create", useCreateStore.getState().workspaceProjectId) },
        { kind: "detail_page" as const, projectId: pick("/detail-page", useDetailPageStore.getState().workspaceProjectId) },
    ];
}
export function ProjectStoreHydration() {
    const authenticatedPage = usePathname() !== "/login";
    const hydrateProjects=useProjectStore(state=>state.hydrate);
    const hydrateLibrary=useCreateStore(state=>state.hydrateLibrary);
    useEffect(() => {
        if (!authenticatedPage)
            return;
        let active = true;
        let unsubscribe: (() => void) | undefined;
        const start = async () => {
            useCloudSyncStore.setState(s => ({ restoring: s.restoring + 1 }));
            try {
                // Only tab IDs are browser preferences; projects come from the API.
                await Promise.resolve(useProjectStore.persist.rehydrate());
                // Fetch workspace rows alongside projects and histories. They are applied
                // only after histories load, because the cut workspace resolves its
                // active history against them.
                const prefetched = prefetchWorkspaces(expectedWorkspaces());
                await Promise.all([hydrateProjects(), hydrateLibrary()]);
                if (active) {
                    const stopWorkspace = installWorkspaceSync(prefetched);
                    let timer: ReturnType<typeof setTimeout> | undefined;
                    const stopHistory = useCreateStore.subscribe((state, previous) => {
                        if (state.generationHistory === previous.generationHistory)
                            return;
                        if (timer)
                            clearTimeout(timer);
                        timer = setTimeout(() => void saveGenerationHistory(useCreateStore.getState().generationHistory).catch(() => undefined), 400);
                    });
                    unsubscribe = () => { if (timer)
                        clearTimeout(timer); stopHistory(); stopWorkspace(); };
                }
            }
            catch (error) {
                reportCloudError(error, start);
                throw error;
            }
            finally {
                useCloudSyncStore.setState(s => ({ restoring: Math.max(0, s.restoring - 1) }));
            }
        };
        void start().catch(() => undefined);
        return () => { active = false; unsubscribe?.(); };
    }, [authenticatedPage,hydrateProjects,hydrateLibrary]);
    return null;
}
