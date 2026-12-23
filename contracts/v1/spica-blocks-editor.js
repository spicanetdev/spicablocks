/*
 * SpicaBlocks Universal CP Editor (zero-dependency standalone browser/Django widget).
 * Enhances any [data-spica-blocks-editor] element linked to a hidden textarea/input.
 *
 * Usage in Django template:
 *   <div data-spica-blocks-editor
 *        data-target="#id_spica_blocks"
 *        data-schema-script="spica-blocks-schema"
 *        data-allowed-types="rich_text,heading,provider_card,..."
 *        data-lookup-url="/cp/content/spica-blocks/lookup/{ref_type}/"></div>
 *
 * Pictures: an address or a pasted SpicaMedia reference works everywhere. A panel with its own media library
 * passes onPickMedia(blockIndex) to mount(): a promise of the picture, {media_id, src} or {media_ref}, or null.
 *
 * Another language: a JSON script with the id "spica-blocks-texts" (or data-texts-script) that maps
 * the English texts to translations. editor-texts.json lists every text.
 */
(function (global) {
  "use strict";

  function labelFor(name) {
    return String(name || "")
      .replace(/_/g, " ")
      .replace(/\b\w/g, function (c) { return c.toUpperCase(); });
  }

  function makeId(type) {
    return String(type).replace(/_/g, "-") + "-" + Math.random().toString(36).slice(2, 8);
  }

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === "class") node.className = attrs[k];
        else if (k === "text") node.textContent = attrs[k];
        else if (k.indexOf("on") === 0 && typeof attrs[k] === "function") {
          node.addEventListener(k.slice(2).toLowerCase(), attrs[k]);
        } else if (attrs[k] !== undefined && attrs[k] !== null) {
          node.setAttribute(k, String(attrs[k]));
        }
      });
    }
    (children || []).forEach(function (child) {
      if (child === null || child === undefined) return;
      node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
    });
    return node;
  }

  function parseJsonSafe(raw, fallback) {
    if (!raw || !String(raw).trim()) return fallback;
    try { return JSON.parse(raw); } catch (_e) { return fallback; }
  }

  /** Code fills the derived fields of a card from its ref. Without a ref nobody else fills them, so a person does. */
  function isEditable(props, key) {
    return props[key]["x-origin"] !== "derived" || !(props.ref || /_ref$/.test(key));
  }

  function mediaReference(text) {
    var value = parseJsonSafe(text, null);
    // The whole answer of SpicaMedia is fine too: the reference is one of its fields.
    var ref = value && (value.spicablocks_media_ref || value);
    return ref && typeof ref.asset_id === "string" && typeof ref.url === "string" ? ref : null;
  }

  function pictureAddress(data) {
    var ref = data.media_ref;
    return String((ref && ref.url) || data.src || "");
  }

  function setPicture(data, picture) {
    ["media_id", "src", "media_ref"].forEach(function (key) { delete data[key]; });
    Object.keys(picture || {}).forEach(function (key) { data[key] = picture[key]; });
  }

  function mount(container, options) {
    options = options || {};
    var target = typeof options.target === "string" ? document.querySelector(options.target) : options.target;
    var schema = options.schema || { version: 1, revision: "1.4", blocks: {} };
    var allowedList = Array.isArray(options.allowedTypes) && options.allowedTypes.length
      ? new Set(options.allowedTypes)
      : null;
    var lookupUrlTemplate = options.lookupUrl || "";
    var blocks = Array.isArray(options.initialBlocks)
      ? clone(options.initialBlocks)
      : (target ? parseJsonSafe(target.value, []) : []);
    if (!Array.isArray(blocks)) blocks = [];

    var texts = options.texts || {};

    function t(text, values) {
      return String(texts[text] || text).replace(/\{(\w+)\}/g, function (hole, key) {
        return values && values[key] !== undefined ? String(values[key]) : hole;
      });
    }

    var state = { mode: "edit", group: "all", search: "", collapsed: {}, rawOpen: {} };

    function sync() {
      if (target) {
        target.value = JSON.stringify(blocks);
      }
      if (typeof options.onChange === "function") {
        options.onChange(clone(blocks));
      }
    }

    function lookup(refType, query, onResults) {
      if (!lookupUrlTemplate) return;
      var url = lookupUrlTemplate.replace("{ref_type}", encodeURIComponent(refType));
      url += (url.indexOf("?") >= 0 ? "&" : "?") + "q=" + encodeURIComponent(query || "");
      fetch(url, { credentials: "same-origin" })
        .then(function (r) { return r.json(); })
        .then(function (data) { onResults(Array.isArray(data.items) ? data.items : []); })
        .catch(function () { onResults([]); });
    }

    function renderField(block, key, prop, required, onVal) {
      var wrap = el("div", { class: "sbe-field" });
      var title = t(labelFor(key)) + (required ? " *" : "");
      var val = block.data ? block.data[key] : undefined;

      if (prop.enum && prop.enum.length) {
        var sel = el("select", { class: "sbe-select" });
        sel.appendChild(el("option", { value: "", text: t("— Select —") }));
        prop.enum.forEach(function (opt) {
          var o = el("option", { value: String(opt), text: t(String(opt)) });
          if (String(val) === String(opt)) o.selected = true;
          sel.appendChild(o);
        });
        sel.addEventListener("change", function () {
          var raw = sel.value;
          var found = prop.enum.find(function (v) { return String(v) === raw; });
          onVal(found !== undefined ? found : raw);
        });
        wrap.appendChild(el("label", { text: title }));
        wrap.appendChild(sel);
        return wrap;
      }

      if (prop.type === "boolean") {
        var cb = el("input", { type: "checkbox" });
        cb.checked = Boolean(val);
        cb.addEventListener("change", function () { onVal(cb.checked); });
        wrap.appendChild(el("label", { class: "sbe-row" }, [cb, el("span", { text: title })]));
        return wrap;
      }

      if (prop.type === "number" || prop.type === "integer") {
        var num = el("input", { class: "sbe-input", type: "number", step: prop.type === "integer" ? "1" : "any", value: typeof val === "number" ? val : "" });
        num.addEventListener("input", function () { onVal(num.value === "" ? undefined : Number(num.value)); });
        wrap.appendChild(el("label", { text: title }));
        wrap.appendChild(num);
        return wrap;
      }

      if (prop["x-format"] === "entity-ref" && prop["x-lookup"]) {
        var refType = prop["x-lookup"];
        var inp = el("input", { class: "sbe-input", value: typeof val === "string" ? val : "", placeholder: t("Enter {type} ref", { type: refType }) });
        inp.style.flex = "1";
        inp.addEventListener("input", function () { onVal(inp.value); });
        var qInp = el("input", { class: "sbe-input", placeholder: t("Search {type}…", { type: refType }) });
        qInp.style.width = "160px";
        var resBox = el("div", { class: "sbe-lookup-results" });
        var findBtn = el("button", {
          type: "button",
          class: "sbe-btn",
          text: t("Find"),
          onClick: function () {
            lookup(refType, qInp.value, function (items) {
              resBox.innerHTML = "";
              items.forEach(function (it) {
                resBox.appendChild(el("button", {
                  type: "button",
                  class: "sbe-btn",
                  text: it.label + (it.subtitle ? " (" + it.subtitle + ")" : ""),
                  onClick: function () {
                    inp.value = it.ref;
                    onVal(it.ref);
                    resBox.innerHTML = "";
                  }
                }));
              });
            });
          }
        });
        wrap.appendChild(el("label", { text: title }));
        wrap.appendChild(el("div", { class: "sbe-row" }, lookupUrlTemplate ? [inp, qInp, findBtn] : [inp]));
        wrap.appendChild(resBox);
        return wrap;
      }

      if (prop["x-format"] === "code" || prop["x-format"] === "html") {
        var ta = el("textarea", {
          class: "sbe-textarea" + (prop["x-format"] === "code" ? " sbe-textarea--code" : "")
        });
        ta.value = typeof val === "string" ? val : "";
        ta.addEventListener("input", function () { onVal(ta.value); });
        wrap.appendChild(el("label", { text: title }));
        wrap.appendChild(ta);
        return wrap;
      }

      if (prop.type === "array") {
        var arr = Array.isArray(val) ? val : [];
        var itemSpec = prop.items || {};
        var isObj = itemSpec.type === "object" && itemSpec.properties;
        wrap.appendChild(el("div", { class: "sbe-row", style: "justify-content:space-between" }, [
          el("label", { text: title }),
          el("button", {
            type: "button",
            class: "sbe-btn",
            text: t("+ Add item"),
            onClick: function () {
              arr.push(isObj ? {} : "");
              onVal(arr);
              render();
            }
          })
        ]));
        arr.forEach(function (item, idx) {
          var box = el("div", { class: "sbe-array-item" });
          if (isObj) {
            Object.keys(itemSpec.properties).forEach(function (sk) {
              var subProp = itemSpec.properties[sk];
              var fakeBlock = { data: item };
              box.appendChild(renderField(fakeBlock, sk, subProp, (itemSpec.required || []).indexOf(sk) >= 0, function (sv) {
                item[sk] = sv;
                onVal(arr);
              }));
            });
          } else {
            var si = el("input", { class: "sbe-input", value: typeof item === "string" ? item : JSON.stringify(item) });
            si.addEventListener("input", function () {
              arr[idx] = si.value;
              onVal(arr);
            });
            box.appendChild(si);
          }
          box.appendChild(el("div", { class: "sbe-row" }, [
            el("button", {
              type: "button",
              class: "sbe-btn sbe-btn--danger",
              text: t("Remove item"),
              onClick: function () {
                arr.splice(idx, 1);
                onVal(arr);
                render();
              }
            })
          ]));
          wrap.appendChild(box);
        });
        return wrap;
      }

      var textInp = el("input", { class: "sbe-input", value: typeof val === "string" ? val : (val == null ? "" : JSON.stringify(val)) });
      textInp.addEventListener("input", function () { onVal(textInp.value); });
      wrap.appendChild(el("label", { text: title }));
      wrap.appendChild(textInp);
      return wrap;
    }

    function renderPicture(block, idx) {
      var data = block.data = block.data || {};
      var wrap = el("div", { class: "sbe-field" });
      var image = el("img", { class: "sbe-picture", alt: "" });
      var note = el("p", { class: "sbe-muted", role: "status" });

      function show(text) {
        var address = pictureAddress(data);
        var known = /^(https?:\/\/|\/(?!\/))/.test(address);
        image.hidden = !known;
        if (known) image.src = address;
        else image.removeAttribute("src");
        note.textContent = text || (address || data.media_id ? "" : t("No picture chosen yet."));
      }

      image.addEventListener("error", function () {
        if (!image.getAttribute("src")) return;
        image.hidden = true;
        note.textContent = t("The picture cannot be shown here.");
      });

      var input = el("input", { class: "sbe-input", value: pictureAddress(data), placeholder: t("Address or SpicaMedia reference") });
      input.style.flex = "1";
      input.addEventListener("input", function () {
        var text = input.value.trim();
        var ref = text.charAt(0) === "{" ? mediaReference(text) : null;
        if (text.charAt(0) === "{" && !ref) return show(t("This is not a SpicaMedia reference."));
        setPicture(data, ref ? { media_ref: ref } : text ? { src: text } : {});
        sync();
        show();
      });

      var pick = typeof options.onPickMedia !== "function" ? null : el("button", {
        type: "button",
        class: "sbe-btn",
        text: t("Choose picture"),
        onClick: function () {
          Promise.resolve(options.onPickMedia(idx)).then(function (picture) {
            if (!picture) return;
            setPicture(data, picture);
            input.value = pictureAddress(data);
            sync();
            render();
          });
        }
      });

      wrap.appendChild(el("label", { text: t("Picture") + " *" }));
      wrap.appendChild(image);
      wrap.appendChild(el("div", { class: "sbe-row" }, [input, pick]));
      wrap.appendChild(note);
      show();
      return wrap;
    }

    function render() {
      container.innerHTML = "";
      var root = el("div", { class: "sbe-root" });

      var editTab = el("button", {
        type: "button",
        class: "sbe-tab" + (state.mode === "edit" ? " is-active" : ""),
        text: t("Edit ({count})", { count: blocks.length }),
        onClick: function () { state.mode = "edit"; render(); }
      });
      var prevTab = el("button", {
        type: "button",
        class: "sbe-tab" + (state.mode === "preview" ? " is-active" : ""),
        text: t("Preview JSON"),
        onClick: function () { state.mode = "preview"; render(); }
      });
      root.appendChild(el("div", { class: "sbe-toolbar" }, [
        el("div", { class: "sbe-tabs" }, [editTab, prevTab]),
        el("span", { class: "sbe-muted", text: "SpicaBlocks v" + schema.version + " · rev " + schema.revision })
      ]));

      if (state.mode === "preview") {
        var pre = el("pre", { class: "sbe-textarea sbe-textarea--code", style: "margin:0;white-space:pre-wrap" });
        pre.textContent = JSON.stringify(blocks, null, 2);
        root.appendChild(el("div", { class: "sbe-preview" }, [pre]));
        container.appendChild(root);
        return;
      }

      var listEl = el("div", { class: "sbe-list" });
      if (!blocks.length) {
        listEl.appendChild(el("div", { class: "sbe-empty", text: t("No blocks yet. Add a block below.") }));
      }
      blocks.forEach(function (block, idx) {
        var spec = schema.blocks[block.type];
        var isUnknown = !spec;
        var card = el("div", { class: "sbe-card" + (isUnknown ? " sbe-card--unknown" : ""), "data-editor-block-type": block.type });
        card.appendChild(el("div", { class: "sbe-card-head" }, [
          el("div", { class: "sbe-row" }, [
            el("span", { class: "sbe-card-title", text: t(labelFor(block.type)) }),
            el("span", { class: "sbe-badge", text: isUnknown ? t("preserved custom") : t(labelFor(spec.group || "core")) })
          ]),
          el("div", { class: "sbe-row", style: "gap:4px" }, [
            el("button", { type: "button", class: "sbe-btn", text: state.collapsed[idx] ? t("Expand") : t("Collapse"), onClick: function () { state.collapsed[idx] = !state.collapsed[idx]; render(); } }),
            el("button", { type: "button", class: "sbe-btn", text: "JSON", onClick: function () { state.rawOpen[idx] = !state.rawOpen[idx]; render(); } }),
            el("button", { type: "button", class: "sbe-btn", text: t("Up"), disabled: idx === 0 ? "disabled" : null, onClick: function () { if (idx > 0) { var t = blocks[idx - 1]; blocks[idx - 1] = blocks[idx]; blocks[idx] = t; sync(); render(); } } }),
            el("button", { type: "button", class: "sbe-btn", text: t("Down"), disabled: idx === blocks.length - 1 ? "disabled" : null, onClick: function () { if (idx < blocks.length - 1) { var t = blocks[idx + 1]; blocks[idx + 1] = blocks[idx]; blocks[idx] = t; sync(); render(); } } }),
            el("button", { type: "button", class: "sbe-btn", text: t("Duplicate"), onClick: function () { var d = clone(block); d.id = makeId(d.type); blocks.splice(idx + 1, 0, d); sync(); render(); } }),
            el("button", { type: "button", class: "sbe-btn sbe-btn--danger", text: t("Remove"), onClick: function () { blocks.splice(idx, 1); sync(); render(); } })
          ])
        ]));

        if (!state.collapsed[idx]) {
          var fields = el("div", { class: "sbe-fields" });
          if (state.rawOpen[idx]) {
            var rawTa = el("textarea", { class: "sbe-textarea sbe-textarea--code", readonly: "readonly" });
            rawTa.value = JSON.stringify(block, null, 2);
            fields.appendChild(rawTa);
          } else if (isUnknown) {
            fields.appendChild(el("p", { class: "sbe-muted", text: t("Unknown block type “{type}” is preserved verbatim.", { type: block.type }) }));
          } else {
            var props = (spec.data && spec.data.properties) || {};
            var req = (spec.data && spec.data.required) || [];
            var isPicture = block.type === "image";
            if (isPicture) fields.appendChild(renderPicture(block, idx));
            Object.keys(props).forEach(function (k) {
              if (!isEditable(props, k) || (isPicture && (k === "media_id" || k === "src"))) return;
              fields.appendChild(renderField(block, k, props[k], req.indexOf(k) >= 0, function (v) {
                block.data = block.data || {};
                block.data[k] = v;
                sync();
              }));
            });
          }
          card.appendChild(fields);
        }
        listEl.appendChild(card);
      });
      root.appendChild(listEl);

      // Add block picker
      var available = Object.keys(schema.blocks).filter(function (name) {
        return !allowedList || allowedList.has(name);
      });
      var groups = ["all"];
      available.forEach(function (name) {
        var g = schema.blocks[name].group || "core";
        if (groups.indexOf(g) < 0) groups.push(g);
      });
      var groupSel = el("select", { class: "sbe-select", style: "width:140px" });
      groups.forEach(function (g) {
        var o = el("option", { value: g, text: t(labelFor(g)) });
        if (state.group === g) o.selected = true;
        groupSel.appendChild(o);
      });
      groupSel.addEventListener("change", function () { state.group = groupSel.value; render(); });
      var searchInp = el("input", { class: "sbe-input", style: "width:180px", value: state.search, placeholder: t("Search blocks…") });
      searchInp.addEventListener("input", function () { state.search = searchInp.value; fillPicker(); });

      var grid = el("div", { class: "sbe-picker-grid" });

      // Only the list changes while typing: a full render would take the focus away from the search field.
      function fillPicker() {
        var q = state.search.trim().toLowerCase();
        grid.innerHTML = "";
        available.forEach(function (name) {
          var spec = schema.blocks[name];
          if (state.group !== "all" && (spec.group || "core") !== state.group) return;
          if (q && [name, spec.description || "", t(labelFor(name))].join("\n").toLowerCase().indexOf(q) < 0) return;
          grid.appendChild(el("button", {
            type: "button",
            class: "sbe-btn",
            text: "+ " + t(labelFor(name)),
            onClick: function () {
              var data = name === "image" ? { alt: "" } : spec.example ? clone(spec.example) : {};
              blocks.push({ id: makeId(name), type: name, version: 1, data: data, settings: { width: "content" } });
              sync();
              render();
            }
          }));
        });
      }
      fillPicker();
      root.appendChild(el("div", { class: "sbe-picker" }, [
        el("div", { class: "sbe-row", style: "justify-content:space-between" }, [
          el("strong", { text: t("Add block") }),
          el("div", { class: "sbe-row" }, [groupSel, searchInp])
        ]),
        grid
      ]));

      container.appendChild(root);
    }

    if (target && target.form) {
      target.form.addEventListener("submit", sync);
    }
    sync();
    render();
    return {
      getBlocks: function () { return clone(blocks); },
      setBlocks: function (next) { blocks = Array.isArray(next) ? clone(next) : []; sync(); render(); }
    };
  }

  function autoMount() {
    var nodes = document.querySelectorAll("[data-spica-blocks-editor]");
    nodes.forEach(function (node) {
      if (node.getAttribute("data-sbe-mounted") === "1") return;
      node.setAttribute("data-sbe-mounted", "1");
      var schemaId = node.getAttribute("data-schema-script") || "spica-blocks-schema";
      var schemaEl = document.getElementById(schemaId);
      var schema = schemaEl ? parseJsonSafe(schemaEl.textContent, { version: 1, revision: "1.4", blocks: {} }) : { version: 1, revision: "1.4", blocks: {} };
      var allowedRaw = node.getAttribute("data-allowed-types") || "";
      var allowedTypes = allowedRaw.split(",").map(function (s) { return s.trim(); }).filter(Boolean);
      var textsEl = document.getElementById(node.getAttribute("data-texts-script") || "spica-blocks-texts");
      mount(node, {
        texts: textsEl ? parseJsonSafe(textsEl.textContent, {}) : {},
        target: node.getAttribute("data-target") || "",
        schema: schema,
        allowedTypes: allowedTypes,
        lookupUrl: node.getAttribute("data-lookup-url") || ""
      });
    });
  }

  global.SpicaBlocksEditor = { mount: mount, autoMount: autoMount };
  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", autoMount);
    } else {
      autoMount();
    }
  }
})(typeof window !== "undefined" ? window : globalThis);
