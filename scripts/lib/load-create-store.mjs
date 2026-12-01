import { readFileSync } from "node:fs";
import { webcrypto } from "node:crypto";
import vm from "node:vm";
import ts from "typescript";

// The create store is composed of slice modules. Those slices and the pure
// workspace helpers are loaded for real; every other import resolves to the
// given mock (or an empty object), so tests control the network and storage.
const LOCAL_MODULES = /^@\/stores\/create\/|^\.\/|^@\/system\/create\/(create-workspace|generation-brand)$/;

function transpile(file) {
  const source = readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
  return ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
}

function resolveLocal(from, name) {
  if (name.startsWith("@/")) return `${name.slice(2)}.ts`;
  return `${from.slice(0, from.lastIndexOf("/") + 1)}${name.slice(2)}.ts`;
}

function load(file, imports, globals, cache) {
  if (cache.has(file)) return cache.get(file).exports;
  const compiled = { exports: {} };
  cache.set(file, compiled);
  const requireModule = name => LOCAL_MODULES.test(name)
    ? load(resolveLocal(file, name), imports, globals, cache)
    : name in imports ? imports[name] : {};
  vm.runInNewContext(
    `(function(require,module,exports){${transpile(file)}\n})`,
    { crypto: webcrypto, structuredClone, AbortController, ...globals },
  )(requireModule, compiled, compiled.exports);
  return compiled.exports;
}

/** Loads `stores/useCreateStore.ts` with its slices and the given mocked imports. */
export function loadCreateStore(imports = {}, globals = {}) {
  const dependencies = {
    // Store tests mock the evaluation boundary; GPU transport has its own tests.
    "@/system/create/browser-evaluation": { requestBrowserEvaluation: async body => {
      const response = await globals.fetch("/api/evaluate", { method: "POST", body: JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "평가 실패");
      return result;
    } },
    ...imports,
  };
  return load("stores/useCreateStore.ts", dependencies, globals, new Map());
}
