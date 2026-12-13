#!/usr/bin/env python3
"""Regenerate the shared fixtures from the source contract (contracts/v1).

fixtures/v1/all-blocks.json: one normalized block per registered type, built from each type's schema ``example``.
Reference blocks are resolved with a title and URL, as a site would. Ids are fixed.
fixtures/v1/all-blocks.html: the Python reference HTML (``render_blocks_html``) of those blocks.
React markup is pinned by tests/ts/package.test.ts in fixtures/v1/all-blocks.react.html.

    python3 tools/fixtures.py          # rewrite
    python3 tools/fixtures.py --check  # fail if the checked-in fixtures differ
"""

from __future__ import annotations

import importlib.util
import json
import sys
from pathlib import Path

# Never write bytecode next to a kit we load (the source contract, or a consumer's read-only checkout).
sys.dont_write_bytecode = True

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "fixtures" / "v1"


def load_kit():
    spec = importlib.util.spec_from_file_location("spica_blocks_source", ROOT / "contracts/v1/spica_blocks.py")
    kit = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(kit)
    return kit


def build() -> dict[str, str]:
    kit = load_kit()
    blocks = []
    for name, spec in kit.SCHEMA["blocks"].items():
        data = dict(spec["example"])
        if name in kit.REF_LOOKUPS:
            data |= {"title": f"Example {name.replace('_', ' ')}", "url": f"https://example.org/{name}"}
        block, errors = kit.validate_block({"id": f"fx-{name.replace('_', '-')}", "type": name, "data": data})
        if errors:
            raise SystemExit(f"{name}: {errors}")
        blocks.append(block)
    return {
        "all-blocks.json": json.dumps(
            {"format_version": kit.VERSION, "format_revision": kit.REVISION, "blocks": blocks},
            indent=2, ensure_ascii=False,
        ) + "\n",
        "all-blocks.html": kit.render_blocks_html(blocks) + "\n",
    }


def main() -> None:
    files = build()
    if "--check" in sys.argv:
        stale = [n for n, text in files.items() if not (OUT / n).exists() or (OUT / n).read_text() != text]
        if stale:
            raise SystemExit(f"stale fixtures (run tools/fixtures.py): {', '.join(stale)}")
        print("fixtures are current")
        return
    OUT.mkdir(parents=True, exist_ok=True)
    for name, text in files.items():
        (OUT / name).write_text(text)
    print(f"wrote {len(files)} fixtures")


if __name__ == "__main__":
    main()
