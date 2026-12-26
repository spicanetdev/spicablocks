/**
 * Spica Blocks v1 — the shared content block kit (React side).
 *
 * Vendored kit owned by SpicaSEO (backend/contracts/spica_blocks/v1). Copy this file and spica-blocks.css into the
 * site unchanged; theme it with the --sb-* CSS variables and replace single block types with the site's own
 * components through the `components` prop (e.g. a native place card). No hooks, so it renders on the server.
 *
 * Blocks come from the site's backend, which validated them with spica_blocks.py and sanitized rich_text HTML;
 * this renderer checks shapes again and leaves out anything it does not recognise.
 *
 * Revision 1.1 (additive, still version 1) added the `code` block: rendered as text in <pre><code>, never as HTML.
 * A copy button or syntax highlighting needs client code; plug it in through `components={{ code: SiteCode }}`.
 *
 * Revision 1.2 (additive) added `chart` and `diagram`: inline SVG drawn by the pure functions below, with no chart
 * library and no client code, themed by the CSS variables and scaling through the viewBox. A chart comes with a data
 * table and its source; a diagram with its steps as a list. Both are checked here again and left out when invalid.
 *
 * Revision 1.3 (additive) added `embed` and `map`. Nobody types an address or a coordinate into them: the player
 * address is rebuilt from the provider registry (`parseSpicaEmbed`, an allowlist of https hosts and page shapes) and
 * the map addresses from the numbers (`spicaMapEmbedSrc`, `spicaMapLinks`), never from stored text. Players are lazy
 * sandboxed iframes with a plain link next to them; a site that needs consent first passes its own `components.embed`
 * and allows the provider hosts in its CSP `frame-src`. No hooks, no client code, no network access.
 */
import type { ComponentType, ReactNode } from "react";

export interface SpicaBlock {
  id?: string;
  type: string;
  version?: number;
  data: Record<string, unknown>;
  settings?: { width?: string; style?: string };
}

export interface SpicaBlockProps {
  block: SpicaBlock;
  index: number;
  labels: SpicaBlockLabels;
}

export interface SpicaBlockLabels {
  faq: string;
  sources: string;
  pros: string;
  cons: string;
  summary: string;
  chartData?: string;
  chartSource?: string;
  chartAsOf?: string;
  /** Link text under a player; `{provider}` is replaced by the provider's name. */
  embedOpen?: string;
  /** Under a player or a map that is not loaded yet. `{provider}` is replaced. */
  embedNote?: string;
  mapOsm?: string;
  mapGoogle?: string;
  mapApple?: string;
  /** BCP 47 tag for numbers in charts; fixed so the server and the browser print the same text. */
  numberLocale?: string;
}

export type SpicaBlockComponents = Partial<Record<string, ComponentType<SpicaBlockProps>>>;

export const SPICA_BLOCKS_VERSION = 1;
export const SPICA_BLOCKS_REVISION = "1.5";

const DEFAULT_LABELS: Required<SpicaBlockLabels> = {
  faq: "Questions and answers",
  sources: "Sources",
  pros: "Pros",
  cons: "Cons",
  summary: "Key takeaways",
  chartData: "Data",
  chartSource: "Source",
  chartAsOf: "as of",
  embedOpen: "Open on {provider}",
  embedNote: "Press to load it from {provider}, which can then set cookies.",
  mapOsm: "OpenStreetMap",
  mapGoogle: "Google Maps",
  mapApple: "Apple Maps",
  numberLocale: "en-US",
};

const str = (value: unknown): string => (typeof value === "string" ? value : "");
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const strings = (value: unknown): string[] =>
  list(value).filter((item): item is string => typeof item === "string" && item.trim() !== "");
const records = (value: unknown): Record<string, unknown>[] =>
  list(value).filter(
    (item): item is Record<string, unknown> =>
      typeof item === "object" && item !== null && !Array.isArray(item),
  );
const safeUrl = (value: unknown): string => {
  // Browsers read a backslash as a slash and drop tabs, so "/\\evil.example" would leave the site.
  const url = str(value).replace(/[\t\n\r]/g, "").replace(/\\/g, "/");
  return /^https?:\/\//i.test(url) || (url.startsWith("/") && !url.startsWith("//")) ? url : "";
};

/** A stable DOM id for a heading, so a table of contents can link to it. */
export function spicaHeadingId(block: SpicaBlock, index: number): string {
  return `sb-${block.id || index}`;
}

function Title({ text, as: Tag = "h3" }: { text: string; as?: "h2" | "h3" }) {
  return text ? <Tag className="sb-block__title">{text}</Tag> : null;
}

function Pairs({ block, cls }: { block: SpicaBlock; cls: string }) {
  const items = records(block.data.items);
  if (!items.length) return null;
  return (
    <aside className={`sb-block sb-${cls}`}>
      <Title text={str(block.data.title)} />
      <dl>
        {items.map((item, n) => (
          <div key={n} className="sb-pair">
            <dt>{str(item.label)}</dt>
            <dd>{str(item.value)}</dd>
          </div>
        ))}
      </dl>
    </aside>
  );
}

function ListingCard({ block, cls }: { block: SpicaBlock; cls: string }) {
  const url = safeUrl(block.data.url);
  const title = str(block.data.title);
  const bits = ["provider", "company", "vendor", "location", "price", "discount", "salary", "specs", "rating", "availability", "date", "coupon"]
    .map((k) => str(block.data[k]))
    .filter(Boolean)
    .join(" · ");
  const ctaTxt = str(block.data.cta_label) || str(block.data.label);
  return (
    <aside className={`sb-block sb-card ${cls}`}>
      {url ? (
        <a className="sb-card__title" href={url}>
          {title}
        </a>
      ) : (
        <strong className="sb-card__title">{title}</strong>
      )}
      {bits ? <p className="sb-muted">{bits}</p> : null}
      {str(block.data.summary) ? <p>{str(block.data.summary)}</p> : null}
      {url && ctaTxt ? (
        <p>
          <a className="sb-cta__btn" href={url}>
            {ctaTxt}
          </a>
        </p>
      ) : null}
    </aside>
  );
}

function ScheduleList({ block, cls }: { block: SpicaBlock; cls: string }) {
  const items = records(block.data.items).filter((i) => str(i.title));
  if (!items.length) return null;
  return (
    <section className={`sb-block ${cls}`}>
      <Title text={str(block.data.title)} />
      <ol>
        {items.map((i, n) => {
          const lead = str(i.time) || str(i.label) || str(i.module);
          const tail = str(i.location) || str(i.duration);
          const body = str(i.text) || str(i.summary) || str(i.note);
          return (
            <li key={n}>
              {lead ? <span className="sb-muted">{lead} </span> : null}
              <strong>{str(i.title)}</strong>
              {tail ? <span className="sb-muted"> ({tail})</span> : null}
              {body ? <p>{body}</p> : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function Card({ block }: SpicaBlockProps) {
  const title = str(block.data.title);
  if (!title) return null; // an unresolved reference is not rendered
  const url = safeUrl(block.data.url);
  return (
    <aside className={`sb-block sb-card sb-${block.type.replace(/_/g, "-")}`}>
      {url ? (
        <a className="sb-card__title" href={url}>
          {title}
        </a>
      ) : (
        <strong className="sb-card__title">{title}</strong>
      )}
      {str(block.data.summary) ? (
        <p className="sb-card__summary">{str(block.data.summary)}</p>
      ) : null}
      {str(block.data.note) ? <p className="sb-card__note">{str(block.data.note)}</p> : null}
    </aside>
  );
}

// ------------------------------------------------------------------ chart and diagram: shared pieces

/** Rounded for the markup; layout is pure arithmetic, so server and client always draw the same numbers. */
const r1 = (value: number): number => Math.round(value * 10) / 10;
const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0);
const maxOf = (values: number[], fallback = 0): number =>
  values.length ? Math.max(...values) : fallback;

/** An estimate of how wide text is drawn, good enough to keep labels apart without measuring in a browser. */
function textWidth(text: string, size: number): number {
  let units = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code >= 0x2e80) units += 1;
    else if (code >= 0x0400) units += 0.62;
    else if (/[A-Z0-9%#@&]/.test(char)) units += 0.64;
    else if (/[ .,:;'|!il]/.test(char)) units += 0.32;
    else units += 0.54;
  }
  return units * size;
}

function wrapText(text: string, width: number, size: number, breakWords = true): string[] {
  const lines: string[] = [];
  let line = "";
  const push = (word: string) => {
    const candidate = line ? `${line} ${word}` : word;
    if (textWidth(candidate, size) <= width || !line) {
      line = candidate;
    } else {
      lines.push(line);
      line = word;
    }
  };
  for (const word of text.split(/\s+/).filter(Boolean)) {
    let rest = word;
    // A word wider than the line is broken rather than running out of its box.
    while (breakWords && textWidth(rest, size) > width && rest.length > 1) {
      const fit = Math.max(1, Math.floor((rest.length * width) / textWidth(rest, size)));
      if (line) {
        lines.push(line);
        line = "";
      }
      lines.push(rest.slice(0, fit));
      rest = rest.slice(fit);
    }
    push(rest);
  }
  if (line) lines.push(line);
  return lines;
}

function SvgLines({
  lines,
  x,
  y,
  size,
  lineHeight,
  anchor = "middle",
  className,
}: {
  lines: string[];
  x: number;
  y: number;
  size: number;
  lineHeight: number;
  anchor?: "start" | "middle" | "end";
  className: string;
}) {
  return (
    <text className={className} x={r1(x)} y={r1(y)} fontSize={size} textAnchor={anchor}>
      {lines.map((line, n) => (
        <tspan key={n} x={r1(x)} dy={n ? lineHeight : 0}>
          {line}
        </tspan>
      ))}
    </text>
  );
}

// ------------------------------------------------------------------ chart

/** The caps and rules of spica_blocks.py, applied again: what does not hold is not drawn. */
export interface SpicaChart {
  title: string;
  kind: "bar" | "column" | "line" | "area" | "pie" | "donut";
  unit: string;
  categories: string[];
  series: { name: string; values: number[] }[];
  stacked: boolean;
  xLabel: string;
  yLabel: string;
  sourceUrl: string;
  sourceTitle: string;
  asOf: string;
  caption: string;
}

const CHART_KINDS = ["bar", "column", "line", "area", "pie", "donut"] as const;
const MAX_CATEGORIES = 24;
const MAX_SERIES = 6;
const MAX_PARTS = 8;
const MAX_NUMBER = 1e15;
const isPercent = (unit: string): boolean => /%|\bper ?cent\b|\bpct\b/i.test(unit);

export function parseSpicaChart(data: Record<string, unknown>): SpicaChart | null {
  const kind = CHART_KINDS.find((name) => name === data.kind);
  const unit = str(data.unit).trim();
  const title = str(data.title).trim();
  const categories = list(data.categories).map(str);
  const sourceUrl = str(data.source_url);
  const sourceTitle = str(data.source_title).trim();
  const asOf = str(data.as_of).trim();
  if (!kind || !unit || !title || !sourceTitle || !/^https?:\/\//i.test(sourceUrl)) return null;
  if (/[,;&+]|\b(?:and|or|vs)\b/i.test(unit) || !/(^|\D)\d{4}(\D|$)/.test(asOf)) return null;
  if (categories.length < 2 || categories.length > MAX_CATEGORIES) return null;
  if (categories.some((c) => !c.trim()) || new Set(categories).size !== categories.length)
    return null;
  const raw = records(data.series);
  if (!raw.length || raw.length > MAX_SERIES || raw.length !== list(data.series).length)
    return null;
  const series: SpicaChart["series"] = [];
  for (const item of raw) {
    const name = str(item.name).trim();
    const values = list(item.values);
    if (!name || values.length !== categories.length) return null;
    if (
      !values.every(
        (v) => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= MAX_NUMBER,
      )
    )
      return null;
    series.push({ name, values: values as number[] });
  }
  if (new Set(series.map((item) => item.name)).size !== series.length) return null;
  const stacked = data.stacked === true;
  if (stacked && ((kind !== "bar" && kind !== "column") || series.length < 2)) return null;
  const parts = kind === "pie" || kind === "donut";
  if ((parts || kind === "area" || stacked) && series.some((s) => s.values.some((v) => v < 0)))
    return null;
  if (parts) {
    const total = sum(series[0]?.values ?? []);
    if (series.length !== 1 || categories.length > MAX_PARTS || total <= 0) return null;
    if (isPercent(unit) && (total < 99 || total > 101)) return null;
  } else if (stacked && isPercent(unit)) {
    if (categories.some((_c, i) => sum(series.map((s) => s.values[i] ?? 0)) > 101)) return null;
  }
  return {
    title,
    kind,
    unit,
    categories,
    series,
    stacked,
    xLabel: str(data.x_label).trim(),
    yLabel: str(data.y_label).trim(),
    sourceUrl,
    sourceTitle,
    asOf,
    caption: str(data.caption).trim(),
  };
}

const formatNumber = (value: number, locale: string): string =>
  value.toLocaleString(locale, { maximumFractionDigits: 6 });

function withUnit(value: number, unit: string, locale: string): string {
  const number = formatNumber(value, locale);
  if (/^[$€£¥₹₽]$/.test(unit)) return `${unit}${number}`;
  return unit.startsWith("%") ? `${number}${unit}` : `${number} ${unit}`;
}

/** A label on a mark: the number with a symbol; a unit in words is already in the subtitle and the table. */
const directLabel = (value: number, unit: string, locale: string): string =>
  /^(%|[$€£¥₹₽])$/.test(unit) ? withUnit(value, unit, locale) : formatNumber(value, locale);

function compactNumber(value: number, locale: string): string {
  const size = Math.abs(value);
  if (size >= 1e9) return `${formatNumber(value / 1e9, locale)}B`;
  if (size >= 1e6) return `${formatNumber(value / 1e6, locale)}M`;
  if (size >= 1e3) return `${formatNumber(value / 1e3, locale)}K`;
  return formatNumber(value, locale);
}

/** Clean axis steps covering low..high; an axis always shows the range it draws. */
export function spicaAxisTicks(low: number, high: number, count = 5): number[] {
  let bottom = low;
  let top = high;
  if (bottom === top) {
    if (bottom > 0) bottom = 0;
    else if (bottom < 0) top = 0;
    else top = 1;
  }
  const rough = (top - bottom) / Math.max(1, count - 1);
  const size = 10 ** Math.floor(Math.log10(rough));
  const norm = rough / size;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * size;
  const first = Math.floor(bottom / step);
  const last = Math.ceil(top / step);
  const ticks: number[] = [];
  for (let i = first; i <= last; i += 1) ticks.push(Number((i * step).toPrecision(12)));
  return ticks;
}

function tickFormatter(ticks: number[], locale: string): (value: number) => string {
  const compact = maxOf(ticks.map(Math.abs)) >= 10000;
  return (value) => (compact ? compactNumber(value, locale) : formatNumber(value, locale));
}

/** Series colour by position: identity never depends on the value. One series uses the site's accent. */
const swatch = (chart: SpicaChart, index: number): string =>
  chart.series.length === 1 && chart.kind !== "pie" && chart.kind !== "donut"
    ? "sb-chart__c0"
    : `sb-chart__c${index + 1}`;

/** A bar with a rounded data end and a square end on the baseline. */
function barPath(x: number, y: number, w: number, h: number, end: "top" | "bottom" | "left" | "right") {
  const across = end === "top" || end === "bottom" ? w : h;
  const along = end === "top" || end === "bottom" ? h : w;
  const r = r1(Math.min(4, across / 2, along));
  const [x0, y0, x1, y1] = [r1(x), r1(y), r1(x + w), r1(y + h)];
  if (end === "top")
    return `M${x0} ${y1}V${r1(y0 + r)}Q${x0} ${y0} ${r1(x0 + r)} ${y0}H${r1(x1 - r)}Q${x1} ${y0} ${x1} ${r1(y0 + r)}V${y1}Z`;
  if (end === "bottom")
    return `M${x0} ${y0}V${r1(y1 - r)}Q${x0} ${y1} ${r1(x0 + r)} ${y1}H${r1(x1 - r)}Q${x1} ${y1} ${x1} ${r1(y1 - r)}V${y0}Z`;
  if (end === "right")
    return `M${x0} ${y0}H${r1(x1 - r)}Q${x1} ${y0} ${x1} ${r1(y0 + r)}V${r1(y1 - r)}Q${x1} ${y1} ${r1(x1 - r)} ${y1}H${x0}Z`;
  return `M${x1} ${y0}H${r1(x0 + r)}Q${x0} ${y0} ${x0} ${r1(y0 + r)}V${r1(y1 - r)}Q${x0} ${y1} ${r1(x0 + r)} ${y1}H${x1}Z`;
}

interface ChartDrawing {
  width: number;
  height: number;
  body: ReactNode;
}

const markTitle = (chart: SpicaChart, i: number, s: number, locale: string): string => {
  const series = chart.series[s];
  const value = withUnit(series?.values[i] ?? 0, chart.unit, locale);
  const label = chart.categories[i] ?? "";
  return chart.series.length > 1 ? `${label}, ${series?.name ?? ""}: ${value}` : `${label}: ${value}`;
};

/** Column, line and area: categories along the bottom, values up the side. */
function drawVertical(chart: SpicaChart, width: number, font: number, locale: string): ChartDrawing {
  const column = chart.kind === "column";
  const n = chart.categories.length;
  const totals = chart.categories.map((_c, i) => sum(chart.series.map((s) => s.values[i] ?? 0)));
  const flat = chart.stacked ? totals : chart.series.flatMap((s) => s.values);
  let low = Math.min(...flat);
  let high = Math.max(...flat);
  // Bars and areas start at zero. A line may zoom in, but only when zero would flatten it.
  if (column || chart.kind === "area" || (low >= 0 && low <= high * 0.5)) low = Math.min(low, 0);
  if (column || chart.kind === "area" || (high <= 0 && high >= low * 0.5)) high = Math.max(high, 0);
  const ticks = spicaAxisTicks(low, high, width < 500 ? 4 : 5);
  const bottomTick = ticks[0] ?? low;
  const topTick = ticks[ticks.length - 1] ?? high;
  const tickText = tickFormatter(ticks, locale);
  const tickWidth = maxOf(ticks.map((t) => textWidth(tickText(t), font)));

  const endLabels =
    !column && chart.series.length <= 4
      ? chart.series.map((s) => directLabel(s.values[n - 1] ?? 0, chart.unit, locale))
      : [];
  const firstHalf = column ? 0 : textWidth(chart.categories[0] ?? "", font) / 2;
  const lastHalf = column ? 0 : textWidth(chart.categories[n - 1] ?? "", font) / 2;
  const left = Math.max(tickWidth + 10, firstHalf);
  const right = Math.max(column ? 6 : 10, lastHalf, maxOf(endLabels.map((t) => textWidth(t, font) + 10)));
  const plotWidth = width - left - right;
  const slot = column ? plotWidth / n : plotWidth / Math.max(1, n - 1);
  const xAt = (i: number) => (column ? left + slot * (i + 0.5) : left + slot * i);

  const wrapped = chart.categories.map((c) => wrapText(c, slot - 4, font, false));
  const fitsTwoLines = wrapped.every(
    (lines) => lines.length <= 2 && lines.every((line) => textWidth(line, font) <= slot),
  );
  const every = fitsTwoLines
    ? 1
    : Math.ceil((maxOf(chart.categories.map((c) => textWidth(c, font))) + 10) / slot);
  // Bars that lose their names are unreadable: draw them sideways. Skipping years on a time axis is fine.
  if (column && every > 1 && chart.categories.some((c) => /\p{L}/u.test(c))) {
    return drawBars(chart, width, font, locale);
  }
  const twoLines = fitsTwoLines && wrapped.some((lines) => lines.length > 1);
  const lineHeight = font + 3;
  const bottom = lineHeight + (twoLines ? lineHeight : 0) + 12 + (chart.xLabel ? lineHeight + 4 : 0);
  const top = 22;
  const plotHeight = width < 500 ? 210 : 270;
  const height = top + plotHeight + bottom;
  const yAt = (value: number) =>
    top + ((topTick - value) / (topTick - bottomTick || 1)) * plotHeight;
  const zero = yAt(Math.max(bottomTick, Math.min(topTick, 0)));

  const valueLabels = column && chart.series.length === 1 && n <= 12;
  const marks: ReactNode[] = [];
  if (column) {
    const groups = chart.stacked ? 1 : chart.series.length;
    const gap = 2;
    const thick = Math.max(2, Math.min(30, (slot * 0.74 - gap * (groups - 1)) / groups));
    const groupWidth = thick * groups + gap * (groups - 1);
    chart.categories.forEach((_c, i) => {
      let stack = 0;
      chart.series.forEach((series, s) => {
        const value = series.values[i] ?? 0;
        if (value === 0) return; // a zero draws nothing; the value stays in the table
        const x = chart.stacked
          ? xAt(i) - thick / 2
          : xAt(i) - groupWidth / 2 + s * (thick + gap);
        const from = chart.stacked ? stack : 0;
        const to = from + value;
        stack = chart.stacked ? to : 0;
        const y0 = yAt(Math.max(from, to));
        const y1 = yAt(Math.min(from, to));
        const tall = Math.max(1, y1 - y0 - (chart.stacked && s > 0 ? gap : 0));
        const isEnd = !chart.stacked || !chart.series.slice(s + 1).some((o) => (o.values[i] ?? 0) > 0);
        const d = isEnd
          ? barPath(x, y0, thick, tall, value < 0 ? "bottom" : "top")
          : `M${r1(x)} ${r1(y0)}h${r1(thick)}v${r1(tall)}h${r1(-thick)}Z`;
        marks.push(
          <path key={`${i}-${s}`} className={`sb-chart__mark ${swatch(chart, s)}`} d={d}>
            <title>{markTitle(chart, i, s, locale)}</title>
          </path>,
        );
      });
      if (valueLabels) {
        const value = chart.series[0]?.values[i] ?? 0;
        const label = directLabel(value, chart.unit, locale);
        if (textWidth(label, font - 1) <= slot) {
          marks.push(
            <text
              key={`v${i}`}
              className="sb-chart__value"
              x={r1(xAt(i))}
              y={r1(value < 0 ? yAt(value) + font + 3 : yAt(value) - 6)}
              fontSize={font - 1}
              textAnchor="middle"
            >
              {label}
            </text>,
          );
        }
      }
    });
  } else {
    chart.series.forEach((series, s) => {
      const points = series.values.map((v, i) => `${r1(xAt(i))} ${r1(yAt(v))}`);
      const line = `M${points.join("L")}`;
      if (chart.kind === "area") {
        marks.push(
          <path
            key={`a${s}`}
            className={`sb-chart__area ${swatch(chart, s)}`}
            d={`${line}L${r1(xAt(n - 1))} ${r1(zero)}L${r1(xAt(0))} ${r1(zero)}Z`}
          />,
        );
      }
      marks.push(<path key={`l${s}`} className={`sb-chart__line ${swatch(chart, s)}`} d={line} />);
    });
    chart.series.forEach((series, s) => {
      if (n > 16) return; // the line carries it; a point per value would be noise
      series.values.forEach((value, i) => {
        marks.push(
          <circle
            key={`p${s}-${i}`}
            className={`sb-chart__point ${swatch(chart, s)}`}
            cx={r1(xAt(i))}
            cy={r1(yAt(value))}
            r={4}
          >
            <title>{markTitle(chart, i, s, locale)}</title>
          </circle>,
        );
      });
    });
    // Values at the line ends, unless two would collide (then the legend and the table carry them).
    const used: number[] = [];
    endLabels.forEach((label, s) => {
      const y = yAt(chart.series[s]?.values[n - 1] ?? 0) + font * 0.35;
      if (used.some((other) => Math.abs(other - y) < font + 2)) return;
      used.push(y);
      marks.push(
        <text
          key={`e${s}`}
          className="sb-chart__value"
          x={r1(xAt(n - 1) + 8)}
          y={r1(y)}
          fontSize={font - 1}
          textAnchor="start"
        >
          {label}
        </text>,
      );
    });
  }

  return {
    width,
    height,
    body: (
      <>
        {ticks.map((tick) => (
          <g key={tick}>
            <line
              className={tick === 0 ? "sb-chart__baseline" : "sb-chart__grid"}
              x1={r1(left)}
              x2={r1(width - right)}
              y1={r1(yAt(tick))}
              y2={r1(yAt(tick))}
            />
            <text
              className="sb-chart__tick"
              x={r1(left - 8)}
              y={r1(yAt(tick) + font * 0.35)}
              fontSize={font - 1}
              textAnchor="end"
            >
              {tickText(tick)}
            </text>
          </g>
        ))}
        {marks}
        {chart.categories.map((category, i) =>
          i % every === 0 ? (
            <SvgLines
              key={i}
              className="sb-chart__tick"
              lines={every === 1 ? (wrapped[i] ?? [category]) : [category]}
              x={xAt(i)}
              y={top + plotHeight + lineHeight + 2}
              size={font - 1}
              lineHeight={lineHeight}
            />
          ) : null,
        )}
        {chart.xLabel ? (
          <text
            className="sb-chart__tick"
            x={r1(left + plotWidth / 2)}
            y={r1(height - 4)}
            fontSize={font - 1}
            textAnchor="middle"
          >
            {chart.xLabel}
          </text>
        ) : null}
      </>
    ),
  };
}

/** Bars (also a column chart on a narrow screen): the labels stay whole, however many categories there are. */
function drawBars(chart: SpicaChart, width: number, font: number, locale: string): ChartDrawing {
  const lineHeight = font + 3;
  const labelWidth = Math.min(width * 0.34, maxOf(chart.categories.map((c) => textWidth(c, font))));
  const wrapped = chart.categories.map((c) => wrapText(c, labelWidth, font));
  const groups = chart.stacked ? 1 : chart.series.length;
  const gap = 2;
  const thick = groups === 1 ? 20 : Math.max(8, Math.min(14, 40 / groups));
  const groupHeight = thick * groups + gap * (groups - 1);
  const rowHeight = Math.max(
    groupHeight + 12,
    maxOf(wrapped.map((lines) => lines.length)) * lineHeight + 8,
  );
  const totals = chart.categories.map((_c, i) => sum(chart.series.map((s) => s.values[i] ?? 0)));
  const flat = chart.stacked ? totals : chart.series.flatMap((s) => s.values);
  const low = Math.min(0, ...flat);
  const high = Math.max(0, ...flat);
  const ticks = spicaAxisTicks(low, high, width < 500 ? 4 : 6);
  const firstTick = ticks[0] ?? low;
  const lastTick = ticks[ticks.length - 1] ?? high;
  const tickText = tickFormatter(ticks, locale);
  const direct = chart.series.length === 1;
  const valueWidth = direct
    ? maxOf(flat.map((v) => textWidth(directLabel(v, chart.unit, locale), font - 1))) + 8
    : 0;
  const left = labelWidth + 10 + (low < 0 ? valueWidth : 0);
  const right = Math.max(10, valueWidth);
  const plotWidth = width - left - right;
  const xAt = (value: number) => left + ((value - firstTick) / (lastTick - firstTick || 1)) * plotWidth;
  const top = 6;
  const plotHeight = rowHeight * chart.categories.length;
  const bottom = lineHeight + 8 + (chart.xLabel ? lineHeight + 4 : 0);
  const height = top + plotHeight + bottom;

  const marks: ReactNode[] = [];
  chart.categories.forEach((_c, i) => {
    const center = top + rowHeight * (i + 0.5);
    let stack = 0;
    chart.series.forEach((series, s) => {
      const value = series.values[i] ?? 0;
      if (value === 0) return;
      const y = chart.stacked ? center - thick / 2 : center - groupHeight / 2 + s * (thick + gap);
      const from = chart.stacked ? stack : 0;
      const to = from + value;
      stack = chart.stacked ? to : 0;
      const x0 = xAt(Math.min(from, to)) + (chart.stacked && s > 0 ? gap : 0);
      const x1 = xAt(Math.max(from, to));
      const w = Math.max(1, x1 - x0);
      const isEnd = !chart.stacked || !chart.series.slice(s + 1).some((o) => (o.values[i] ?? 0) > 0);
      const d = isEnd
        ? barPath(x0, y, w, thick, value < 0 ? "left" : "right")
        : `M${r1(x0)} ${r1(y)}h${r1(w)}v${r1(thick)}h${r1(-w)}Z`;
      marks.push(
        <path key={`${i}-${s}`} className={`sb-chart__mark ${swatch(chart, s)}`} d={d}>
          <title>{markTitle(chart, i, s, locale)}</title>
        </path>,
      );
    });
    if (direct) {
      const value = chart.series[0]?.values[i] ?? 0;
      marks.push(
        <text
          key={`v${i}`}
          className="sb-chart__value"
          x={r1(xAt(value) + (value < 0 ? -6 : 6))}
          y={r1(center + font * 0.33)}
          fontSize={font - 1}
          textAnchor={value < 0 ? "end" : "start"}
        >
          {directLabel(value, chart.unit, locale)}
        </text>,
      );
    }
  });

  return {
    width,
    height,
    body: (
      <>
        {ticks.map((tick) => (
          <g key={tick}>
            <line
              className={tick === 0 ? "sb-chart__baseline" : "sb-chart__grid"}
              x1={r1(xAt(tick))}
              x2={r1(xAt(tick))}
              y1={top}
              y2={r1(top + plotHeight)}
            />
            <text
              className="sb-chart__tick"
              x={r1(xAt(tick))}
              y={r1(top + plotHeight + lineHeight + 2)}
              fontSize={font - 1}
              textAnchor="middle"
            >
              {tickText(tick)}
            </text>
          </g>
        ))}
        {marks}
        {wrapped.map((lines, i) => (
          <SvgLines
            key={i}
            className="sb-chart__label"
            lines={lines}
            x={labelWidth + 2}
            y={top + rowHeight * (i + 0.5) + font * 0.33 - ((lines.length - 1) * lineHeight) / 2}
            size={font - 1}
            lineHeight={lineHeight}
            anchor="end"
          />
        ))}
        {chart.xLabel ? (
          <text
            className="sb-chart__tick"
            x={r1(left + plotWidth / 2)}
            y={r1(height - 4)}
            fontSize={font - 1}
            textAnchor="middle"
          >
            {chart.xLabel}
          </text>
        ) : null}
      </>
    ),
  };
}

/** Pie and donut: the parts in the order given, named in the legend beside them. */
function drawParts(chart: SpicaChart, locale: string): ChartDrawing {
  const size = 240;
  const center = size / 2;
  const outer = 112;
  const inner = chart.kind === "donut" ? 66 : 0;
  const values = chart.series[0]?.values ?? [];
  const total = sum(values) || 1;
  const point = (radius: number, turn: number) => {
    const angle = turn * 2 * Math.PI - Math.PI / 2;
    return `${r1(center + radius * Math.cos(angle))} ${r1(center + radius * Math.sin(angle))}`;
  };
  let from = 0;
  const wedges = values.map((value, i) => {
    const to = from + value / total;
    const large = to - from > 0.5 ? 1 : 0;
    let d = "";
    if (to - from > 0.9999) {
      // One part is the whole: an arc cannot start and end on one point.
      const ring = (radius: number) =>
        `M${point(radius, 0)}A${radius} ${radius} 0 1 1 ${point(radius, 0.5)}A${radius} ${radius} 0 1 1 ${point(radius, 0)}Z`;
      d = inner ? `${ring(outer)}${ring(inner)}` : ring(outer);
    } else if (value > 0) {
      d = inner
        ? `M${point(outer, from)}A${outer} ${outer} 0 ${large} 1 ${point(outer, to)}L${point(inner, to)}A${inner} ${inner} 0 ${large} 0 ${point(inner, from)}Z`
        : `M${center} ${center}L${point(outer, from)}A${outer} ${outer} 0 ${large} 1 ${point(outer, to)}Z`;
    }
    from = to;
    return d ? (
      <path
        key={i}
        className={`sb-chart__part ${swatch(chart, i)}`}
        d={d}
        fillRule="evenodd"
      >
        <title>{markTitle(chart, i, 0, locale)}</title>
      </path>
    ) : null;
  });
  return { width: size, height: size, body: <>{wedges}</> };
}

function ChartSvg({
  chart,
  drawing,
  className,
  locale,
}: {
  chart: SpicaChart;
  drawing: ChartDrawing;
  className: string;
  locale: string;
}) {
  const description = chart.series
    .map((series) =>
      [
        chart.series.length > 1 ? `${series.name}:` : "",
        chart.categories
          .map((c, i) => `${c} ${withUnit(series.values[i] ?? 0, chart.unit, locale)}`)
          .join(", "),
      ]
        .filter(Boolean)
        .join(" "),
    )
    .join("; ");
  return (
    <svg
      className={className}
      viewBox={`0 0 ${r1(drawing.width)} ${r1(drawing.height)}`}
      width={r1(drawing.width)}
      height={r1(drawing.height)}
      role="img"
    >
      <title>{chart.title}</title>
      <desc>{description}</desc>
      {drawing.body}
    </svg>
  );
}

function ChartBlock({ block, labels }: SpicaBlockProps) {
  const chart = parseSpicaChart(block.data);
  if (!chart) return null;
  const locale = labels.numberLocale ?? DEFAULT_LABELS.numberLocale;
  const parts = chart.kind === "pie" || chart.kind === "donut";
  const legend = parts
    ? chart.categories.map((name, i) => ({
        name,
        value: withUnit(chart.series[0]?.values[i] ?? 0, chart.unit, locale),
      }))
    : chart.series.map((series) => ({ name: series.name, value: "" }));
  const subtitle = chart.yLabel
    ? chart.yLabel.includes(chart.unit)
      ? chart.yLabel
      : `${chart.yLabel} (${chart.unit})`
    : chart.unit;
  return (
    <figure className={`sb-block sb-chart sb-chart--${chart.kind}`}>
      <figcaption className="sb-chart__head">
        <span className="sb-block__title">{chart.title}</span>
        <span className="sb-chart__subtitle">{subtitle}</span>
      </figcaption>
      <div className="sb-chart__plot">
        {parts ? (
          <ChartSvg
            chart={chart}
            drawing={drawParts(chart, locale)}
            className="sb-chart__svg sb-chart__svg--parts"
            locale={locale}
          />
        ) : (
          <>
            <ChartSvg
              chart={chart}
              drawing={
                chart.kind === "bar"
                  ? drawBars(chart, 720, 13, locale)
                  : drawVertical(chart, 720, 13, locale)
              }
              className="sb-chart__svg sb-chart__svg--wide"
              locale={locale}
            />
            <ChartSvg
              chart={chart}
              drawing={
                chart.kind === "bar" || chart.kind === "column"
                  ? drawBars(chart, 400, 14, locale)
                  : drawVertical(chart, 400, 14, locale)
              }
              className="sb-chart__svg sb-chart__svg--narrow"
              locale={locale}
            />
          </>
        )}
        {legend.length > 1 ? (
          <ul className="sb-chart__legend">
            {legend.map((item, i) => (
              <li key={i}>
                <span className={`sb-chart__key ${swatch(chart, i)}`} aria-hidden="true" />
                {item.name}
                {item.value ? <span className="sb-chart__legend-value"> {item.value}</span> : null}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <details className="sb-chart__data">
        <summary>{labels.chartData ?? DEFAULT_LABELS.chartData}</summary>
        <div className="sb-table-wrap">
          <table className="sb-table">
            <thead>
              <tr>
                <th scope="col">{chart.xLabel}</th>
                {chart.series.map((series, s) => (
                  <th key={s} scope="col">
                    {series.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {chart.categories.map((category, i) => (
                <tr key={i}>
                  <th scope="row">{category}</th>
                  {chart.series.map((series, s) => (
                    <td key={s}>{withUnit(series.values[i] ?? 0, chart.unit, locale)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      {chart.caption ? <p className="sb-chart__caption">{chart.caption}</p> : null}
      <p className="sb-chart__source">
        {labels.chartSource ?? DEFAULT_LABELS.chartSource}:{" "}
        <a href={chart.sourceUrl} rel="nofollow noopener" target="_blank">
          {chart.sourceTitle}
        </a>
        , {labels.chartAsOf ?? DEFAULT_LABELS.chartAsOf} {chart.asOf}
      </p>
    </figure>
  );
}

// ------------------------------------------------------------------ diagram

export interface SpicaDiagramNode {
  id: string;
  label: string;
  note: string;
}

export interface SpicaDiagramEdge {
  from: string;
  to: string;
  label: string;
}

export interface SpicaDiagram {
  title: string;
  kind: "flow" | "cycle" | "hierarchy" | "comparison";
  nodes: SpicaDiagramNode[];
  edges: SpicaDiagramEdge[];
  columns: string[];
  caption: string;
}

const DIAGRAM_KINDS = ["flow", "cycle", "hierarchy", "comparison"] as const;
const MAX_NODES = 12;
const MAX_CYCLE_NODES = 8;
const MAX_EDGES = 24;

/** Reading order of a flow: each step after those leading to it; shorter than the nodes when there is a loop. */
function flowOrder(diagram: Pick<SpicaDiagram, "nodes" | "edges">): string[] {
  const done: string[] = [];
  while (done.length < diagram.nodes.length) {
    const next = diagram.nodes.find(
      (node) =>
        !done.includes(node.id) &&
        diagram.edges.every((edge) => edge.to !== node.id || done.includes(edge.from)),
    );
    if (!next) break;
    done.push(next.id);
  }
  return done;
}

function ringOrder(diagram: Pick<SpicaDiagram, "nodes" | "edges">): string[] {
  const first = diagram.nodes[0]?.id;
  if (first === undefined) return [];
  const order = [first];
  for (;;) {
    const current = order[order.length - 1];
    const next = diagram.edges.find((edge) => edge.from === current)?.to;
    if (next === undefined || order.includes(next)) return order;
    order.push(next);
  }
}

const childrenOf = (diagram: Pick<SpicaDiagram, "edges">, id: string): string[] =>
  diagram.edges.filter((edge) => edge.from === id).map((edge) => edge.to);

function treeOrder(diagram: Pick<SpicaDiagram, "nodes" | "edges">): string[] {
  const root = diagram.nodes.find((node) => diagram.edges.every((edge) => edge.to !== node.id));
  const order: string[] = [];
  const visit = (id: string) => {
    if (order.includes(id)) return;
    order.push(id);
    childrenOf(diagram, id).forEach(visit);
  };
  if (root) visit(root.id);
  return order;
}

/** The caps and rules of spica_blocks.py, applied again: what does not hold is not drawn. */
export function parseSpicaDiagram(data: Record<string, unknown>): SpicaDiagram | null {
  const kind = DIAGRAM_KINDS.find((name) => name === data.kind);
  const title = str(data.title).trim();
  const nodes = records(data.nodes).map((node) => ({
    id: str(node.id).trim(),
    label: str(node.label).trim(),
    note: str(node.note).trim(),
  }));
  const edges = records(data.edges).map((edge) => ({
    from: str(edge.from).trim(),
    to: str(edge.to).trim(),
    label: str(edge.label).trim(),
  }));
  const columns = strings(data.column_labels);
  if (!kind || !title || nodes.length < 2 || nodes.length > MAX_NODES) return null;
  if (!edges.length || edges.length > MAX_EDGES) return null;
  const ids = nodes.map((node) => node.id);
  const known = new Set(ids);
  if (known.size !== ids.length) return null;
  if (nodes.some((node) => !/^[A-Za-z0-9_-]{1,40}$/.test(node.id) || !node.label)) return null;
  const pairs = edges.map((edge) => `${edge.from} ${edge.to}`);
  if (new Set(pairs).size !== pairs.length) return null;
  if (edges.some((e) => e.from === e.to || !known.has(e.from) || !known.has(e.to))) return null;
  const linked = new Set(edges.flatMap((edge) => [edge.from, edge.to]));
  if (linked.size !== known.size) return null;
  if (columns.length && (kind !== "comparison" || columns.length !== 2)) return null;
  const diagram = { nodes, edges };
  const degree = (id: string, end: "from" | "to") => edges.filter((e) => e[end] === id).length;
  if (kind === "flow" && flowOrder(diagram).length !== ids.length) return null;
  if (kind === "cycle") {
    if (ids.length < 3 || ids.length > MAX_CYCLE_NODES || edges.length !== ids.length) return null;
    if (ids.some((id) => degree(id, "from") !== 1 || degree(id, "to") !== 1)) return null;
    if (ringOrder(diagram).length !== ids.length) return null;
  }
  if (kind === "hierarchy") {
    const roots = ids.filter((id) => degree(id, "to") === 0);
    if (roots.length !== 1 || ids.some((id) => degree(id, "to") > 1)) return null;
    if (treeOrder(diagram).length !== ids.length) return null;
  }
  if (kind === "comparison" && ids.some((id) => degree(id, "from") + degree(id, "to") !== 1))
    return null;
  return { title, kind, nodes, edges, columns, caption: str(data.caption).trim() };
}

interface DiagramBox {
  node: SpicaDiagramNode;
  x: number;
  y: number;
  w: number;
  h: number;
  label: string[];
  note: string[];
}

interface DiagramRoute {
  d: string;
  head: string;
  label: string[];
  labelX: number;
  labelY: number;
}

export interface SpicaDiagramLayout {
  width: number;
  height: number;
  boxes: DiagramBox[];
  routes: DiagramRoute[];
  columns: { text: string; x: number; y: number }[];
}

const NODE_FONT = 13;
const NOTE_FONT = 11;
const EDGE_FONT = 11;
const NODE_LINE = 17;
const NOTE_LINE = 14;
const NODE_PAD = 10;
const SVG_PAD = 12;
const ARROW = 7;
const FIT_WIDTH = 880; // wider than this and the text gets too small in a page column

function measure(node: SpicaDiagramNode, width: number): Omit<DiagramBox, "x" | "y"> {
  const inner = width - NODE_PAD * 2;
  const label = wrapText(node.label, inner, NODE_FONT * 1.12); // semibold is wider than the estimate
  const note = node.note ? wrapText(node.note, inner, NOTE_FONT) : [];
  return {
    node,
    w: width,
    h: NODE_PAD * 2 + label.length * NODE_LINE + note.length * NOTE_LINE + (note.length ? 2 : 0),
    label,
    note,
  };
}

function arrowHead(x: number, y: number, dx: number, dy: number): string {
  const length = Math.hypot(dx, dy) || 1;
  const [ux, uy] = [dx / length, dy / length];
  const [bx, by] = [x - ux * ARROW, y - uy * ARROW];
  const [px, py] = [-uy * ARROW * 0.6, ux * ARROW * 0.6];
  return `${r1(x)},${r1(y)} ${r1(bx + px)},${r1(by + py)} ${r1(bx - px)},${r1(by - py)}`;
}

/**
 * Layered layout: nodes sit in ranks, an edge across several ranks passes through placeholders so it never runs
 * through a node, and each rank is pulled towards its neighbours a few times. Always the same result for the same data.
 */
function layered(
  diagram: SpicaDiagram,
  rankOf: Map<string, number>,
  horizontal: boolean,
  nodeWidth: number,
): SpicaDiagramLayout {
  const measured = new Map(diagram.nodes.map((node) => [node.id, measure(node, nodeWidth)]));
  const rankCount = maxOf([...rankOf.values()]) + 1;
  const ranks: string[][] = Array.from({ length: rankCount }, () => []);
  diagram.nodes.forEach((node) => ranks[rankOf.get(node.id) ?? 0]?.push(node.id));
  const chains = diagram.edges.map((edge, e) => {
    const chain = [edge.from];
    const start = rankOf.get(edge.from) ?? 0;
    const end = rankOf.get(edge.to) ?? 0;
    for (let rank = start + 1; rank < end; rank += 1) {
      const id = `~${e}.${rank}`;
      ranks[rank]?.push(id);
      chain.push(id);
    }
    chain.push(edge.to);
    return chain;
  });
  const neighbours = new Map<string, { before: string[]; after: string[] }>();
  const links = (id: string) => {
    let entry = neighbours.get(id);
    if (!entry) {
      entry = { before: [], after: [] };
      neighbours.set(id, entry);
    }
    return entry;
  };
  chains.forEach((chain) =>
    chain.slice(1).forEach((id, n) => {
      const previous = chain[n] ?? "";
      links(id).before.push(previous);
      links(previous).after.push(id);
    }),
  );
  const crossSize = (id: string) => {
    const box = measured.get(id);
    if (!box) return 10;
    return horizontal ? box.h : box.w;
  };
  const CROSS_GAP = horizontal ? 18 : 22;
  const cross = new Map<string, number>();
  const mean = (ids: string[]): number | null =>
    ids.length ? sum(ids.map((id) => cross.get(id) ?? 0)) / ids.length : null;
  const place = (rank: string[], wanted: (id: string) => number | null) => {
    const sorted = rank
      .map((id, n) => ({ id, n, at: wanted(id) ?? cross.get(id) ?? 0 }))
      .sort((a, b) => a.at - b.at || a.n - b.n);
    const positions: number[] = [];
    sorted.forEach((item, n) => {
      const previous = sorted[n - 1];
      const min =
        previous === undefined
          ? -Infinity
          : (positions[n - 1] ?? 0) +
            (crossSize(previous.id) + crossSize(item.id)) / 2 +
            CROSS_GAP;
      positions.push(Math.max(item.at, min));
    });
    // The pushes above only go one way; share the overshoot so the rank stays centred on what it wants.
    const shift = sorted.length ? sum(sorted.map((item, n) => (positions[n] ?? 0) - item.at)) / sorted.length : 0;
    sorted.forEach((item, n) => cross.set(item.id, (positions[n] ?? 0) - shift));
    rank.splice(0, rank.length, ...sorted.map((item) => item.id));
  };
  ranks.forEach((rank) => {
    let at = 0;
    rank.forEach((id) => {
      cross.set(id, at + crossSize(id) / 2);
      at += crossSize(id) + CROSS_GAP;
    });
    const middle = at / 2;
    rank.forEach((id) => cross.set(id, (cross.get(id) ?? 0) - middle));
  });
  for (let sweep = 0; sweep < 6; sweep += 1) {
    const down = sweep % 2 === 0;
    (down ? ranks : [...ranks].reverse()).forEach((rank) =>
      place(rank, (id) => mean(down ? (neighbours.get(id)?.before ?? []) : (neighbours.get(id)?.after ?? []))),
    );
  }
  const edgeLabels = diagram.edges.map((edge) => (edge.label ? wrapText(edge.label, 110, EDGE_FONT) : []));
  const labelWidth = maxOf(edgeLabels.flat().map((line) => textWidth(line, EDGE_FONT)));
  const labelLines = maxOf(edgeLabels.map((lines) => lines.length));
  const mainGap = horizontal ? Math.max(44, labelWidth + 26) : 34 + labelLines * 15;
  const mainSize = (rank: string[]) =>
    horizontal
      ? nodeWidth
      : maxOf(rank.map((id) => measured.get(id)?.h ?? 0));
  const mainAt: number[] = [];
  let run = 0;
  ranks.forEach((rank) => {
    mainAt.push(run);
    run += mainSize(rank) + mainGap;
  });
  const mainTotal = run - mainGap;
  const crossMin = Math.min(...[...cross.entries()].map(([id, at]) => at - crossSize(id) / 2));
  const crossMax = Math.max(...[...cross.entries()].map(([id, at]) => at + crossSize(id) / 2));
  const columnSpace = diagram.columns.length ? 26 : 0;
  const toBox = (id: string, rank: number) => {
    const main = (mainAt[rank] ?? 0) + mainSize(ranks[rank] ?? []) / 2;
    const across = (cross.get(id) ?? 0) - crossMin;
    return horizontal
      ? { cx: SVG_PAD + main, cy: SVG_PAD + columnSpace + across }
      : { cx: SVG_PAD + across, cy: SVG_PAD + main };
  };
  const center = new Map<string, { cx: number; cy: number }>();
  ranks.forEach((rank, n) => rank.forEach((id) => center.set(id, toBox(id, n))));
  const boxes: DiagramBox[] = diagram.nodes.map((node) => {
    const box = measured.get(node.id) ?? measure(node, nodeWidth);
    const at = center.get(node.id) ?? { cx: 0, cy: 0 };
    return { ...box, x: at.cx - box.w / 2, y: at.cy - box.h / 2 };
  });
  const routes: DiagramRoute[] = diagram.edges.map((_edge, e) => {
    const chain = chains[e] ?? [];
    const points = chain.map((id) => center.get(id) ?? { cx: 0, cy: 0 });
    const half = (id: string | undefined) => {
      const box = id === undefined ? undefined : measured.get(id);
      return box ? (horizontal ? box.w : box.h) / 2 : 0;
    };
    const path: string[] = [];
    let labelX = 0;
    let labelY = 0;
    let endX = 0;
    let endY = 0;
    points.slice(1).forEach((to, n) => {
      const from = points[n] ?? to;
      const startOffset = half(chain[n]);
      const stopOffset = half(chain[n + 1]) + (n === points.length - 2 ? ARROW : 0);
      const [x0, y0] = horizontal ? [from.cx + startOffset, from.cy] : [from.cx, from.cy + startOffset];
      const [x1, y1] = horizontal ? [to.cx - stopOffset, to.cy] : [to.cx, to.cy - stopOffset];
      const middle = horizontal ? (x0 + x1) / 2 : (y0 + y1) / 2;
      const controls = horizontal
        ? `C${r1(middle)} ${r1(y0)} ${r1(middle)} ${r1(y1)} ${r1(x1)} ${r1(y1)}`
        : `C${r1(x0)} ${r1(middle)} ${r1(x1)} ${r1(middle)} ${r1(x1)} ${r1(y1)}`;
      path.push(n === 0 ? `M${r1(x0)} ${r1(y0)}${controls}` : `L${r1(x0)} ${r1(y0)}${controls}`);
      if (n === 0) {
        labelX = (x0 + x1) / 2;
        labelY = (y0 + y1) / 2;
      }
      endX = x1;
      endY = y1;
    });
    const tip = horizontal ? [endX + ARROW, endY] : [endX, endY + ARROW];
    return {
      d: path.join(""),
      head: arrowHead(tip[0] ?? 0, tip[1] ?? 0, horizontal ? 1 : 0, horizontal ? 0 : 1),
      label: edgeLabels[e] ?? [],
      labelX,
      labelY,
    };
  });
  const across = crossMax - crossMin;
  return {
    width: SVG_PAD * 2 + (horizontal ? mainTotal : across),
    height: SVG_PAD * 2 + columnSpace + (horizontal ? across : mainTotal),
    boxes,
    routes,
    columns: diagram.columns.map((text, n) => ({
      text,
      x: SVG_PAD + (mainAt[n] ?? 0) + nodeWidth / 2,
      y: SVG_PAD + 12,
    })),
  };
}

/** A ring of nodes with arcs between them; the arcs stop at the edge of each box. */
function ringLayout(diagram: SpicaDiagram): SpicaDiagramLayout {
  const order = ringOrder(diagram);
  const count = order.length;
  const nodeWidth = 150;
  const measured = order.map((id) => {
    const node = diagram.nodes.find((n) => n.id === id) ?? { id, label: id, note: "" };
    return measure(node, nodeWidth);
  });
  const tallest = maxOf(measured.map((box) => box.h));
  const radius = Math.max(130, (nodeWidth + 44) / (2 * Math.sin(Math.PI / count)));
  const cx = SVG_PAD + nodeWidth / 2 + radius;
  const cy = SVG_PAD + tallest / 2 + radius;
  const angleOf = (n: number) => -Math.PI / 2 + (n / count) * 2 * Math.PI;
  const boxes: DiagramBox[] = measured.map((box, n) => ({
    ...box,
    x: cx + radius * Math.cos(angleOf(n)) - box.w / 2,
    y: cy + radius * Math.sin(angleOf(n)) - box.h / 2,
  }));
  const inside = (box: DiagramBox | undefined, x: number, y: number, margin: number) =>
    !!box &&
    x > box.x - margin &&
    x < box.x + box.w + margin &&
    y > box.y - margin &&
    y < box.y + box.h + margin;
  const routes: DiagramRoute[] = order.map((id, n) => {
    const edge = diagram.edges.find((e) => e.from === id);
    const start = angleOf(n);
    const span = (2 * Math.PI) / count;
    const at = (t: number) => {
      const angle = start + span * t;
      return { x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle), angle };
    };
    let from = 0;
    let to = 1;
    for (let t = 0; t <= 1; t += 1 / 96) {
      const p = at(t);
      if (inside(boxes[n], p.x, p.y, 4)) from = t;
      if (inside(boxes[(n + 1) % count], p.x, p.y, 4)) {
        to = t;
        break;
      }
    }
    const a = at(from);
    const b = at(to);
    const bodyEnd = at(to - ARROW / (radius * span));
    const middle = at((from + to) / 2);
    return {
      d: `M${r1(a.x)} ${r1(a.y)}A${r1(radius)} ${r1(radius)} 0 0 1 ${r1(bodyEnd.x)} ${r1(bodyEnd.y)}`,
      head: arrowHead(b.x, b.y, -Math.sin(b.angle), Math.cos(b.angle)),
      label: edge?.label ? wrapText(edge.label, 100, EDGE_FONT) : [],
      labelX: middle.x,
      labelY: middle.y,
    };
  });
  return {
    width: SVG_PAD * 2 + nodeWidth + radius * 2,
    height: SVG_PAD * 2 + tallest + radius * 2,
    boxes,
    routes,
    columns: [],
  };
}

/** Pure and deterministic: the same diagram always gives the same picture, on the server and in the browser. */
export function spicaDiagramLayout(diagram: SpicaDiagram): SpicaDiagramLayout {
  if (diagram.kind === "cycle") return ringLayout(diagram);
  const rankOf = new Map<string, number>();
  if (diagram.kind === "comparison") {
    diagram.edges.forEach((edge) => {
      rankOf.set(edge.from, 0);
      rankOf.set(edge.to, 1);
    });
    // Each pair on its own row: the left and right nodes in the order of the edges.
    const pairs = diagram.edges.flatMap((edge) =>
      [edge.from, edge.to].flatMap((id) => diagram.nodes.filter((node) => node.id === id)),
    );
    return layered({ ...diagram, nodes: pairs }, rankOf, true, 230);
  }
  const order = diagram.kind === "hierarchy" ? treeOrder(diagram) : flowOrder(diagram);
  order.forEach((id) => {
    const parents = diagram.edges.filter((edge) => edge.to === id).map((edge) => edge.from);
    rankOf.set(id, parents.length ? Math.max(...parents.map((p) => (rankOf.get(p) ?? 0) + 1)) : 0);
  });
  const across = layered(diagram, rankOf, true, 150);
  const down = layered(diagram, rankOf, false, 168);
  const compact = layered(diagram, rankOf, false, 128);
  const options =
    diagram.kind === "hierarchy" ? [down, compact, across] : [across, down, compact];
  return (
    options.find((layout) => layout.width <= FIT_WIDTH) ??
    options.reduce((best, layout) => (layout.width < best.width ? layout : best))
  );
}

function DiagramSvg({ diagram }: { diagram: SpicaDiagram }) {
  const layout = spicaDiagramLayout(diagram);
  const byId = new Map(diagram.nodes.map((node) => [node.id, node.label]));
  const description = diagram.edges
    .map((edge) => `${byId.get(edge.from) ?? ""} → ${byId.get(edge.to) ?? ""}`)
    .join("; ");
  return (
    <svg
      className="sb-diagram__svg"
      viewBox={`0 0 ${r1(layout.width)} ${r1(layout.height)}`}
      width={r1(layout.width)}
      height={r1(layout.height)}
      role="img"
    >
      <title>{diagram.title}</title>
      <desc>{description}</desc>
      {layout.columns.map((column, n) => (
        <text
          key={n}
          className="sb-diagram__column"
          x={r1(column.x)}
          y={r1(column.y)}
          fontSize={NODE_FONT}
          textAnchor="middle"
        >
          {column.text}
        </text>
      ))}
      {layout.routes.map((route, n) => (
        <g key={n}>
          <path className="sb-diagram__edge" d={route.d} />
          <polygon className="sb-diagram__arrow" points={route.head} />
        </g>
      ))}
      {layout.boxes.map((box) => (
        <g key={box.node.id}>
          <rect
            className="sb-diagram__node"
            x={r1(box.x)}
            y={r1(box.y)}
            width={r1(box.w)}
            height={r1(box.h)}
            rx={10}
          />
          <SvgLines
            className="sb-diagram__label"
            lines={box.label}
            x={box.x + box.w / 2}
            y={box.y + NODE_PAD + NODE_FONT}
            size={NODE_FONT}
            lineHeight={NODE_LINE}
          />
          {box.note.length ? (
            <SvgLines
              className="sb-diagram__sublabel"
              lines={box.note}
              x={box.x + box.w / 2}
              y={box.y + NODE_PAD + NODE_FONT + box.label.length * NODE_LINE + 1}
              size={NOTE_FONT}
              lineHeight={NOTE_LINE}
            />
          ) : null}
        </g>
      ))}
      {layout.routes.map((route, n) =>
        route.label.length ? (
          <SvgLines
            key={n}
            className="sb-diagram__edge-label"
            lines={route.label}
            x={route.labelX}
            y={route.labelY - ((route.label.length - 1) * 14) / 2 + 4}
            size={EDGE_FONT}
            lineHeight={14}
          />
        ) : null,
      )}
    </svg>
  );
}

/** The steps as text: what a screen reader reads, what search indexes, and what a phone shows instead of the SVG. */
function DiagramSteps({ diagram }: { diagram: SpicaDiagram }) {
  const nodes = new Map(diagram.nodes.map((node) => [node.id, node]));
  const className = "sb-diagram__steps sb-diagram__steps--alt";
  const head = (node: SpicaDiagramNode | undefined) =>
    node ? (
      <>
        <strong>{node.label}</strong>
        {node.note ? <span className="sb-diagram__note"> {node.note}</span> : null}
      </>
    ) : null;
  if (diagram.kind === "comparison") {
    const [before, after] = diagram.columns;
    return (
      <ol className={className}>
        {diagram.edges.map((edge, n) => (
          <li key={n}>
            {before ? `${before}: ` : null}
            {head(nodes.get(edge.from))}
            {" → "}
            {after ? `${after}: ` : null}
            {head(nodes.get(edge.to))}
            {edge.label ? ` (${edge.label})` : null}
          </li>
        ))}
      </ol>
    );
  }
  if (diagram.kind === "hierarchy") {
    const branch = (id: string): ReactNode => {
      const children = childrenOf(diagram, id);
      return (
        <li key={id}>
          {head(nodes.get(id))}
          {children.length ? <ol>{children.map(branch)}</ol> : null}
        </li>
      );
    };
    const root = treeOrder(diagram)[0];
    return <ol className={className}>{root === undefined ? null : branch(root)}</ol>;
  }
  const order = diagram.kind === "cycle" ? ringOrder(diagram) : flowOrder(diagram);
  return (
    <ol className={className}>
      {order.map((id, n) => {
        const targets = diagram.edges.filter((edge) => edge.from === id);
        const only = targets[0];
        const obvious =
          targets.length === 1 && only?.to === order[n + 1] && !only?.label;
        return (
          <li key={id}>
            {head(nodes.get(id))}
            {obvious || !targets.length ? null : (
              <span className="sb-diagram__next">
                {" → "}
                {targets
                  .map(
                    (edge) =>
                      (nodes.get(edge.to)?.label ?? "") + (edge.label ? ` (${edge.label})` : ""),
                  )
                  .join(", ")}
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function DiagramBlock({ block }: SpicaBlockProps) {
  const diagram = parseSpicaDiagram(block.data);
  if (!diagram) return null;
  return (
    <figure className={`sb-block sb-diagram sb-diagram--${diagram.kind}`}>
      <figcaption className="sb-diagram__head">
        <span className="sb-block__title">{diagram.title}</span>
      </figcaption>
      <DiagramSvg diagram={diagram} />
      <DiagramSteps diagram={diagram} />
      {diagram.caption ? <p className="sb-diagram__caption">{diagram.caption}</p> : null}
    </figure>
  );
}

// ------------------------------------------------------------------ embed and map (revision 1.3)

export type SpicaEmbedProvider =
  | "youtube"
  | "vimeo"
  | "spotify"
  | "soundcloud"
  | "apple_music"
  | "mixcloud";
export type SpicaEmbedAspect = "16:9" | "4:3" | "1:1" | "audio";

/** What a registered provider's public URL becomes: the address of its player, never stored, always rebuilt. */
export interface SpicaEmbed {
  provider: SpicaEmbedProvider;
  embed_src: string;
  aspect: SpicaEmbedAspect;
  /** Seconds, only for YouTube and Vimeo. */
  start?: number;
}

export const SPICA_EMBED_PROVIDERS: Record<SpicaEmbedProvider, string> = {
  youtube: "YouTube",
  vimeo: "Vimeo",
  spotify: "Spotify",
  soundcloud: "SoundCloud",
  apple_music: "Apple Music",
  mixcloud: "Mixcloud",
};

const EMBED_ASPECTS = ["16:9", "4:3", "1:1", "audio"];
const EMBED_SANDBOX = "allow-scripts allow-same-origin allow-presentation allow-popups";
const EMBED_ALLOW = "encrypted-media; fullscreen; picture-in-picture";
const MAP_SANDBOX = "allow-scripts allow-same-origin allow-popups";
const REFERRER_POLICY = "strict-origin-when-cross-origin";
const MAP_NAMES = { osm: "OpenStreetMap", google: "Google Maps" };
const COVER_STYLE =
  "html{height:100%}body{align-items:center;background:#16181d;display:flex;height:100%;justify-content:center;margin:0}a{align-items:center;color:#fff;display:flex;flex-direction:column;font:600 16px/1.35 system-ui,sans-serif;gap:12px;justify-content:center;min-height:100%;padding:16px;box-sizing:border-box;text-align:center;text-decoration:none;width:100%}a:focus-visible{outline:3px solid #fff;outline-offset:-6px}svg{fill:currentColor;height:44px;width:44px}";
const COVER_ICONS = {
  embed: "M8 5v14l11-7z",
  map: "M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7zm0 9.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5z",
};
const MAX_MARKERS = 10;
const DEFAULT_ZOOM = 15;
const MAX_START = 359999;
// Anything but printable ASCII, and the characters that break out of an attribute or a path, never reaches a parser.
const BAD_URL = /[^\x21-\x7e]|[\\<>"'`]/;
const URL_REST = /^([A-Za-z0-9.-]{1,253})((?:\/[^?#]*)?)(?:\?([^#]*))?(?:#(.*))?$/;
// A path segment: unreserved characters and percent escapes, but never an escaped dot, slash or backslash.
const SLUG = /^(?:[A-Za-z0-9_~-]|%(?![2][eEfF]|5[cC])[0-9A-Fa-f]{2}){1,120}$/;
const NAME = /^[A-Za-z0-9_-]{1,80}$/;
const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const VIMEO_ID = /^[0-9]{1,12}$/;
const VIMEO_HASH = /^[0-9a-f]{8,16}$/;
const SPOTIFY_ID = /^[A-Za-z0-9]{22}$/;
const SPOTIFY_LOCALE = /^intl-[a-z]{2}(?:-[A-Za-z]{2,4})?$/;
const APPLE_STORE = /^[a-z]{2}$/;
const APPLE_ID = /^(?:[0-9]{1,15}|pl\.[A-Za-z0-9]{1,64})$/;
const DIGITS = /^[0-9]{1,15}$/;
const T_PLAIN = /^[0-9]{1,6}s?$/;
const T_HMS = /^(?:([0-9]{1,2})h)?(?:([0-9]{1,2})m)?(?:([0-9]{1,2})s)?$/;
const T_FRAGMENT = /^t=([0-9hms]{1,12})$/;
const SPOTIFY_KINDS = ["track", "album", "playlist", "episode", "show", "artist"];
const APPLE_KINDS = ["album", "playlist", "song"];
const YOUTUBE_HOSTS = ["youtube.com", "www.youtube.com", "m.youtube.com"];
const VIMEO_HOSTS = ["vimeo.com", "www.vimeo.com"];
const SOUNDCLOUD_HOSTS = ["soundcloud.com", "www.soundcloud.com", "m.soundcloud.com"];
const SOUNDCLOUD_RESERVED = (
  "discover stream you search upload pages settings charts messages notifications feed terms-of-use jobs people " +
  "mobile tags creator-pro pro go imprint"
).split(" ");
const SOUNDCLOUD_PROFILE_PAGES = (
  "tracks albums sets reposts likes following followers popular-tracks comments spotlight"
).split(" ");
const MIXCLOUD_HOSTS = ["mixcloud.com", "www.mixcloud.com"];
const MIXCLOUD_RESERVED = (
  "widget discover upload select pro about categories tag dashboard settings oembed developers player"
).split(" ");

interface UrlParts {
  host: string;
  segments: string[];
  query: Map<string, string>;
  fragment: string;
}
type Built = [src: string, aspect: SpicaEmbedAspect, start: number | null] | null;

/** https only, no user info, no port, no empty or dot segments, printable ASCII: the same reading as spica_blocks.py. */
function splitUrl(url: unknown): UrlParts | null {
  if (typeof url !== "string" || url.length > 2048 || BAD_URL.test(url)) return null;
  if (url.slice(0, 8).toLowerCase() !== "https://") return null;
  const found = URL_REST.exec(url.slice(8));
  if (!found) return null;
  const path = found[2] ?? "";
  const segments = path === "" || path === "/" ? [] : path.slice(1).split("/");
  if (segments.length && segments[segments.length - 1] === "") segments.pop();
  if (segments.some((part) => part === "" || part === "." || part === "..")) return null;
  const query = new Map<string, string>();
  for (const part of (found[3] ?? "").split("&")) {
    const at = part.indexOf("=");
    const key = at < 0 ? part : part.slice(0, at);
    if (!query.has(key)) query.set(key, at < 0 ? "" : part.slice(at + 1));
  }
  return { host: (found[1] ?? "").toLowerCase(), segments, query, fragment: found[4] ?? "" };
}

/** A start time as YouTube and Vimeo write it (`90`, `90s`, `1m30s`); null when it is not one. */
function startSeconds(value: string | undefined): number | null {
  if (!value) return null;
  let seconds: number;
  if (T_PLAIN.test(value)) {
    seconds = parseInt(value.replace(/s$/, ""), 10);
  } else {
    const found = T_HMS.exec(value);
    if (!found) return null;
    seconds =
      parseInt(found[1] || "0", 10) * 3600 +
      parseInt(found[2] || "0", 10) * 60 +
      parseInt(found[3] || "0", 10);
  }
  return seconds >= 1 && seconds <= MAX_START ? seconds : null;
}

const encode = (value: string): string => {
  try {
    return encodeURIComponent(value).replace(
      /[!'()*]/g,
      (char) => "%" + char.charCodeAt(0).toString(16).toUpperCase(),
    );
  } catch {
    return ""; // a lone surrogate cannot be encoded
  }
};

const EMBED_PARSERS: Record<SpicaEmbedProvider, (parts: UrlParts) => Built> = {
  youtube: ({ host, segments, query }) => {
    let video: string;
    if (YOUTUBE_HOSTS.includes(host)) {
      if (segments.length === 1 && segments[0] === "watch") video = query.get("v") ?? "";
      else if (segments.length === 2 && segments[0] === "shorts") video = segments[1] ?? "";
      else return null;
    } else if (host === "youtu.be" && segments.length === 1) {
      video = segments[0] ?? "";
    } else {
      return null;
    }
    if (!YOUTUBE_ID.test(video)) return null;
    const start = startSeconds(query.get("t") || query.get("start") || "");
    return [`https://www.youtube-nocookie.com/embed/${video}`, "16:9", start];
  },
  vimeo: ({ host, segments, query, fragment }) => {
    let video: string;
    let code = "";
    if (VIMEO_HOSTS.includes(host) && (segments.length === 1 || segments.length === 2)) {
      video = segments[0] ?? "";
      code = segments.length === 2 ? (segments[1] ?? "") : (query.get("h") ?? "");
    } else if (host === "player.vimeo.com" && segments.length === 2 && segments[0] === "video") {
      video = segments[1] ?? "";
      code = query.get("h") ?? "";
    } else {
      return null;
    }
    if (!VIMEO_ID.test(video) || (code && !VIMEO_HASH.test(code))) return null;
    const found = T_FRAGMENT.exec(fragment);
    const start = found ? startSeconds(found[1]) : null;
    return [`https://player.vimeo.com/video/${video}${code ? `?h=${code}` : ""}`, "16:9", start];
  },
  spotify: ({ host, segments }) => {
    if (host !== "open.spotify.com") return null;
    let rest = segments;
    if (rest.length && SPOTIFY_LOCALE.test(rest[0] ?? "")) rest = rest.slice(1);
    if (rest.length && rest[0] === "embed") rest = rest.slice(1);
    const [kind = "", id = ""] = rest;
    if (rest.length !== 2 || !SPOTIFY_KINDS.includes(kind) || !SPOTIFY_ID.test(id)) return null;
    return [`https://open.spotify.com/embed/${kind}/${id}`, "audio", null];
  },
  soundcloud: ({ host, segments }) => {
    if (!SOUNDCLOUD_HOSTS.includes(host) || (segments.length !== 2 && segments.length !== 3)) {
      return null;
    }
    if (!segments.every((part) => NAME.test(part)) || SOUNDCLOUD_RESERVED.includes(segments[0] ?? "")) {
      return null;
    }
    if (segments.length === 3 && segments[1] !== "sets") return null;
    if (segments.length === 2 && SOUNDCLOUD_PROFILE_PAGES.includes(segments[1] ?? "")) return null;
    const canonical = "https://soundcloud.com/" + segments.join("/");
    return ["https://w.soundcloud.com/player/?url=" + encode(canonical), "audio", null];
  },
  apple_music: ({ host, segments, query }) => {
    if (
      !["music.apple.com", "embed.music.apple.com"].includes(host) ||
      (segments.length !== 3 && segments.length !== 4)
    ) {
      return null;
    }
    const store = segments[0] ?? "";
    const kind = segments[1] ?? "";
    const last = segments[segments.length - 1] ?? "";
    if (!APPLE_STORE.test(store) || !APPLE_KINDS.includes(kind) || !APPLE_ID.test(last)) return null;
    if (segments.length === 4 && !SLUG.test(segments[2] ?? "")) return null;
    const track = query.get("i") ?? "";
    if (track && !DIGITS.test(track)) return null;
    return [
      "https://embed.music.apple.com/" + segments.join("/") + (track ? `?i=${track}` : ""),
      "audio",
      null,
    ];
  },
  mixcloud: ({ host, segments }) => {
    if (!MIXCLOUD_HOSTS.includes(host) || segments.length !== 2) return null;
    if (!segments.every((part) => SLUG.test(part)) || MIXCLOUD_RESERVED.includes(segments[0] ?? "")) {
      return null;
    }
    return ["https://www.mixcloud.com/widget/iframe/?feed=" + encode("/" + segments.join("/") + "/"), "audio", null];
  },
};

/**
 * The player of a resource's public page, or null for anything not on the allowlist. Only https, only the registered
 * hosts and page shapes; ids are matched strictly and the address is rebuilt from them, so a link can never carry
 * another host, a redirect, a scheme or a script into the player address. Same answers as `parse_embed_url`.
 */
export function parseSpicaEmbed(url: unknown, start?: unknown): SpicaEmbed | null {
  const parts = splitUrl(url);
  if (!parts) return null;
  for (const provider of Object.keys(EMBED_PARSERS) as SpicaEmbedProvider[]) {
    const built = EMBED_PARSERS[provider](parts);
    if (!built) continue;
    let [src, aspect, found] = built;
    if (typeof start === "number" && Number.isInteger(start) && start >= 1 && start <= MAX_START) {
      found = start;
    }
    if (found && provider === "youtube") src += `?start=${found}`;
    else if (found && provider === "vimeo") src += `#t=${found}s`;
    const result: SpicaEmbed = { provider, embed_src: src, aspect };
    if (found && (provider === "youtube" || provider === "vimeo")) result.start = found;
    return result;
  }
  return null;
}

/** A coordinate in an address: at most six decimals, no trailing zeros, never `-0`. */
function coord(value: number): string {
  let text = value.toFixed(6);
  if (text.includes(".")) text = text.replace(/0+$/, "").replace(/\.$/, "");
  return text === "-0" || text === "" ? "0" : text;
}

type Point = [lat: number, lng: number];
const isPoint = (lat: unknown, lng: unknown): lat is number =>
  typeof lat === "number" &&
  typeof lng === "number" &&
  lat >= -90 &&
  lat <= 90 &&
  lng >= -180 &&
  lng <= 180;
const mapZoom = (data: Record<string, unknown>): number => {
  const zoom = data.zoom;
  return typeof zoom === "number" && Number.isInteger(zoom) && zoom >= 1 && zoom <= 19
    ? zoom
    : DEFAULT_ZOOM;
};
function mapPoints(data: Record<string, unknown>): Point[] {
  const points: Point[] = [];
  if (isPoint(data.lat, data.lng)) points.push([data.lat as number, data.lng as number]);
  for (const marker of records(data.markers)) {
    if (isPoint(marker.lat, marker.lng)) points.push([marker.lat as number, marker.lng as number]);
  }
  return points.slice(0, MAX_MARKERS + 1);
}

/** The Mercator box of a 640 x 400 px view at `zoom` around every point (west, south, east, north). */
function bbox(points: Point[], zoom: number): [number, number, number, number] {
  const scale = 2 ** zoom;
  const halfLng = 450 / scale;
  const radians = Math.PI / 180;
  const west = Math.min(...points.map(([, lng]) => lng - halfLng));
  const east = Math.max(...points.map(([, lng]) => lng + halfLng));
  const lats = points.map(([lat]) => Math.max(-85, Math.min(85, lat))); // Web Mercator ends at 85 degrees
  const south = Math.min(...lats.map((lat) => lat - (281.25 / scale) * Math.cos(lat * radians)));
  const north = Math.max(...lats.map((lat) => lat + (281.25 / scale) * Math.cos(lat * radians)));
  return [Math.max(west, -180), Math.max(south, -85), Math.min(east, 180), Math.min(north, 85)];
}

/** The address of the map iframe (`provider: osm` or `google`) built from the numbers alone; null for a bad point. */
export function spicaMapEmbedSrc(data: Record<string, unknown>): string | null {
  if (!isPoint(data.lat, data.lng)) return null;
  const points = mapPoints(data);
  const lat = coord(data.lat as number);
  const lng = coord(data.lng as number);
  if (data.provider === "google") {
    return `https://www.google.com/maps?q=${lat},${lng}&z=${mapZoom(data)}&output=embed`;
  }
  const [west, south, east, north] = bbox(points, mapZoom(data));
  return (
    "https://www.openstreetmap.org/export/embed.html?bbox=" +
    `${coord(west)},${coord(south)},${coord(east)},${coord(north)}&marker=${lat},${lng}`
  );
}

/** Plain links that open the place in a map app; null for a bad point. */
export function spicaMapLinks(
  data: Record<string, unknown>,
): { osm: string; google: string; apple: string } | null {
  if (!isPoint(data.lat, data.lng)) return null;
  const lat = coord(data.lat as number);
  const lng = coord(data.lng as number);
  return {
    osm: `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=${mapZoom(data)}/${lat}/${lng}`,
    google: `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`,
    apple: `https://maps.apple.com/?ll=${lat},${lng}&q=${encode(str(data.label))}`,
  };
}

/**
 * What the frame holds until the visitor presses it: our own small page with one link to the player. Nothing is asked
 * from the provider before that, and it works without JavaScript.
 */
function coverPage(src: string, title: string, kind: "embed" | "map"): string {
  const safe = (value: string) =>
    value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
  return `<!doctype html><meta charset="utf-8"><title>${safe(title)}</title><style>${COVER_STYLE}</style><a href="${safe(src)}" referrerpolicy="${REFERRER_POLICY}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${COVER_ICONS[kind]}"/></svg>${safe(title)}</a>`;
}

function EmbedBlock({ block, labels }: SpicaBlockProps) {
  const data = block.data;
  const parsed = parseSpicaEmbed(data.url, data.start);
  const title = str(data.title);
  if (!parsed || !title || parsed.provider !== data.provider) return null; // never an address off the allowlist
  const aspect = EMBED_ASPECTS.includes(str(data.aspect)) ? str(data.aspect) : parsed.aspect;
  const name = SPICA_EMBED_PROVIDERS[parsed.provider];
  const open = (labels.embedOpen ?? DEFAULT_LABELS.embedOpen).replace("{provider}", name);
  const note = (labels.embedNote ?? DEFAULT_LABELS.embedNote).replace("{provider}", name);
  return (
    <figure
      className={`sb-block sb-embed sb-embed--${parsed.provider} sb-embed--${aspect.replace(":", "-")}`}
    >
      <div className="sb-embed__frame">
        <iframe
          srcDoc={coverPage(parsed.embed_src, title, "embed")}
          title={title}
          loading="lazy"
          sandbox={EMBED_SANDBOX}
          referrerPolicy={REFERRER_POLICY}
          allow={EMBED_ALLOW}
        />
      </div>
      <p className="sb-embed__note">{note}</p>
      <p className="sb-embed__link">
        <a href={str(data.url)} rel="nofollow noopener" target="_blank">
          {open}
        </a>
      </p>
      {str(data.caption) ? <figcaption>{str(data.caption)}</figcaption> : null}
    </figure>
  );
}

function MapBlock({ block, labels }: SpicaBlockProps) {
  const data = block.data;
  const links = spicaMapLinks(data);
  if (!links) return null;
  const provider = data.provider === "google" ? "google" : "osm";
  const src = spicaMapEmbedSrc({ ...data, provider });
  const markers = records(data.markers)
    .slice(0, MAX_MARKERS)
    .filter((marker) => isPoint(marker.lat, marker.lng));
  const label = str(data.label);
  const note = (labels.embedNote ?? DEFAULT_LABELS.embedNote).replace("{provider}", MAP_NAMES[provider]);
  return (
    <figure className={`sb-block sb-map sb-map--${provider}`}>
      {src ? (
        <div className="sb-map__frame">
          <iframe
            srcDoc={coverPage(src, label, "map")}
            title={label}
            loading="lazy"
            sandbox={MAP_SANDBOX}
            referrerPolicy={REFERRER_POLICY}
          />
        </div>
      ) : null}
      {src ? <p className="sb-map__note">{note}</p> : null}
      <p className="sb-map__place">
        <strong>{label}</strong>
        {str(data.address) ? (
          <>
            {" "}
            <span className="sb-map__address">{str(data.address)}</span>
          </>
        ) : null}
      </p>
      {markers.length ? (
        <ul className="sb-map__markers">
          {markers.map((marker, n) => (
            <li key={n}>
              <a href={spicaMapLinks({ ...marker, zoom: mapZoom(data) })?.osm} rel="nofollow noopener" target="_blank">
                {str(marker.label)}
              </a>
            </li>
          ))}
        </ul>
      ) : null}
      <ul className="sb-map__links">
        <li>
          <a href={links.osm} rel="nofollow noopener" target="_blank">
            {labels.mapOsm ?? DEFAULT_LABELS.mapOsm}
          </a>
        </li>
        <li>
          <a href={links.google} rel="nofollow noopener" target="_blank">
            {labels.mapGoogle ?? DEFAULT_LABELS.mapGoogle}
          </a>
        </li>
        <li>
          <a href={links.apple} rel="nofollow noopener" target="_blank">
            {labels.mapApple ?? DEFAULT_LABELS.mapApple}
          </a>
        </li>
      </ul>
      {str(data.caption) ? <figcaption>{str(data.caption)}</figcaption> : null}
    </figure>
  );
}

const DEFAULTS: Record<string, ComponentType<SpicaBlockProps>> = {
  rich_text: ({ block }) =>
    str(block.data.html) ? (
      // Sanitized by the site's backend (spica_blocks.sanitize_html) before it is stored.
      <div
        className="sb-block sb-rich-text"
        dangerouslySetInnerHTML={{ __html: str(block.data.html) }}
      />
    ) : null,
  heading: ({ block, index }) => {
    const text = str(block.data.text);
    if (!text) return null;
    const level = block.data.level === 3 ? "h3" : block.data.level === 4 ? "h4" : "h2";
    const Tag = level;
    return (
      <Tag id={spicaHeadingId(block, index)} className="sb-heading">
        {text}
      </Tag>
    );
  },
  unordered_list: ({ block }) => {
    const items = strings(block.data.items);
    return items.length ? (
      <ul className="sb-block sb-list">
        {items.map((item, n) => (
          <li key={n}>{item}</li>
        ))}
      </ul>
    ) : null;
  },
  ordered_list: ({ block }) => {
    const items = strings(block.data.items);
    return items.length ? (
      <ol className="sb-block sb-list">
        {items.map((item, n) => (
          <li key={n}>{item}</li>
        ))}
      </ol>
    ) : null;
  },
  table: ({ block }) => {
    const header = strings(block.data.header);
    const rows = list(block.data.rows)
      .map(strings)
      .filter((row) => row.length);
    if (!rows.length) return null;
    return (
      <div className="sb-block sb-table-wrap">
        <table className="sb-table">
          {str(block.data.caption) ? <caption>{str(block.data.caption)}</caption> : null}
          {header.length ? (
            <thead>
              <tr>
                {header.map((cell, n) => (
                  <th key={n} scope="col">
                    {cell}
                  </th>
                ))}
              </tr>
            </thead>
          ) : null}
          <tbody>
            {rows.map((row, n) => (
              <tr key={n}>
                {row.map((cell, m) => (
                  <td key={m}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  },
  quote: ({ block }) =>
    str(block.data.text) ? (
      <figure className="sb-block sb-quote">
        <blockquote>
          <p>{str(block.data.text)}</p>
        </blockquote>
        {str(block.data.cite) ? <figcaption>{str(block.data.cite)}</figcaption> : null}
      </figure>
    ) : null,
  callout: ({ block }) => {
    const tone = ["info", "tip", "warning", "note"].includes(str(block.data.tone))
      ? str(block.data.tone)
      : "info";
    if (!str(block.data.body)) return null;
    return (
      <aside className={`sb-block sb-callout sb-callout--${tone}`}>
        {str(block.data.title) ? (
          <p className="sb-callout__title">
            <strong>{str(block.data.title)}</strong>
          </p>
        ) : null}
        <p>{str(block.data.body)}</p>
      </aside>
    );
  },
  faq: ({ block, labels }) => {
    const items = records(block.data.items).filter((i) => str(i.question) && str(i.answer));
    if (!items.length) return null;
    return (
      <section className="sb-block sb-faq">
        <Title text={str(block.data.title) || labels.faq} as="h2" />
        {items.map((item, n) => (
          <details key={n}>
            <summary>{str(item.question)}</summary>
            <p>{str(item.answer)}</p>
          </details>
        ))}
      </section>
    );
  },
  image: ({ block }) => {
    const mediaRef =
      typeof block.data.media_ref === "object" && block.data.media_ref !== null
        ? (block.data.media_ref as Record<string, unknown>)
        : null;
    if (mediaRef) {
      const variants = records(mediaRef.variants).filter((v) => safeUrl(v.url));
      const avif = variants
        .filter((v) => str(v.format) === "avif" && typeof v.w === "number")
        .map((v) => `${safeUrl(v.url)} ${v.w}w`)
        .join(", ");
      const webp = variants
        .filter((v) => str(v.format) === "webp" && typeof v.w === "number")
        .map((v) => `${safeUrl(v.url)} ${v.w}w`)
        .join(", ");
      const refSrc = safeUrl(mediaRef.url) || (variants[0] ? safeUrl(variants[0].url) : "");
      if (refSrc) {
        const fp =
          typeof mediaRef.focal_point === "object" && mediaRef.focal_point !== null
            ? (mediaRef.focal_point as Record<string, unknown>)
            : null;
        const objectPosition =
          fp && typeof fp.x === "number" && typeof fp.y === "number"
            ? `${(fp.x * 100).toFixed(1)}% ${(fp.y * 100).toFixed(1)}%`
            : undefined;
        const alt = str(mediaRef.alt) || str(block.data.alt);
        const attr =
          typeof mediaRef.attribution === "object" && mediaRef.attribution !== null
            ? (mediaRef.attribution as Record<string, unknown>)
            : null;
        const attrText = attr ? str(attr.text) : "";
        const attrUrl = attr ? safeUrl(attr.source_url) : "";
        const captionText = str(block.data.caption);
        return (
          <figure className="sb-block sb-image">
            <picture>
              {avif ? <source type="image/avif" srcSet={avif} /> : null}
              {webp ? <source type="image/webp" srcSet={webp} /> : null}
              {/* eslint-disable-next-line @next/next/no-img-element -- the kit stays framework-neutral */}
              <img
                src={refSrc}
                alt={alt}
                loading="lazy"
                style={objectPosition ? { objectPosition } : undefined}
              />
            </picture>
            {captionText || attrText ? (
              <figcaption>
                {captionText}
                {captionText && attrText ? " — " : null}
                {attrText ? (
                  attrUrl ? (
                    <a href={attrUrl} rel="nofollow noopener">
                      {attrText}
                    </a>
                  ) : (
                    attrText
                  )
                ) : null}
              </figcaption>
            ) : null}
          </figure>
        );
      }
    }
    const src = safeUrl(block.data.src);
    if (!src) return null; // a media id is resolved by the site's own image component
    const caption = [str(block.data.caption), str(block.data.credit)].filter(Boolean).join(" — ");
    return (
      <figure className="sb-block sb-image">
        {/* eslint-disable-next-line @next/next/no-img-element -- the kit stays framework-neutral */}
        <img src={src} alt={str(block.data.alt)} loading="lazy" />
        {caption ? <figcaption>{caption}</figcaption> : null}
      </figure>
    );
  },
  divider: () => <hr className="sb-divider" />,
  chart: ChartBlock,
  diagram: DiagramBlock,
  embed: EmbedBlock,
  map: MapBlock,
  code: ({ block }) => {
    const code = str(block.data.code);
    if (!code.trim()) return null;
    const language = /^[a-z0-9+#.-]{1,30}$/.test(str(block.data.language))
      ? str(block.data.language)
      : "text";
    const filename = str(block.data.filename);
    const caption = str(block.data.caption);
    return (
      <figure className="sb-block sb-code" data-language={language}>
        {filename || caption ? (
          <figcaption>
            {filename ? <code className="sb-code__filename">{filename}</code> : null}
            {filename && caption ? " " : null}
            {caption ? <span className="sb-code__caption">{caption}</span> : null}
          </figcaption>
        ) : null}
        {/* Text, not HTML: React escapes it. tabIndex lets keyboard users scroll long lines. */}
        <pre tabIndex={0}>
          <code className={`language-${language}`}>{code}</code>
        </pre>
      </figure>
    );
  },
  source_list: ({ block, labels }) => {
    const items = records(block.data.items).filter((i) => safeUrl(i.url));
    if (!items.length) return null;
    return (
      <section className="sb-block sb-sources">
        <Title text={str(block.data.title) || labels.sources} as="h2" />
        <ol>
          {items.map((item, n) => (
            <li key={n}>
              <a href={safeUrl(item.url)} rel="nofollow noopener" target="_blank">
                {str(item.title) || safeUrl(item.url)}
              </a>
              {str(item.publisher) ? (
                <span className="sb-muted"> — {str(item.publisher)}</span>
              ) : null}
            </li>
          ))}
        </ol>
      </section>
    );
  },
  place_card: Card,
  venue_card: Card,
  location_card: Card,
  step_by_step: ({ block }) => {
    const items = records(block.data.items).filter((i) => str(i.title));
    if (!items.length) return null;
    return (
      <section className="sb-block sb-steps">
        <Title text={str(block.data.title)} />
        <ol>
          {items.map((item, n) => (
            <li key={n}>
              <strong>{str(item.title)}</strong>
              {str(item.text) ? <p>{str(item.text)}</p> : null}
            </li>
          ))}
        </ol>
      </section>
    );
  },
  pros_cons: ({ block, labels }) => {
    const pros = strings(block.data.pros);
    const cons = strings(block.data.cons);
    if (!pros.length && !cons.length) return null;
    return (
      <section className="sb-block sb-pros-cons">
        <Title text={str(block.data.title)} />
        <div className="sb-pros">
          <h4>{labels.pros}</h4>
          <ul>
            {pros.map((item, n) => (
              <li key={n}>{item}</li>
            ))}
          </ul>
        </div>
        <div className="sb-cons">
          <h4>{labels.cons}</h4>
          <ul>
            {cons.map((item, n) => (
              <li key={n}>{item}</li>
            ))}
          </ul>
        </div>
      </section>
    );
  },
  fact_box: ({ block }) => <Pairs block={block} cls="fact-box" />,
  practical_information: ({ block }) => <Pairs block={block} cls="practical-information" />,
  article_summary: ({ block, labels }) => {
    const items = strings(block.data.items);
    return items.length ? (
      <aside className="sb-block sb-summary">
        <Title text={str(block.data.title) || labels.summary} />
        <ul>
          {items.map((item, n) => (
            <li key={n}>{item}</li>
          ))}
        </ul>
      </aside>
    ) : null;
  },
  timeline: ({ block }) => {
    const items = records(block.data.items).filter((i) => str(i.date) && str(i.title));
    if (!items.length) return null;
    return (
      <section className="sb-block sb-timeline">
        <Title text={str(block.data.title)} />
        <ol>
          {items.map((item, n) => (
            <li key={n}>
              <time>{str(item.date)}</time> <strong>{str(item.title)}</strong>
              {str(item.text) ? <p>{str(item.text)}</p> : null}
            </li>
          ))}
        </ol>
      </section>
    );
  },
  // ---------------- Revision 1.4 fleet & template-pack blocks ----------------
  gallery: ({ block }) => {
    const layout = ["grid", "masonry", "strip"].includes(str(block.data.layout)) ? str(block.data.layout) : "grid";
    const items = records(block.data.items).filter((i) => safeUrl(i.src));
    if (!items.length) return null;
    return (
      <section className={`sb-block sb-gallery sb-gallery--${layout}`}>
        <Title text={str(block.data.title)} />
        <div className="sb-gallery__grid">
          {items.map((i, n) => (
            <figure key={n} className="sb-gallery__item">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={safeUrl(i.src)} alt={str(i.alt)} loading="lazy" />
              {str(i.caption) ? <figcaption>{str(i.caption)}</figcaption> : null}
            </figure>
          ))}
        </div>
      </section>
    );
  },
  video: ({ block }) => {
    const src = safeUrl(block.data.src);
    if (!src) return null;
    const poster = safeUrl(block.data.poster);
    const cap = [str(block.data.caption), str(block.data.duration)].filter(Boolean).join(" — ");
    return (
      <figure className="sb-block sb-video">
        <Title text={str(block.data.title)} />
        <video controls preload="metadata" poster={poster || undefined} src={src} />
        {cap ? <figcaption>{cap}</figcaption> : null}
      </figure>
    );
  },
  audio: ({ block }) => {
    const src = safeUrl(block.data.src);
    if (!src) return null;
    const meta = [str(block.data.artist), str(block.data.duration)].filter(Boolean).join(" — ");
    return (
      <figure className="sb-block sb-audio">
        <strong className="sb-card__title">{str(block.data.title)}</strong>
        {meta ? <p className="sb-muted">{meta}</p> : null}
        <audio controls preload="metadata" src={src} />
        {str(block.data.caption) ? <figcaption>{str(block.data.caption)}</figcaption> : null}
      </figure>
    );
  },
  file_download: ({ block }) => {
    const url = safeUrl(block.data.url);
    if (!url) return null;
    const meta = [str(block.data.file_format), str(block.data.file_size)].filter(Boolean).join(" · ");
    return (
      <aside className="sb-block sb-card sb-download">
        <a className="sb-card__title" href={url} rel="noopener">
          {str(block.data.title)}
        </a>
        {str(block.data.description) ? <p>{str(block.data.description)}</p> : null}
        {meta ? <p className="sb-muted">{meta}</p> : null}
      </aside>
    );
  },
  cta: ({ block }) => {
    const url = safeUrl(block.data.url);
    if (!url) return null;
    const tone = ["primary", "neutral", "subtle"].includes(str(block.data.tone)) ? str(block.data.tone) : "primary";
    return (
      <aside className={`sb-block sb-cta sb-cta--${tone}`}>
        <h3>{str(block.data.title)}</h3>
        {str(block.data.text) ? <p>{str(block.data.text)}</p> : null}
        <a className="sb-cta__btn" href={url}>
          {str(block.data.label)}
        </a>
      </aside>
    );
  },
  author_note: ({ block }) => {
    const url = safeUrl(block.data.url);
    const name = str(block.data.name);
    return (
      <aside className="sb-block sb-card sb-author-note">
        <p className="sb-card__title">
          {url ? <a href={url}>{name}</a> : name}
          {str(block.data.role) ? <span className="sb-muted"> · {str(block.data.role)}</span> : null}
        </p>
        <p>{str(block.data.text)}</p>
      </aside>
    );
  },
  related_content: ({ block }) => {
    const items = records(block.data.items).filter((i) => safeUrl(i.url));
    if (!items.length) return null;
    return (
      <nav className="sb-block sb-related">
        <Title text={str(block.data.title)} />
        <ul>
          {items.map((i, n) => (
            <li key={n}>
              <a href={safeUrl(i.url)}>{str(i.title)}</a>
              {str(i.tag) ? <span className="sb-badge"> {str(i.tag)}</span> : null}
              {str(i.summary) ? <p className="sb-muted">{str(i.summary)}</p> : null}
            </li>
          ))}
        </ul>
      </nav>
    );
  },
  series_navigation: ({ block }) => {
    const items = records(block.data.items).filter((i) => safeUrl(i.url));
    if (!items.length) return null;
    return (
      <nav className="sb-block sb-series">
        <Title text={str(block.data.title)} />
        <ol>
          {items.map((i, n) => (
            <li key={n}>
              <a href={safeUrl(i.url)} aria-current={i.current ? "page" : undefined}>
                {str(i.title)}
              </a>
            </li>
          ))}
        </ol>
      </nav>
    );
  },
  disclosure: ({ block }) => {
    const kind = ["affiliate", "sponsored", "editorial", "ai_assisted"].includes(str(block.data.kind))
      ? str(block.data.kind)
      : "editorial";
    return (
      <aside className={`sb-block sb-callout sb-callout--note sb-disclosure sb-disclosure--${kind}`}>
        <Title text={str(block.data.title)} />
        <p>{str(block.data.text)}</p>
      </aside>
    );
  },
  methodology_note: ({ block }) => {
    const url = safeUrl(block.data.url);
    const upd = str(block.data.updated_at);
    return (
      <aside className="sb-block sb-card sb-methodology">
        <Title text={str(block.data.title)} />
        <p>{str(block.data.text)}</p>
        {upd || url ? (
          <p className="sb-muted">
            {upd ? `Updated ${upd}` : ""}
            {upd && url ? " " : ""}
            {url ? <a href={url}>Full methodology</a> : null}
          </p>
        ) : null}
      </aside>
    );
  },
  metric_grid: ({ block }) => {
    const items = records(block.data.items).filter((i) => str(i.label) && str(i.value));
    if (!items.length) return null;
    return (
      <section className="sb-block sb-metric-grid">
        <Title text={str(block.data.title)} />
        <dl className="sb-metric-grid__list">
          {items.map((i, n) => (
            <div key={n} className="sb-metric">
              <dt>{str(i.label)}</dt>
              <dd>
                {str(i.value)}
                {str(i.note) ? <span className="sb-metric__note">{str(i.note)}</span> : null}
              </dd>
            </div>
          ))}
        </dl>
      </section>
    );
  },
  live_metrics: ({ block }) => {
    const items = records(block.data.items).filter((i) => str(i.label) && str(i.value));
    const meta = [str(block.data.source), str(block.data.as_of) ? `as of ${str(block.data.as_of)}` : ""]
      .filter(Boolean)
      .join(" · ");
    if (!items.length && !(str(block.data.title) && safeUrl(block.data.url))) return null;
    return (
      <section className="sb-block sb-live-metrics">
        <Title text={str(block.data.title)} />
        {items.length ? (
          <dl className="sb-metric-grid__list">
            {items.map((i, n) => (
              <div key={n} className="sb-metric">
                <dt>{str(i.label)}</dt>
                <dd>
                  {str(i.value)}
                  {str(i.note) ? <span className="sb-metric__note">{str(i.note)}</span> : null}
                </dd>
              </div>
            ))}
          </dl>
        ) : null}
        {meta ? <p className="sb-muted">{meta}</p> : null}
      </section>
    );
  },
  before_after: ({ block }) => (
    <section className="sb-block sb-before-after">
      <Title text={str(block.data.title)} />
      <div className="sb-before-after__grid">
        <div className="sb-card">
          <h4>{str(block.data.before_label) || "Before"}</h4>
          <p>{str(block.data.before)}</p>
        </div>
        <div className="sb-card">
          <h4>{str(block.data.after_label) || "After"}</h4>
          <p>{str(block.data.after)}</p>
        </div>
      </div>
    </section>
  ),
  live_update: ({ block }) => {
    const status = ["info", "update", "resolved", "alert"].includes(str(block.data.status))
      ? str(block.data.status)
      : "update";
    return (
      <aside className={`sb-block sb-callout sb-live-update sb-live-update--${status}`}>
        <p className="sb-muted">
          <time>{str(block.data.timestamp)}</time> · {status.toUpperCase()}
        </p>
        <Title text={str(block.data.title)} />
        <p>{str(block.data.text)}</p>
      </aside>
    );
  },
  provider_card: Card,
  release_card: Card,
  artist_card: Card,
  label_card: Card,
  mix_card: Card,
  event_card: Card,
  destination_card: Card,
  score_breakdown: ({ block }) => {
    const items = records(block.data.items).filter((i) => str(i.label));
    if (!items.length) return null;
    return (
      <section className="sb-block sb-score">
        <Title text={str(block.data.title)} />
        {str(block.data.overall) ? (
          <p className="sb-score__overall">
            <strong>{str(block.data.overall)}</strong>
            {str(block.data.scale) ? ` / ${str(block.data.scale)}` : ""}
          </p>
        ) : null}
        <ul className="sb-score__list">
          {items.map((i, n) => (
            <li key={n}>
              <span className="sb-score__label">{str(i.label)}</span> <strong>{String(i.score ?? "")}</strong>
              {str(i.note) ? <span className="sb-muted"> — {str(i.note)}</span> : null}
            </li>
          ))}
        </ul>
      </section>
    );
  },
  verdict: ({ block }) => {
    const url = safeUrl(block.data.cta_url);
    return (
      <aside className="sb-block sb-card sb-verdict">
        <Title text={str(block.data.title)} />
        {str(block.data.score) ? <span className="sb-badge">{str(block.data.score)}</span> : null}
        {str(block.data.best_for) ? <p className="sb-muted">Best for: {str(block.data.best_for)}</p> : null}
        <p>{str(block.data.summary)}</p>
        {url ? (
          <p>
            <a className="sb-cta__btn" href={url}>
              {str(block.data.cta_label) || "Learn more"}
            </a>
          </p>
        ) : null}
      </aside>
    );
  },
  offer_card: ({ block }) => <ListingCard block={block} cls="sb-offer-card" />,
  ticket_offer: ({ block }) => <ListingCard block={block} cls="sb-ticket-offer" />,
  job_card: ({ block }) => <ListingCard block={block} cls="sb-job-card" />,
  property_card: ({ block }) => <ListingCard block={block} cls="sb-property-card" />,
  product_card: ({ block }) => <ListingCard block={block} cls="sb-product-card" />,
  comparison_table: ({ block }) => {
    const cols = strings(block.data.columns);
    const rows = list(block.data.rows).filter(Array.isArray) as unknown[][];
    if (!cols.length || !rows.length) return null;
    return (
      <section className="sb-block sb-comparison">
        <Title text={str(block.data.title)} />
        <div className="sb-table-wrap">
          <table className="sb-table">
            {str(block.data.caption) ? <caption>{str(block.data.caption)}</caption> : null}
            <thead>
              <tr>
                {cols.map((c, n) => (
                  <th key={n} scope="col">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri}>
                  {r.map((cell, ci) => (
                    <td key={ci}>{str(cell)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    );
  },
  tracklist: ({ block }) => {
    const items = records(block.data.items).filter((i) => str(i.title));
    if (!items.length) return null;
    return (
      <section className="sb-block sb-tracklist">
        <Title text={str(block.data.title)} />
        <ol>
          {items.map((i, n) => (
            <li key={n}>
              {str(i.position) ? <span className="sb-muted">{str(i.position)}. </span> : null}
              {str(i.artist) ? `${str(i.artist)} — ` : null}
              <strong>{str(i.title)}</strong>
              {str(i.duration) ? <span className="sb-muted"> ({str(i.duration)})</span> : null}
              {str(i.label) ? <span className="sb-muted"> [{str(i.label)}]</span> : null}
            </li>
          ))}
        </ol>
      </section>
    );
  },
  lineup: ({ block }) => {
    const items = records(block.data.items).filter((i) => str(i.name));
    if (!items.length) return null;
    return (
      <section className="sb-block sb-lineup">
        <Title text={str(block.data.title)} />
        <ul>
          {items.map((i, n) => {
            const url = safeUrl(i.url);
            const meta = [str(i.stage), str(i.time)].filter(Boolean).join(" · ");
            return (
              <li key={n}>
                {url ? <a href={url}>{str(i.name)}</a> : <strong>{str(i.name)}</strong>}
                {meta ? <span className="sb-muted"> ({meta})</span> : null}
              </li>
            );
          })}
        </ul>
      </section>
    );
  },
  event_schedule: ({ block }) => <ScheduleList block={block} cls="sb-event-schedule" />,
  itinerary: ({ block }) => <ScheduleList block={block} cls="sb-itinerary" />,
  curriculum: ({ block }) => <ScheduleList block={block} cls="sb-curriculum" />,
  transport_option: ({ block }) => {
    const bits = [str(block.data.mode), str(block.data.duration), str(block.data.cost)].filter(Boolean).join(" · ");
    const url = safeUrl(block.data.url);
    return (
      <aside className="sb-block sb-card sb-transport">
        <Title text={str(block.data.title)} />
        <p className="sb-muted">{bits}</p>
        <p>
          {str(block.data.summary)}
          {url ? (
            <>
              {" "}
              <a href={url}>Details</a>
            </>
          ) : null}
        </p>
      </aside>
    );
  },
  opening_hours: ({ block }) => {
    const items = records(block.data.items).filter((i) => str(i.day) && str(i.hours));
    if (!items.length) return null;
    return (
      <aside className="sb-block sb-card sb-opening-hours">
        <Title text={str(block.data.title)} />
        <dl>
          {items.map((i, n) => (
            <div key={n} className="sb-pair">
              <dt>{str(i.day)}</dt>
              <dd>{str(i.hours)}</dd>
            </div>
          ))}
        </dl>
        {str(block.data.note) ? <p className="sb-muted">{str(block.data.note)}</p> : null}
      </aside>
    );
  },
  feature_grid: ({ block }) => {
    const items = records(block.data.items).filter((i) => str(i.title));
    if (!items.length) return null;
    return (
      <section className="sb-block sb-feature-grid">
        <Title text={str(block.data.title)} />
        <div className="sb-feature-grid__list">
          {items.map((i, n) => (
            <div key={n} className="sb-card">
              <h4>{str(i.title)}</h4>
              {str(i.text) ? <p>{str(i.text)}</p> : null}
            </div>
          ))}
        </div>
      </section>
    );
  },
  testimonial: ({ block }) => {
    const attr = [str(block.data.author), str(block.data.role), str(block.data.company)].filter(Boolean).join(" — ");
    return (
      <figure className="sb-block sb-quote sb-testimonial">
        <blockquote>
          <p>{str(block.data.quote)}</p>
        </blockquote>
        <figcaption>{attr}</figcaption>
      </figure>
    );
  },
  pricing_table: ({ block }) => {
    const items = records(block.data.items).filter((i) => str(i.name) && str(i.price));
    if (!items.length) return null;
    return (
      <section className="sb-block sb-pricing">
        <Title text={str(block.data.title)} />
        <div className="sb-pricing__grid">
          {items.map((i, n) => {
            const feats = strings(i.features);
            const url = safeUrl(i.cta_url);
            return (
              <div key={n} className="sb-card sb-pricing__tier">
                <h4>{str(i.name)}</h4>
                <p className="sb-pricing__price">
                  <strong>{str(i.price)}</strong>
                  {str(i.period) ? <span className="sb-muted"> {str(i.period)}</span> : null}
                </p>
                {str(i.summary) ? <p className="sb-muted">{str(i.summary)}</p> : null}
                {feats.length ? (
                  <ul>
                    {feats.map((f, fi) => (
                      <li key={fi}>{f}</li>
                    ))}
                  </ul>
                ) : null}
                {url ? (
                  <a className="sb-cta__btn" href={url}>
                    {str(i.cta_label) || "Select"}
                  </a>
                ) : null}
              </div>
            );
          })}
        </div>
      </section>
    );
  },
  course_summary: ({ block }) => {
    const bits = [str(block.data.level), str(block.data.duration), str(block.data.format)].filter(Boolean).join(" · ");
    const url = safeUrl(block.data.url);
    return (
      <aside className="sb-block sb-card sb-course-summary">
        <strong className="sb-card__title">{str(block.data.title)}</strong>
        {bits ? <p className="sb-muted">{bits}</p> : null}
        {str(block.data.summary) ? <p>{str(block.data.summary)}</p> : null}
        {url ? (
          <p>
            <a className="sb-cta__btn" href={url}>
              {str(block.data.cta_label) || "View course"}
            </a>
          </p>
        ) : null}
      </aside>
    );
  },
  lead_form_ref: ({ block }) => (
    <aside className="sb-block sb-card sb-lead-form-ref" data-form-id={str(block.data.form_id)}>
      <Title text={str(block.data.title)} />
      {str(block.data.description) ? <p>{str(block.data.description)}</p> : null}
      <p className="sb-muted">Form: {str(block.data.form_id)}</p>
    </aside>
  ),
  api_example: ({ block }) => {
    const method = str(block.data.method) || "GET";
    return (
      <section className="sb-block sb-code sb-api-example">
        <Title text={str(block.data.title)} />
        <p>
          <strong>{method}</strong> <code>{str(block.data.endpoint)}</code>
        </p>
        <pre>
          <code>{str(block.data.request)}</code>
        </pre>
        {str(block.data.response) ? (
          <pre>
            <code>{str(block.data.response)}</code>
          </pre>
        ) : null}
      </section>
    );
  },
  version_availability: ({ block }) => {
    const items = records(block.data.items).filter((i) => str(i.target) && str(i.status));
    if (!items.length) return null;
    return (
      <section className="sb-block sb-version-availability">
        <Title text={str(block.data.title)} />
        <div className="sb-table-wrap">
          <table className="sb-table">
            <tbody>
              {items.map((i, n) => (
                <tr key={n}>
                  <td>{str(i.target)}</td>
                  <td>{str(i.status)}</td>
                  <td>{str(i.note)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    );
  },
};

/** True for a value in the Spica Blocks shape ({type, data}); site-native blocks are told apart this way. */
export function isSpicaBlock(value: unknown): value is SpicaBlock {
  if (typeof value !== "object" || value === null) return false;
  const block = value as Record<string, unknown>;
  return (
    typeof block.type === "string" &&
    typeof block.data === "object" &&
    block.data !== null &&
    !Array.isArray(block.data)
  );
}

export function SpicaBlocks({
  blocks,
  components,
  labels,
  className,
}: {
  blocks: unknown[];
  components?: SpicaBlockComponents;
  labels?: Partial<SpicaBlockLabels>;
  className?: string;
}): ReactNode {
  const merged = { ...DEFAULT_LABELS, ...labels };
  const valid = (blocks || []).filter(isSpicaBlock);
  if (!valid.length) return null;
  return (
    <div className={className ? `sb-blocks ${className}` : "sb-blocks"}>
      {valid.map((block, index) => {
        const Component = components?.[block.type] ?? DEFAULTS[block.type];
        if (!Component) return null;
        const width = ["wide", "full"].includes(block.settings?.width ?? "")
          ? block.settings?.width
          : "";
        return (
          <div
            key={block.id || index}
            className={width ? `sb-slot sb-slot--${width}` : "sb-slot"}
            data-block-type={block.type}
          >
            <Component block={block} index={index} labels={merged} />
          </div>
        );
      })}
    </div>
  );
}
