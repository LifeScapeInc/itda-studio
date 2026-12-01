import { pollBrowserSegmentation } from "@/system/server/browser-evaluation";
import { evaluationJsonRoute } from "@/system/server/evaluation-route";
export const runtime = "nodejs";
export const maxDuration = 30;
export const POST = evaluationJsonRoute(pollBrowserSegmentation);
