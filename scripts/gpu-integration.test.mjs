import { test } from "node:test";
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { loadTs } from "./lib/load-ts.mjs";

class CloudError extends Error { constructor(message, status = 500) { super(message); this.status = status; } }
const keys = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = keys.privateKey.export({ type: "pkcs1", format: "pem" }).toString();
const auth = (env, fetch) => loadTs("system/server/gpu-auth.ts", { "server-only": {}, "node:crypto": crypto, "./cloud-db": { CloudError } }, { process: { env }, fetch });

test("GPU JWT uses required RS256 claims, clock skew and lifetime, including PKCS#1 PEM", () => {
  const api = auth({ GPU_JWT_PRIVATE_KEY: pem.replace(/\n/g, "\\n") });
  const { token, expiresAt } = api.createGpuToken();
  const [header, payload, signature] = token.split(".");
  const claims = JSON.parse(Buffer.from(payload, "base64url"));
  assert.equal(JSON.parse(Buffer.from(header, "base64url")).alg, "RS256");
  assert.equal(crypto.verify("RSA-SHA256", Buffer.from(`${header}.${payload}`), keys.publicKey, Buffer.from(signature, "base64url")), true);
  assert.equal(claims.iss, "itda-studio"); assert.equal(claims.aud, "adarefsr-gpu");
  assert.equal(claims.sub, "studio-session"); assert.equal(claims.scope, "gpu:access");
  assert.equal(expiresAt, claims.exp); assert.equal(claims.exp - claims.iat, 300);
  assert.ok(claims.iat <= Date.now() / 1000 - 4);
  assert.equal("workspace" in claims, false);
});
test("server only bypasses JWT for HTTP development, never for production or public HTTPS", async () => {
  assert.deepEqual(Object.keys(auth({ NODE_ENV: "development" }).gpuAuthorization()), []);
  assert.throws(() => auth({ NODE_ENV: "production" }).gpuAuthorization(), /GPU_JWT_PRIVATE_KEY/);
  assert.throws(() => auth({ NODE_ENV: "development", CUT_EVALUATION_BASE_URL: "https://gpu.example" }).gpuAuthorization(), /GPU_JWT_PRIVATE_KEY/);
  const seen = [];
  const api = auth({ NODE_ENV: "production", GPU_JWT_PRIVATE_KEY: pem, CUT_EVALUATION_BASE_URL: "https://gpu.example" }, async (url, init) => { seen.push({ url, init }); return new Response("{}", { status: seen.length === 1 ? 401 : 200 }); });
  await api.gpuServerFetch("/api/v1/test", { headers: { "Content-Type": "application/json" } });
  assert.equal(seen.length, 2);
  assert.match(seen[0].init.headers.get("Authorization"), /^Bearer /);
  assert.equal(seen[0].init.headers.get("Content-Type"), "application/json");
});

test("token endpoint rejects missing sessions and foreign origins and never caches responses", async () => {
  const route = loadTs("app/api/gpu-token/route.ts", {
    "@/system/server/gpu-auth": { createGpuToken: () => ({ token: "issued", expiresAt: 123 }) },
    "@/system/server/cloud-db": {
      checkMutationOrigin: request => { if (request.headers.get("Origin") !== new URL(request.url).origin) throw new CloudError("Forbidden", 403); },
      requireCloudSession: async () => { if (!loggedIn) throw new CloudError("Unauthorized", 401); },
      cloudResponseError: error => Response.json({ error: error.message }, { status: error.status }),
    },
  });
  let loggedIn = false;
  const request = origin => new Request("https://studio.example/api/gpu-token", { method: "POST", headers: { Origin: origin } });
  assert.equal((await route.POST(request("https://studio.example"))).status, 401);
  loggedIn = true;
  assert.equal((await route.POST(request("https://foreign.example"))).status, 403);
  const response = await route.POST(request("https://studio.example"));
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await response.json(), { token: "issued", expiresAt: 123 });
});

test("browser deduplicates tokens, refreshes once on 401 and omits cookies for direct GPU requests", async () => {
  let tokens = 0, calls = 0;
  const form = new FormData(); form.set("image", new Blob(["image"]), "image.png");
  const api = loadTs("system/create/gpu-client.ts", {}, {
    process: { env: { NODE_ENV: "production", NEXT_PUBLIC_CUT_EVALUATION_BASE_URL: "https://gpu.example" } },
    fetch: async (url, init) => {
      if (url === "/api/gpu-token") { tokens++; assert.equal(init.credentials, "same-origin"); return Response.json({ token: `token-${tokens}`, expiresAt: Date.now() / 1000 + 295 }); }
      calls++; assert.equal(init.credentials, "omit"); assert.equal(init.headers.get("Content-Type"), null);
      assert.equal(init.body, form); assert.match(init.headers.get("Authorization"), /^Bearer token-/);
      return new Response("{}", { status: calls === 1 ? 401 : 200 });
    },
  });
  assert.equal((await api.gpuFetch("/api/v1/test", { method: "POST", body: form })).status, 200);
  assert.equal(tokens, 2); assert.equal(calls, 2);
  await Promise.all([api.gpuFetch("/api/v1/test", { method: "POST", body: form }), api.gpuFetch("/api/v1/test", { method: "POST", body: form })]);
  assert.equal(tokens, 2);
});

test("local browser uses authenticated same-origin development proxy without a signing key", async () => {
  let called = 0;
  const api = loadTs("system/create/gpu-client.ts", {}, { process: { env: { NODE_ENV: "development" } }, fetch: async (url, init) => {
    called++; assert.equal(url, "/gpu-dev/api/v1/test"); assert.equal(init.credentials, "same-origin"); assert.equal(init.headers.has("Authorization"), false);
    return new Response("{}");
  } });
  await api.gpuFetch("/api/v1/test"); assert.equal(called, 1);
});

test("browser refreshes tokens before expiry, retries authentication only once and bounds 503 retries", async () => {
  let now = 1_000_000, tokens = 0, mode = 200, calls = 0;
  const api = loadTs("system/create/gpu-client.ts", {}, {
    Date: { now: () => now },
    setTimeout: callback => { callback(); return 0; },
    process: { env: { NODE_ENV: "production", NEXT_PUBLIC_CUT_EVALUATION_BASE_URL: "https://gpu.example" } },
    fetch: async url => {
      if (url === "/api/gpu-token") { tokens++; return Response.json({ token: `token-${tokens}`, expiresAt: now / 1000 + 295 }); }
      calls++; return new Response("{}", { status: mode });
    },
  });
  await api.gpuFetch("/api/v1/test"); now += 240_000;
  await api.gpuFetch("/api/v1/test"); assert.equal(tokens, 2);
  mode = 401; calls = 0;
  assert.equal((await api.gpuFetch("/api/v1/test")).status, 401); assert.equal(calls, 2);
  mode = 503; calls = 0;
  assert.equal((await api.gpuFetch("/api/v1/test")).status, 503); assert.equal(calls, 3);
});

test("expired Studio session redirects to login before sending files to GPU", async () => {
  let redirected;
  const api = loadTs("system/create/gpu-client.ts", {}, {
    process: { env: { NODE_ENV: "production", NEXT_PUBLIC_CUT_EVALUATION_BASE_URL: "https://gpu.example" } },
    window: { location: { assign: path => { redirected = path; } } },
    fetch: async path => { assert.equal(path, "/api/gpu-token"); return new Response("{}", { status: 401 }); },
  });
  await assert.rejects(api.gpuFetch("/api/v1/test"), /로그인/);
  assert.equal(redirected, "/login");
});
