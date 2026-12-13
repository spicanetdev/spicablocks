"""SB01 checks on the built Python package (run after tools/build.py). Standard library only.

* The source contract matches SOURCE.json and the kit's own pinned hashes.
* The wheel installs into a clean virtualenv with no index and no dependencies.
* The kit's conformance suite passes against the installed copy, not the source tree.
* The package API matches the kit, and the shared fixtures render to the pinned reference HTML.
* No module performs network access.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
import venv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CONTRACT = ROOT / "contracts" / "v1"
VERSION = (ROOT / "VERSION").read_text().strip()
WHEEL = ROOT / "dist" / "python" / f"spicablocks-{VERSION}-py3-none-any.whl"


class SourceContractTests(unittest.TestCase):
    def test_source_matches_pins(self):
        subprocess.run([sys.executable, str(ROOT / "tools/build.py"), "--verify"], check=True, capture_output=True)
        source = json.loads((CONTRACT / "SOURCE.json").read_text())
        kit_test = (CONTRACT / "test_spica_blocks_kit.py").read_text()
        for name, digest in source["sha256"].items():
            if name in ("blocks.schema.json", "spica_blocks.py", "SpicaBlocks.tsx", "spica-blocks.css"):
                self.assertIn(f'"{name}": "{digest}"', kit_test, name)

    def test_no_network_or_process_access_in_the_kit(self):
        python = (CONTRACT / "spica_blocks.py").read_text()
        tsx = (CONTRACT / "SpicaBlocks.tsx").read_text()
        for pattern in (r"\burlopen\b", r"\brequests\b", r"\bsocket\b", r"http\.client", r"\bsubprocess\b", r"\beval\("):
            self.assertIsNone(re.search(pattern, python), pattern)
        for pattern in (r"\bfetch\(", r"XMLHttpRequest", r"\beval\(", r"new Function", r"\bwindow\.", r"\bdocument\."):
            self.assertIsNone(re.search(pattern, tsx), pattern)
        # The renderer's only raw-HTML sink is rich_text, whose html the Python side sanitizes (normalize_blocks).
        self.assertEqual(tsx.count("dangerouslySetInnerHTML"), 1)

    def test_fixtures_are_current(self):
        subprocess.run([sys.executable, str(ROOT / "tools/fixtures.py"), "--check"], check=True, capture_output=True)


@unittest.skipUnless(WHEEL.exists(), "build the wheel first: python3 tools/build.py")
class InstalledWheelTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp(prefix="spicablocks-wheel-"))
        venv.EnvBuilder(with_pip=True, clear=True).create(cls.tmp / "venv")
        cls.python = str(cls.tmp / "venv" / "bin" / "python")
        subprocess.run(
            [cls.python, "-m", "pip", "install", "-q", "--no-index", "--no-deps", str(WHEEL)],
            check=True, env={**os.environ, "PIP_DISABLE_PIP_VERSION_CHECK": "1"},
        )
        cls.kit_dir = subprocess.run(
            [cls.python, "-I", "-c", "import spicablocks; print(spicablocks.KIT_DIR)"],
            check=True, capture_output=True, text=True, cwd=cls.tmp,
        ).stdout.strip()

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def run_py(self, code: str, **env) -> str:
        return subprocess.run(
            [self.python, "-I", "-c", code], check=True, capture_output=True, text=True, cwd=self.tmp,
            env={**os.environ, **env},
        ).stdout

    def test_installed_copy_passes_the_kit_conformance_suite(self):
        self.assertNotIn(str(ROOT), self.kit_dir)
        suite = self.tmp / "conformance"
        suite.mkdir(exist_ok=True)
        shutil.copyfile(CONTRACT / "test_spica_blocks_kit.py", suite / "test_spica_blocks_kit.py")
        result = subprocess.run(
            [self.python, "-m", "unittest", "-q", "test_spica_blocks_kit"],
            cwd=suite, capture_output=True, text=True, env={**os.environ, "SPICA_BLOCKS_KIT_PATHS": self.kit_dir},
        )
        self.assertEqual(result.returncode, 0, result.stderr[-3000:])
        # Only the TSX hash check is skipped (the Python package ships no TSX); every Python-side test runs.
        self.assertTrue(result.stderr.rstrip().endswith("OK (skipped=1)"), result.stderr[-500:])
        verbose = subprocess.run(
            [self.python, "-m", "unittest", "-v", "test_spica_blocks_kit"],
            cwd=suite, capture_output=True, text=True, env={**os.environ, "SPICA_BLOCKS_KIT_PATHS": self.kit_dir},
        ).stderr
        self.assertIn("skipped 'Not checked here (not found): SpicaBlocks.tsx'", verbose)

    def test_api_version_and_fixture_html(self):
        out = self.run_py(
            "import json, sys, spicablocks as sb\n"
            "fx = json.load(open(sys.argv[1] if len(sys.argv) > 1 else '" + str(ROOT / "fixtures/v1/all-blocks.json") + "'))\n"
            "blocks, errors = sb.normalize_blocks(fx['blocks'], allowed=sb.BLOCK_TYPES)\n"
            "assert not errors, errors\n"
            "print(json.dumps({'version': sb.__version__, 'format': [sb.VERSION, sb.REVISION], 'types': len(sb.BLOCK_TYPES),"
            " 'resource': sb.resource('blocks.schema.json').name, 'html': sb.render_blocks_html(blocks)}))\n"
        )
        result = json.loads(out)
        self.assertEqual(result["version"], VERSION)
        self.assertEqual(result["format"], [1, "1.3"])
        self.assertEqual(result["types"], 25)
        self.assertEqual(result["resource"], "blocks.schema.json")
        self.assertEqual(result["html"] + "\n", (ROOT / "fixtures/v1/all-blocks.html").read_text())


if __name__ == "__main__":
    unittest.main()
