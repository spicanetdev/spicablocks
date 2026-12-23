/**
 * Render tests of the Spica Blocks kit (contracts/v1/SpicaBlocks.tsx), carried over unchanged from SpicaSEO.
 * The kit is copied byte-identical into the sites and lives outside this app, so it is transpiled here, the way a
 * site's build would, and rendered on the server: that is also how the sites render it.
 */
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import vm from "node:vm";

import { createElement, type ComponentType, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const KIT_DIR = path.resolve(
  __dirname,
  "../../contracts/v1",
);
const KIT_FILE = path.join(KIT_DIR, "SpicaBlocks.tsx");

type Data = Record<string, unknown>;
interface Layout {
  width: number;
  height: number;
  boxes: { node: { id: string }; x: number; y: number; w: number; h: number }[];
  routes: { d: string; head: string }[];
}
interface Kit {
  SpicaBlocks: ComponentType<{
    blocks: unknown[];
    labels?: Data;
    components?: Record<string, ComponentType<{ block: unknown }>>;
  }>;
  SPICA_BLOCKS_REVISION: string;
  parseSpicaChart: (data: Data) => unknown;
  parseSpicaDiagram: (data: Data) => unknown;
  spicaDiagramLayout: (diagram: unknown) => Layout;
  spicaAxisTicks: (low: number, high: number, count?: number) => number[];
  parseSpicaEmbed: (url: unknown, start?: unknown) => Data | null;
  spicaMapEmbedSrc: (data: Data) => string | null;
  spicaMapLinks: (data: Data) => Data | null;
  SPICA_EMBED_PROVIDERS: Record<string, string>;
}

function loadKit(): Kit {
  const js = ts.transpileModule(readFileSync(KIT_FILE, "utf8"), {
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2017,
    },
  }).outputText;
  const module = { exports: {} as Kit };
  const run = vm.runInThisContext(
    `(function (require, module, exports) {${js}\n})`,
  ) as (require: NodeRequire, module: { exports: Kit }, exports: Kit) => void;
  run(createRequire(import.meta.url), module, module.exports);
  return module.exports;
}

const count = (html: string, pattern: RegExp): number =>
  (html.match(pattern) ?? []).length;

const SOURCE = {
  source_url: "https://example.org/report",
  source_title: "Report",
  as_of: "2025",
};
const chart = (data: Data) => ({
  type: "chart",
  data: {
    title: "Title",
    kind: "column",
    unit: "%",
    categories: ["a", "b", "c"],
    series: [{ name: "One", values: [1, 2, 3] }],
    ...SOURCE,
    ...data,
  },
});
const diagram = (data: Data) => ({
  type: "diagram",
  data: {
    title: "Title",
    kind: "flow",
    nodes: [
      { id: "a", label: "First" },
      { id: "b", label: "Second" },
      { id: "c", label: "Third" },
    ],
    edges: [
      { from: "a", to: "b" },
      { from: "b", to: "c" },
    ],
    ...data,
  },
});

describe.skipIf(!existsSync(KIT_FILE))(
  "Spica Blocks kit: chart and diagram",
  () => {
    const kit = loadKit();
    const render = (...blocks: unknown[]): string =>
      renderToStaticMarkup(
        createElement(kit.SpicaBlocks, { blocks }) as ReactNode,
      );
    const expectClean = (html: string) => {
      expect(html).not.toMatch(/NaN|Infinity|undefined|null/);
    };

    it("stays free of hooks and dependencies", () => {
      const source = readFileSync(KIT_FILE, "utf8");
      expect(source).not.toMatch(/\buse[A-Z]\w*\(/);
      const imports = source.match(/^import .*$/gm) ?? [];
      expect(imports).toEqual([
        'import type { ComponentType, ReactNode } from "react";',
      ]);
      expect(source).not.toContain("dangerouslySetInnerHTML={{ __html: chart");
      expect(kit.SPICA_BLOCKS_REVISION).toBe("1.5");
    });

    it("accepts the schema's examples, as the Python side does", () => {
      const schema = JSON.parse(
        readFileSync(path.join(KIT_DIR, "blocks.schema.json"), "utf8"),
      );
      expect(schema.revision).toBe(kit.SPICA_BLOCKS_REVISION);
      expect(kit.parseSpicaChart(schema.blocks.chart.example)).not.toBeNull();
      expect(
        kit.parseSpicaDiagram(schema.blocks.diagram.example),
      ).not.toBeNull();
      const html = render(
        { type: "chart", data: schema.blocks.chart.example },
        { type: "diagram", data: schema.blocks.diagram.example },
      );
      expect(html).toContain("sb-chart--column");
      expect(html).toContain("sb-diagram--flow");
    });

    it("draws one mark per value in both the wide and the narrow drawing", () => {
      const series = [
        { name: "One", values: [1, 2, 3] },
        { name: "Two", values: [4, 5, 6] },
      ];
      for (const kind of ["column", "bar"]) {
        const html = render(chart({ kind, series }));
        expectClean(html);
        expect(count(html, /<svg/g)).toBe(2);
        expect(count(html, /sb-chart__svg--wide/g)).toBe(1);
        expect(count(html, /sb-chart__svg--narrow/g)).toBe(1);
        expect(count(html, /sb-chart__mark/g)).toBe(12);
        expect(count(html, /<desc>/g)).toBe(2);
      }
      const line = render(chart({ kind: "line", series }));
      expectClean(line);
      expect(count(line, /sb-chart__line/g)).toBe(4);
      expect(count(line, /sb-chart__point/g)).toBe(12);
      const area = render(chart({ kind: "area", series }));
      expect(count(area, /sb-chart__area/g)).toBe(4);
      const stacked = render(
        chart({ kind: "column", stacked: true, unit: "users", series }),
      );
      expectClean(stacked);
      expect(count(stacked, /sb-chart__mark/g)).toBe(12);
    });

    it("draws pie and donut once, with every part in the legend", () => {
      for (const kind of ["pie", "donut"]) {
        const html = render(
          chart({
            kind,
            categories: ["a", "b", "c"],
            series: [{ name: "S", values: [50, 30, 20] }],
          }),
        );
        expectClean(html);
        expect(count(html, /<svg/g)).toBe(1);
        expect(count(html, /sb-chart__part/g)).toBe(3);
        expect(count(html, /sb-chart__key/g)).toBe(3);
        expect(html).toContain("30%");
      }
      // One part may be the whole; a part of zero draws nothing.
      const whole = render(
        chart({ kind: "pie", series: [{ name: "S", values: [100, 0, 0] }] }),
      );
      expectClean(whole);
      expect(count(whole, /sb-chart__part/g)).toBe(1);
    });

    it("makes the numbers readable as text and prints the source", () => {
      const html = render(
        chart({ kind: "bar", unit: "USD", caption: "A note", x_label: "Year" }),
      );
      expect(html).toContain("<title>Title</title>");
      expect(html).toContain("<details");
      expect(html).toContain('<th scope="row">a</th><td>1 USD</td>');
      expect(html).toContain(
        '<a href="https://example.org/report" rel="nofollow noopener" target="_blank">Report</a>',
      );
      expect(html).toContain("A note");
      expect(html).toMatch(/as of\s+2025/);
      expect(count(html, /<tr>/g)).toBe(4);
      const labelled = renderToStaticMarkup(
        createElement(kit.SpicaBlocks, {
          blocks: [
            chart({
              unit: "EUR",
              series: [{ name: "One", values: [1234.5, 2, 3] }],
            }),
          ],
          labels: {
            chartData: "Daten",
            chartSource: "Quelle",
            chartAsOf: "Stand",
            numberLocale: "de-DE",
          },
        }) as ReactNode,
      );
      expect(labelled).toContain("Daten");
      expect(labelled).toContain("Quelle");
      expect(labelled).toContain("1.234,5 EUR");
    });

    it("uses each series colour for its marks and leaves one series to the site's accent", () => {
      expect(render(chart({}))).toContain("sb-chart__c0");
      const html = render(
        chart({
          series: [
            { name: "One", values: [1, 2, 3] },
            { name: "Two", values: [4, 5, 6] },
          ],
        }),
      );
      expect(html).toContain("sb-chart__c1");
      expect(html).toContain("sb-chart__c2");
      expect(html).not.toMatch(/fill="#|style="/);
    });

    it("escapes every label", () => {
      const evil = '<script>alert("x")</script>';
      const html = render(
        chart({
          title: evil,
          unit: "<b>u</b>",
          categories: [evil, "b", "c"],
          series: [{ name: evil, values: [1, 2, 3] }],
          source_title: evil,
          caption: evil,
        }),
        diagram({
          title: evil,
          nodes: [
            { id: "a", label: evil, note: evil },
            { id: "b", label: "Second" },
            { id: "c", label: "Third" },
          ],
          edges: [
            { from: "a", to: "b", label: evil },
            { from: "b", to: "c" },
          ],
          caption: evil,
        }),
      );
      expect(html).not.toContain("<script");
      expect(html).not.toContain("<b>u");
      expect(html).toContain("&lt;script&gt;");
    });

    it("draws nothing rather than guessing", () => {
      const bad: unknown[] = [
        { type: "chart", data: {} },
        chart({ categories: [] }),
        chart({ series: [] }),
        chart({ series: [{ name: "One", values: [1, 2] }] }),
        chart({ series: [{ name: "One", values: [1, Number.NaN, 3] }] }),
        chart({
          series: [{ name: "One", values: [1, Number.POSITIVE_INFINITY, 3] }],
        }),
        chart({ series: [{ name: "One", values: [1, "2", 3] }] }),
        chart({ series: [{ name: "One", values: [1, null, 3] }] }),
        chart({ categories: ["a", "a", "b"] }),
        chart({ source_url: "javascript:alert(1)" }),
        chart({ source_url: "" }),
        chart({ as_of: "lately" }),
        chart({ unit: "USD and EUR" }),
        chart({ kind: "radar" }),
        chart({ kind: "area", series: [{ name: "One", values: [1, -2, 3] }] }),
        chart({
          kind: "pie",
          series: [{ name: "One", values: [50, -10, 60] }],
        }),
        chart({ kind: "pie", series: [{ name: "One", values: [50, 10, 10] }] }),
        chart({
          kind: "pie",
          unit: "USD",
          series: [{ name: "One", values: [0, 0, 0] }],
        }),
        chart({ kind: "line", stacked: true }),
        { type: "diagram", data: {} },
        diagram({ nodes: [] }),
        diagram({ edges: [] }),
        diagram({
          edges: [
            { from: "a", to: "ghost" },
            { from: "b", to: "c" },
          ],
        }),
        diagram({
          edges: [
            { from: "a", to: "a" },
            { from: "b", to: "c" },
          ],
        }),
        diagram({ edges: [{ from: "a", to: "b" }] }),
        diagram({
          edges: [
            { from: "a", to: "b" },
            { from: "b", to: "c" },
            { from: "c", to: "a" },
          ],
        }),
        diagram({ kind: "cycle" }),
        diagram({
          kind: "hierarchy",
          edges: [
            { from: "a", to: "c" },
            { from: "b", to: "c" },
          ],
        }),
        diagram({ kind: "comparison" }),
      ];
      for (const block of bad) {
        const html = render(block);
        expect(html, JSON.stringify(block)).not.toContain("<figure");
      }
    });

    it("copes with flat, all-zero and negative data", () => {
      for (const values of [
        [0, 0, 0],
        [5, 5, 5],
        [-5, -5, -5],
        [-3, 0, 2.5],
        [0.001, 0.002, 0.003],
        [1e12, 2e12, 3e12],
      ]) {
        for (const kind of ["column", "bar", "line"]) {
          const html = render(
            chart({ kind, unit: "units", series: [{ name: "One", values }] }),
          );
          expectClean(html);
          expect(html).toContain("<figure");
        }
      }
      expect(kit.spicaAxisTicks(0, 0)).toEqual([0, 0.25, 0.5, 0.75, 1]);
      expect(kit.spicaAxisTicks(0, 78)[0]).toBe(0);
      expect(kit.spicaAxisTicks(0, 78).at(-1)).toBeGreaterThanOrEqual(78);
    });

    it("gives a diagram one box per node, one arrow per edge and its steps in order", () => {
      const html = render(diagram({ caption: "A note" }));
      expectClean(html);
      expect(count(html, /sb-diagram__node/g)).toBe(3);
      expect(count(html, /<polygon/g)).toBe(2);
      expect(count(html, /sb-diagram__edge"/g)).toBe(2);
      expect(html).toContain("sb-diagram__steps--alt");
      expect(html).toContain("<desc>First → Second; Second → Third</desc>");
      const steps = html.slice(html.indexOf("<ol"));
      expect(steps.indexOf("First")).toBeLessThan(steps.indexOf("Second"));
      expect(steps.indexOf("Second")).toBeLessThan(steps.indexOf("Third"));
      expect(html).toContain("A note");
      // The steps follow the edges, not the order nodes happen to be listed in.
      const shuffled = render(
        diagram({
          edges: [
            { from: "c", to: "a" },
            { from: "a", to: "b" },
          ],
        }),
      );
      const order = shuffled.slice(shuffled.indexOf("<ol"));
      expect(order.indexOf("Third")).toBeLessThan(order.indexOf("First"));
    });

    it("lays out every kind inside the drawing, with no box on top of another", () => {
      const chain = (n: number) => ({
        nodes: Array.from({ length: n }, (_v, i) => ({
          id: `n${i}`,
          label: `Node ${i}`,
        })),
        edges: Array.from({ length: n - 1 }, (_v, i) => ({
          from: `n${i}`,
          to: `n${i + 1}`,
        })),
      });
      const ring = (n: number) => ({
        nodes: chain(n).nodes,
        edges: Array.from({ length: n }, (_v, i) => ({
          from: `n${i}`,
          to: `n${(i + 1) % n}`,
        })),
      });
      const star = {
        nodes: chain(12).nodes,
        edges: Array.from({ length: 11 }, (_v, i) => ({
          from: "n0",
          to: `n${i + 1}`,
        })),
      };
      const samples: Data[] = [
        { kind: "flow", ...chain(2) },
        { kind: "flow", ...chain(12) },
        { kind: "flow", ...star },
        {
          kind: "flow",
          nodes: chain(5).nodes,
          edges: [
            { from: "n0", to: "n1" },
            { from: "n0", to: "n2" },
            { from: "n1", to: "n3" },
            { from: "n2", to: "n3" },
            { from: "n0", to: "n4" },
            { from: "n3", to: "n4", label: "a long label on an edge here" },
          ],
        },
        { kind: "cycle", ...ring(3) },
        { kind: "cycle", ...ring(8) },
        { kind: "hierarchy", ...star },
        {
          kind: "hierarchy",
          nodes: chain(7).nodes,
          edges: [
            { from: "n0", to: "n1" },
            { from: "n0", to: "n2" },
            { from: "n1", to: "n3" },
            { from: "n1", to: "n4" },
            { from: "n2", to: "n5" },
            { from: "n2", to: "n6" },
          ],
        },
        {
          kind: "comparison",
          column_labels: ["Before", "After"],
          nodes: chain(6).nodes,
          edges: [
            { from: "n0", to: "n1" },
            { from: "n2", to: "n3" },
            { from: "n4", to: "n5" },
          ],
        },
      ];
      for (const sample of samples) {
        const parsed = kit.parseSpicaDiagram({ title: "T", ...sample });
        expect(parsed, JSON.stringify(sample)).not.toBeNull();
        const layout = kit.spicaDiagramLayout(parsed);
        expect(layout.boxes.length).toBe((sample.nodes as unknown[]).length);
        expect(layout.routes.length).toBe((sample.edges as unknown[]).length);
        expect(layout).toEqual(kit.spicaDiagramLayout(parsed)); // the same every time
        for (const box of layout.boxes) {
          expect(box.x).toBeGreaterThanOrEqual(0);
          expect(box.y).toBeGreaterThanOrEqual(0);
          expect(box.x + box.w).toBeLessThanOrEqual(layout.width + 0.01);
          expect(box.y + box.h).toBeLessThanOrEqual(layout.height + 0.01);
        }
        layout.boxes.forEach((a, i) =>
          layout.boxes.slice(i + 1).forEach((b) => {
            const apart =
              a.x + a.w <= b.x ||
              b.x + b.w <= a.x ||
              a.y + a.h <= b.y ||
              b.y + b.h <= a.y;
            expect(
              apart,
              `${a.node.id} and ${b.node.id}: ${JSON.stringify(sample.kind)}`,
            ).toBe(true);
          }),
        );
        expectClean(JSON.stringify(layout.routes));
      }
    });

    it("nests a hierarchy and pairs a comparison in the text alternative", () => {
      const tree = render(
        diagram({
          kind: "hierarchy",
          edges: [
            { from: "a", to: "b" },
            { from: "a", to: "c" },
          ],
        }),
      );
      expect(tree).toMatch(
        /<strong>First<\/strong><ol><li><strong>Second<\/strong>/,
      );
      const pairs = render(
        diagram({
          kind: "comparison",
          column_labels: ["Before", "After"],
          nodes: [
            { id: "a", label: "Old" },
            { id: "b", label: "New" },
          ],
          edges: [{ from: "a", to: "b" }],
        }),
      );
      expect(pairs).toContain("sb-diagram__column");
      expect(pairs).toContain(
        "Before: <strong>Old</strong> → After: <strong>New</strong>",
      );
    });
  },
);

interface ParityCases {
  embed: { url: unknown; expected: Data | null }[];
  embed_start: { url: string; start: number; expected: Data | null }[];
  map: {
    data: Data;
    embed_src: string | null;
    links: Data | null;
  }[];
  render: { block: { type: string; data: Data }; html: string }[];
}

describe.skipIf(!existsSync(KIT_FILE))(
  "Spica Blocks kit: embed and map (revision 1.3)",
  () => {
    const kit = loadKit();
    const cases = JSON.parse(
      readFileSync(path.join(KIT_DIR, "parity-cases.json"), "utf8"),
    ) as ParityCases;
    const render = (...blocks: unknown[]): string =>
      renderToStaticMarkup(
        createElement(kit.SpicaBlocks, { blocks }) as ReactNode,
      );
    const inner = (html: string): string =>
      html.replace(
        /^<div class="sb-blocks"><div class="sb-slot" data-block-type="\w+">([\s\S]*)<\/div><\/div>$/,
        "$1",
      );

    it("answers every URL like spica_blocks.parse_embed_url", () => {
      expect(cases.embed.length).toBeGreaterThan(50);
      for (const c of cases.embed) {
        expect(kit.parseSpicaEmbed(c.url), String(c.url)).toEqual(c.expected);
      }
      for (const c of cases.embed_start) {
        expect(kit.parseSpicaEmbed(c.url, c.start), c.url).toEqual(c.expected);
      }
    });

    it("builds the map addresses like spica_blocks.map_embed_src and map_links", () => {
      expect(cases.map.length).toBeGreaterThan(10);
      for (const c of cases.map) {
        const label = JSON.stringify(c.data);
        expect(kit.spicaMapEmbedSrc(c.data), label).toEqual(c.embed_src);
        expect(kit.spicaMapLinks(c.data), label).toEqual(c.links);
      }
    });

    it("renders the same markup as spica_blocks.render_block_html", () => {
      expect(cases.render.length).toBeGreaterThan(8);
      for (const c of cases.render) {
        // React 19 writes the attribute as referrerPolicy; HTML does not care about the case.
        const html = inner(render(c.block))
          .replace(/ referrerPolicy=/g, " referrerpolicy=")
          .replace(/ srcDoc=/g, " srcdoc=");
        expect(html, JSON.stringify(c.block.data)).toBe(c.html);
      }
    });

    it("accepts the schema's examples", () => {
      const schema = JSON.parse(
        readFileSync(path.join(KIT_DIR, "blocks.schema.json"), "utf8"),
      );
      const html = render(
        { type: "embed", data: schema.blocks.embed.example },
        { type: "map", data: schema.blocks.map.example },
      );
      expect(html).toContain("sb-embed--youtube");
      expect(html).toContain("sb-map--osm");
      expect(html.match(/<iframe /g)).toHaveLength(2);
    });

    it("never draws an address off the allowlist or a forged provider", () => {
      const youtube = {
        provider: "youtube",
        url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        title: "T",
      };
      for (const data of [
        { ...youtube, url: "https://evil.example/watch?v=dQw4w9WgXcQ" },
        { ...youtube, url: "javascript:alert(1)" },
        { ...youtube, url: "http://www.youtube.com/watch?v=dQw4w9WgXcQ" },
        { ...youtube, provider: "vimeo" },
        { ...youtube, title: "" },
        { ...youtube, url: 42 },
      ]) {
        expect(render({ type: "embed", data }), JSON.stringify(data)).toBe(
          '<div class="sb-blocks"><div class="sb-slot" data-block-type="embed"></div></div>',
        );
      }
      for (const data of [
        { lat: 91, lng: 0, label: "x" },
        { lat: "1", lng: 0, label: "x" },
        { lat: Number.NaN, lng: 0, label: "x" },
        { label: "x" },
      ]) {
        expect(render({ type: "map", data })).not.toContain("<iframe");
        expect(render({ type: "map", data })).not.toContain("<a ");
      }
    });

    it("escapes every field and keeps the sandbox", () => {
      const evil = '"><script>alert(1)</script><img src=x onerror=alert(1)>';
      const html = render(
        {
          type: "embed",
          data: {
            provider: "youtube",
            url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            title: evil,
            caption: evil,
          },
        },
        {
          type: "map",
          data: {
            lat: 1,
            lng: 2,
            label: evil,
            address: evil,
            caption: evil,
            markers: [{ lat: 1, lng: 2, label: evil }],
          },
        },
      );
      expect(html).not.toContain("<script");
      expect(html).not.toContain("<img");
      expect(html).toContain("&lt;script&gt;");
      expect(html).toContain(
        'sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"',
      );
      expect(html).toContain(
        'sandbox="allow-scripts allow-same-origin allow-popups"',
      );
      expect(
        html.match(/referrerpolicy="strict-origin-when-cross-origin"/gi),
      ).toHaveLength(2);
      expect(html.match(/loading="lazy"/g)).toHaveLength(2);
    });

    it("takes the site's labels and components", () => {
      const embed = { type: "embed", data: cases.render[0]?.block.data };
      const map = { type: "map", data: cases.render[7]?.block.data };
      const html = renderToStaticMarkup(
        createElement(kit.SpicaBlocks, {
          blocks: [embed, map],
          labels: {
            embedOpen: "Ouvrir sur {provider}",
            mapOsm: "Carte",
            mapGoogle: "Google",
            mapApple: "Apple",
          },
        }) as ReactNode,
      );
      expect(html).toContain(">Ouvrir sur YouTube</a>");
      expect(html).toContain(">Carte</a>");
      const own = renderToStaticMarkup(
        createElement(kit.SpicaBlocks, {
          blocks: [embed],
          components: {
            embed: () => createElement("p", null, "consent first"),
          },
        }) as ReactNode,
      );
      expect(own).toContain("<p>consent first</p>");
      expect(own).not.toContain("<iframe");
    });
  },
);
