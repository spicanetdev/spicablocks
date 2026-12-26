#!/usr/bin/env python3
"""List every English text of the block editor, so a project can have it translated.

contracts/v1/editor-texts.json: the fixed texts of both editors, and the names of the blocks, groups, fields and
choices of the schema. A project adds them to its texts for SpicaTranslate and gives the translations to the editor
(`texts` in React, the script `spica-blocks-texts` in a Django template).

    python3 tools/editor_texts.py          # rewrite
    python3 tools/editor_texts.py --check  # fail if the checked-in list differs
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

CONTRACT = Path(__file__).resolve().parents[1] / "contracts" / "v1"
OUT = CONTRACT / "editor-texts.json"


def label(name: str) -> str:
    """The same as labelFor in both editors."""
    return re.sub(r"\b[a-z]", lambda match: match.group(0).upper(), name.replace("_", " "))


def names(properties: dict) -> set[str]:
    found = set()
    for name, prop in properties.items():
        # The same as isEditable in both editors; an array item has no origin of its own.
        if prop.get("x-origin") == "derived" and ("ref" in properties or name.endswith("_ref")):
            continue
        found.add(label(name))
        found |= {str(choice) for choice in prop.get("enum", [])}
        found |= names((prop.get("items") or {}).get("properties") or {})
    return found


def texts() -> list[str]:
    found = {"All", "Core"}
    for source in ("SpicaBlocksEditor.tsx", "spica-blocks-editor.js"):
        found |= set(re.findall(r'\bt\("([^"]+)"', (CONTRACT / source).read_text()))
    for name, spec in json.loads((CONTRACT / "blocks.schema.json").read_text())["blocks"].items():
        found |= {label(name), label(spec.get("group") or "core")} | names(spec["data"].get("properties", {}))
    return sorted(text for text in found if re.search(r"[A-Za-z]", text))


def main() -> None:
    body = json.dumps(texts(), ensure_ascii=False, indent=0) + "\n"
    if "--check" not in sys.argv:
        OUT.write_text(body)
    elif not OUT.exists() or OUT.read_text() != body:
        raise SystemExit("contracts/v1/editor-texts.json is out of date: run python3 tools/editor_texts.py")
    print(f"{len(texts())} editor texts")


if __name__ == "__main__":
    main()
