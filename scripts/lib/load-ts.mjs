import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import assert from "node:assert/strict";

export function loadTs(file, imports = {}, globals = {}) {
  const { outputText } = ts.transpileModule(readFileSync(new URL(`../../${file}`, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  const compiled = { exports: {} };
  vm.runInNewContext(`(function(require,module,exports){${outputText}\n})`, {
    Buffer, Headers, Request, Response, Blob, File, FormData, AbortController, AbortSignal, DOMException, ReadableStream, URL, setTimeout,
    process: { env: {} }, ...globals,
  })(name => { assert.ok(name in imports, `${file}: ${name}`); return imports[name]; }, compiled, compiled.exports);
  return compiled.exports;
}
