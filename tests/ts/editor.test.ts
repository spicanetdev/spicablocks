import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const CONTRACT = path.join(ROOT, "contracts/v1");
const SCHEMA = JSON.parse(readFileSync(path.join(CONTRACT, "blocks.schema.json"), "utf8"));

describe("Universal CP Block Editor", () => {
  it("renders React SpicaBlocksEditor with unknown block preservation", async () => {
    const { SpicaBlocksEditor } = await import(path.join(ROOT, "build/npm/blocks-react/index.js"));
    const html = renderToStaticMarkup(
      createElement(SpicaBlocksEditor, {
        schema: SCHEMA,
        allowedTypes: ["rich_text", "provider_card", "release_card"],
        value: [
          { id: "b1", type: "provider_card", data: { ref: "bright-data" } },
          { id: "b2", type: "legacy_custom", data: { keep: "exact" } },
        ],
        onChange: () => {},
      }),
    );
    expect(html).toContain("Provider Card");
    expect(html).toContain("preserved custom");
    expect(html).toContain("legacy_custom");
    expect(html).toContain("Add block");
    expect(html).toContain("Release Card");
  });

  it("loads standalone spica-blocks-editor.js cleanly and exposes mount/autoMount", () => {
    const code = readFileSync(path.join(CONTRACT, "spica-blocks-editor.js"), "utf8");
    const sandbox: Record<string, unknown> = {};
    sandbox.window = sandbox;
    vm.runInNewContext(code, sandbox);
    const api = sandbox.SpicaBlocksEditor as { mount?: unknown; autoMount?: unknown };
    expect(typeof api.mount).toBe("function");
    expect(typeof api.autoMount).toBe("function");
  });

  const GERMAN = {
    "Add block": "Block hinzufügen",
    "Provider Card": "Anbieterkarte",
    "Edit ({count})": "Bearbeiten ({count})",
    "Search {type}…": "{type} suchen…",
    "Unknown block type “{type}” is preserved verbatim without data loss.": "Unbekannter Blocktyp „{type}“ bleibt erhalten.",
  };

  it("shows the React editor in another language and falls back to English", async () => {
    const { SpicaBlocksEditor } = await import(path.join(ROOT, "build/npm/blocks-react/index.js"));
    const html = renderToStaticMarkup(
      createElement(SpicaBlocksEditor, {
        schema: SCHEMA,
        texts: GERMAN,
        lookupEntity: async () => [],
        value: [
          { id: "b1", type: "provider_card", data: { ref: "bright-data" } },
          { id: "b2", type: "legacy_custom", data: {} },
        ],
        onChange: () => {},
      }),
    );
    for (const text of ["Block hinzufügen", "Anbieterkarte", "Bearbeiten (2)", "provider suchen…", "Blocktyp „legacy_custom“"]) {
      expect(html).toContain(text);
    }
    expect(html).toContain("Duplicate");
    expect(html).not.toContain("Provider Card");
  });

  it("wraps every visible text of both editors and lists it", () => {
    const listed = new Set<string>(JSON.parse(readFileSync(path.join(CONTRACT, "editor-texts.json"), "utf8")));
    for (const text of Object.keys(GERMAN)) expect(listed).toContain(text);
    for (const name of Object.keys(SCHEMA.blocks)) {
      expect(listed).toContain(name.replace(/_/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase()));
    }
    const react = readFileSync(path.join(CONTRACT, "SpicaBlocksEditor.tsx"), "utf8");
    const plain = readFileSync(path.join(CONTRACT, "spica-blocks-editor.js"), "utf8");
    const bare = [
      ...[...react.matchAll(/>\s*([A-Z+][^<>{}=();]*[a-z][^<>{}=();]*)</g)].map((match) => match[1]),
      ...[...react.matchAll(/(?:placeholder|title|aria-label)="([^"]+)"/g)].map((match) => match[1]),
      ...[...plain.matchAll(/(?:text|placeholder): "([^"]*[a-z][^"]*)"/g)].map((match) => match[1]),
    ];
    // The name of the library stays, and Promise<…> is a type.
    expect(bare.filter((text) => !["Promise", "SpicaBlocks v"].includes(text))).toEqual([]);
  });
});
