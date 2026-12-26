"""Spica Blocks v1 kit conformance: the copy is unchanged and behaves like the reference.

Copy this file unchanged next to the site's tests (e.g. ``tests/test_spica_blocks_kit.py``). It finds the kit files in
its own directory, in the directories listed in the ``SPICA_BLOCKS_KIT_PATHS`` environment variable
(``os.pathsep``-separated) or in the Django setting ``SPICA_BLOCKS_KIT_PATHS`` (a list). ``spica_blocks.py`` and
``blocks.schema.json`` must be found; ``SpicaBlocks.tsx`` and ``spica-blocks.css`` are checked when found (a backend
container without the frontend tree skips them).

Source of truth: SpicaSEO ``backend/contracts/spica_blocks/v1``. To change the kit, change it there, update
``EXPECTED_SHA256`` (SpicaSEO's own run of this test names the new values) and copy the files to the sites.
"""

from __future__ import annotations

import hashlib
import importlib.util
import json
import os
import re
import unittest
from html import unescape
from pathlib import Path

KIT_VERSION = 1
KIT_REVISION = "1.5"
EXPECTED_SHA256 = {
    "blocks.schema.json": "073f0d7e72fd85d79f844eed63e5fdd04d6f7628f694cf3f39b61cc9c1420386",
    "spica_blocks.py": "363fb2ebbaa5b9cb80b53271488aabe62af4dd1bc1dcd31c74d6f08682525635",
    "SpicaBlocks.tsx": "663985ef8ffe38aaf88a773afeb5a2a1d70bcc5e20bd2e9302c6f065b41aace7",
    "spica-blocks.css": "463504283528c0d5b65fdcafbabd233a9304f14de1200e44a0b521b02f2f4878",
}
REQUIRED = ("blocks.schema.json", "spica_blocks.py")


def _search_dirs() -> list[Path]:
    dirs = [Path(__file__).resolve().parent]
    dirs += [Path(p) for p in os.environ.get("SPICA_BLOCKS_KIT_PATHS", "").split(os.pathsep) if p]
    try:
        from django.conf import settings

        if settings.configured:
            dirs += [Path(p) for p in getattr(settings, "SPICA_BLOCKS_KIT_PATHS", []) or []]
    except ImportError:  # the kit does not need Django
        pass
    return dirs


def find(name: str) -> Path | None:
    for directory in _search_dirs():
        candidate = directory / name
        if candidate.is_file():
            return candidate
    return None


def load_kit():
    path = find("spica_blocks.py")
    if path is None:
        raise AssertionError("spica_blocks.py not found; set SPICA_BLOCKS_KIT_PATHS.")
    spec = importlib.util.spec_from_file_location("spica_blocks_kit_under_test", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class SpicaBlocksKitTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.kit = load_kit()

    def test_files_are_unchanged_copies(self):
        missing = []
        for name, expected in EXPECTED_SHA256.items():
            path = find(name)
            if path is None:
                self.assertNotIn(name, REQUIRED, f"{name} not found; set SPICA_BLOCKS_KIT_PATHS.")
                missing.append(name)
                continue
            digest = hashlib.sha256(path.read_bytes()).hexdigest()
            self.assertEqual(
                digest,
                expected,
                f"{path} differs from Spica Blocks v{KIT_VERSION}; copy it unchanged.",
            )
        if missing:
            self.skipTest(f"Not checked here (not found): {', '.join(missing)}")

    def test_version_and_types(self):
        self.assertEqual(self.kit.VERSION, KIT_VERSION)
        self.assertEqual(self.kit.SCHEMA["version"], KIT_VERSION)
        self.assertEqual(self.kit.REVISION, KIT_REVISION)
        self.assertEqual(self.kit.OPT_IN_TYPES, frozenset({"api_example", "artist_card", "chart", "code", "comparison_table", "course_summary", "curriculum", "destination_card", "diagram", "embed", "event_card", "event_schedule", "feature_grid", "itinerary", "job_card", "label_card", "lead_form_ref", "lineup", "live_metrics", "map", "mix_card", "offer_card", "opening_hours", "pricing_table", "product_card", "property_card", "provider_card", "release_card", "score_breakdown", "testimonial", "ticket_offer", "tracklist", "transport_option", "verdict", "version_availability"}))
        for name in self.kit.OPT_IN_TYPES:
            self.assertNotIn(name, self.kit.DEFAULT_BLOCK_TYPES)
            self.assertIn(name, self.kit.BLOCK_TYPES)
        for name in (
            "rich_text",
            "heading",
            "unordered_list",
            "table",
            "faq",
            "callout",
            "place_card",
            "source_list",
        ):
            self.assertIn(name, self.kit.BLOCK_TYPES)
        self.assertEqual(self.kit.REF_LOOKUPS["place_card"], "place")

    def test_every_example_validates_and_renders(self):
        for name, spec in self.kit.SCHEMA["blocks"].items():
            with self.subTest(block=name):
                self.assertTrue(spec["description"])
                for prop in spec["data"].get("properties", {}).values():
                    self.assertIn(prop.get("x-origin"), {"ai_generated", "derived"})
                block, errors = self.kit.validate_block({"type": name, "data": spec["example"]})
                self.assertEqual(errors, [])
                self.assertEqual(set(block), {"id", "type", "version", "data", "settings"})
                self.assertEqual(block["version"], KIT_VERSION)
                rendered = self.kit.render_block_html(block)
                if name in self.kit.REF_LOOKUPS:
                    self.assertEqual(rendered, "", "an unresolved reference is not rendered")
                    resolved = {
                        **block,
                        "data": {
                            **block["data"],
                            "title": "A place",
                            "url": "https://example.org/p",
                        },
                    }
                    self.assertIn("A place", self.kit.render_block_html(resolved))
                else:
                    self.assertTrue(rendered)

    def test_unsafe_markup_is_removed(self):
        raw = '<p onclick="x()">Hi <script>alert(1)</script><a href="javascript:alert(1)">a</a><a href="https://ok.example/">b</a></p><iframe src="x"></iframe><img src=x onerror=alert(1)>'
        for profile in ("text", "body"):
            clean = self.kit.sanitize_html(raw, profile)
            for bad in (
                "script",
                "onclick",
                "javascript:",
                "iframe",
                "onerror",
                "<img",
            ):
                self.assertNotIn(bad, clean)
            self.assertIn('href="https://ok.example/"', clean)
        self.assertEqual(self.kit.sanitize_html("<h1>T</h1>", "body"), "<h2>T</h2>")
        self.assertNotIn("<h2", self.kit.sanitize_html("<h2>T</h2>", "text"))
        block, _ = self.kit.validate_block({"type": "rich_text", "data": {"html": raw}})
        self.assertNotIn("script", block["data"]["html"])
        block, _ = self.kit.validate_block(
            {"type": "callout", "data": {"tone": "tip", "body": "<b>Go</b> early"}}
        )
        self.assertEqual(block["data"]["body"], "Go early")

    def test_invalid_blocks_are_refused(self):
        cases = [
            {"type": "spica-no-such-block", "data": {}},
            {"type": "heading", "data": {"text": "T", "level": 1}},
            {"type": "heading", "data": {"text": "T", "level": 2, "extra": 1}},
            {"type": "table", "data": {"header": ["a", "b"], "rows": [["1"]]}},
            {"type": "rich_text", "data": {"html": "<script>x</script>"}},
            {"type": "place_card", "data": {"ref": "has spaces"}},
            {"type": "image", "data": {"alt": "No source"}},
            {"type": "heading", "version": 2, "data": {"text": "T", "level": 2}},
            "not a block",
        ]
        for case in cases:
            with self.subTest(case=case):
                block, errors = self.kit.validate_block(case)
                self.assertIsNone(block)
                self.assertTrue(
                    errors and all(e["path"] == "" or e["path"].startswith("/") for e in errors)
                )
        block, errors = self.kit.validate_block(
            {"type": "faq", "data": {"items": [{"question": "q", "answer": "a"}]}},
            allowed={"heading"},
        )
        self.assertIsNone(block)
        self.assertEqual(errors[0]["code"], "unknown_block")
        clean, errors = self.kit.normalize_blocks(
            [{"type": "divider", "data": {}}, {"type": "nope", "data": {}}]
        )
        self.assertEqual([b["type"] for b in clean], ["divider"])
        self.assertTrue(errors[0]["path"].startswith("/1"))

    def test_html_round_trip(self):
        blocks = [
            {"type": "heading", "data": {"text": "What happened", "level": 2}},
            {
                "type": "rich_text",
                "data": {
                    "html": '<p>One <strong>two</strong> <a href="https://example.org/">three</a>.</p>'
                },
            },
            {"type": "unordered_list", "data": {"items": ["a", "b"]}},
            {
                "type": "table",
                "data": {"header": ["From", "To"], "rows": [["Sanur", "Penida"]]},
            },
            {"type": "divider", "data": {}},
            {
                "type": "code",
                "data": {
                    "code": "if a < b:\n    print('<b>&amp;</b>')",
                    "language": "python",
                    "filename": "check.py",
                    "caption": "Compare two values.",
                },
            },
            {"type": "code", "data": {"code": "ls -la"}},
        ]
        html = self.kit.render_blocks_html(blocks)
        back = self.kit.html_to_blocks(html)
        self.assertEqual([b["type"] for b in back], [b["type"] for b in blocks])
        self.assertEqual(back[3]["data"]["header"], ["From", "To"])
        self.assertEqual(back[5]["data"], blocks[5]["data"])
        self.assertEqual(back[6]["data"], {"code": "ls -la", "language": "text"})
        self.assertEqual(
            [b["type"] for b in self.kit.html_to_blocks("First.\n\nSecond.")],
            ["rich_text"],
        )

    def test_code_is_verbatim_escaped_and_normalized(self):
        raw = "\r\n\n  if x < 1:\x00\r\n\treturn '<script>alert(1)</script>'   \n\n"
        block, errors = self.kit.validate_block(
            {
                "type": "code",
                "data": {"code": raw, "language": " PY ", "caption": "<i>Hi</i>"},
            }
        )
        self.assertEqual(errors, [])
        self.assertEqual(
            block["data"],
            {
                "code": "  if x < 1:\n\treturn '<script>alert(1)</script>'",
                "language": "python",
                "caption": "Hi",
            },
        )
        html = self.kit.render_block_html(block)
        self.assertTrue(html.startswith('<figure class="sb-block sb-code">'))
        self.assertIn('<pre><code class="language-python">', html)
        self.assertIn("&lt;script&gt;alert(1)&lt;/script&gt;", html)
        self.assertNotIn("<script", html)
        for language, expected in (
            ("klingon", "text"),
            ("", "text"),
            ("yml", "yaml"),
            ("Bash", "bash"),
        ):
            data = {"code": "x", "language": language}
            block, _ = self.kit.validate_block({"type": "code", "data": data})
            self.assertEqual(block["data"]["language"], expected)
        block, _ = self.kit.validate_block({"type": "code", "data": {"code": "x"}})
        self.assertEqual(block["data"]["language"], "text")
        for data in ({"code": "x" * 8001}, {"code": " \n\t "}, {"language": "python"}):
            with self.subTest(data=data):
                self.assertIsNone(self.kit.validate_block({"type": "code", "data": data})[0])

    def test_code_is_not_text_and_is_opt_in_for_html(self):
        block, _ = self.kit.validate_block(
            {
                "type": "code",
                "data": {
                    "code": "one two three four five",
                    "filename": "a.sh",
                    "caption": "Two words",
                },
            }
        )
        self.assertEqual(self.kit.word_count([block]), 2)
        self.assertEqual(self.kit.text_paths(block), [(("data", "caption"), "Two words")])
        self.assertEqual(self.kit.code_text([block]), [(0, "one two three four five")])
        html = "<p>Run it:</p><pre><code>make test</code></pre>"
        self.assertEqual([b["type"] for b in self.kit.html_to_blocks(html)], ["rich_text", "code"])
        kept = self.kit.html_to_blocks(html, allowed={"rich_text"})
        self.assertEqual([b["type"] for b in kept], ["rich_text"])
        self.assertIn("make test", kept[0]["data"]["html"])
        clean = self.kit.sanitize_html(
            '<code class="language-go evil" onclick="x">a</code>', "body"
        )
        self.assertEqual(clean, '<code class="language-go">a</code>')

    def _chart(self, **changes):
        data = dict(self.kit.SCHEMA["blocks"]["chart"]["example"])
        data.update(changes)
        return {
            "type": "chart",
            "data": {k: v for k, v in data.items() if v is not None},
        }

    def _diagram(self, **changes):
        data = dict(self.kit.SCHEMA["blocks"]["diagram"]["example"])
        data.update(changes)
        return {"type": "diagram", "data": data}

    def test_chart_rules(self):
        one = [{"name": "A", "values": [1, 2, 3]}]
        pie = {"kind": "pie", "unit": "%", "categories": ["x", "y"]}
        bad = {
            "unequal lengths": {"series": [{"name": "A", "values": [1, 2]}]},
            "text as a number": {"series": [{"name": "A", "values": [1, "2", 3]}]},
            "null point": {"series": [{"name": "A", "values": [1, None, 3]}]},
            "boolean": {"series": [{"name": "A", "values": [1, True, 3]}]},
            "not a number": {"series": [{"name": "A", "values": [1, float("nan"), 3]}]},
            "infinite": {"series": [{"name": "A", "values": [1, float("inf"), 3]}]},
            "huge": {"series": [{"name": "A", "values": [1, 10**400, 3]}]},
            "duplicate category": {"categories": ["a", "a", "b"], "series": one},
            "duplicate series": {"series": [one[0], one[0]]},
            "two units": {"unit": "USD and EUR", "series": one},
            "series unit": {"series": [{"name": "A", "values": [1, 2, 3], "unit": "USD"}]},
            "unknown kind": {"kind": "radar", "series": one},
            "no source": {"source_url": None, "series": one},
            "unsafe source": {"source_url": "javascript:alert(1)", "series": one},
            "no year": {"as_of": "recently", "series": one},
            "negative area": {
                "kind": "area",
                "series": [{"name": "A", "values": [1, -2, 3]}],
            },
            "negative part": {**pie, "series": [{"name": "A", "values": [120, -20]}]},
            "two series pie": {
                **pie,
                "series": [
                    {"name": "A", "values": [60, 40]},
                    {"name": "B", "values": [60, 40]},
                ],
            },
            "not a whole": {**pie, "series": [{"name": "A", "values": [60, 20]}]},
            "nothing": {
                **pie,
                "unit": "USD",
                "series": [{"name": "A", "values": [0, 0]}],
            },
            "too many parts": {
                **pie,
                "categories": [str(i) for i in range(9)],
                "series": [{"name": "A", "values": [10, 10, 10, 10, 10, 10, 10, 10, 20]}],
            },
            "stacked line": {
                "kind": "line",
                "stacked": True,
                "series": [one[0], {"name": "B", "values": [1, 2, 3]}],
            },
            "stack of one": {"stacked": True, "series": one},
            "stack over 100": {
                "stacked": True,
                "unit": "%",
                "series": [
                    {"name": "A", "values": [90, 2, 3]},
                    {"name": "B", "values": [20, 2, 3]},
                ],
            },
            "too many categories": {
                "categories": [str(i) for i in range(25)],
                "series": [{"name": "A", "values": list(range(25))}],
            },
        }
        for name, changes in bad.items():
            with self.subTest(name):
                block, errors = self.kit.validate_block(self._chart(**changes))
                self.assertIsNone(block)
                self.assertTrue(errors)
        good = {
            "negative line": {
                "kind": "line",
                "series": [{"name": "A", "values": [1, -2.5, 3]}],
            },
            "rounded whole": {**pie, "series": [{"name": "A", "values": [66.7, 33.4]}]},
            "parts in a unit": {
                **pie,
                "unit": "USD",
                "series": [{"name": "A", "values": [3, 4]}],
            },
            "stacked": {
                "stacked": True,
                "unit": "users",
                "series": [one[0], {"name": "B", "values": [4, 5, 6]}],
            },
        }
        for name, changes in good.items():
            with self.subTest(name):
                self.assertEqual(self.kit.validate_block(self._chart(**changes))[1], [])

    def test_diagram_rules(self):
        nodes = [
            {"id": "a", "label": "A"},
            {"id": "b", "label": "B"},
            {"id": "c", "label": "C"},
        ]
        ring = [
            {"from": "a", "to": "b"},
            {"from": "b", "to": "c"},
            {"from": "c", "to": "a"},
        ]
        chain = ring[:2]
        bad = {
            "unknown id": {"edges": [{"from": "client", "to": "nowhere"}]},
            "duplicate id": {"nodes": [*nodes, nodes[0]], "edges": chain},
            "bad id": {
                "nodes": [{"id": "a b", "label": "A"}, nodes[1]],
                "edges": [{"from": "a b", "to": "b"}],
            },
            "duplicate edge": {"nodes": nodes, "edges": [*chain, chain[0]]},
            "edge to itself": {
                "nodes": nodes,
                "edges": [*chain, {"from": "a", "to": "a"}],
            },
            "loose node": {"nodes": nodes, "edges": chain[:1]},
            "flow with a loop": {"nodes": nodes, "edges": ring},
            "cycle not closed": {"kind": "cycle", "nodes": nodes, "edges": chain},
            "two rings": {
                "kind": "cycle",
                "nodes": [
                    *nodes,
                    {"id": "d", "label": "D"},
                    {"id": "e", "label": "E"},
                    {"id": "f", "label": "F"},
                ],
                "edges": [
                    *ring,
                    {"from": "d", "to": "e"},
                    {"from": "e", "to": "f"},
                    {"from": "f", "to": "d"},
                ],
            },
            "two roots": {
                "kind": "hierarchy",
                "nodes": nodes,
                "edges": [{"from": "a", "to": "c"}, {"from": "b", "to": "c"}],
            },
            "hierarchy in a loop": {"kind": "hierarchy", "nodes": nodes, "edges": ring},
            "comparison chain": {"kind": "comparison", "nodes": nodes, "edges": chain},
            "columns elsewhere": {
                "column_labels": ["Before", "After"],
                "nodes": nodes,
                "edges": chain,
            },
            "too many nodes": {
                "nodes": [{"id": f"n{i}", "label": "N"} for i in range(13)],
                "edges": [{"from": f"n{i}", "to": f"n{i + 1}"} for i in range(12)],
            },
            "long label": {
                "nodes": [{"id": "a", "label": "x" * 61}, nodes[1]],
                "edges": chain[:1],
            },
        }
        for name, changes in bad.items():
            with self.subTest(name):
                block, errors = self.kit.validate_block(self._diagram(**changes))
                self.assertIsNone(block)
                self.assertTrue(errors)
        good = {
            "cycle": {"kind": "cycle", "nodes": nodes, "edges": ring},
            "hierarchy": {
                "kind": "hierarchy",
                "nodes": nodes,
                "edges": [{"from": "a", "to": "b"}, {"from": "a", "to": "c"}],
            },
            "comparison": {
                "kind": "comparison",
                "column_labels": ["Before", "After"],
                "nodes": [*nodes, {"id": "d", "label": "D"}],
                "edges": [{"from": "a", "to": "b"}, {"from": "c", "to": "d"}],
            },
            "flow that joins": {
                "nodes": nodes,
                "edges": [{"from": "a", "to": "c"}, {"from": "b", "to": "c"}],
            },
        }
        for name, changes in good.items():
            with self.subTest(name):
                self.assertEqual(self.kit.validate_block(self._diagram(**changes))[1], [])

    def test_chart_and_diagram_html(self):
        block, _ = self.kit.validate_block(
            self._chart(
                title="<b>Title</b> & co",
                categories=["<i>a</i>", "b", "c"],
                caption="A note.",
            )
        )
        html = self.kit.render_block_html(block, {"chartAsOf": "stand"})
        self.assertTrue(html.startswith('<figure class="sb-block sb-chart sb-chart--column">'))
        self.assertIn("<figcaption>Title &amp; co</figcaption>", html)
        self.assertNotIn("<i>", html)
        self.assertIn('<th scope="row">a</th><td>71%</td><td>48%</td>', html)
        self.assertIn("<td>55.5%</td>", html)
        self.assertIn('href="https://example.org/broadband-report" rel="nofollow noopener"', html)
        self.assertIn("stand March 2025", html)
        self.assertNotIn("<svg", html)

        flow, _ = self.kit.validate_block(self._diagram())
        html = self.kit.render_block_html(flow)
        self.assertIn('<ol class="sb-diagram__steps">', html)
        self.assertLess(html.index("Your device"), html.index("VPN server"))
        self.assertIn("→ VPN server (encrypted)", html)
        cycle, _ = self.kit.validate_block(
            self._diagram(
                kind="cycle",
                nodes=[{"id": i, "label": i.upper()} for i in "abc"],
                edges=[
                    {"from": "b", "to": "c"},
                    {"from": "a", "to": "b"},
                    {"from": "c", "to": "a"},
                ],
            )
        )
        order = self.kit.render_block_html(cycle)
        self.assertLess(order.index("<strong>A</strong>"), order.index("<strong>B</strong>"))
        self.assertIn('<strong>C</strong> <span class="sb-diagram__next">→ A</span>', order)
        tree, _ = self.kit.validate_block(
            self._diagram(
                kind="hierarchy",
                nodes=[{"id": i, "label": i.upper()} for i in "abc"],
                edges=[{"from": "a", "to": "b"}, {"from": "a", "to": "c"}],
            )
        )
        self.assertIn(
            "<ol><li><strong>B</strong></li><li><strong>C</strong></li></ol>",
            self.kit.render_block_html(tree),
        )

    def test_chart_and_diagram_fall_back_in_html_to_blocks(self):
        rendered = self.kit.render_blocks_html([self._chart(caption="A note."), self._diagram()])
        back = self.kit.html_to_blocks(rendered)
        self.assertEqual([b["type"] for b in back], ["table", "rich_text", "rich_text"])
        table = back[0]["data"]
        self.assertEqual(table["caption"], "Share of households with broadband")
        self.assertEqual(table["header"], ["Year", "Urban", "Rural"])
        self.assertEqual(table["rows"][2], ["2024", "78%", "55.5%"])
        self.assertIn('rel="nofollow noopener"', back[1]["data"]["html"])
        self.assertIn("<li><strong>VPN server</strong>", back[2]["data"]["html"])
        self.assertNotIn(
            "chart",
            [b["type"] for b in self.kit.html_to_blocks(rendered, allowed={"chart"})],
        )

    def test_chart_and_diagram_text(self):
        chart, _ = self.kit.validate_block(self._chart())
        paths = dict(self.kit.text_paths(chart))
        self.assertEqual(paths["data", "title"], "Share of households with broadband")
        self.assertEqual(paths["data", "categories", 0], "2022")
        self.assertEqual(paths["data", "series", 1, "name"], "Rural")
        for path in (
            ("data", "kind"),
            ("data", "source_url"),
            ("data", "source_title"),
            ("data", "as_of"),
        ):
            self.assertNotIn(path, paths)
        diagram, _ = self.kit.validate_block(self._diagram())
        paths = dict(self.kit.text_paths(diagram))
        self.assertEqual(paths["data", "nodes", 0, "label"], "Your device")
        self.assertEqual(paths["data", "edges", 0, "label"], "encrypted")
        self.assertNotIn(("data", "nodes", 0, "id"), paths)
        self.assertNotIn(("data", "edges", 0, "from"), paths)
        self.assertEqual(
            self.kit.sanitize_html(
                '<a href="https://x.example/" rel="nofollow Evil noopener">x</a>'
            ),
            '<a href="https://x.example/" rel="nofollow noopener">x</a>',
        )

    def _embed(self, **changes):
        data = dict(self.kit.SCHEMA["blocks"]["embed"]["example"])
        data.update(changes)
        return {"type": "embed", "data": {k: v for k, v in data.items() if v is not None}}

    def _map(self, **changes):
        data = dict(self.kit.SCHEMA["blocks"]["map"]["example"])
        data.update(changes)
        return {"type": "map", "data": {k: v for k, v in data.items() if v is not None}}

    def test_embed_and_map_are_additive_and_opt_in(self):
        for name in ("embed", "map"):
            self.assertIn(name, self.kit.OPT_IN_TYPES)
            self.assertNotIn(name, self.kit.DEFAULT_BLOCK_TYPES)
        self.assertEqual(
            set(self.kit.EMBED_PROVIDERS),
            {"youtube", "vimeo", "spotify", "soundcloud", "apple_music", "mixcloud"},
        )
        # a site that lists neither never gets them
        block, errors = self.kit.validate_block(self._embed(), allowed={"rich_text"})
        self.assertIsNone(block)
        self.assertEqual(errors[0]["code"], "unknown_block")

    def test_embed_normalizes_and_renders_a_sandboxed_player(self):
        block, errors = self.kit.validate_block(
            self._embed(title="<b>A</b> \"title\" & more", caption="<i>Watch</i> it", start=90)
        )
        self.assertEqual(errors, [])
        self.assertEqual(block["data"]["title"], 'A "title" & more')
        self.assertEqual(block["data"]["caption"], "Watch it")
        html = self.kit.render_block_html(block)
        self.assertTrue(
            html.startswith(
                '<figure class="sb-block sb-embed sb-embed--youtube sb-embed--16-9">'
                '<div class="sb-embed__frame"><iframe srcdoc="&lt;!doctype html&gt;'
            )
        )
        # nothing is asked from the provider until the visitor follows the one link inside the frame
        self.assertNotIn("<iframe src=", html)
        self.assertEqual(
            self._cover_link(html), "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=90"
        )
        self.assertIn(
            '<p class="sb-embed__note">Press to load it from YouTube, which can then set cookies.</p>', html
        )
        for part in (
            'title="A &quot;title&quot; &amp; more"',
            'loading="lazy"',
            'sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"',
            'referrerpolicy="strict-origin-when-cross-origin"',
            'allow="encrypted-media; fullscreen; picture-in-picture"',
            '<p class="sb-embed__link"><a href="https://www.youtube.com/watch?v=dQw4w9WgXcQ" '
            'rel="nofollow noopener" target="_blank">Open on YouTube</a></p>',
            "<figcaption>Watch it</figcaption>",
        ):
            self.assertIn(part, html)
        self.assertEqual(html.count("<iframe"), 1)
        # no iframe without embeds: only the link and the caption
        link = self.kit.render_block_html(block, embeds=False)
        self.assertNotIn("iframe", link)
        self.assertIn('sb-embed--link"><p class="sb-embed__link"><a href="https://www.youtube.com/', link)
        self.assertIn("Open on YouTube: A &quot;title&quot; &amp; more</a>", link)
        self.assertEqual(self.kit.render_blocks_html([block], embeds=False), link)
        self.assertEqual(self.kit.render_blocks_html([block]), html)
        # labels: the link text is the site's
        self.assertIn(
            ">Ouvrir sur YouTube</a>",
            self.kit.render_block_html(block, {"embedOpen": "Ouvrir sur {provider}"}),
        )

    def _cover_link(self, html):
        """The address behind the frame: what the browser reads from its `srcdoc`."""
        page = unescape(re.search(r'<iframe srcdoc="([^"]*)"', html).group(1))
        links = re.findall(r'<a href="([^"]*)" referrerpolicy="strict-origin-when-cross-origin">', page)
        self.assertEqual((len(links), page.count("<a "), page.count("<script")), (1, 1, 0))
        return unescape(links[0])

    def test_the_title_cannot_leave_the_page_in_the_frame(self):
        block, _ = self.kit.validate_block(self._embed())
        block["data"]["title"] = '"><script>alert(1)</script>'
        page = unescape(re.search(r'<iframe srcdoc="([^"]*)"', self.kit.render_block_html(block)).group(1))
        self.assertIn("&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;</a>", page)
        self.assertNotIn("<script", page)

    def test_embed_player_address_comes_from_the_registry_not_the_data(self):
        block, _ = self.kit.validate_block(
            self._embed(provider="spotify", url="https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT?si=x", aspect="audio")
        )
        html = self.kit.render_block_html(block)
        self.assertEqual(self._cover_link(html), "https://open.spotify.com/embed/track/4cOdK2wGLETKBW3PvgPWqT")
        self.assertNotIn("si=x", html.split("</iframe>")[0])
        self.assertIn("sb-embed--spotify sb-embed--audio", html)
        # an aspect the data names wins, a missing one comes from the registry
        wide, _ = self.kit.validate_block(self._embed(aspect="4:3"))
        self.assertIn("sb-embed--4-3", self.kit.render_block_html(wide))
        plain, _ = self.kit.validate_block(self._embed(aspect=None))
        self.assertIn("sb-embed--16-9", self.kit.render_block_html(plain))
        # a block that no longer passes the registry is not rendered (a hand-edited store, a newer copy)
        forged = {**block, "data": {**block["data"], "url": "https://evil.example/x"}}
        self.assertEqual(self.kit.render_block_html(forged), "")
        self.assertEqual(self.kit.render_block_html({**block, "data": {**block["data"], "provider": "vimeo"}}), "")

    def test_embed_rules(self):
        bad = {
            "unlisted host": {"url": "https://www.dailymotion.com/video/x7tgad0"},
            "http": {"url": "http://www.youtube.com/watch?v=dQw4w9WgXcQ"},
            "javascript": {"url": "javascript:alert(1)"},
            "protocol relative": {"url": "//www.youtube.com/watch?v=dQw4w9WgXcQ"},
            "user info": {"url": "https://www.youtube.com@evil.example/watch?v=dQw4w9WgXcQ"},
            "redirect": {"url": "https://www.youtube.com/redirect?q=https://evil.example&v=dQw4w9WgXcQ"},
            "bad id": {"url": "https://www.youtube.com/watch?v=short"},
            "provider is not the host": {"provider": "vimeo"},
            "unknown provider": {"provider": "tiktok"},
            "no url": {"url": None},
            "no title": {"title": None},
            "empty title": {"title": "  "},
            "long url": {"url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ&" + "a" * 600},
            "unknown aspect": {"aspect": "21:9"},
            "negative start": {"start": -1},
            "start as text": {"start": "90"},
            "start as float": {"start": 1.5},
            "huge start": {"start": 360000},
            "extra field": {"html": "<iframe></iframe>"},
            "caption too long": {"caption": "x" * 301},
        }
        for name, changes in bad.items():
            with self.subTest(name):
                block, errors = self.kit.validate_block(self._embed(**changes))
                self.assertIsNone(block)
                self.assertTrue(errors)
        for provider, url in (
            ("vimeo", "https://vimeo.com/76979871"),
            ("soundcloud", "https://soundcloud.com/forss/flickermood"),
            ("apple_music", "https://music.apple.com/us/album/thriller/269572838"),
            ("mixcloud", "https://www.mixcloud.com/NTSRadio/floating-points-nts-radio/"),
        ):
            with self.subTest(provider):
                block, errors = self.kit.validate_block(self._embed(provider=provider, url=url, aspect=None))
                self.assertEqual(errors, [])
                self.assertIn("<iframe", self.kit.render_block_html(block))

    def test_embed_xss_and_escaping(self):
        evil = '"><script>alert(1)</script><img src=x onerror=alert(1)>'
        block, errors = self.kit.validate_block(self._embed(title=evil, caption=evil))
        self.assertEqual(errors, [])
        html = self.kit.render_block_html(block) + self.kit.render_block_html(block, embeds=False)
        for bad in ("<script", "<img", "onerror=alert", '"><script'):
            self.assertNotIn(bad, html)
        # hostile addresses never reach a parser
        for url in (
            'https://www.youtube.com/watch?v=dQw4w9WgXcQ"onload="x',
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ'",
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ<script>",
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ\\@evil.example",
            " https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ\n",
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ\x00",
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ‮",
            "https://www.youtube.com:8443/watch?v=dQw4w9WgXcQ",
            "https://www.youtube.com//watch?v=dQw4w9WgXcQ",
            "https://www.youtube.com/shorts/../dQw4w9WgXcQ",
            "https://music.apple.com/us/album/a%2Fb/269572838",
            "https://music.apple.com/us/album/a%2e%2e/269572838",
            "https://www.mixcloud.com/a/b%5Cc/",
            "https://www.youtube.com.evil.example/watch?v=dQw4w9WgXcQ",
            "JAVASCRIPT:alert(1)",
            None,
            42,
            ["https://youtu.be/dQw4w9WgXcQ"],
        ):
            with self.subTest(url=url):
                self.assertIsNone(self.kit.parse_embed_url(url))
        # an iframe address never contains anything the registry did not build from strict ids
        parsed = self.kit.parse_embed_url("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m30s&x=%22%3E")
        self.assertEqual(parsed["embed_src"], "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=90")

    def test_embed_is_not_text_and_translates_only_the_caption(self):
        block, _ = self.kit.validate_block(self._embed(caption="Two words"))
        self.assertEqual(self.kit.word_count([block]), 0)
        self.assertEqual(self.kit.blocks_text([block]), "")
        self.assertEqual(self.kit.text_paths(block), [(("data", "caption"), "Two words")])
        mixed = [{"type": "heading", "data": {"text": "Two words", "level": 2}}, block]
        self.assertEqual(self.kit.word_count(mixed), 2)
        self.assertEqual(self.kit.blocks_text(mixed, written_only=True), "Two words")

    def test_map_normalizes_and_renders(self):
        block, errors = self.kit.validate_block(self._map(label="<b>Sanur</b> & Co", provider=None, zoom=None))
        self.assertEqual(errors, [])
        self.assertEqual(block["data"]["label"], "Sanur & Co")
        self.assertEqual((block["data"]["provider"], block["data"]["zoom"]), ("osm", 15))
        html = self.kit.render_block_html(block)
        self.assertTrue(html.startswith('<figure class="sb-block sb-map sb-map--osm"><div class="sb-map__frame"><iframe srcdoc="&lt;!doctype html&gt;'))
        self.assertTrue(self._cover_link(html).startswith("https://www.openstreetmap.org/export/embed.html?bbox="))
        self.assertTrue(self._cover_link(html).endswith("&marker=-8.6573,115.2166"))
        self.assertIn('<p class="sb-map__note">Press to load it from OpenStreetMap, which', html)
        for part in (
            'sandbox="allow-scripts allow-same-origin allow-popups"',
            'loading="lazy"',
            '<strong>Sanur &amp; Co</strong> <span class="sb-map__address">Jl. Danau Tamblingan, Sanur, Bali</span>',
            '>OpenStreetMap</a></li>',
            'href="https://www.google.com/maps/search/?api=1&amp;query=-8.6573,115.2166"',
            'href="https://maps.apple.com/?ll=-8.6573,115.2166&amp;q=Sanur%20%26%20Co"',
            "<figcaption>The beach the text starts from.</figcaption>",
        ):
            self.assertIn(part, html)
        # links only without embeds
        plain = self.kit.render_block_html(block, embeds=False)
        self.assertNotIn("iframe", plain)
        self.assertIn("Google Maps", plain)
        self.assertIn("Kaart", self.kit.render_block_html(block, {"mapOsm": "Kaart"}))
        google, _ = self.kit.validate_block(self._map(provider="google", zoom=12))
        html = self.kit.render_block_html(google)
        self.assertIn("sb-map--google", html)
        self.assertEqual(self._cover_link(html), "https://www.google.com/maps?q=-8.6573,115.2166&z=12&output=embed")
        many, _ = self.kit.validate_block(
            self._map(markers=[{"lat": -8.7, "lng": 115.2, "label": "Café <Bar>"}, {"lat": -8.6, "lng": 115.3, "label": "Pier"}])
        )
        html = self.kit.render_block_html(many)
        self.assertIn('<ul class="sb-map__markers"><li><a href="https://www.openstreetmap.org/?mlat=-8.7&amp;mlon=115.2#map=15/-8.7/115.2"', html)
        self.assertIn(">Café</a>", html)  # the validator turns markup into text
        forged = {"type": "map", "data": {**many["data"], "label": "<b>x</b>", "markers": [{"lat": 1, "lng": 2, "label": "<i>y</i>"}]}}
        html = self.kit.render_block_html(forged)  # the renderer escapes whatever it is given
        self.assertIn("&lt;b&gt;x&lt;/b&gt;", html)
        self.assertIn("&lt;i&gt;y&lt;/i&gt;", html)
        self.assertNotIn("<b>x", html)

    def test_map_rules(self):
        bad = {
            "lat too high": {"lat": 90.0001},
            "lat too low": {"lat": -91},
            "lng too high": {"lng": 180.5},
            "lng too low": {"lng": -181},
            "lat as text": {"lat": "1.5"},
            "lat boolean": {"lat": True},
            "lat missing": {"lat": None},
            "lng missing": {"lng": None},
            "label missing": {"label": None},
            "label too long": {"label": "x" * 121},
            "not finite": {"lat": float("nan")},
            "infinite": {"lng": float("inf")},
            "huge": {"lat": 10**400},
            "zoom 0": {"zoom": 0},
            "zoom 20": {"zoom": 20},
            "zoom as float": {"zoom": 12.5},
            "unknown provider": {"provider": "bing"},
            "unknown source kind": {"source_kind": "writer"},
            "address too long": {"address": "x" * 201},
            "eleven markers": {"markers": [{"lat": 1, "lng": 2, "label": "m"}] * 11},
            "empty markers": {"markers": []},
            "marker outside": {"markers": [{"lat": 100, "lng": 2, "label": "m"}]},
            "marker without label": {"markers": [{"lat": 1, "lng": 2}]},
            "marker extra field": {"markers": [{"lat": 1, "lng": 2, "label": "m", "url": "https://x.example"}]},
            "bad source url": {"source_url": "javascript:alert(1)"},
            "extra field": {"embed_url": "https://evil.example"},
        }
        for name, changes in bad.items():
            with self.subTest(name):
                block, errors = self.kit.validate_block(self._map(**changes))
                self.assertIsNone(block)
                self.assertTrue(errors)
        good = {
            "origin": {"lat": 0, "lng": 0, "zoom": 1},
            "corners": {"lat": -90, "lng": 180, "zoom": 19},
            "ten markers": {"markers": [{"lat": 1, "lng": 2, "label": "m"}] * 10},
            "zoom 1": {"zoom": 1},
        }
        for name, changes in good.items():
            with self.subTest(name):
                self.assertEqual(self.kit.validate_block(self._map(**changes))[1], [])
        # coordinates the renderer cannot trust are not drawn
        for data in ({"lat": 91, "lng": 0, "label": "x"}, {"label": "x"}, {"lat": "1", "lng": 2, "label": "x"}):
            self.assertIsNone(self.kit.map_embed_src(data))
            self.assertIsNone(self.kit.map_links(data))
            self.assertEqual(self.kit.render_block_html({"type": "map", "data": data}), "")

    def test_map_xss_and_text(self):
        evil = '"><script>alert(1)</script>'
        block, errors = self.kit.validate_block(self._map(label=evil, address=evil, caption=evil))
        self.assertEqual(errors, [])
        html = self.kit.render_block_html(block) + self.kit.render_block_html(block, embeds=False)
        self.assertNotIn("<script", html)
        self.assertNotIn('"><script', html)
        self.assertIn("%22%3E", html)  # the label in the Apple Maps address is percent-encoded
        block, _ = self.kit.validate_block(self._map(caption="Three small words"))
        self.assertEqual(self.kit.word_count([block]), 0)
        self.assertEqual(
            dict(self.kit.text_paths(block)),
            {("data", "label"): "Sanur Beach", ("data", "caption"): "Three small words"},
        )

    def test_embed_and_map_fall_back_in_html_to_blocks(self):
        rendered = self.kit.render_blocks_html([self._embed(), self._map()])
        back = self.kit.html_to_blocks(rendered)
        self.assertEqual({b["type"] for b in back}, {"rich_text"})
        for block in back:
            self.assertNotIn("iframe", block["data"]["html"])
        self.assertEqual(
            [b["type"] for b in self.kit.html_to_blocks(rendered, allowed={"embed", "map", "rich_text"})],
            [b["type"] for b in back],
        )

    def test_embed_and_map_parity_with_the_typescript_kit(self):
        path = find("parity-cases.json")
        if path is None:
            self.skipTest("parity-cases.json not found (SpicaSEO's own test data, optional for a site)")
        cases = json.loads(path.read_text(encoding="utf-8"))
        self.assertGreater(len(cases["embed"]), 50)
        for case in cases["embed"]:
            with self.subTest(url=case["url"]):
                self.assertEqual(self.kit.parse_embed_url(case["url"]), case["expected"])
        for case in cases["embed_start"]:
            with self.subTest(url=case["url"], start=case["start"]):
                self.assertEqual(self.kit.parse_embed_url(case["url"], case["start"]), case["expected"])
        for case in cases["map"]:
            with self.subTest(data=case["data"]):
                self.assertEqual(self.kit.map_embed_src(case["data"]), case["embed_src"])
                self.assertEqual(self.kit.map_links(case["data"]), case["links"])
        for case in cases["render"]:
            with self.subTest(block=case["block"]["data"].get("label") or case["block"]["data"].get("title")):
                block, errors = self.kit.validate_block(case["block"])
                self.assertEqual(errors, [])
                self.assertEqual(block["data"], case["block"]["data"])
                self.assertEqual(self.kit.render_block_html(block), case["html"])

    def test_text_word_count_and_translatable_paths(self):
        blocks = [
            {"type": "heading", "data": {"text": "Two words", "level": 2}},
            {
                "type": "place_card",
                "data": {
                    "ref": "some-place",
                    "title": "Derived Title",
                    "note": "Written note",
                },
            },
        ]
        self.assertEqual(self.kit.word_count(blocks), 6)
        paths = self.kit.text_paths(blocks[1])
        self.assertEqual(paths, [(("data", "note"), "Written note")])
        copy = {**blocks[1], "data": dict(blocks[1]["data"])}
        self.kit.set_path(copy, ("data", "note"), "Translated")
        self.assertEqual(copy["data"]["note"], "Translated")
        self.assertEqual(self.kit.word_count("<p>three little words</p>"), 3)




    def test_media_ref_picture_and_signed_url_rejection(self):
        good = {
            "type": "image",
            "data": {
                "alt": "Coastal bay",
                "caption": "Morning view",
                "media_ref": {
                    "asset_id": "6f6f0c18-1c3a-4c36-9f64-1a2c3d4e5f60",
                    "provider": "spicamedia",
                    "url": "https://media.spicanet.net/v1/public/x/r1/w1200.webp",
                    "variants": [
                        {"w": 400, "url": "https://media.spicanet.net/v1/public/x/r1/w400.webp", "format": "webp"},
                        {"w": 1200, "url": "https://media.spicanet.net/v1/public/x/r1/w1200.avif", "format": "avif"},
                    ],
                    "width": 1600,
                    "height": 1067,
                    "focal_point": {"x": 0.5, "y": 0.4},
                    "alt": "Calm coastal bay",
                    "attribution": {
                        "text": "Photo by Jane, CC BY 4.0.",
                        "author": "Jane",
                        "license": "CC BY 4.0",
                        "source_url": "https://example.org/photo/1",
                    },
                    "ai_generated": False,
                },
            },
        }
        block, errors = self.kit.validate_block(good)
        self.assertEqual(errors, [])
        html = self.kit.render_block_html(block)
        self.assertIn("<picture>", html)
        self.assertIn('type="image/avif"', html)
        self.assertIn('type="image/webp"', html)
        self.assertIn("object-position: 50.0% 40.0%", html)
        self.assertIn("Photo by Jane, CC BY 4.0.", html)

        bad_signed = {
            "type": "image",
            "data": {
                "alt": "Signed",
                "media_ref": {
                    "asset_id": "x",
                    "url": "https://cdn.example.com/a.webp?X-Amz-Signature=deadbeef&X-Amz-Expires=300",
                },
            },
        }
        b2, errs2 = self.kit.validate_block(bad_signed)
        self.assertIsNone(b2)
        self.assertEqual(errs2[0]["code"], "signed_url_forbidden")

    def test_a_link_with_a_backslash_does_not_leave_the_site(self):
        for link in ("/\\evil.example", "/\t/evil.example", "//evil.example", "\\\\evil.example"):
            html = self.kit.sanitize_html(f'<p><a href="{link}">x</a></p>')
            self.assertNotIn("evil.example", html, link)
        self.assertIn('href="/guides/a"', self.kit.sanitize_html('<p><a href="/guides/a">x</a></p>'))

    def test_an_empty_dropped_tag_keeps_the_text_after_it(self):
        self.assertIn("after", self.kit.sanitize_html("<p>before</p><svg/><script/><p>after</p>"))


if __name__ == "__main__":
    unittest.main()
