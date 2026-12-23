/**
 * SpicaBlocks Universal CP Editor (React).
 * Schema-driven controlled editor supporting all SpicaBlocks types, async entity lookup,
 * lossless unknown-block preservation, settings, and live preview via <SpicaBlocks />.
 */
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { SpicaBlocks, type SpicaBlock, type SpicaBlockComponents, type SpicaBlockLabels } from "./SpicaBlocks.js";

export interface SpicaSchemaProperty {
  type?: string;
  enum?: Array<string | number>;
  description?: string;
  "x-format"?: string;
  "x-lookup"?: string;
  "x-origin"?: string;
  items?: SpicaSchemaProperty;
  properties?: Record<string, SpicaSchemaProperty>;
  required?: string[];
}

export interface SpicaSchemaBlockSpec {
  group?: string;
  "x-opt-in"?: boolean;
  description?: string;
  data: {
    type?: string;
    required?: string[];
    properties?: Record<string, SpicaSchemaProperty>;
  };
  example?: Record<string, unknown>;
}

export interface SpicaBlocksSchema {
  version: number;
  revision: string;
  blocks: Record<string, SpicaSchemaBlockSpec>;
}

export interface SpicaEntityOption {
  ref: string;
  label: string;
  subtitle?: string;
}

export interface SpicaBlocksEditorProps {
  value: SpicaBlock[];
  onChange: (next: SpicaBlock[]) => void;
  schema: SpicaBlocksSchema;
  allowedTypes?: string[];
  lookupEntity?: (refType: string, query: string) => Promise<SpicaEntityOption[]>;
  /** The site's media library: the chosen picture, {media_id, src} or {media_ref}, or null. */
  onPickMedia?: (blockIndex: number) => Promise<Record<string, unknown> | null>;
  components?: SpicaBlockComponents;
  labels?: Partial<SpicaBlockLabels>;
  /** Texts of the editor in another language: English text to translation. editor-texts.json lists them all. */
  texts?: Record<string, string>;
  readOnly?: boolean;
  theme?: "light" | "dark" | "auto";
}

function makeBlockId(type: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${type.replace(/_/g, "-")}-${rand}`;
}

type Translate = (text: string, values?: Record<string, string | number>) => string;

function translator(texts: Record<string, string> = {}): Translate {
  return (text, values = {}) =>
    (texts[text] || text).replace(/\{(\w+)\}/g, (hole, key: string) => String(values[key] ?? hole));
}

const Texts = createContext<Translate>(translator());

/** The English name of a block, a field or a group. */
function labelFor(name: string): string {
  return name.replace(/_/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function defaultForSpec(type: string, spec: SpicaSchemaBlockSpec): SpicaBlock {
  const data = type === "image" ? { alt: "" } : spec.example ? clone(spec.example) : {};
  return { id: makeBlockId(type), type, version: 1, data, settings: { width: "content" } };
}

/** Code fills the derived fields of a card from its ref. Without a ref nobody else fills them, so a person does. */
function isEditable(props: Record<string, SpicaSchemaProperty>, key: string): boolean {
  return props[key]["x-origin"] !== "derived" || !(props.ref || key.endsWith("_ref"));
}

function mediaReference(text: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(text);
    // The whole answer of SpicaMedia is fine too: the reference is one of its fields.
    const ref = value?.spicablocks_media_ref ?? value;
    return typeof ref?.asset_id === "string" && typeof ref.url === "string" ? ref : null;
  } catch {
    return null;
  }
}

function PictureInput({
  data,
  readOnly,
  onPick,
  onChange,
}: {
  data: Record<string, unknown>;
  readOnly?: boolean;
  onPick?: () => Promise<Record<string, unknown> | null>;
  onChange: (next: Record<string, unknown>) => void;
}) {
  const t = useContext(Texts);
  const address = String((data.media_ref as { url?: string } | undefined)?.url || data.src || "");
  // Text that is not a reference yet stays in the field and changes nothing.
  const [draft, setDraft] = useState<string | null>(null);
  const [broken, setBroken] = useState("");

  function put(picture: Record<string, unknown>) {
    const { media_id: _id, src: _src, media_ref: _ref, ...rest } = data;
    onChange({ ...rest, ...picture });
  }

  function type(text: string) {
    const value = text.trim();
    const ref = value.startsWith("{") ? mediaReference(value) : null;
    if (value.startsWith("{") && !ref) {
      setDraft(text);
      return;
    }
    setDraft(null);
    put(ref ? { media_ref: ref } : value ? { src: value } : {});
  }

  const shown = /^(https?:\/\/|\/(?!\/))/.test(address) && broken !== address;
  let note = "";
  if (draft !== null) note = t("This is not a SpicaMedia reference.");
  else if (address && broken === address) note = t("The picture cannot be shown here.");
  else if (!address && !data.media_id) note = t("No picture chosen yet.");

  return (
    <div className="sbe-field">
      <label>{`${t("Picture")} *`}</label>
      {shown ? <img className="sbe-picture" src={address} alt="" onError={() => setBroken(address)} /> : null}
      <div className="sbe-row">
        <input
          className="sbe-input"
          style={{ flex: 1 }}
          value={draft ?? address}
          readOnly={readOnly}
          placeholder={t("Address or SpicaMedia reference")}
          onChange={(e) => type(e.target.value)}
        />
        {onPick && !readOnly ? (
          <button
            type="button"
            className="sbe-btn"
            onClick={async () => {
              const picture = await onPick();
              if (!picture) return;
              setDraft(null);
              put(picture);
            }}
          >
            {t("Choose picture")}
          </button>
        ) : null}
      </div>
      <p className="sbe-muted" role="status">
        {note}
      </p>
    </div>
  );
}

function EntityRefInput({
  value,
  refType,
  lookupEntity,
  readOnly,
  onChange,
}: {
  value: string;
  refType: string;
  lookupEntity?: (refType: string, query: string) => Promise<SpicaEntityOption[]>;
  readOnly?: boolean;
  onChange: (next: string) => void;
}) {
  const t = useContext(Texts);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SpicaEntityOption[]>([]);
  const [searching, setSearching] = useState(false);

  async function search() {
    if (!lookupEntity) return;
    setSearching(true);
    try {
      setResults(await lookupEntity(refType, query));
    } finally {
      setSearching(false);
    }
  }

  return (
    <div>
      <div className="sbe-row">
        <input
          className="sbe-input"
          style={{ flex: 1 }}
          value={value}
          readOnly={readOnly}
          placeholder={t("Enter {type} ref", { type: refType })}
          onChange={(e) => onChange(e.target.value)}
        />
        {lookupEntity && !readOnly ? (
          <>
            <input
              className="sbe-input"
              style={{ width: 160 }}
              value={query}
              placeholder={t("Search {type}…", { type: refType })}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button type="button" className="sbe-btn" onClick={search} disabled={searching}>
              {searching ? "…" : t("Find")}
            </button>
          </>
        ) : null}
      </div>
      {results.length > 0 ? (
        <div className="sbe-lookup-results">
          {results.map((opt) => (
            <button
              key={opt.ref}
              type="button"
              className="sbe-btn"
              onClick={() => {
                onChange(opt.ref);
                setResults([]);
              }}
            >
              {opt.label}
              {opt.subtitle ? ` (${opt.subtitle})` : ""}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function FieldInput({
  name,
  prop,
  value,
  required,
  readOnly,
  lookupEntity,
  onChange,
}: {
  name: string;
  prop: SpicaSchemaProperty;
  value: unknown;
  required: boolean;
  readOnly?: boolean;
  lookupEntity?: (refType: string, query: string) => Promise<SpicaEntityOption[]>;
  onChange: (next: unknown) => void;
}): ReactNode {
  const t = useContext(Texts);
  const title = `${t(labelFor(name))}${required ? " *" : ""}`;

  if (prop.enum?.length) {
    return (
      <div className="sbe-field">
        <label>{title}</label>
        <select
          className="sbe-select"
          value={value == null ? "" : String(value)}
          disabled={readOnly}
          onChange={(e) => {
            const raw = e.target.value;
            const match = prop.enum?.find((v) => String(v) === raw);
            onChange(match ?? raw);
          }}
        >
          <option value="">{t("— Select —")}</option>
          {prop.enum.map((opt) => (
            <option key={String(opt)} value={String(opt)}>
              {t(String(opt))}
            </option>
          ))}
        </select>
      </div>
    );
  }

  if (prop.type === "boolean") {
    return (
      <div className="sbe-field">
        <label className="sbe-row">
          <input
            type="checkbox"
            checked={Boolean(value)}
            disabled={readOnly}
            onChange={(e) => onChange(e.target.checked)}
          />
          <span>{title}</span>
        </label>
      </div>
    );
  }

  if (prop.type === "number" || prop.type === "integer") {
    return (
      <div className="sbe-field">
        <label>{title}</label>
        <input
          className="sbe-input"
          type="number"
          step={prop.type === "integer" ? 1 : "any"}
          value={typeof value === "number" ? value : ""}
          readOnly={readOnly}
          onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))}
        />
      </div>
    );
  }

  if (prop["x-format"] === "entity-ref" && prop["x-lookup"]) {
    return (
      <div className="sbe-field">
        <label>{title}</label>
        <EntityRefInput
          value={typeof value === "string" ? value : ""}
          refType={prop["x-lookup"]}
          lookupEntity={lookupEntity}
          readOnly={readOnly}
          onChange={(next) => onChange(next)}
        />
      </div>
    );
  }

  if (prop["x-format"] === "code") {
    return (
      <div className="sbe-field">
        <label>{title}</label>
        <textarea
          className="sbe-textarea sbe-textarea--code"
          value={typeof value === "string" ? value : ""}
          readOnly={readOnly}
          onChange={(e) => onChange(e.target.value)}
        />
      </div>
    );
  }

  if (prop["x-format"] === "html") {
    const strVal = typeof value === "string" ? value : "";
    const wrap = (tag: string) => onChange(`${strVal}<${tag}></${tag}>`);
    return (
      <div className="sbe-field">
        <div className="sbe-row" style={{ justifyContent: "space-between" }}>
          <label>{title}</label>
          {!readOnly ? (
            <div className="sbe-row" style={{ gap: 4 }}>
              <button type="button" className="sbe-btn" onClick={() => wrap("p")}>P</button>
              <button type="button" className="sbe-btn" onClick={() => wrap("strong")}>B</button>
              <button type="button" className="sbe-btn" onClick={() => wrap("em")}>I</button>
              <button type="button" className="sbe-btn" onClick={() => onChange(`${strVal}<a href="https://">link</a>`)}>{t("Link")}</button>
            </div>
          ) : null}
        </div>
        <textarea
          className="sbe-textarea"
          value={strVal}
          readOnly={readOnly}
          onChange={(e) => onChange(e.target.value)}
        />
      </div>
    );
  }

  if (prop.type === "array") {
    const items = Array.isArray(value) ? value : [];
    const itemSpec = prop.items;
    const isObjArray = itemSpec?.type === "object" && itemSpec.properties;

    const addItem = () => {
      if (isObjArray) {
        onChange([...items, {}]);
      } else if (itemSpec?.type === "array") {
        onChange([...items, [""]]);
      } else {
        onChange([...items, ""]);
      }
    };

    return (
      <div className="sbe-field">
        <div className="sbe-row" style={{ justifyContent: "space-between" }}>
          <label>{title}</label>
          {!readOnly ? (
            <button type="button" className="sbe-btn" onClick={addItem}>
              {t("+ Add item")}
            </button>
          ) : null}
        </div>
        {items.map((item, idx) => (
          <div key={idx} className="sbe-array-item">
            {isObjArray && itemSpec?.properties ? (
              Object.entries(itemSpec.properties).map(([subKey, subProp]) => (
                <FieldInput
                  key={subKey}
                  name={subKey}
                  prop={subProp}
                  value={(item as Record<string, unknown>)?.[subKey]}
                  required={Boolean(itemSpec.required?.includes(subKey))}
                  readOnly={readOnly}
                  lookupEntity={lookupEntity}
                  onChange={(subVal) => {
                    const copy = [...items];
                    copy[idx] = { ...(item as Record<string, unknown>), [subKey]: subVal };
                    onChange(copy);
                  }}
                />
              ))
            ) : (
              <input
                className="sbe-input"
                value={typeof item === "string" ? item : JSON.stringify(item)}
                readOnly={readOnly}
                onChange={(e) => {
                  const copy = [...items];
                  copy[idx] = e.target.value;
                  onChange(copy);
                }}
              />
            )}
            {!readOnly ? (
              <div className="sbe-row">
                <button
                  type="button"
                  className="sbe-btn sbe-btn--danger"
                  onClick={() => onChange(items.filter((_, i) => i !== idx))}
                >
                  {t("Remove item")}
                </button>
              </div>
            ) : null}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="sbe-field">
      <label>{title}</label>
      <input
        className="sbe-input"
        value={typeof value === "string" ? value : value == null ? "" : JSON.stringify(value)}
        readOnly={readOnly}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

export function SpicaBlocksEditor({
  value,
  onChange,
  schema,
  allowedTypes,
  lookupEntity,
  onPickMedia,
  components,
  labels,
  texts,
  readOnly = false,
  theme = "auto",
}: SpicaBlocksEditorProps): ReactNode {
  const t = useMemo(() => translator(texts), [texts]);
  const [mode, setMode] = useState<"edit" | "preview">("edit");
  const [search, setSearch] = useState("");
  const [groupFilter, setGroupFilter] = useState("all");
  const [collapsed, setCollapsed] = useState<Record<number, boolean>>({});
  const [rawOpen, setRawOpen] = useState<Record<number, boolean>>({});

  const blocks = useMemo(() => (Array.isArray(value) ? value : []), [value]);

  const availableTypes = useMemo(() => {
    const allowed = allowedTypes?.length ? new Set(allowedTypes) : null;
    return Object.entries(schema.blocks).filter(([name]) => !allowed || allowed.has(name));
  }, [schema, allowedTypes]);

  const groups = useMemo(() => {
    const set = new Set<string>();
    for (const [, spec] of availableTypes) set.add(spec.group || "core");
    return ["all", ...Array.from(set)];
  }, [availableTypes]);

  const filteredTypes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return availableTypes.filter(([name, spec]) => {
      if (groupFilter !== "all" && (spec.group || "core") !== groupFilter) return false;
      if (!q) return true;
      return [name, spec.description || "", t(labelFor(name))].some((text) => text.toLowerCase().includes(q));
    });
  }, [availableTypes, groupFilter, search, t]);

  const updateAt = (index: number, next: SpicaBlock) => {
    const copy = [...blocks];
    copy[index] = next;
    onChange(copy);
  };

  const move = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= blocks.length) return;
    const copy = [...blocks];
    const [item] = copy.splice(index, 1);
    copy.splice(target, 0, item);
    onChange(copy);
  };

  const duplicate = (index: number) => {
    const copy = [...blocks];
    const dup = clone(blocks[index]);
    dup.id = makeBlockId(dup.type);
    copy.splice(index + 1, 0, dup);
    onChange(copy);
  };

  const remove = (index: number) => {
    onChange(blocks.filter((_, i) => i !== index));
  };

  const addBlock = (type: string) => {
    const spec = schema.blocks[type];
    if (!spec) return;
    onChange([...blocks, defaultForSpec(type, spec)]);
  };

  return (
    <Texts.Provider value={t}>
    <div className="sbe-root" data-theme={theme === "auto" ? undefined : theme}>
      <div className="sbe-toolbar">
        <div className="sbe-tabs">
          <button
            type="button"
            className={`sbe-tab ${mode === "edit" ? "is-active" : ""}`}
            onClick={() => setMode("edit")}
          >
            {t("Edit ({count})", { count: blocks.length })}
          </button>
          <button
            type="button"
            className={`sbe-tab ${mode === "preview" ? "is-active" : ""}`}
            onClick={() => setMode("preview")}
          >
            {t("Preview")}
          </button>
        </div>
        <span className="sbe-muted">SpicaBlocks v{schema.version} · rev {schema.revision}</span>
      </div>

      {mode === "preview" ? (
        <div className="sbe-preview">
          {blocks.length ? (
            <SpicaBlocks blocks={blocks} components={components} labels={labels} />
          ) : (
            <p className="sbe-muted">{t("No blocks to preview yet.")}</p>
          )}
        </div>
      ) : (
        <>
          <div className="sbe-list">
            {blocks.length === 0 ? (
              <div className="sbe-empty">{t("No blocks yet. Add a block below to start building this page.")}</div>
            ) : null}
            {blocks.map((block, index) => {
              const spec = schema.blocks[block.type];
              const isUnknown = !spec;
              const isCollapsed = Boolean(collapsed[index]);
              const showRaw = Boolean(rawOpen[index]);
              const props = spec?.data.properties || {};
              const req = new Set(spec?.data.required || []);

              return (
                <div
                  key={block.id || `${block.type}-${index}`}
                  className={`sbe-card ${isUnknown ? "sbe-card--unknown" : ""}`}
                  data-editor-block-type={block.type}
                >
                  <div className="sbe-card-head">
                    <div className="sbe-row">
                      <span className="sbe-card-title">{t(labelFor(block.type))}</span>
                      <span className="sbe-badge">{isUnknown ? t("preserved custom") : t(labelFor(spec.group || "core"))}</span>
                    </div>
                    <div className="sbe-row" style={{ gap: 4 }}>
                      <button
                        type="button"
                        className="sbe-btn"
                        onClick={() => setCollapsed((c) => ({ ...c, [index]: !isCollapsed }))}
                      >
                        {isCollapsed ? t("Expand") : t("Collapse")}
                      </button>
                      <button
                        type="button"
                        className="sbe-btn"
                        onClick={() => setRawOpen((r) => ({ ...r, [index]: !showRaw }))}
                      >
                        JSON
                      </button>
                      {!readOnly ? (
                        <>
                          <button type="button" className="sbe-btn" disabled={index === 0} onClick={() => move(index, -1)}>
                            {t("Up")}
                          </button>
                          <button
                            type="button"
                            className="sbe-btn"
                            disabled={index === blocks.length - 1}
                            onClick={() => move(index, 1)}
                          >
                            {t("Down")}
                          </button>
                          <button type="button" className="sbe-btn" onClick={() => duplicate(index)}>
                            {t("Duplicate")}
                          </button>
                          <button type="button" className="sbe-btn sbe-btn--danger" onClick={() => remove(index)}>
                            {t("Remove")}
                          </button>
                        </>
                      ) : null}
                    </div>
                  </div>

                  {!isCollapsed ? (
                    <div className="sbe-fields">
                      {isUnknown ? (
                        <p className="sbe-muted">
                          {t("Unknown block type “{type}” is preserved verbatim without data loss.", { type: block.type })}
                        </p>
                      ) : showRaw ? (
                        <textarea
                          className="sbe-textarea sbe-textarea--code"
                          readOnly
                          value={JSON.stringify(block, null, 2)}
                        />
                      ) : (
                        <>
                          {block.type === "image" ? (
                            <PictureInput
                              data={block.data || {}}
                              readOnly={readOnly}
                              onPick={onPickMedia ? () => onPickMedia(index) : undefined}
                              onChange={(data) => updateAt(index, { ...block, data })}
                            />
                          ) : null}
                          {Object.entries(props)
                            .filter(([key]) => isEditable(props, key))
                            .filter(([key]) => block.type !== "image" || (key !== "media_id" && key !== "src"))
                            .map(([key, prop]) => (
                              <FieldInput
                                key={key}
                                name={key}
                                prop={prop}
                                value={block.data?.[key]}
                                required={req.has(key)}
                                readOnly={readOnly}
                                lookupEntity={lookupEntity}
                                onChange={(nextVal) =>
                                  updateAt(index, {
                                    ...block,
                                    data: { ...(block.data || {}), [key]: nextVal },
                                  })
                                }
                              />
                            ))}
                          <div className="sbe-row">
                            <label className="sbe-muted">{t("Width:")}</label>
                            <select
                              className="sbe-select"
                              style={{ width: 140 }}
                              value={block.settings?.width || "content"}
                              disabled={readOnly}
                              onChange={(e) =>
                                updateAt(index, {
                                  ...block,
                                  settings: { ...(block.settings || {}), width: e.target.value },
                                })
                              }
                            >
                              <option value="content">{t("Content")}</option>
                              <option value="wide">{t("Wide")}</option>
                              <option value="full">{t("Full")}</option>
                            </select>
                          </div>
                        </>
                      )}
                      {isUnknown && showRaw ? (
                        <textarea
                          className="sbe-textarea sbe-textarea--code"
                          readOnly
                          value={JSON.stringify(block, null, 2)}
                        />
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>

          {!readOnly ? (
            <div className="sbe-picker">
              <div className="sbe-row" style={{ justifyContent: "space-between" }}>
                <strong>{t("Add block")}</strong>
                <div className="sbe-row">
                  <select
                    className="sbe-select"
                    style={{ width: 140 }}
                    value={groupFilter}
                    onChange={(e) => setGroupFilter(e.target.value)}
                  >
                    {groups.map((g) => (
                      <option key={g} value={g}>
                        {t(labelFor(g))}
                      </option>
                    ))}
                  </select>
                  <input
                    className="sbe-input"
                    style={{ width: 180 }}
                    value={search}
                    placeholder={t("Search blocks…")}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>
              </div>
              <div className="sbe-picker-grid">
                {filteredTypes.map(([name]) => (
                  <button key={name} type="button" className="sbe-btn" onClick={() => addBlock(name)}>
                    + {t(labelFor(name))}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </>
      )}
    </div>
    </Texts.Provider>
  );
}
