/**
 * SB01: the built npm packages (build/npm, made by tools/build.py) behave exactly like the source contract.
 * - @spicanet/blocks-react renders every fixture block to the same server markup as contracts/v1/SpicaBlocks.tsx.
 * - That markup is pinned in fixtures/v1/all-blocks.react.html (UPDATE_FIXTURES=1 rewrites it).
 * - @spicanet/blocks-core's registry is the schema's block list.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import vm from "node:vm";

import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const CONTRACT = path.join(ROOT, "contracts/v1");
const BUILT = path.join(ROOT, "build/npm");
const FIXTURE = JSON.parse(readFileSync(path.join(ROOT, "fixtures/v1/all-blocks.json"), "utf8")) as {
  blocks: { type: string }[];
};
const SCHEMA = JSON.parse(readFileSync(path.join(CONTRACT, "blocks.schema.json"), "utf8")) as {
  version: number;
  revision: string;
  blocks: Record<string, { "x-opt-in"?: boolean }>;
};
const PINNED = path.join(ROOT, "fixtures/v1/all-blocks.react.html");

type Renderer = { SpicaBlocks: ComponentType<{ blocks: unknown[] }>; SPICA_BLOCKS_REVISION: string };

function sourceKit(): Renderer {
  const js = ts.transpileModule(readFileSync(path.join(CONTRACT, "SpicaBlocks.tsx"), "utf8"), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const module = { exports: {} as Renderer };
  vm.runInThisContext(`(function (require, module, exports) {${js}\n})`)(
    createRequire(import.meta.url),
    module,
    module.exports,
  );
  return module.exports;
}

const built = existsSync(path.join(BUILT, "blocks-react/index.js"));

describe.skipIf(!built)("built packages", () => {
  it("@spicanet/blocks-react renders like the source contract, block by block", async () => {
    const pkg = (await import(pathToFileURL(path.join(BUILT, "blocks-react/index.js")).href)) as Renderer;
    const source = sourceKit();
    expect(pkg.SPICA_BLOCKS_REVISION).toBe(SCHEMA.revision);
    for (const block of FIXTURE.blocks) {
      const want = renderToStaticMarkup(createElement(source.SpicaBlocks, { blocks: [block] }));
      const got = renderToStaticMarkup(createElement(pkg.SpicaBlocks, { blocks: [block] }));
      expect(got, block.type).toBe(want);
    }
    const all = renderToStaticMarkup(createElement(pkg.SpicaBlocks, { blocks: FIXTURE.blocks })) + "\n";
    if (process.env.UPDATE_FIXTURES === "1") writeFileSync(PINNED, all);
    expect(all).toBe(readFileSync(PINNED, "utf8"));
  });

  it("@spicanet/blocks-react ships the scoped CSS unchanged", () => {
    expect(readFileSync(path.join(BUILT, "blocks-react/spica-blocks.css")).equals(
      readFileSync(path.join(CONTRACT, "spica-blocks.css")),
    )).toBe(true);
  });

  it("@spicanet/blocks-core exposes the schema registry", async () => {
    const core = await import(pathToFileURL(path.join(BUILT, "blocks-core/index.js")).href);
    const types = Object.keys(SCHEMA.blocks);
    expect(core.SPICA_BLOCK_TYPES).toEqual(types);
    expect(types).toHaveLength(68);
    expect(core.SPICA_BLOCKS_VERSION).toBe(SCHEMA.version);
    expect(core.SPICA_BLOCKS_REVISION).toBe(SCHEMA.revision);
    expect(core.SPICA_OPT_IN_BLOCK_TYPES).toEqual(types.filter((t) => SCHEMA.blocks[t]["x-opt-in"]));
    expect(core.isSpicaBlockType("map")).toBe(true);
    expect(core.isSpicaBlockType("script")).toBe(false);
    expect(Object.isFrozen(core.SPICA_BLOCK_TYPES)).toBe(true);
  });
});
