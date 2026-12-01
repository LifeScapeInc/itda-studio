import "server-only";
import { createPrivateKey, sign } from "node:crypto";
import { CloudError } from "./cloud-db";

type GpuToken = { token: string; expiresAt: number };
let cached: GpuToken | undefined;

/** No signing key or bearer token is ever exported to the client bundle. */
export function createGpuToken(): GpuToken {
  const pem = process.env.GPU_JWT_PRIVATE_KEY?.replace(/\\n/g, "\n").trim();
  if (!pem) throw new CloudError("GPU_JWT_PRIVATE_KEY 환경 변수가 필요합니다.", 503);
  try {
    const key = createPrivateKey(pem);
    if (key.asymmetricKeyType !== "rsa" || (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) throw new Error("Invalid RSA key");
    const iat = Math.floor(Date.now() / 1000) - 5;
    const expiresAt = iat + 300;
    const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
    const payload = Buffer.from(JSON.stringify({ iss: "itda-studio", aud: "adarefsr-gpu", sub: "studio-session", scope: "gpu:access", iat, exp: expiresAt })).toString("base64url");
    const message = `${header}.${payload}`;
    return { token: `${message}.${sign("RSA-SHA256", Buffer.from(message), key).toString("base64url")}`, expiresAt };
  } catch {
    throw new CloudError("GPU 서명 키 설정을 확인해 주세요.", 503);
  }
}

export function gpuServerBaseUrl() {
  return (process.env.CUT_EVALUATION_BASE_URL?.trim() || "http://localhost:8000").replace(/\/+$/, "");
}

export function gpuAuthorization(force = false): Record<string, string> {
  // Only local development can omit JWT, and only for an HTTP development API.
  if (process.env.NODE_ENV === "development" && !process.env.GPU_JWT_PRIVATE_KEY && gpuServerBaseUrl().startsWith("http://")) return {};
  if (force || !cached || cached.expiresAt - Date.now() / 1000 <= 60) cached = createGpuToken();
  return { Authorization: `Bearer ${cached.token}` };
}

export async function gpuServerFetch(path: string, init: RequestInit = {}) {
  const send = (force: boolean) => {
    const headers = new Headers(init.headers);
    for (const [name, value] of Object.entries(gpuAuthorization(force))) headers.set(name, value);
    return fetch(`${gpuServerBaseUrl()}${path}`, { ...init, headers, cache: "no-store" });
  };
  const response = await send(false);
  if (response.status !== 401) return response;
  await response.body?.cancel();
  return send(true);
}
