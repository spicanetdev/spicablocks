// Render fixtures/v1/all-blocks.json through a consumer's vendored SpicaBlocks.tsx (argv[2]); print the markup.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(root, "package.json"));
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const js = ts.transpileModule(readFileSync(process.argv[2], "utf8"), {
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const module = { exports: {} };
vm.runInThisContext(`(function (require, module, exports) {${js}\n})`)(require, module, module.exports);
const { blocks } = JSON.parse(readFileSync(path.join(root, "fixtures/v1/all-blocks.json"), "utf8"));
process.stdout.write(renderToStaticMarkup(React.createElement(module.exports.SpicaBlocks, { blocks })) + "\n");
