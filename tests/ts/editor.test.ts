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
});
