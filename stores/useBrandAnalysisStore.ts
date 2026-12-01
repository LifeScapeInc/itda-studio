"use client";
import { create } from "zustand";
import { cloudRequest } from "@/system/cloud/client";
import { brandAnalysisSchema, analysisIsPending, type BrandAnalysis } from "@/system/brand/brand-analysis";
type Entry = { analysis?: BrandAnalysis; loading: boolean; error: string | null };
type Store = { entries: Record<string, Entry>; load: (id: string, fromPoll?: boolean) => Promise<void>; run: (id: string, trigger: "initial" | "manual") => Promise<void> };
const requests = new Map<string, Promise<void>>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const tokens = new Map<string, number>();
/** Poll intervals while an analysis is pending; the last one repeats. */
const POLL_DELAYS_MS = [2_500, 5_000, 10_000, 20_000, 30_000];
/** Stop automatic polling after this long; reopening the brand resumes it. */
const MAX_POLL_MS = 10 * 60_000;
const pollStarted = new Map<string, number>();
const pollAttempts = new Map<string, number>();
export const useBrandAnalysisStore = create<Store>((set, get) => {
 const poll = (id: string) => {
   if (timers.has(id)) clearTimeout(timers.get(id));
   timers.delete(id);
   if (!analysisIsPending(get().entries[id]?.analysis)) {
     pollStarted.delete(id); pollAttempts.delete(id);
     return;
   }
   const started = pollStarted.get(id) ?? Date.now();
   pollStarted.set(id, started);
   if (Date.now() - started >= MAX_POLL_MS) return;
   const attempt = pollAttempts.get(id) ?? 0;
   pollAttempts.set(id, attempt + 1);
   const delay = POLL_DELAYS_MS[Math.min(attempt, POLL_DELAYS_MS.length - 1)];
   timers.set(id, setTimeout(() => { timers.delete(id); void get().load(id, true); }, delay));
 };
 const update = (id: string, changes: Partial<Entry>) => set(state => ({ entries: { ...state.entries, [id]: { ...(state.entries[id] ?? { loading: false, error: null }), ...changes } } }));
 return {
   entries: {},
   load: (id, fromPoll = false) => {
     // A load opened by the user restarts the polling window and backoff.
     if (!fromPoll) { pollStarted.delete(id); pollAttempts.delete(id); }
     if (requests.has(id)) return requests.get(id)!;
     const token = tokens.get(id) ?? 0;
     if (!get().entries[id]?.analysis) update(id, { loading: true });
     const task = cloudRequest<unknown>(`brand-analysis/${id}`).then(data => {
       if ((tokens.get(id) ?? 0) !== token) return;
       update(id, { analysis: brandAnalysisSchema.parse(data), loading: false, error: null });
     }).catch(error => { if ((tokens.get(id) ?? 0) === token) update(id, { loading: false, error: error instanceof Error ? error.message : "브랜드 분석을 불러오지 못했습니다." }); })
       .finally(() => { if (requests.get(id) === task) requests.delete(id); poll(id); });
     requests.set(id, task); return task;
   },
   run: async (id, trigger) => {
     const token = (tokens.get(id) ?? 0) + 1; tokens.set(id, token);
     pollStarted.delete(id); pollAttempts.delete(id);
     const previous = get().entries[id]?.analysis;
     update(id, { loading: true, error: null, analysis: { ...previous, status: "queued" } });
     try {
       const analysis = brandAnalysisSchema.parse(await cloudRequest(`brand-analysis/${id}`, { trigger }));
       if (tokens.get(id) === token) update(id, { analysis, loading: false });
     } catch (error) {
       if (tokens.get(id) === token) update(id, { analysis: previous, loading: false, error: error instanceof Error ? error.message : "브랜드 분석 요청에 실패했습니다." });
     } finally { poll(id); }
   },
 };
});
