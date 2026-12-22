#!/usr/bin/env python3
"""Build every SpicaBlocks artifact from the one source contract (contracts/v1). Deterministic, no network.

    python3 tools/build.py            # verify the contract, build dist/, write dist/SHA256SUMS
    python3 tools/build.py --verify   # only check contracts/v1 against SOURCE.json

Artifacts:
  dist/python/spicablocks-<v>-py3-none-any.whl    (Python package ``spicablocks``)
  dist/npm/spicanet-blocks-core-<v>.tgz           (@spicanet/blocks-core: registry, types, schema, fixtures)
  dist/npm/spicanet-blocks-react-<v>.tgz          (@spicanet/blocks-react: SSR-safe renderer and scoped CSS)
"""

from __future__ import annotations

import base64
import hashlib
import json
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CONTRACT = ROOT / "contracts" / "v1"
BUILD = ROOT / "build"
DIST = ROOT / "dist"
VERSION = (ROOT / "VERSION").read_text().strip()
KIT_FILES = ("blocks.schema.json", "spica_blocks.py", "SpicaBlocks.tsx", "spica-blocks.css", "parity-cases.json")
EDITOR_ASSETS = ("spica-blocks-editor.js", "spica-blocks-editor.css", "editor-texts.json")
EPOCH = (1980, 1, 1, 0, 0, 0)


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def verify() -> dict:
    source = json.loads((CONTRACT / "SOURCE.json").read_text())
    actual = {p.name: sha256(p.read_bytes()) for p in sorted(CONTRACT.iterdir()) if p.is_file() and p.name != "SOURCE.json"}
    if actual != source["sha256"]:
        drift = sorted(k for k in set(actual) | set(source["sha256"]) if actual.get(k) != source["sha256"].get(k))
        raise SystemExit(f"contracts/v1 does not match SOURCE.json: {', '.join(drift)}")
    schema = json.loads((CONTRACT / "blocks.schema.json").read_text())
    if schema["version"] != source["format_version"] or schema["revision"] != source["format_revision"]:
        raise SystemExit("blocks.schema.json version/revision differ from SOURCE.json")
    major, minor, _ = VERSION.split(".")
    if f"{major}.{minor}" != schema["revision"]:
        raise SystemExit(f"package {VERSION} must start with the format revision {schema['revision']}")
    return schema


def wheel(schema: dict) -> Path:
    name = f"spicablocks-{VERSION}"
    init = (ROOT / "packages/python/spicablocks/__init__.py").read_text().replace("@VERSION@", VERSION)
    files: dict[str, bytes] = {
        "spicablocks/__init__.py": init.encode(),
        "spicablocks/v1/__init__.py": b"",
        "spicablocks/py.typed": b"",
    }
    for kit in ("spica_blocks.py", "blocks.schema.json", "parity-cases.json", "spica-blocks.css"):
        files[f"spicablocks/v1/{kit}"] = (CONTRACT / kit).read_bytes()
    for asset in EDITOR_ASSETS:
        if (CONTRACT / asset).exists():
            files[f"spicablocks/v1/static/{asset}"] = (CONTRACT / asset).read_bytes()
    info = f"spicablocks-{VERSION}.dist-info"
    files[f"{info}/licenses/LICENSE"] = (ROOT / "LICENSE").read_bytes()
    files[f"{info}/METADATA"] = (
        "Metadata-Version: 2.4\n"
        "Name: spicablocks\n"
        f"Version: {VERSION}\n"
        f"Summary: Spica Blocks content block kit (format v{schema['version']}, revision {schema['revision']})\n"
        "Requires-Python: >=3.10\n"
        "License-Expression: Apache-2.0\n"
        "License-File: LICENSE\n"
    ).encode()
    files[f"{info}/WHEEL"] = b"Wheel-Version: 1.0\nGenerator: spicablocks-tools\nRoot-Is-Purelib: true\nTag: py3-none-any\n"
    record = []
    for path, data in files.items():
        digest = base64.urlsafe_b64encode(hashlib.sha256(data).digest()).rstrip(b"=").decode()
        record.append(f"{path},sha256={digest},{len(data)}")
    record.append(f"{info}/RECORD,,")
    files[f"{info}/RECORD"] = ("\n".join(record) + "\n").encode()
    out = DIST / "python" / f"spicablocks-{VERSION}-py3-none-any.whl"
    out.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for path in sorted(files):
            entry = zipfile.ZipInfo(path, EPOCH)
            entry.external_attr = 0o644 << 16
            entry.compress_type = zipfile.ZIP_DEFLATED
            zf.writestr(entry, files[path])
    return out


def _package_json(name: str, description: str, extra: dict) -> str:
    base = {
        "name": name,
        "version": VERSION,
        "description": description,
        "license": "Apache-2.0",
        "type": "module",
        "repository": {"type": "git", "url": "git+https://github.com/spicanetdev/spicablocks.git"},
    }
    return json.dumps(base | extra, indent=2) + "\n"


def blocks_core(schema: dict) -> Path:
    stage = BUILD / "npm" / "blocks-core"
    shutil.rmtree(stage, ignore_errors=True)
    stage.mkdir(parents=True)
    shutil.copyfile(ROOT / "LICENSE", stage / "LICENSE")
    types = list(schema["blocks"])
    opt_in = [t for t, spec in schema["blocks"].items() if spec.get("x-opt-in")]
    defaults = [t for t in types if t not in opt_in]
    for kit in ("blocks.schema.json", "parity-cases.json"):
        shutil.copyfile(CONTRACT / kit, stage / kit)
    union = " | ".join(json.dumps(t) for t in types)
    (stage / "index.js").write_text(
        "// Generated by tools/build.py from contracts/v1/blocks.schema.json. Do not edit.\n"
        f"export const SPICA_BLOCKS_VERSION = {schema['version']};\n"
        f"export const SPICA_BLOCKS_REVISION = {json.dumps(schema['revision'])};\n"
        f"export const SPICA_BLOCKS_PACKAGE_VERSION = {json.dumps(VERSION)};\n"
        f"export const SPICA_BLOCK_TYPES = Object.freeze({json.dumps(types)});\n"
        f"export const SPICA_OPT_IN_BLOCK_TYPES = Object.freeze({json.dumps(opt_in)});\n"
        f"export const SPICA_DEFAULT_BLOCK_TYPES = Object.freeze({json.dumps(defaults)});\n"
        f"export const SPICA_BLOCKS_SCHEMA = Object.freeze({json.dumps(schema, ensure_ascii=False)});\n"
        "const KNOWN = new Set(SPICA_BLOCK_TYPES);\n"
        "export function isSpicaBlockType(value) {\n  return typeof value === \"string\" && KNOWN.has(value);\n}\n"
    )
    (stage / "index.d.ts").write_text(
        "// Generated by tools/build.py from contracts/v1/blocks.schema.json. Do not edit.\n"
        f"export declare const SPICA_BLOCKS_VERSION: {schema['version']};\n"
        f"export declare const SPICA_BLOCKS_REVISION: {json.dumps(schema['revision'])};\n"
        "export declare const SPICA_BLOCKS_PACKAGE_VERSION: string;\n"
        f"export type SpicaBlockType = {union};\n"
        "export declare const SPICA_BLOCK_TYPES: readonly SpicaBlockType[];\n"
        "export declare const SPICA_OPT_IN_BLOCK_TYPES: readonly SpicaBlockType[];\n"
        "export declare const SPICA_DEFAULT_BLOCK_TYPES: readonly SpicaBlockType[];\n"
        "export declare const SPICA_BLOCKS_SCHEMA: Readonly<Record<string, unknown>>;\n"
        "export interface SpicaBlockEnvelope<T extends string = SpicaBlockType> {\n"
        "  id?: string;\n  type: T;\n  version?: number;\n  data: Record<string, unknown>;\n"
        "  settings?: { width?: string; style?: string } & Record<string, unknown>;\n}\n"
        "export declare function isSpicaBlockType(value: unknown): value is SpicaBlockType;\n"
    )
    (stage / "package.json").write_text(
        _package_json(
            "@spicanet/blocks-core",
            "Spica Blocks contract: block registry, envelope types, schema and parity fixtures",
            {
                "main": "./index.js",
                "types": "./index.d.ts",
                "exports": {
                    ".": {"types": "./index.d.ts", "import": "./index.js"},
                    "./blocks.schema.json": "./blocks.schema.json",
                    "./parity-cases.json": "./parity-cases.json",
                },
                "files": ["index.js", "index.d.ts", "blocks.schema.json", "parity-cases.json"],
                "sideEffects": False,
            },
        )
    )
    return _pack(stage)


def blocks_react() -> Path:
    stage = BUILD / "stage" / "blocks-react"
    out = BUILD / "npm" / "blocks-react"
    for d in (stage, out):
        shutil.rmtree(d, ignore_errors=True)
        d.mkdir(parents=True)
    shutil.copyfile(CONTRACT / "SpicaBlocks.tsx", stage / "SpicaBlocks.tsx")
    shutil.copyfile(CONTRACT / "SpicaBlocksEditor.tsx", stage / "SpicaBlocksEditor.tsx")
    shutil.copyfile(ROOT / "packages/blocks-react/index.ts", stage / "index.ts")
    config = (ROOT / "packages/blocks-react/tsconfig.build.json").read_text()
    config = config.replace("@STAGE@", str(stage)).replace("@OUT@", str(out))
    (stage / "tsconfig.json").write_text(config)
    tsc = ROOT / "node_modules" / ".bin" / "tsc"
    if not tsc.exists():
        raise SystemExit("node_modules missing: run `pnpm install --frozen-lockfile` first")
    subprocess.run([str(tsc), "-p", str(stage / "tsconfig.json")], check=True, cwd=ROOT)
    shutil.copyfile(CONTRACT / "spica-blocks.css", out / "spica-blocks.css")
    shutil.copyfile(CONTRACT / "spica-blocks-editor.css", out / "spica-blocks-editor.css")
    shutil.copyfile(CONTRACT / "editor-texts.json", out / "editor-texts.json")
    shutil.copyfile(ROOT / "LICENSE", out / "LICENSE")
    (out / "package.json").write_text(
        _package_json(
            "@spicanet/blocks-react",
            "Spica Blocks React renderer and universal schema-driven CP block editor",
            {
                "main": "./index.js",
                "types": "./index.d.ts",
                "exports": {
                    ".": {"types": "./index.d.ts", "import": "./index.js"},
                    "./spica-blocks.css": "./spica-blocks.css",
                    "./spica-blocks-editor.css": "./spica-blocks-editor.css",
                    "./editor-texts.json": "./editor-texts.json",
                },
                "files": [
                    "index.js", "index.d.ts",
                    "SpicaBlocks.js", "SpicaBlocks.d.ts",
                    "SpicaBlocksEditor.js", "SpicaBlocksEditor.d.ts",
                    "spica-blocks.css", "spica-blocks-editor.css", "editor-texts.json",
                ],
                "sideEffects": ["*.css"],
                "peerDependencies": {"react": ">=18"},
            },
        )
    )
    return _pack(out)


def browser_assets() -> list[Path]:
    out = DIST / "browser"
    out.mkdir(parents=True, exist_ok=True)
    paths = []
    for asset in EDITOR_ASSETS:
        dest = out / asset
        shutil.copyfile(CONTRACT / asset, dest)
        paths.append(dest)
    return paths


def _pack(stage: Path) -> Path:
    dest = DIST / "npm"
    dest.mkdir(parents=True, exist_ok=True)
    result = subprocess.run(
        ["npm", "pack", "--silent", "--pack-destination", str(dest)],
        cwd=stage, check=True, capture_output=True, text=True,
    )
    return dest / result.stdout.strip().splitlines()[-1]


def main() -> None:
    schema = verify()
    if "--verify" in sys.argv:
        print(f"contracts/v1 matches SOURCE.json (format v{schema['version']} revision {schema['revision']})")
        return
    shutil.rmtree(DIST, ignore_errors=True)
    artifacts = [wheel(schema), blocks_core(schema), blocks_react(), *browser_assets()]
    lines = [f"{sha256(p.read_bytes())}  {p.relative_to(DIST)}" for p in sorted(artifacts)]
    (DIST / "SHA256SUMS").write_text("\n".join(lines) + "\n")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
