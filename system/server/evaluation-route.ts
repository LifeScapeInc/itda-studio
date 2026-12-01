import "server-only";
import { CloudError, checkMutationOrigin, cloudResponseError, requireCloudSession } from "./cloud-db";

/** Evaluation metadata is small JSON; never accept image/base64 payloads here. */
export function evaluationJsonRoute(operation: (body: unknown) => Promise<unknown>) {
  return async (request: Request) => {
    try {
      checkMutationOrigin(request);
      await requireCloudSession();
      const reader = request.body?.getReader();
      if (!reader) throw new CloudError("요청 내용이 필요합니다.", 400);
      let size = 0;
      const parts: Uint8Array[] = [];
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > 32 * 1024) { await reader.cancel(); throw new CloudError("평가 요청이 너무 큽니다.", 413); }
          parts.push(value);
        }
      } finally { reader.releaseLock(); }
      let body: unknown;
      try { body = JSON.parse(Buffer.concat(parts).toString()); } catch { throw new CloudError("요청 형식이 올바르지 않습니다.", 400); }
      return Response.json(await operation(body), { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      const response = cloudResponseError(error);
      response.headers.set("Cache-Control", "no-store");
      return response;
    }
  };
}
