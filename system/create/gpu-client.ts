"use client";

type GpuToken = { token: string; expiresAt: number };
let cached: GpuToken | undefined;
let refreshing: Promise<GpuToken> | undefined;

export function gpuBrowserBaseUrl() {
  const configured = process.env.NEXT_PUBLIC_CUT_EVALUATION_BASE_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  if (process.env.NODE_ENV === "development") return "/gpu-dev";
  throw new Error("NEXT_PUBLIC_CUT_EVALUATION_BASE_URL 환경 변수가 필요합니다.");
}

async function getToken(force = false) {
  if (!force && cached && cached.expiresAt - Date.now() / 1000 > 60) return cached.token;
  refreshing ??= (async () => {
    const response = await fetch("/api/gpu-token", { method: "POST", credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(30_000) });
    if (response.status === 401) {
      cached = undefined;
      window.location.assign("/login");
      throw new Error("로그인이 필요합니다.");
    }
    if (!response.ok) throw new Error("GPU 연결 인증을 완료하지 못했습니다. 서버 설정을 확인해 주세요.");
    const result = await response.json() as GpuToken;
    if (!result.token || !Number.isFinite(result.expiresAt)) throw new Error("GPU 인증 응답이 올바르지 않습니다.");
    cached = result;
    return result;
  })();
  try { return (await refreshing).token; } finally { refreshing = undefined; }
}

/** Multipart/Blob bodies are replayable; streaming request bodies are not supported. */
export async function gpuFetch(path: string, init: RequestInit = {}): Promise<Response> {
  if (!/^\/api\/v1\//.test(path) || path.includes("..") || path.includes("?")) throw new Error("GPU API 경로가 올바르지 않습니다.");
  if (typeof ReadableStream !== "undefined" && init.body instanceof ReadableStream) throw new Error("GPU 요청은 파일 또는 FormData로 전송해 주세요.");
  const base = gpuBrowserBaseUrl();
  const local = process.env.NODE_ENV === "development" && base === "/gpu-dev";
  let token = local ? undefined : await getToken();
  let renewed = false;
  for (let attempt = 0;;) {
    const headers = new Headers(init.headers);
    if (token) headers.set("Authorization", `Bearer ${token}`);
    if (init.body instanceof FormData) headers.delete("Content-Type");
    let response: Response;
    try {
      response = await fetch(`${base}${path}`, { ...init, headers, credentials: local ? "same-origin" : "omit", cache: "no-store", signal: init.signal ?? AbortSignal.timeout(180_000) });
    } catch (error) {
      if (error instanceof TypeError) throw new Error("GPU 서버에 연결할 수 없습니다. 네트워크와 허용된 사이트 주소를 확인해 주세요.");
      throw error;
    }
    if (response.status === 401 && local) { window.location.assign("/login"); throw new Error("로그인이 필요합니다."); }
    if (response.status === 401 && !local && !renewed) { await response.body?.cancel(); token = await getToken(true); renewed = true; continue; }
    if (response.status === 503 && attempt < 2) {
      await response.body?.cancel();
      await new Promise(resolve => setTimeout(resolve, 1000 * 2 ** attempt++));
      continue;
    }
    return response;
  }
}

export async function gpuError(response: Response) {
  const body = await response.json().catch(() => null);
  if (response.status === 502) return new Error("GPU 서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.");
  if (response.status === 503) return new Error("GPU 서버를 준비하고 있습니다. 잠시 후 다시 시도해 주세요.");
  if (response.status === 401) return new Error("GPU 인증을 확인하지 못했습니다. 서버의 키와 시각 설정을 확인해 주세요.");
  const detail = typeof body?.detail === "string" ? body.detail.slice(0, 300) : undefined;
  return new Error(detail ?? `GPU 요청을 처리하지 못했습니다. (${response.status})`);
}
