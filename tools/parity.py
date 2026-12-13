#!/usr/bin/env python3
"""SB02 kit-level parity of one consumer's vendored copy against this library. Read-only on the consumer.

    python3 tools/parity.py <consumer-kit-dir> [--tsx <consumer SpicaBlocks.tsx>] [--json]

Compares, for the vendored copy:
- revision and file hashes (contracts/v1/SOURCE.json);
- normalized fixture blocks and reference HTML (Python);
- server markup of every fixture block (TSX, when given).

Exit status 0 means parity. Adapter-level parity (the consumer's own wrappers and fixtures) is proven in the
consumer during its switch.
"""

from __future__ import annotations

import hashlib
import importlib.util
import json
import subprocess
import sys
from pathlib import Path

# Never write bytecode next to a kit we load (the source contract, or a consumer's read-only checkout).
sys.dont_write_bytecode = True

ROOT = Path(__file__).resolve().parents[1]
SOURCE = json.loads((ROOT / "contracts/v1/SOURCE.json").read_text())
FIXTURES = ROOT / "fixtures" / "v1"


def main(argv: list[str]) -> int:
    kit_dir = Path(argv[1]).resolve()
    tsx = Path(argv[argv.index("--tsx") + 1]).resolve() if "--tsx" in argv else None
    report: dict = {"kit_dir": str(kit_dir), "files": {}, "checks": {}}
    for name in ("blocks.schema.json", "spica_blocks.py"):
        path = kit_dir / name
        report["files"][name] = (
            "missing" if not path.exists()
            else "identical" if hashlib.sha256(path.read_bytes()).hexdigest() == SOURCE["sha256"][name] else "differs"
        )
    if tsx:
        report["files"]["SpicaBlocks.tsx"] = (
            "identical" if hashlib.sha256(tsx.read_bytes()).hexdigest() == SOURCE["sha256"]["SpicaBlocks.tsx"] else "differs"
        )
    schema = json.loads((kit_dir / "blocks.schema.json").read_text())
    report["revision"] = schema.get("revision")
    spec = importlib.util.spec_from_file_location("consumer_spica_blocks", kit_dir / "spica_blocks.py")
    kit = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(kit)
    fixture = json.loads((FIXTURES / "all-blocks.json").read_text())["blocks"]
    known = [b for b in fixture if b["type"] in kit.BLOCK_TYPES]
    report["checks"]["types_known"] = f"{len(known)}/{len(fixture)}"
    blocks, errors = kit.normalize_blocks(fixture, allowed=kit.BLOCK_TYPES)
    report["checks"]["normalized_equal"] = not errors and blocks == fixture
    report["checks"]["html_equal"] = kit.render_blocks_html(blocks) + "\n" == (FIXTURES / "all-blocks.html").read_text()
    if tsx:
        markup = subprocess.run(
            ["node", str(ROOT / "tools/parity.mjs"), str(tsx)], check=True, capture_output=True, text=True
        ).stdout
        report["checks"]["react_markup_equal"] = markup == (FIXTURES / "all-blocks.react.html").read_text()
    report["parity"] = all(v == "identical" for v in report["files"].values()) and all(
        v is True or v == f"{len(fixture)}/{len(fixture)}" for v in report["checks"].values()
    )
    print(json.dumps(report, indent=None if "--json" in argv else 2))
    return 0 if report["parity"] else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
