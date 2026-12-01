import { prepareBrowserEvaluation } from "@/system/server/browser-evaluation";
import { evaluationJsonRoute } from "@/system/server/evaluation-route";
export const runtime = "nodejs";
export const maxDuration = 60;
export const POST = evaluationJsonRoute(prepareBrowserEvaluation);
