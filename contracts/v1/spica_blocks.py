"""Spica Blocks v1 — the shared content block kit (Python side).

Vendored kit owned by SpicaSEO (``backend/contracts/spica_blocks/v1``). Every site copies this file and
``blocks.schema.json`` into one directory, unchanged; ``test_spica_blocks_kit.py`` checks the copy. Standard library
only, so it runs on any Django or Python service.

A block is the SpicaCMS ``ContentBlock``: ``{id, type, version, data, settings: {width, style}}``. The schema of each
type's ``data`` is in ``blocks.schema.json``; this module validates against that file, so the JSON is the single
source of truth.

* :func:`normalize_blocks` / :func:`validate_block` — validate and clean blocks (sanitized HTML, trimmed text, ids).
* :func:`sanitize_html` — allowlist sanitizer (``"text"`` profile for ``rich_text``, ``"body"`` for a legacy HTML body).
* :func:`render_blocks_html` — neutral semantic HTML (``sb-*`` classes) for a legacy body, RSS, search or email.
* :func:`html_to_blocks` — legacy or plain HTML to blocks.
* :func:`blocks_text` / :func:`word_count` — reader-facing text; :func:`text_paths` — strings a translator may change.
  Code (``code`` blocks, ``x-format: code``) is neither: it is not counted as words and never translated;
  :func:`code_text` returns it separately.

Revision 1.1 (additive, still version 1) added the ``code`` block. It is opt-in (``x-opt-in``): a site gets it only
when it lists ``code`` in ``x-block-types``.

Revision 1.2 (additive, still version 1) added the opt-in ``chart`` and ``diagram`` blocks. This module checks their
shape (equal lengths, finite numbers, parts of a whole, known node ids, no cycle where the kind forbids one) and renders
their text form: a data table with the source for a chart, a list of the steps for a diagram. The SVG is drawn by
``SpicaBlocks.tsx``. Whether the numbers are true is checked where they are written (SpicaSEO, against the sources).

Revision 1.3 (additive, still version 1) added the opt-in ``embed`` and ``map`` blocks. Nobody types an address or a
coordinate into them: the code that places a block fills them from a verified candidate. This module is the allowlist:
:func:`parse_embed_url` turns the public URL of a resource at one of the registered providers into the address of its
player (anything else is ``None``), :func:`map_embed_src` / :func:`map_links` build the map addresses. A block whose
``url`` is not accepted, or whose provider is not the URL's, is invalid; the iframe address is always rebuilt from the
registry, never stored. ``SpicaBlocks.tsx`` has the same functions (``parseSpicaEmbed``, ``spicaMapEmbedSrc``,
``spicaMapLinks``); ``parity-cases.json`` pins that both give the same answers. No network access, ever.
"""

from __future__ import annotations

import html as _html
import json
import math
import re
import uuid
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import quote

VERSION = 1
SCHEMA: dict = json.loads(
    Path(__file__).with_name("blocks.schema.json").read_text(encoding="utf-8")
)
REVISION: str = SCHEMA.get("revision", "1.0")
BLOCK_TYPES: tuple[str, ...] = tuple(SCHEMA["blocks"])
# Types a site gets only when it lists them in x-block-types (not part of "every type" defaults).
OPT_IN_TYPES: frozenset[str] = frozenset(
    name for name, spec in SCHEMA["blocks"].items() if spec.get("x-opt-in")
)
DEFAULT_BLOCK_TYPES: tuple[str, ...] = tuple(t for t in BLOCK_TYPES if t not in OPT_IN_TYPES)
MAX_BLOCKS = 200

# Lookup collection of each reference block (``x-lookup`` of its ``x-format: entity-ref`` field).
REF_LOOKUPS: dict[str, str] = {
    name: prop["x-lookup"]
    for name, spec in SCHEMA["blocks"].items()
    for prop in spec["data"].get("properties", {}).values()
    if prop.get("x-format") == "entity-ref"
}
DEFAULT_LABELS = {
    "faq": "Questions and answers",
    "sources": "Sources",
    "pros": "Pros",
    "cons": "Cons",
    "summary": "Key takeaways",
    "chartData": "Data",
    "chartSource": "Source",
    "chartAsOf": "as of",
    "embedOpen": "Open on {provider}",
    "embedNote": "Press to load it from {provider}, which can then set cookies.",
    "mapOsm": "OpenStreetMap",
    "mapGoogle": "Google Maps",
    "mapApple": "Apple Maps",
}
# Blocks that are not reader-facing text: no word count, no length, nothing read out of them by ``blocks_text``.
NOT_COUNTED_TYPES: frozenset[str] = frozenset({"embed", "map"})
_NOT_TEXT = {
    "ref",
    "url",
    "src",
    "image_url",
    "media_id",
    "asset_id",
    "provider",
    "variants",
    "focal_point",
    "attribution",
    "author",
    "license",
    "ai_generated",
    "tone",
    "level",
    "language",
    "filename",
    # chart and diagram: what a translator leaves alone (the source is cited as it is, ids link nodes and edges)
    "kind",
    "source_url",
    "source_title",
    "as_of",
    "dataset_ref",
    "id",
    "from",
    "to",
    # embed and map
    "provider",
    "aspect",
    "source_kind",
}
_REF = re.compile(r"^[\w.:-]{1,160}$", re.UNICODE)
# Control characters a code sample never keeps (tab and newline stay).
_CONTROL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f\u2028\u2029]")
_CODE_CLASS = re.compile(r"^language-[a-z0-9+#.-]{1,30}$")
_TAG = re.compile(r"<[a-zA-Z/!][^>]*>")
_WORD = re.compile(r"\w+", re.UNICODE)
# Chart and diagram rules; SpicaBlocks.tsx applies the same ones again before it draws anything.
_MAX_NUMBER = 1e15
_PART_KINDS = ("pie", "donut")
_MAX_PARTS = 8
_MANY_UNITS = re.compile(r"[,;&+]|\b(?:and|or|vs)\b", re.IGNORECASE)
_PERCENT = re.compile(r"%|\bper ?cent\b|\bpct\b", re.IGNORECASE)
_YEAR = re.compile(r"(?<!\d)\d{4}(?!\d)")
_NODE_ID = re.compile(r"^[A-Za-z0-9_-]{1,40}$")
_MAX_CYCLE_NODES = 8
_REL_TOKENS = {"nofollow", "noopener", "noreferrer", "ugc", "sponsored"}

# ------------------------------------------------------------------ embed and map (revision 1.3)

EMBED_PROVIDERS: dict[str, str] = {
    "youtube": "YouTube",
    "vimeo": "Vimeo",
    "spotify": "Spotify",
    "soundcloud": "SoundCloud",
    "apple_music": "Apple Music",
    "mixcloud": "Mixcloud",
}
EMBED_ASPECTS = ("16:9", "4:3", "1:1", "audio")
EMBED_SANDBOX = "allow-scripts allow-same-origin allow-presentation allow-popups"
EMBED_ALLOW = "encrypted-media; fullscreen; picture-in-picture"
MAP_SANDBOX = "allow-scripts allow-same-origin allow-popups"
REFERRER_POLICY = "strict-origin-when-cross-origin"
MAX_MARKERS = 10
DEFAULT_ZOOM = 15
# Anything but printable ASCII, and the characters that break out of an attribute or a path, never reaches a parser.
_BAD_URL = re.compile(r"[^\x21-\x7e]|[\\<>\"'`]")
_URL_REST = re.compile(r"([A-Za-z0-9.-]{1,253})((?:/[^?#]*)?)(?:\?([^#]*))?(?:#(.*))?")
# A path segment: unreserved characters and percent escapes, but never an escaped dot, slash or backslash.
_SLUG = re.compile(r"(?:[A-Za-z0-9_~-]|%(?![2][eEfF]|5[cC])[0-9A-Fa-f]{2}){1,120}")
_NAME = re.compile(r"[A-Za-z0-9_-]{1,80}")
_YOUTUBE_ID = re.compile(r"[A-Za-z0-9_-]{11}")
_VIMEO_ID = re.compile(r"[0-9]{1,12}")
_VIMEO_HASH = re.compile(r"[0-9a-f]{8,16}")
_SPOTIFY_ID = re.compile(r"[A-Za-z0-9]{22}")
_SPOTIFY_LOCALE = re.compile(r"intl-[a-z]{2}(?:-[A-Za-z]{2,4})?")
_APPLE_STORE = re.compile(r"[a-z]{2}")
_APPLE_ID = re.compile(r"[0-9]{1,15}|pl\.[A-Za-z0-9]{1,64}")
_DIGITS = re.compile(r"[0-9]{1,15}")
_T_PLAIN = re.compile(r"[0-9]{1,6}s?")
_T_HMS = re.compile(r"(?:([0-9]{1,2})h)?(?:([0-9]{1,2})m)?(?:([0-9]{1,2})s)?")
_T_FRAGMENT = re.compile(r"t=([0-9hms]{1,12})")
_SPOTIFY_KINDS = ("track", "album", "playlist", "episode", "show", "artist")
_APPLE_KINDS = ("album", "playlist", "song")
_YOUTUBE_HOSTS = ("youtube.com", "www.youtube.com", "m.youtube.com")
_VIMEO_HOSTS = ("vimeo.com", "www.vimeo.com")
_SOUNDCLOUD_HOSTS = ("soundcloud.com", "www.soundcloud.com", "m.soundcloud.com")
_SOUNDCLOUD_RESERVED = frozenset(
    "discover stream you search upload pages settings charts messages notifications feed terms-of-use jobs people "
    "mobile tags creator-pro pro go imprint".split()
)
_SOUNDCLOUD_PROFILE_PAGES = frozenset(
    "tracks albums sets reposts likes following followers popular-tracks comments spotlight".split()
)
_MIXCLOUD_HOSTS = ("mixcloud.com", "www.mixcloud.com")
_MIXCLOUD_RESERVED = frozenset(
    "widget discover upload select pro about categories tag dashboard settings oembed developers player".split()
)
_MAX_START = 359999


def _split_url(url):
    """``(host, path segments, query, fragment)`` of an https URL, or ``None``. The same hand-written reading as in
    ``SpicaBlocks.tsx``: no user info, no port, no empty or dot segments, printable ASCII only."""
    if not isinstance(url, str) or len(url) > 2048 or _BAD_URL.search(url):
        return None
    if url[:8].lower() != "https://":
        return None
    found = _URL_REST.fullmatch(url[8:])
    if not found:
        return None
    path = found.group(2)
    segments = [] if path in ("", "/") else path[1:].split("/")
    if segments and segments[-1] == "":
        segments.pop()
    if any(part in ("", ".", "..") for part in segments):
        return None
    query: dict[str, str] = {}
    for part in (found.group(3) or "").split("&"):
        key, _sep, value = part.partition("=")
        query.setdefault(key, value)
    return found.group(1).lower(), segments, query, found.group(4) or ""


def _seconds(value) -> int | None:
    """A start time as YouTube and Vimeo write it (``90``, ``90s``, ``1m30s``); ``None`` when it is not one."""
    if not isinstance(value, str) or not value:
        return None
    if _T_PLAIN.fullmatch(value):
        seconds = int(value.rstrip("s"))
    else:
        found = _T_HMS.fullmatch(value)
        if not found:
            return None
        hours, minutes, secs = (int(part or 0) for part in found.groups())
        seconds = hours * 3600 + minutes * 60 + secs
    return seconds if 1 <= seconds <= _MAX_START else None


def _youtube(host, segments, query, fragment):
    if host in _YOUTUBE_HOSTS:
        if segments == ["watch"]:
            video = query.get("v", "")
        elif len(segments) == 2 and segments[0] == "shorts":
            video = segments[1]
        else:
            return None
    elif host == "youtu.be" and len(segments) == 1:
        video = segments[0]
    else:
        return None
    if not _YOUTUBE_ID.fullmatch(video):
        return None
    start = _seconds(query.get("t") or query.get("start") or "")
    return f"https://www.youtube-nocookie.com/embed/{video}", "16:9", start


def _vimeo(host, segments, query, fragment):
    code = ""
    if host in _VIMEO_HOSTS and len(segments) in (1, 2):
        video = segments[0]
        code = segments[1] if len(segments) == 2 else query.get("h", "")
    elif host == "player.vimeo.com" and len(segments) == 2 and segments[0] == "video":
        video, code = segments[1], query.get("h", "")
    else:
        return None
    if not _VIMEO_ID.fullmatch(video) or (code and not _VIMEO_HASH.fullmatch(code)):
        return None
    found = _T_FRAGMENT.fullmatch(fragment)
    start = _seconds(found.group(1)) if found else None
    return f"https://player.vimeo.com/video/{video}" + (f"?h={code}" if code else ""), "16:9", start


def _spotify(host, segments, query, fragment):
    if host != "open.spotify.com":
        return None
    if segments and _SPOTIFY_LOCALE.fullmatch(segments[0]):
        segments = segments[1:]
    if segments and segments[0] == "embed":
        segments = segments[1:]
    if len(segments) != 2 or segments[0] not in _SPOTIFY_KINDS or not _SPOTIFY_ID.fullmatch(segments[1]):
        return None
    return f"https://open.spotify.com/embed/{segments[0]}/{segments[1]}", "audio", None


def _soundcloud(host, segments, query, fragment):
    if host not in _SOUNDCLOUD_HOSTS or len(segments) not in (2, 3):
        return None
    if not all(_NAME.fullmatch(part) for part in segments) or segments[0] in _SOUNDCLOUD_RESERVED:
        return None
    if len(segments) == 3 and segments[1] != "sets":
        return None
    if len(segments) == 2 and segments[1] in _SOUNDCLOUD_PROFILE_PAGES:
        return None
    canonical = "https://soundcloud.com/" + "/".join(segments)
    return "https://w.soundcloud.com/player/?url=" + quote(canonical, safe=""), "audio", None


def _apple_music(host, segments, query, fragment):
    if host not in ("music.apple.com", "embed.music.apple.com") or len(segments) not in (3, 4):
        return None
    store, kind, last = segments[0], segments[1], segments[-1]
    if not _APPLE_STORE.fullmatch(store) or kind not in _APPLE_KINDS or not _APPLE_ID.fullmatch(last):
        return None
    if len(segments) == 4 and not _SLUG.fullmatch(segments[2]):
        return None
    track = query.get("i", "")
    if track and not _DIGITS.fullmatch(track):
        return None
    return "https://embed.music.apple.com/" + "/".join(segments) + (f"?i={track}" if track else ""), "audio", None


def _mixcloud(host, segments, query, fragment):
    if host not in _MIXCLOUD_HOSTS or len(segments) != 2:
        return None
    if not all(_SLUG.fullmatch(part) for part in segments) or segments[0] in _MIXCLOUD_RESERVED:
        return None
    feed = quote("/" + "/".join(segments) + "/", safe="")
    return "https://www.mixcloud.com/widget/iframe/?feed=" + feed, "audio", None


_EMBED_PARSERS = {
    "youtube": _youtube,
    "vimeo": _vimeo,
    "spotify": _spotify,
    "soundcloud": _soundcloud,
    "apple_music": _apple_music,
    "mixcloud": _mixcloud,
}


def parse_embed_url(url, start=None) -> dict | None:
    """The player of a resource's public page: ``{provider, embed_src, aspect}`` and ``start`` (seconds) when the URL
    or ``start`` names one at YouTube or Vimeo; ``None`` for anything not on the allowlist.

    Only https, only the registered hosts and page shapes (YouTube watch, ``youtu.be`` and shorts → the
    ``youtube-nocookie.com`` player; Vimeo; Spotify track, album, playlist, episode, show, artist; SoundCloud tracks
    and sets; Apple Music album, playlist, song; Mixcloud). Ids are matched strictly and the address is rebuilt from
    them, so a link can never carry another host, a redirect, a scheme or a script into the player address."""
    parts = _split_url(url)
    if parts is None:
        return None
    for provider, parser in _EMBED_PARSERS.items():
        built = parser(*parts)
        if built is None:
            continue
        embed_src, aspect, found_start = built
        if isinstance(start, int) and not isinstance(start, bool) and 1 <= start <= _MAX_START:
            found_start = start
        if found_start and provider == "youtube":
            embed_src += f"?start={found_start}"
        elif found_start and provider == "vimeo":
            embed_src += f"#t={found_start}s"
        result = {"provider": provider, "embed_src": embed_src, "aspect": aspect}
        if found_start and provider in ("youtube", "vimeo"):
            result["start"] = found_start
        return result
    return None


def _coord(value: float) -> str:
    """A coordinate in an address: at most six decimals, no trailing zeros, never ``-0``."""
    text = f"{float(value):.6f}"
    text = text.rstrip("0").rstrip(".") if "." in text else text
    return "0" if text in ("-0", "") else text


def _point(lat, lng) -> bool:
    return (
        all(isinstance(v, int | float) and not isinstance(v, bool) for v in (lat, lng))
        and -90 <= lat <= 90
        and -180 <= lng <= 180
    )


def _zoom(data: dict) -> int:
    zoom = data.get("zoom")
    return zoom if isinstance(zoom, int) and not isinstance(zoom, bool) and 1 <= zoom <= 19 else DEFAULT_ZOOM


def _map_points(data: dict) -> list[tuple]:
    points = [(data.get("lat"), data.get("lng"))]
    for marker in data.get("markers") or []:
        if isinstance(marker, dict):
            points.append((marker.get("lat"), marker.get("lng")))
    return [p for p in points if _point(*p)][: MAX_MARKERS + 1]


def _bbox(points: list[tuple], zoom: int) -> tuple[float, float, float, float]:
    """West, south, east, north of a 640 x 400 px view at ``zoom`` around every point (Web Mercator, 256 px tiles)."""
    scale = 2.0**zoom
    half_lng = 450.0 / scale
    west = min(lng - half_lng for _lat, lng in points)
    east = max(lng + half_lng for _lat, lng in points)
    lats = [max(-85.0, min(85.0, lat)) for lat, _lng in points]  # Web Mercator ends at 85 degrees
    south = min(lat - 281.25 / scale * math.cos(math.radians(lat)) for lat in lats)
    north = max(lat + 281.25 / scale * math.cos(math.radians(lat)) for lat in lats)
    return max(west, -180.0), max(south, -85.0), min(east, 180.0), min(north, 85.0)


def map_embed_src(data: dict) -> str | None:
    """The address of the map iframe for a ``map`` block's data (``provider: osm`` or ``google``), or ``None`` when the
    coordinates are not a point on Earth. Built from the numbers alone, never from stored text."""
    points = _map_points(data) if isinstance(data, dict) else []
    if not points or not _point(data.get("lat"), data.get("lng")):
        return None
    lat, lng = _coord(data["lat"]), _coord(data["lng"])
    if data.get("provider") == "google":
        return f"https://www.google.com/maps?q={lat},{lng}&z={_zoom(data)}&output=embed"
    west, south, east, north = _bbox(points, _zoom(data))
    return (
        "https://www.openstreetmap.org/export/embed.html?bbox="
        f"{_coord(west)},{_coord(south)},{_coord(east)},{_coord(north)}&marker={lat},{lng}"
    )


def map_links(data: dict) -> dict | None:
    """``{osm, google, apple}``: plain links that open the place in a map app, or ``None`` for a bad point."""
    if not isinstance(data, dict) or not _point(data.get("lat"), data.get("lng")):
        return None
    lat, lng, zoom = _coord(data["lat"]), _coord(data["lng"]), _zoom(data)
    label = quote(str(data.get("label") or ""), safe="", errors="replace")
    return {
        "osm": f"https://www.openstreetmap.org/?mlat={lat}&mlon={lng}#map={zoom}/{lat}/{lng}",
        "google": f"https://www.google.com/maps/search/?api=1&query={lat},{lng}",
        "apple": f"https://maps.apple.com/?ll={lat},{lng}&q={label}",
    }

# ------------------------------------------------------------------ HTML sanitizer

_TEXT_TAGS = {
    "p",
    "br",
    "strong",
    "em",
    "b",
    "i",
    "u",
    "s",
    "a",
    "ul",
    "ol",
    "li",
    "blockquote",
    "code",
    "sub",
    "sup",
}
_BODY_TAGS = _TEXT_TAGS | {
    "h2",
    "h3",
    "h4",
    "table",
    "thead",
    "tbody",
    "tr",
    "th",
    "td",
    "hr",
    "pre",
    "figure",
    "figcaption",
}
_VOID = {"br", "hr"}
_DROP_WITH_CONTENT = {
    "script",
    "style",
    "iframe",
    "object",
    "embed",
    "template",
    "noscript",
    "svg",
    "math",
    "head",
    "title",
    "textarea",
    "select",
}
_SAFE_SCHEMES = ("http://", "https://", "mailto:", "tel:")


def _safe_href(value: str) -> str:
    value = (value or "").strip()
    compact = re.sub(r"[\s\x00-\x1f]", "", value).lower()
    if (
        compact.startswith(_SAFE_SCHEMES)
        # Browsers read a backslash as a slash, and drop tabs and line breaks: "/\\evil.example" leaves the site.
        or (compact.startswith("/") and not compact.replace("\\", "/").startswith("//"))
        or value.startswith("#")
    ):
        return value
    return ""


class _Sanitizer(HTMLParser):
    def __init__(self, allowed: set[str], headings: bool):
        super().__init__(convert_charrefs=True)
        self.allowed, self.headings = allowed, headings
        self.out: list[str] = []
        self.stack: list[str] = []
        self.skip = 0

    def _map(self, tag: str) -> str:
        if tag == "h1" and self.headings:
            return "h2"
        if tag in ("h5", "h6") and self.headings:
            return "h4"
        if tag in ("h1", "h2", "h3", "h4", "h5", "h6") and not self.headings:
            return "p"
        return tag

    def handle_starttag(self, tag, attrs):
        if tag in _DROP_WITH_CONTENT:
            if tag not in _VOID:
                self.skip += 1
            return
        if self.skip:
            return
        tag = self._map(tag)
        if tag not in self.allowed:
            return
        kept = []
        for name, value in attrs:
            value = value or ""
            if tag == "a" and name == "href" and _safe_href(value):
                kept.append(f' href="{_html.escape(_safe_href(value), quote=True)}"')
            elif tag == "a" and name == "title":
                kept.append(f' title="{_html.escape(value[:300], quote=True)}"')
            elif tag == "a" and name == "rel":
                rel = [t for t in value.lower().split() if t in _REL_TOKENS]
                if rel:
                    kept.append(f' rel="{" ".join(rel)}"')
            elif (
                tag in ("th", "td")
                and name in ("colspan", "rowspan")
                and value.isdigit()
                and 0 < int(value) <= 20
            ):
                kept.append(f' {name}="{value}"')
            elif tag == "th" and name == "scope" and value in ("row", "col"):
                kept.append(f' scope="{value}"')
            elif tag == "code" and name == "class":
                language = next((c for c in value.lower().split() if _CODE_CLASS.match(c)), "")
                if language:
                    kept.append(f' class="{_html.escape(language, quote=True)}"')
        self.out.append(f"<{tag}{''.join(kept)}>")
        if tag not in _VOID:
            self.stack.append(tag)

    def handle_startendtag(self, tag, attrs):
        if tag in _DROP_WITH_CONTENT:
            return  # it has no content, and no end tag would come
        self.handle_starttag(tag, attrs)
        mapped = self._map(tag)
        if mapped in self.stack and mapped not in _VOID and self.stack[-1] == mapped:
            self.handle_endtag(tag)

    def handle_endtag(self, tag):
        if tag in _DROP_WITH_CONTENT:
            self.skip = max(0, self.skip - 1)
            return
        if self.skip:
            return
        tag = self._map(tag)
        if tag not in self.stack:
            return
        while self.stack:
            open_tag = self.stack.pop()
            self.out.append(f"</{open_tag}>")
            if open_tag == tag:
                break

    def handle_data(self, data):
        if not self.skip:
            self.out.append(_html.escape(data, quote=False))

    def result(self) -> str:
        while self.stack:
            self.out.append(f"</{self.stack.pop()}>")
        return "".join(self.out).strip()


def sanitize_html(value: str, profile: str = "text") -> str:
    """Only editorial markup survives. ``text``: inline markup, lists, quotes; ``body`` also h2-h4, tables, rules."""
    if not value:
        return ""
    parser = _Sanitizer(_BODY_TAGS if profile == "body" else _TEXT_TAGS, headings=profile == "body")
    parser.feed(str(value))
    parser.close()
    cleaned = parser.result()
    return re.sub(r"<p>\s*</p>", "", cleaned).strip()


def html_to_text(value: str) -> str:
    text = _TAG.sub(" ", str(value or ""))
    return re.sub(r"\s+", " ", _html.unescape(text)).strip()


def clean_code(value: str) -> str:
    """A code sample as stored: line endings ``\\n``, control characters removed, trailing spaces and the blank lines
    around it trimmed; indentation, tabs and everything else kept verbatim (it is escaped on render, never parsed)."""
    text = _CONTROL.sub("", str(value or "").replace("\r\n", "\n").replace("\r", "\n"))
    lines = [line.rstrip() for line in text.split("\n")]
    while lines and not lines[0]:
        lines.pop(0)
    while lines and not lines[-1]:
        lines.pop()
    return "\n".join(lines)


# ------------------------------------------------------------------ validation


def _err(path: str, code: str, message: str) -> dict:
    return {"path": path, "code": code, "message": message}


_JSON_TYPES = {
    "string": lambda v: isinstance(v, str),
    "integer": lambda v: isinstance(v, int) and not isinstance(v, bool),
    "number": lambda v: isinstance(v, int | float) and not isinstance(v, bool),
    "boolean": lambda v: isinstance(v, bool),
    "array": lambda v: isinstance(v, list),
    "object": lambda v: isinstance(v, dict),
    "null": lambda v: v is None,
}


def _clean(node: dict, value, path: str, errors: list):
    """Validate ``value`` against the schema ``node`` and return the cleaned value (``None`` when invalid)."""
    kinds = node.get("type")
    kinds = kinds if isinstance(kinds, list) else [kinds] if kinds else []
    if kinds and not any(_JSON_TYPES[k](value) for k in kinds):
        errors.append(_err(path, "wrong_type", f"Must be {' or '.join(kinds)}."))
        return None
    if isinstance(value, int | float) and not isinstance(value, bool):
        if not node.get("minimum", -math.inf) <= value <= node.get("maximum", math.inf):
            errors.append(
                _err(
                    path,
                    "out_of_range",
                    f"Between {node.get('minimum', '-∞')} and {node.get('maximum', '∞')}.",
                )
            )
            return None
    if isinstance(value, str):
        fmt = node.get("x-format")
        if fmt == "html":
            value = sanitize_html(value, "text")
        elif fmt == "code":
            value = clean_code(value)
        else:
            value = html_to_text(value) if _TAG.search(value) else value.strip()
        if "x-aliases" in node or "x-fallback" in node:
            value = value.lower()
            value = (node.get("x-aliases") or {}).get(value, value)
            if "enum" in node and value not in node["enum"] and "x-fallback" in node:
                value = node["x-fallback"]
        if fmt == "uri" and value and not re.match(r"^https?://[^\s/]+", value):
            errors.append(_err(path, "bad_format", "Must be an http(s) address."))
            return None
        if fmt == "entity-ref" and not _REF.match(value):
            errors.append(_err(path, "bad_format", "Not a valid reference id."))
            return None
        if len(value) < node.get("minLength", 0):
            errors.append(
                _err(
                    path,
                    "too_short" if value else "missing_required",
                    "The text is empty or too short.",
                )
            )
            return None
        if len(value) > node.get("maxLength", 100000):
            errors.append(_err(path, "too_long", f"At most {node['maxLength']} characters."))
            return None
    if "enum" in node and value not in node["enum"]:
        errors.append(
            _err(path, "not_allowed", f"Use one of: {', '.join(map(str, node['enum']))}.")
        )
        return None
    if isinstance(value, list):
        if not node.get("minItems", 0) <= len(value) <= node.get("maxItems", 1000):
            errors.append(
                _err(
                    path,
                    "bad_count",
                    f"Use {node.get('minItems', 0)}-{node.get('maxItems', 1000)} items.",
                )
            )
            return None
        child = node.get("items") or {}
        out = []
        for i, item in enumerate(value):
            cleaned = _clean(child, item, f"{path}/{i}", errors)
            if cleaned is None:
                return None
            out.append(cleaned)
        return out
    if isinstance(value, dict):
        props = node.get("properties") or {}
        out = {}
        for name in sorted(set(value) - set(props)):
            errors.append(
                _err(
                    f"{path}/{name}",
                    "unknown_property",
                    f"'{name}' is not a field of this block.",
                )
            )
        for name in node.get("required") or []:
            if value.get(name) in (None, "", [], {}):
                errors.append(_err(f"{path}/{name}", "missing_required", f"'{name}' is required."))
        if errors:
            return None
        for name, child in props.items():
            if name in value and value[name] is not None:
                cleaned = _clean(child, value[name], f"{path}/{name}", errors)
                if cleaned is None:
                    return None
                if cleaned not in ("", []) or name in (node.get("required") or []):
                    out[name] = cleaned
            if name not in out and "default" in child:
                out[name] = child["default"]
        return out
    return value


def is_percent(unit: str) -> bool:
    return bool(_PERCENT.search(unit or ""))


def _chart_errors(data: dict) -> list[dict]:
    """A chart is drawn from what it states: nothing here may need guessing at render time."""
    kind, unit = data["kind"], data["unit"]
    categories, series = data["categories"], data["series"]
    stacked = bool(data.get("stacked"))
    if _MANY_UNITS.search(unit):
        return [_err("/data/unit", "bad_format", "One unit per chart.")]
    if not _YEAR.search(data["as_of"]):
        return [
            _err(
                "/data/as_of",
                "bad_format",
                "as_of names the date of the data, with a year.",
            )
        ]
    if len(set(categories)) != len(categories):
        return [_err("/data/categories", "duplicate", "Every category appears once.")]
    if len({item["name"] for item in series}) != len(series):
        return [_err("/data/series", "duplicate", "Every series has its own name.")]
    for i, item in enumerate(series):
        if len(item["values"]) != len(categories):
            return [
                _err(
                    f"/data/series/{i}/values",
                    "bad_count",
                    "A series has one value per category; a missing value is never filled in.",
                )
            ]
        for j, value in enumerate(item["values"]):
            if (
                not abs(value) <= _MAX_NUMBER
            ):  # also NaN and infinity, which JSON parsers may let through
                return [
                    _err(
                        f"/data/series/{i}/values/{j}",
                        "bad_value",
                        "Values are finite numbers.",
                    )
                ]
    if stacked and (kind not in ("bar", "column") or len(series) < 2):
        return [
            _err(
                "/data/stacked",
                "not_allowed",
                "Only bars or columns with 2+ series stack.",
            )
        ]
    if kind in (*_PART_KINDS, "area") or stacked:
        for i, item in enumerate(series):
            for j, value in enumerate(item["values"]):
                if value < 0:
                    return [
                        _err(
                            f"/data/series/{i}/values/{j}",
                            "bad_value",
                            f"A {'stacked ' if stacked else ''}{kind} chart has no negative values.",
                        )
                    ]
    if kind in _PART_KINDS:
        if len(series) != 1:
            return [_err("/data/series", "bad_count", "Parts of a whole are one series.")]
        if len(categories) > _MAX_PARTS:
            return [_err("/data/categories", "bad_count", f"At most {_MAX_PARTS} parts.")]
        total = sum(series[0]["values"])
        if total <= 0:
            return [_err("/data/series/0/values", "bad_value", "The parts add up to nothing.")]
        if is_percent(unit) and not 99 <= total <= 101:
            return [
                _err(
                    "/data/series/0/values",
                    "bad_value",
                    "Percentages of a whole add up to 100.",
                )
            ]
    elif stacked and is_percent(unit):
        for j in range(len(categories)):
            if sum(item["values"][j] for item in series) > 101:
                return [
                    _err(
                        "/data/series",
                        "bad_value",
                        "A stack of percentages exceeds 100.",
                    )
                ]
    return []


def _diagram_errors(data: dict) -> list[dict]:
    kind, nodes, edges = data["kind"], data["nodes"], data["edges"]
    ids = [node["id"] for node in nodes]
    for i, node_id in enumerate(ids):
        if not _NODE_ID.match(node_id):
            return [
                _err(
                    f"/data/nodes/{i}/id",
                    "bad_format",
                    "Node ids are short plain names.",
                )
            ]
    if len(set(ids)) != len(ids):
        return [_err("/data/nodes", "duplicate", "Every node id appears once.")]
    known, seen = set(ids), set()
    for i, edge in enumerate(edges):
        for end in ("from", "to"):
            if edge[end] not in known:
                return [
                    _err(
                        f"/data/edges/{i}/{end}",
                        "unknown_node",
                        f"No node '{edge[end]}'.",
                    )
                ]
        pair = (edge["from"], edge["to"])
        if pair[0] == pair[1]:
            return [_err(f"/data/edges/{i}", "bad_edge", "An edge joins two different nodes.")]
        if pair in seen:
            return [_err(f"/data/edges/{i}", "duplicate", "Every edge appears once.")]
        seen.add(pair)
    linked = {end for pair in seen for end in pair}
    if known - linked:
        return [_err("/data/nodes", "unlinked_node", "Every node is joined by an edge.")]
    if data.get("column_labels") and kind != "comparison":
        return [_err("/data/column_labels", "not_allowed", "Only a comparison has columns.")]
    incoming = {i: [e["from"] for e in edges if e["to"] == i] for i in ids}
    outgoing = {i: [e["to"] for e in edges if e["from"] == i] for i in ids}
    if kind == "flow" and len(_flow_order(ids, edges)) != len(ids):
        return [_err("/data/edges", "has_cycle", "A flow has no loops; use the kind cycle.")]
    if kind == "cycle":
        if not 3 <= len(ids) <= _MAX_CYCLE_NODES:
            return [
                _err(
                    "/data/nodes",
                    "bad_count",
                    f"3-{_MAX_CYCLE_NODES} nodes in a cycle.",
                )
            ]
        ring = len(edges) == len(ids) and all(
            len(incoming[i]) == 1 and len(outgoing[i]) == 1 for i in ids
        )
        if not ring or len(_ring_order(ids, edges)) != len(ids):
            return [
                _err(
                    "/data/edges",
                    "bad_structure",
                    "A cycle is one closed ring of nodes.",
                )
            ]
    if kind == "hierarchy":
        roots = [i for i in ids if not incoming[i]]
        tree = len(roots) == 1 and all(len(incoming[i]) <= 1 for i in ids)
        if not tree or len(_tree_order(roots[0], outgoing)) != len(ids):
            return [
                _err(
                    "/data/edges",
                    "bad_structure",
                    "A hierarchy is one tree with one root.",
                )
            ]
    if kind == "comparison":
        if any(len(incoming[i]) + len(outgoing[i]) != 1 for i in ids):
            return [_err("/data/edges", "bad_structure", "A comparison joins nodes in pairs.")]
    return []


def _flow_order(ids: list[str], edges: list[dict]) -> list[str]:
    """Reading order of a flow: each step after the steps leading to it, ties in the order of the nodes.

    Shorter than ``ids`` when there is a loop."""
    done: list[str] = []
    while len(done) < len(ids):
        ready = next(
            (
                i
                for i in ids
                if i not in done and all(e["from"] in done for e in edges if e["to"] == i)
            ),
            None,
        )
        if ready is None:
            break
        done.append(ready)
    return done


def _ring_order(ids: list[str], edges: list[dict]) -> list[str]:
    following = {e["from"]: e["to"] for e in edges}
    order = [ids[0]]
    while (step := following.get(order[-1])) and step not in order:
        order.append(step)
    return order


def _tree_order(root: str, outgoing: dict[str, list[str]]) -> list[str]:
    order: list[str] = []

    def visit(node_id: str) -> None:
        if node_id in order:
            return
        order.append(node_id)
        for child in outgoing.get(node_id, []):
            visit(child)

    visit(root)
    return order


def _embed_errors(data: dict) -> list[dict]:
    parsed = parse_embed_url(data["url"])
    if parsed is None:
        return [_err("/data/url", "bad_embed_url", "Not the public page of a resource at a known provider.")]
    if parsed["provider"] != data["provider"]:
        return [_err("/data/provider", "provider_mismatch", "The provider is not the one of the url.")]
    return []


_SIGNED_URL_PARAMS = frozenset(
    {"x-amz-signature", "x-amz-expires", "signature", "expires", "sig", "token", "exp"}
)


def _is_expiring_signed_url(url: str) -> bool:
    from urllib.parse import parse_qs, urlparse

    try:
        parsed = urlparse(url)
        keys = {k.lower() for k in parse_qs(parsed.query).keys()}
    except ValueError:
        return False
    return bool(keys & _SIGNED_URL_PARAMS)


def _media_ref_errors(data: dict) -> list[dict]:
    ref = data.get("media_ref")
    if not isinstance(ref, dict):
        return []
    urls: list[tuple[str, str]] = []
    if isinstance(ref.get("url"), str) and ref["url"]:
        urls.append(("/data/media_ref/url", ref["url"]))
    for i, var in enumerate(ref.get("variants") or []):
        if isinstance(var, dict) and isinstance(var.get("url"), str) and var["url"]:
            urls.append((f"/data/media_ref/variants/{i}/url", var["url"]))
    for path, u in urls:
        if _is_expiring_signed_url(u):
            return [
                _err(
                    path,
                    "signed_url_forbidden",
                    "Persisted media_ref must not contain expiring signed URLs.",
                )
            ]
    return []


def _extra_checks(kind: str, data: dict) -> list[dict]:
    if kind == "embed":
        return _embed_errors(data)
    if kind == "chart":
        return _chart_errors(data)
    if kind == "diagram":
        return _diagram_errors(data)
    if kind == "table" and data.get("header"):
        width = len(data["header"])
        for i, row in enumerate(data.get("rows") or []):
            if len(row) != width:
                return [
                    _err(
                        f"/data/rows/{i}",
                        "bad_count",
                        "Every row has as many cells as the header.",
                    )
                ]
    if kind == "image" and not (data.get("media_id") or data.get("src") or data.get("media_ref")):
        return [_err("/data", "missing_required", "An image needs media_id, src, or media_ref.")]
    if data.get("media_ref") is not None:
        mref_errs = _media_ref_errors(data)
        if mref_errs:
            return mref_errs
    return []


def validate_block(
    block, allowed: set[str] | frozenset[str] | list | tuple | None = None
) -> tuple[dict | None, list[dict]]:
    """``(clean_block, [])`` or ``(None, errors)``; errors are ``{path, code, message}`` relative to the block."""
    if not isinstance(block, dict):
        return None, [_err("", "wrong_type", "A block is an object.")]
    kind = block.get("type")
    if kind not in SCHEMA["blocks"] or (allowed is not None and kind not in allowed):
        return None, [
            _err(
                "/type",
                "unknown_block",
                f"'{kind}' is not a block type this site uses.",
            )
        ]
    errors: list[dict] = []
    unknown = sorted(set(block) - set(SCHEMA["envelope"]["properties"]))
    if unknown:
        return None, [
            _err(
                f"/{unknown[0]}",
                "unknown_property",
                f"'{unknown[0]}' is not part of a block.",
            )
        ]
    if block.get("version", VERSION) != VERSION:
        return None, [
            _err(
                "/version",
                "unsupported_version",
                f"Only version {VERSION} blocks are supported.",
            )
        ]
    data = _clean(
        SCHEMA["blocks"][kind]["data"],
        block.get("data") if block.get("data") is not None else {},
        "/data",
        errors,
    )
    if data is None or errors:
        return None, errors or [_err("/data", "invalid", "The block data is not valid.")]
    errors = _extra_checks(kind, data)
    if errors:
        return None, errors
    settings_in = block.get("settings") or {}
    settings_errors: list[dict] = []
    settings = _clean(
        SCHEMA["envelope"]["properties"]["settings"],
        settings_in,
        "/settings",
        settings_errors,
    )
    if settings is None:
        return None, settings_errors
    block_id = str(block.get("id") or "").strip()[:64] or uuid.uuid4().hex
    return {
        "id": block_id,
        "type": kind,
        "version": VERSION,
        "data": data,
        "settings": {
            "width": settings.get("width", "content"),
            "style": settings.get("style", "default"),
        },
    }, []


def normalize_blocks(blocks, allowed=None) -> tuple[list[dict], list[dict]]:
    """Clean every valid block; invalid ones are left out and reported (``path`` is ``/<index>/...``)."""
    if blocks in (None, ""):
        return [], []
    if not isinstance(blocks, list):
        return [], [_err("", "wrong_type", "Blocks are a list.")]
    if len(blocks) > MAX_BLOCKS:
        return [], [_err("", "bad_count", f"At most {MAX_BLOCKS} blocks.")]
    clean, errors = [], []
    seen: set[str] = set()
    for index, block in enumerate(blocks):
        result, problems = validate_block(block, allowed)
        if result is None:
            errors.extend({**e, "path": f"/{index}{e['path']}"} for e in problems)
            continue
        if result["id"] in seen:
            result["id"] = uuid.uuid4().hex
        seen.add(result["id"])
        clean.append(result)
    return clean, errors


# ------------------------------------------------------------------ text


def _origins(kind: str) -> dict[str, str]:
    props = SCHEMA["blocks"].get(kind, {}).get("data", {}).get("properties", {})
    return {name: prop.get("x-origin", "ai_generated") for name, prop in props.items()}


def _code_fields(kind: str) -> set[str]:
    props = SCHEMA["blocks"].get(kind, {}).get("data", {}).get("properties", {})
    return {name for name, prop in props.items() if prop.get("x-format") == "code"}


def text_paths(block: dict, *, written_only: bool = True) -> list[tuple[tuple, str]]:
    """``[(path, text)]`` of reader-facing strings in a block (``("data", "items", 0, "text")``).

    ``written_only`` leaves out fields code fills (``x-origin: derived``: card titles from a lookup, sources, media).
    """
    origins = _origins(block.get("type", ""))
    code = _code_fields(block.get("type", ""))
    found: list[tuple[tuple, str]] = []

    def walk(value, path):
        if isinstance(value, dict):
            for key, child in value.items():
                if key not in _NOT_TEXT:
                    walk(child, (*path, key))
        elif isinstance(value, list):
            for i, child in enumerate(value):
                walk(child, (*path, i))
        elif isinstance(value, str) and value.strip():
            found.append((path, value))

    for key, value in (block.get("data") or {}).items():
        if key in _NOT_TEXT or key in code or (written_only and origins.get(key) == "derived"):
            continue
        walk(value, ("data", key))
    return found


def code_text(blocks) -> list[tuple[int, str]]:
    """``[(block index, code)]`` of the code samples: counted and checked apart from the reader-facing text."""
    return [
        (index, block["data"][field])
        for index, block in enumerate(blocks or [])
        if isinstance(block, dict) and isinstance(block.get("data"), dict)
        for field in sorted(_code_fields(block.get("type", "")))
        if isinstance(block["data"].get(field), str)
    ]


def set_path(block: dict, path: tuple | list, value) -> None:
    node = block
    for part in path[:-1]:
        node = node[part]
    node[path[-1]] = value


def blocks_text(blocks, *, written_only: bool = False) -> str:
    """The reader-facing text of the blocks; ``embed`` and ``map`` (a player, a place) are not text and are left out."""
    return " ".join(
        html_to_text(text)
        for block in blocks or []
        if isinstance(block, dict) and block.get("type") not in NOT_COUNTED_TYPES
        for _p, text in text_paths(block, written_only=written_only)
    )


def word_count(value) -> int:
    text = blocks_text(value) if isinstance(value, list) else html_to_text(value)
    return len(_WORD.findall(text))


# ------------------------------------------------------------------ rendering


def _e(value) -> str:
    return _html.escape(str(value or ""), quote=True)


def _title(data: dict, tag: str = "h3", fallback: str = "") -> str:
    title = data.get("title") or fallback
    return f'<{tag} class="sb-block__title">{_e(title)}</{tag}>' if title else ""


def _pairs(data: dict, cls: str) -> str:
    rows = "".join(
        f"<dt>{_e(i.get('label'))}</dt><dd>{_e(i.get('value'))}</dd>"
        for i in data.get("items") or []
    )
    return f'<aside class="sb-block sb-{cls}">{_title(data)}<dl>{rows}</dl></aside>'


def _card(block: dict) -> str:
    data = block["data"]
    if not data.get("title"):
        return ""  # an unresolved reference is not rendered
    name = f"<strong>{_e(data['title'])}</strong>"
    head = f'<a href="{_e(data["url"])}">{name}</a>' if data.get("url") else name
    summary = f"<p>{_e(data['summary'])}</p>" if data.get("summary") else ""
    note = f'<p class="sb-card__note">{_e(data["note"])}</p>' if data.get("note") else ""
    return f'<aside class="sb-block sb-card sb-{block["type"].replace("_", "-")}">{head}{summary}{note}</aside>'


def _number(value) -> str:
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    return f"{value:,}"


def _with_unit(value, unit: str) -> str:
    """The number with its unit; ``SpicaBlocks.tsx`` writes it the same way."""
    number = _number(value)
    if unit in ("$", "€", "£", "¥", "₹", "₽"):  # noqa: RUF001
        return f"{unit}{number}"
    return f"{number}{unit}" if unit.startswith("%") else f"{number} {unit}"


def _chart_html(data: dict, labels: dict) -> str:
    """The chart as text: its numbers in a table and its source. The SVG is drawn only by ``SpicaBlocks.tsx``: RSS,
    search and legacy bodies get the numbers, and nothing here repeats the layout."""
    series, unit = data["series"], data["unit"]
    head = "".join(f'<th scope="col">{_e(item["name"])}</th>' for item in series)
    rows = "".join(
        f'<tr><th scope="row">{_e(category)}</th>'
        + "".join(f"<td>{_e(_with_unit(item['values'][i], unit))}</td>" for item in series)
        + "</tr>"
        for i, category in enumerate(data["categories"])
    )
    caption = (
        f'<p class="sb-chart__caption">{_e(data["caption"])}</p>' if data.get("caption") else ""
    )
    url = _safe_href(data["source_url"])
    name = _e(data["source_title"])
    link = f'<a href="{_e(url)}" rel="nofollow noopener">{name}</a>' if url else name
    return (
        f'<figure class="sb-block sb-chart sb-chart--{_e(data["kind"])}">'
        f"<figcaption>{_e(data['title'])}</figcaption>"
        f'<table class="sb-table"><thead><tr><th scope="col">{_e(data.get("x_label"))}</th>{head}</tr></thead>'
        f"<tbody>{rows}</tbody></table>{caption}"
        f'<p class="sb-chart__source">{_e(labels["chartSource"])}: {link}, {_e(labels["chartAsOf"])} {_e(data["as_of"])}</p>'
        "</figure>"
    )


def _step_html(node: dict, nested: str = "", following: str = "") -> str:
    note = f' <span class="sb-diagram__note">{_e(node["note"])}</span>' if node.get("note") else ""
    return f"<li><strong>{_e(node['label'])}</strong>{note}{following}{nested}</li>"


def _diagram_steps(data: dict) -> str:
    """The text alternative: the steps in reading order, nested for a hierarchy, in pairs for a comparison."""
    nodes = {node["id"]: node for node in data["nodes"]}
    ids, edges, kind = list(nodes), data["edges"], data["kind"]
    if kind == "comparison":
        columns = data.get("column_labels") or []
        before, after = (f"{_e(c)}: " for c in columns) if columns else ("", "")

        def side(node: dict) -> str:
            note = f" ({_e(node['note'])})" if node.get("note") else ""
            return f"<strong>{_e(node['label'])}</strong>{note}"

        return (
            '<ol class="sb-diagram__steps">'
            + "".join(
                f"<li>{before}{side(nodes[e['from']])} → {after}{side(nodes[e['to']])}"
                + (f" ({_e(e['label'])})" if e.get("label") else "")
                + "</li>"
                for e in edges
            )
            + "</ol>"
        )
    if kind == "hierarchy":
        outgoing = {i: [e["to"] for e in edges if e["from"] == i] for i in ids}
        root = next(i for i in ids if not any(e["to"] == i for e in edges))

        def branch(node_id: str) -> str:
            children = "".join(branch(child) for child in outgoing[node_id])
            return _step_html(nodes[node_id], f"<ol>{children}</ol>" if children else "")

        return f'<ol class="sb-diagram__steps">{branch(root)}</ol>'
    order = _ring_order(ids, edges) if kind == "cycle" else _flow_order(ids, edges)
    items = []
    for index, node_id in enumerate(order):
        targets = [e for e in edges if e["from"] == node_id]
        after = order[index + 1] if index + 1 < len(order) else None
        obvious = len(targets) == 1 and targets[0]["to"] == after and not targets[0].get("label")
        following = (
            ""
            if obvious or not targets
            else ' <span class="sb-diagram__next">→ '
            + ", ".join(
                _e(nodes[e["to"]]["label"]) + (f" ({_e(e['label'])})" if e.get("label") else "")
                for e in targets
            )
            + "</span>"
        )
        items.append(_step_html(nodes[node_id], following=following))
    return f'<ol class="sb-diagram__steps">{"".join(items)}</ol>'


def _diagram_html(data: dict) -> str:
    caption = (
        f'<p class="sb-diagram__caption">{_e(data["caption"])}</p>' if data.get("caption") else ""
    )
    return (
        f'<figure class="sb-block sb-diagram sb-diagram--{_e(data["kind"])}">'
        f"<figcaption>{_e(data['title'])}</figcaption>{_diagram_steps(data)}{caption}</figure>"
    )


MAP_NAMES = {"osm": "OpenStreetMap", "google": "Google Maps"}
COVER_STYLE = (
    "html{height:100%}body{align-items:center;background:#16181d;display:flex;height:100%;justify-content:center;margin:0}a{align-items:center;color:#fff;display:flex;flex-direction:column;font:600 16px/1.35 system-ui,sans-serif;gap:12px;justify-content:center;min-height:100%;padding:16px;box-sizing:border-box;text-align:center;text-decoration:none;width:100%}a:focus-visible{outline:3px solid #fff;outline-offset:-6px}"
    "svg{fill:currentColor;height:44px;width:44px}"
)
COVER_ICONS = {
    "embed": "M8 5v14l11-7z",
    "map": "M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7zm0 9.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5z",
}


def _cover_page(src: str, title: str, kind: str) -> str:
    """What the frame holds until the visitor presses it: our own small page with one link to the player. Nothing is
    asked from the provider before that, and it works without JavaScript."""
    return (
        f'<!doctype html><meta charset="utf-8"><title>{_e(title)}</title><style>{COVER_STYLE}</style>'
        f'<a href="{_e(src)}" referrerpolicy="{REFERRER_POLICY}"><svg viewBox="0 0 24 24" aria-hidden="true">'
        f'<path d="{COVER_ICONS[kind]}"/></svg>{_e(title)}</a>'
    )


def _note(labels: dict, provider: str, cls: str) -> str:
    return f'<p class="{cls}">{_e(str(labels["embedNote"]).replace("{provider}", provider))}</p>'


def _frame(src: str, title: str, sandbox: str, allow: str = "") -> str:
    allowed = f' allow="{allow}"' if allow else ""
    kind = "embed" if allow else "map"
    return (
        f'<div class="sb-{kind}__frame"><iframe srcdoc="{_e(_cover_page(src, title, kind))}" title="{_e(title)}" '
        f'loading="lazy" sandbox="{sandbox}" referrerpolicy="{REFERRER_POLICY}"{allowed}></iframe></div>'
    )


def _embed_html(data: dict, labels: dict, embeds: bool) -> str:
    parsed = parse_embed_url(data.get("url"), data.get("start"))
    if parsed is None or parsed["provider"] != data.get("provider"):
        return ""  # an address that is not on the allowlist is never rendered
    name = EMBED_PROVIDERS[parsed["provider"]]
    aspect = data.get("aspect") if data.get("aspect") in EMBED_ASPECTS else parsed["aspect"]
    open_label = str(labels["embedOpen"]).replace("{provider}", name)
    caption = f"<figcaption>{_e(data['caption'])}</figcaption>" if data.get("caption") else ""
    cls = f"sb-block sb-embed sb-embed--{parsed['provider']}"
    href = f'<a href="{_e(data["url"])}" rel="nofollow noopener" target="_blank">'
    if not embeds:
        text = _e(f"{open_label}: {data.get('title')}")
        return f'<figure class="{cls} sb-embed--link"><p class="sb-embed__link">{href}{text}</a></p>{caption}</figure>'
    return (
        f'<figure class="{cls} sb-embed--{aspect.replace(":", "-")}">'
        + _frame(parsed["embed_src"], data.get("title"), EMBED_SANDBOX, EMBED_ALLOW)
        + _note(labels, name, "sb-embed__note")
        + f'<p class="sb-embed__link">{href}{_e(open_label)}</a></p>{caption}</figure>'
    )


def _map_html(data: dict, labels: dict, embeds: bool) -> str:
    links = map_links(data)
    if links is None:
        return ""
    provider = "google" if data.get("provider") == "google" else "osm"
    place = f"<strong>{_e(data.get('label'))}</strong>"
    if data.get("address"):
        place += f' <span class="sb-map__address">{_e(data["address"])}</span>'
    markers = [
        marker
        for marker in (data.get("markers") or [])[:MAX_MARKERS]
        if isinstance(marker, dict) and _point(marker.get("lat"), marker.get("lng"))
    ]
    pins = "".join(
        f'<li><a href="{_e(map_links({**m, "zoom": _zoom(data)})["osm"])}" rel="nofollow noopener" target="_blank">{_e(m.get("label"))}</a></li>'
        for m in markers
    )
    pins = f'<ul class="sb-map__markers">{pins}</ul>' if pins else ""
    anchors = "".join(
        f'<li><a href="{_e(links[key])}" rel="nofollow noopener" target="_blank">{_e(labels[name])}</a></li>'
        for key, name in (("osm", "mapOsm"), ("google", "mapGoogle"), ("apple", "mapApple"))
    )
    caption = f"<figcaption>{_e(data['caption'])}</figcaption>" if data.get("caption") else ""
    src = map_embed_src({**data, "provider": provider}) if embeds else None
    frame = ""
    if src:
        frame = _frame(src, data.get("label"), MAP_SANDBOX) + _note(labels, MAP_NAMES[provider], "sb-map__note")
    return (
        f'<figure class="sb-block sb-map sb-map--{provider}">{frame}<p class="sb-map__place">{place}</p>{pins}'
        f'<ul class="sb-map__links">{anchors}</ul>{caption}</figure>'
    )


def render_block_html(block: dict, labels: dict | None = None, embeds: bool = True) -> str:
    """Neutral HTML of one block. ``embeds=False`` leaves out every iframe (an ``embed`` is then only its link, a
    ``map`` only its place and links): for RSS, email, search snippets and sites that ask for consent first."""
    labels = {**DEFAULT_LABELS, **(labels or {})}
    kind, data = block.get("type"), block.get("data") or {}
    if kind == "rich_text":
        return sanitize_html(data.get("html", ""), "text")
    if kind == "heading":
        level = data.get("level") if data.get("level") in (2, 3, 4) else 2
        anchor = f' id="sb-{_e(block["id"])}"' if block.get("id") else ""
        return f"<h{level}{anchor}>{_e(data.get('text'))}</h{level}>"
    if kind in ("unordered_list", "ordered_list"):
        tag = "ul" if kind == "unordered_list" else "ol"
        return (
            f'<{tag} class="sb-list">'
            + "".join(f"<li>{_e(i)}</li>" for i in data.get("items") or [])
            + f"</{tag}>"
        )
    if kind == "table":
        caption = f"<caption>{_e(data['caption'])}</caption>" if data.get("caption") else ""
        head = (
            "<thead><tr>"
            + "".join(f'<th scope="col">{_e(c)}</th>' for c in data["header"])
            + "</tr></thead>"
            if data.get("header")
            else ""
        )
        rows = "".join(
            "<tr>" + "".join(f"<td>{_e(c)}</td>" for c in row) + "</tr>"
            for row in data.get("rows") or []
        )
        return f'<table class="sb-table">{caption}{head}<tbody>{rows}</tbody></table>'
    if kind == "quote":
        cite = f"<figcaption>{_e(data['cite'])}</figcaption>" if data.get("cite") else ""
        return f'<figure class="sb-block sb-quote"><blockquote><p>{_e(data.get("text"))}</p></blockquote>{cite}</figure>'
    if kind == "callout":
        tone = (
            data.get("tone") if data.get("tone") in ("info", "tip", "warning", "note") else "info"
        )
        title = (
            f'<p class="sb-callout__title"><strong>{_e(data["title"])}</strong></p>'
            if data.get("title")
            else ""
        )
        return f'<aside class="sb-block sb-callout sb-callout--{tone}">{title}<p>{_e(data.get("body"))}</p></aside>'
    if kind == "faq":
        items = "".join(
            f"<details><summary>{_e(i.get('question'))}</summary><p>{_e(i.get('answer'))}</p></details>"
            for i in data.get("items") or []
        )
        return (
            f'<section class="sb-block sb-faq">{_title(data, "h2", labels["faq"])}{items}</section>'
        )
    if kind == "image":
        ref = data.get("media_ref")
        if isinstance(ref, dict) and (ref.get("url") or ref.get("variants")):
            variants = [v for v in (ref.get("variants") or []) if isinstance(v, dict) and v.get("url")]
            avif_srcset = ", ".join(
                f"{_e(v['url'])} {int(v['w'])}w" for v in variants if v.get("format") == "avif" and v.get("w")
            )
            webp_srcset = ", ".join(
                f"{_e(v['url'])} {int(v['w'])}w" for v in variants if v.get("format") == "webp" and v.get("w")
            )
            sources_html = ""
            if avif_srcset:
                sources_html += f'<source type="image/avif" srcset="{avif_srcset}">'
            if webp_srcset:
                sources_html += f'<source type="image/webp" srcset="{webp_srcset}">'
            img_src = ref.get("url") or variants[0]["url"]
            alt_text = ref.get("alt") or data.get("alt") or ""
            fp = ref.get("focal_point") or {}
            pos_style = ""
            if isinstance(fp.get("x"), int | float) and isinstance(fp.get("y"), int | float):
                pos_style = f' style="object-position: {round(float(fp["x"]) * 100, 1)}% {round(float(fp["y"]) * 100, 1)}%"'
            attr = ref.get("attribution") if isinstance(ref.get("attribution"), dict) else None
            cap_parts = []
            if data.get("caption"):
                cap_parts.append(_e(data["caption"]))
            if attr and attr.get("text"):
                if attr.get("source_url"):
                    cap_parts.append(
                        f'<a href="{_e(attr["source_url"])}" rel="nofollow noopener">{_e(attr["text"])}</a>'
                    )
                else:
                    cap_parts.append(_e(attr["text"]))
            elif data.get("credit"):
                cap_parts.append(_e(data["credit"]))
            cap = f"<figcaption>{' — '.join(cap_parts)}</figcaption>" if cap_parts else ""
            return (
                f'<figure class="sb-block sb-image"><picture>{sources_html}'
                f'<img src="{_e(img_src)}" alt="{_e(alt_text)}" loading="lazy"{pos_style}>'
                f"</picture>{cap}</figure>"
            )
        if not data.get("src"):
            return ""  # a media id is resolved by the site's own renderer
        caption = " — ".join(_e(x) for x in (data.get("caption"), data.get("credit")) if x)
        cap = f"<figcaption>{caption}</figcaption>" if caption else ""
        return f'<figure class="sb-block sb-image"><img src="{_e(data["src"])}" alt="{_e(data.get("alt"))}" loading="lazy">{cap}</figure>'
    if kind == "divider":
        return '<hr class="sb-divider">'
    if kind == "code":
        language = data.get("language") or "text"
        label = [
            f'<code class="sb-code__filename">{_e(data["filename"])}</code>'
            if data.get("filename")
            else "",
            _e(data.get("caption")),
        ]
        caption = " ".join(part for part in label if part)
        cap = f"<figcaption>{caption}</figcaption>" if caption else ""
        return (
            f'<figure class="sb-block sb-code">{cap}<pre><code class="language-{_e(language)}">'
            f"{_e(data.get('code'))}</code></pre></figure>"
        )
    if kind == "chart":
        return _chart_html(data, labels)
    if kind == "diagram":
        return _diagram_html(data)
    if kind == "embed":
        return _embed_html(data, labels, embeds)
    if kind == "map":
        return _map_html(data, labels, embeds)
    if kind == "source_list":
        items = "".join(
            f'<li><a href="{_e(i["url"])}" rel="nofollow noopener">{_e(i.get("title") or i["url"])}</a>'
            + (f" — {_e(i['publisher'])}" if i.get("publisher") else "")
            + "</li>"
            for i in data.get("items") or []
        )
        return f'<section class="sb-block sb-sources">{_title(data, "h2", labels["sources"])}<ol>{items}</ol></section>'
    if kind == "live_metrics":
        items = "".join(
            f'<div class="sb-metric"><dt>{_e(i.get("label"))}</dt><dd>{_e(i.get("value"))}'
            + (f'<span class="sb-metric__note">{_e(i["note"])}</span>' if i.get("note") else "")
            + "</dd></div>"
            for i in data.get("items") or []
        )
        meta = " · ".join(_e(x) for x in (data.get("source"), f'as of {data["as_of"]}' if data.get("as_of") else "") if x)
        foot = f'<p class="sb-muted">{meta}</p>' if meta else ""
        if not items:
            if not (data.get("title") and _safe_href(data.get("url") or "")):
                return ""
            return f'<section class="sb-block sb-live-metrics">{_title(data)}{foot}</section>'
        return f'<section class="sb-block sb-live-metrics">{_title(data)}<dl class="sb-metric-grid__list">{items}</dl>{foot}</section>'
    if kind in REF_LOOKUPS:
        return _card(block)
    if kind == "step_by_step":
        steps = "".join(
            f"<li><strong>{_e(i.get('title'))}</strong>"
            + (f"<p>{_e(i['text'])}</p>" if i.get("text") else "")
            + "</li>"
            for i in data.get("items") or []
        )
        return f'<section class="sb-block sb-steps">{_title(data)}<ol>{steps}</ol></section>'
    if kind == "pros_cons":
        pros = "".join(f"<li>{_e(i)}</li>" for i in data.get("pros") or [])
        cons = "".join(f"<li>{_e(i)}</li>" for i in data.get("cons") or [])
        return (
            f'<section class="sb-block sb-pros-cons">{_title(data)}'
            f'<div class="sb-pros"><h4>{_e(labels["pros"])}</h4><ul>{pros}</ul></div>'
            f'<div class="sb-cons"><h4>{_e(labels["cons"])}</h4><ul>{cons}</ul></div></section>'
        )
    if kind == "fact_box":
        return _pairs(data, "fact-box")
    if kind == "practical_information":
        return _pairs(data, "practical-information")
    if kind == "article_summary":
        items = "".join(f"<li>{_e(i)}</li>" for i in data.get("items") or [])
        return f'<aside class="sb-block sb-summary">{_title(data, "h3", labels["summary"])}<ul>{items}</ul></aside>'
    if kind == "timeline":
        items = "".join(
            f"<li><time>{_e(i.get('date'))}</time> <strong>{_e(i.get('title'))}</strong>"
            + (f"<p>{_e(i['text'])}</p>" if i.get("text") else "")
            + "</li>"
            for i in data.get("items") or []
        )
        return f'<section class="sb-block sb-timeline">{_title(data)}<ol>{items}</ol></section>'
    # ---------------- Revision 1.4 fleet & template-pack blocks ----------------
    if kind == "gallery":
        layout = data.get("layout") if data.get("layout") in ("grid", "masonry", "strip") else "grid"
        figs = "".join(
            f'<figure class="sb-gallery__item"><img src="{_e(_safe_href(i.get("src") or ""))}" alt="{_e(i.get("alt"))}" loading="lazy">'
            + (f"<figcaption>{_e(i['caption'])}</figcaption>" if i.get("caption") else "")
            + "</figure>"
            for i in data.get("items") or []
            if _safe_href(i.get("src") or "")
        )
        return f'<section class="sb-block sb-gallery sb-gallery--{layout}">{_title(data)}<div class="sb-gallery__grid">{figs}</div></section>' if figs else ""
    if kind == "video":
        src = _safe_href(data.get("src") or "")
        if not src:
            return ""
        poster = _safe_href(data.get("poster") or "")
        pa = f' poster="{_e(poster)}"' if poster else ""
        cap = " — ".join(_e(x) for x in (data.get("caption"), data.get("duration")) if x)
        return f'<figure class="sb-block sb-video">{_title(data)}<video controls preload="metadata"{pa} src="{_e(src)}"></video>' + (f"<figcaption>{cap}</figcaption>" if cap else "") + "</figure>"
    if kind == "audio":
        src = _safe_href(data.get("src") or "")
        if not src:
            return ""
        meta = " — ".join(_e(x) for x in (data.get("artist"), data.get("duration")) if x)
        sub = f'<p class="sb-muted">{meta}</p>' if meta else ""
        cap = f'<figcaption>{_e(data["caption"])}</figcaption>' if data.get("caption") else ""
        return f'<figure class="sb-block sb-audio"><strong class="sb-card__title">{_e(data.get("title"))}</strong>{sub}<audio controls preload="metadata" src="{_e(src)}"></audio>{cap}</figure>'
    if kind == "file_download":
        url = _safe_href(data.get("url") or "")
        if not url:
            return ""
        meta = " · ".join(_e(x) for x in (data.get("file_format"), data.get("file_size")) if x)
        desc = f"<p>{_e(data['description'])}</p>" if data.get("description") else ""
        return f'<aside class="sb-block sb-card sb-download"><a class="sb-card__title" href="{_e(url)}" rel="noopener">{_e(data.get("title"))}</a>{desc}' + (f'<p class="sb-muted">{meta}</p>' if meta else "") + "</aside>"
    if kind == "cta":
        url = _safe_href(data.get("url") or "")
        if not url:
            return ""
        tone = data.get("tone") if data.get("tone") in ("primary", "neutral", "subtle") else "primary"
        text = f"<p>{_e(data['text'])}</p>" if data.get("text") else ""
        return f'<aside class="sb-block sb-cta sb-cta--{tone}"><h3>{_e(data.get("title"))}</h3>{text}<a class="sb-cta__btn" href="{_e(url)}">{_e(data.get("label"))}</a></aside>'
    if kind == "author_note":
        name_html = _e(data.get("name"))
        url = _safe_href(data.get("url") or "")
        if url:
            name_html = f'<a href="{_e(url)}">{name_html}</a>'
        role = f' <span class="sb-muted">· {_e(data["role"])}</span>' if data.get("role") else ""
        return f'<aside class="sb-block sb-card sb-author-note"><p class="sb-card__title">{name_html}{role}</p><p>{_e(data.get("text"))}</p></aside>'
    if kind in ("related_content", "series_navigation"):
        cls = "sb-related" if kind == "related_content" else "sb-series"
        tag = "ul" if kind == "related_content" else "ol"
        rows = []
        for i in data.get("items") or []:
            u = _safe_href(i.get("url") or "")
            if not u:
                continue
            cur = ' aria-current="page"' if i.get("current") else ""
            tg = f' <span class="sb-badge">{_e(i["tag"])}</span>' if i.get("tag") else ""
            sm = f'<p class="sb-muted">{_e(i["summary"])}</p>' if i.get("summary") else ""
            rows.append(f'<li><a href="{_e(u)}"{cur}>{_e(i.get("title"))}</a>{tg}{sm}</li>')
        return f'<nav class="sb-block {cls}">{_title(data)}<{tag}>{"".join(rows)}</{tag}></nav>' if rows else ""
    if kind == "disclosure":
        k = data.get("kind") if data.get("kind") in ("affiliate", "sponsored", "editorial", "ai_assisted") else "editorial"
        return f'<aside class="sb-block sb-callout sb-callout--note sb-disclosure sb-disclosure--{k}">{_title(data, "h3")}<p>{_e(data.get("text"))}</p></aside>'
    if kind == "methodology_note":
        upd = f'<span class="sb-muted">Updated {_e(data["updated_at"])}</span>' if data.get("updated_at") else ""
        u = _safe_href(data.get("url") or "")
        lnk = f' <a href="{_e(u)}">Full methodology</a>' if u else ""
        foot = f'<p class="sb-muted">{upd}{lnk}</p>' if (upd or lnk) else ""
        return f'<aside class="sb-block sb-card sb-methodology">{_title(data, "h3")}<p>{_e(data.get("text"))}</p>{foot}</aside>'
    if kind == "metric_grid":
        items = "".join(
            f'<div class="sb-metric"><dt>{_e(i.get("label"))}</dt><dd>{_e(i.get("value"))}'
            + (f'<span class="sb-metric__note">{_e(i["note"])}</span>' if i.get("note") else "")
            + "</dd></div>"
            for i in data.get("items") or []
        )
        return f'<section class="sb-block sb-metric-grid">{_title(data)}<dl class="sb-metric-grid__list">{items}</dl></section>' if items else ""
    if kind == "before_after":
        bl = _e(data.get("before_label") or "Before")
        al = _e(data.get("after_label") or "After")
        return f'<section class="sb-block sb-before-after">{_title(data)}<div class="sb-before-after__grid"><div class="sb-card"><h4>{bl}</h4><p>{_e(data.get("before"))}</p></div><div class="sb-card"><h4>{al}</h4><p>{_e(data.get("after"))}</p></div></div></section>'
    if kind == "live_update":
        st = data.get("status") if data.get("status") in ("info", "update", "resolved", "alert") else "update"
        return f'<aside class="sb-block sb-callout sb-live-update sb-live-update--{st}"><p class="sb-muted"><time>{_e(data.get("timestamp"))}</time> · {_e(st.upper())}</p>{_title(data, "h3")}<p>{_e(data.get("text"))}</p></aside>'
    if kind == "score_breakdown":
        overall = f'<p class="sb-score__overall"><strong>{_e(data["overall"])}</strong>' + (f' / {_e(data["scale"])}' if data.get("scale") else "") + "</p>" if data.get("overall") else ""
        rows = "".join(
            f'<li><span class="sb-score__label">{_e(i.get("label"))}</span> <strong>{_e(i.get("score"))}</strong>'
            + (f'<span class="sb-muted"> — {_e(i["note"])}</span>' if i.get("note") else "")
            + "</li>"
            for i in data.get("items") or []
        )
        return f'<section class="sb-block sb-score">{_title(data)}{overall}<ul class="sb-score__list">{rows}</ul></section>' if rows else ""
    if kind == "verdict":
        sc = f'<span class="sb-badge">{_e(data["score"])}</span>' if data.get("score") else ""
        bf = f'<p class="sb-muted">Best for: {_e(data["best_for"])}</p>' if data.get("best_for") else ""
        u = _safe_href(data.get("cta_url") or "")
        cta = f'<p><a class="sb-cta__btn" href="{_e(u)}">{_e(data.get("cta_label") or "Learn more")}</a></p>' if u else ""
        return f'<aside class="sb-block sb-card sb-verdict">{_title(data, "h3")}{sc}{bf}<p>{_e(data.get("summary"))}</p>{cta}</aside>'
    if kind in ("offer_card", "ticket_offer", "job_card", "property_card", "product_card"):
        cls = "sb-" + kind.replace("_", "-")
        u = _safe_href(data.get("url") or "")
        title_html = f'<a class="sb-card__title" href="{_e(u)}">{_e(data.get("title"))}</a>' if u else f'<strong class="sb-card__title">{_e(data.get("title"))}</strong>'
        bits = [data.get(k) for k in ("provider", "company", "vendor", "location", "price", "discount", "salary", "specs", "rating", "availability", "date", "coupon") if data.get(k)]
        meta = f'<p class="sb-muted">{" · ".join(_e(b) for b in bits)}</p>' if bits else ""
        summ = f"<p>{_e(data['summary'])}</p>" if data.get("summary") else ""
        cta_txt = data.get("cta_label") or data.get("label") or ""
        cta = f'<p><a class="sb-cta__btn" href="{_e(u)}">{_e(cta_txt)}</a></p>' if (u and cta_txt) else ""
        return f'<aside class="sb-block sb-card {cls}">{title_html}{meta}{summ}{cta}</aside>'
    if kind == "comparison_table":
        cols = data.get("columns") or []
        head = "<thead><tr>" + "".join(f'<th scope="col">{_e(c)}</th>' for c in cols) + "</tr></thead>"
        body = "<tbody>" + "".join("<tr>" + "".join(f"<td>{_e(cell)}</td>" for cell in row) + "</tr>" for row in data.get("rows") or []) + "</tbody>"
        cap = f"<caption>{_e(data['caption'])}</caption>" if data.get("caption") else ""
        return f'<section class="sb-block sb-comparison">{_title(data)}<div class="sb-table-wrap"><table class="sb-table">{cap}{head}{body}</table></div></section>'
    if kind == "tracklist":
        items = "".join(
            "<li>" + (f'<span class="sb-muted">{_e(i["position"])}.</span> ' if i.get("position") else "")
            + (f'{_e(i["artist"])} — ' if i.get("artist") else "")
            + f'<strong>{_e(i.get("title"))}</strong>'
            + (f' <span class="sb-muted">({_e(i["duration"])})</span>' if i.get("duration") else "")
            + (f' <span class="sb-muted">[{_e(i["label"])}]</span>' if i.get("label") else "")
            + "</li>"
            for i in data.get("items") or []
        )
        return f'<section class="sb-block sb-tracklist">{_title(data)}<ol>{items}</ol></section>' if items else ""
    if kind == "lineup":
        items = []
        for i in data.get("items") or []:
            u = _safe_href(i.get("url") or "")
            name = f'<a href="{_e(u)}">{_e(i.get("name"))}</a>' if u else f'<strong>{_e(i.get("name"))}</strong>'
            meta = " · ".join(_e(x) for x in (i.get("stage"), i.get("time")) if x)
            items.append(f"<li>{name}" + (f' <span class="sb-muted">({meta})</span>' if meta else "") + "</li>")
        return f'<section class="sb-block sb-lineup">{_title(data)}<ul>{"".join(items)}</ul></section>' if items else ""
    if kind in ("event_schedule", "itinerary", "curriculum"):
        cls = "sb-" + kind.replace("_", "-")
        items = []
        for i in data.get("items") or []:
            lead = i.get("time") or i.get("label") or i.get("module") or ""
            tail = i.get("location") or i.get("duration") or ""
            body = i.get("text") or i.get("summary") or i.get("note") or ""
            items.append(
                "<li>" + (f'<span class="sb-muted">{_e(lead)}</span> ' if lead else "")
                + f'<strong>{_e(i.get("title"))}</strong>'
                + (f' <span class="sb-muted">({ _e(tail) })</span>' if tail else "")
                + (f"<p>{_e(body)}</p>" if body else "")
                + "</li>"
            )
        return f'<section class="sb-block {cls}">{_title(data)}<ol>{"".join(items)}</ol></section>' if items else ""
    if kind == "transport_option":
        bits = " · ".join(_e(x) for x in (data.get("mode"), data.get("duration"), data.get("cost")) if x)
        u = _safe_href(data.get("url") or "")
        lnk = f' <a href="{_e(u)}">Details</a>' if u else ""
        return f'<aside class="sb-block sb-card sb-transport">{_title(data, "h3")}<p class="sb-muted">{bits}</p><p>{_e(data.get("summary"))}{lnk}</p></aside>'
    if kind == "opening_hours":
        rows = "".join(f'<div class="sb-pair"><dt>{_e(i.get("day"))}</dt><dd>{_e(i.get("hours"))}</dd></div>' for i in data.get("items") or [])
        note = f'<p class="sb-muted">{_e(data["note"])}</p>' if data.get("note") else ""
        return f'<aside class="sb-block sb-card sb-opening-hours">{_title(data, "h3")}<dl>{rows}</dl>{note}</aside>' if rows else ""
    if kind == "feature_grid":
        items = "".join(
            f'<div class="sb-card"><h4>{_e(i.get("title"))}</h4>' + (f'<p>{_e(i["text"])}</p>' if i.get("text") else "") + "</div>"
            for i in data.get("items") or []
        )
        return f'<section class="sb-block sb-feature-grid">{_title(data)}<div class="sb-feature-grid__list">{items}</div></section>' if items else ""
    if kind == "testimonial":
        attr = " — ".join(_e(x) for x in (data.get("author"), data.get("role"), data.get("company")) if x)
        return f'<figure class="sb-block sb-quote sb-testimonial"><blockquote><p>{_e(data.get("quote"))}</p></blockquote><figcaption>{attr}</figcaption></figure>'
    if kind == "pricing_table":
        cards = []
        for i in data.get("items") or []:
            feats = "".join(f"<li>{_e(f)}</li>" for f in i.get("features") or [])
            u = _safe_href(i.get("cta_url") or "")
            cta = f'<a class="sb-cta__btn" href="{_e(u)}">{_e(i.get("cta_label") or "Select")}</a>' if u else ""
            summ = f'<p class="sb-muted">{_e(i["summary"])}</p>' if i.get("summary") else ""
            cards.append(
                f'<div class="sb-card sb-pricing__tier"><h4>{_e(i.get("name"))}</h4>'
                f'<p class="sb-pricing__price"><strong>{_e(i.get("price"))}</strong>'
                + (f' <span class="sb-muted">{_e(i["period"])}</span>' if i.get("period") else "")
                + f"</p>{summ}" + (f"<ul>{feats}</ul>" if feats else "") + f"{cta}</div>"
            )
        return f'<section class="sb-block sb-pricing">{_title(data)}<div class="sb-pricing__grid">{"".join(cards)}</div></section>' if cards else ""
    if kind == "course_summary":
        bits = " · ".join(_e(x) for x in (data.get("level"), data.get("duration"), data.get("format")) if x)
        u = _safe_href(data.get("url") or "")
        cta = f'<p><a class="sb-cta__btn" href="{_e(u)}">{_e(data.get("cta_label") or "View course")}</a></p>' if u else ""
        summ = f"<p>{_e(data['summary'])}</p>" if data.get("summary") else ""
        return f'<aside class="sb-block sb-card sb-course-summary"><strong class="sb-card__title">{_e(data.get("title"))}</strong>' + (f'<p class="sb-muted">{bits}</p>' if bits else "") + f"{summ}{cta}</aside>"
    if kind == "lead_form_ref":
        desc = f"<p>{_e(data['description'])}</p>" if data.get("description") else ""
        return f'<aside class="sb-block sb-card sb-lead-form-ref" data-form-id="{_e(data.get("form_id"))}">{_title(data, "h3")}{desc}<p class="sb-muted">Form: {_e(data.get("form_id"))}</p></aside>'
    if kind == "api_example":
        method = _e(data.get("method") or "GET")
        resp = f'<pre><code>{_e(data["response"])}</code></pre>' if data.get("response") else ""
        return f'<section class="sb-block sb-code sb-api-example">{_title(data, "h3")}<p><strong>{method}</strong> <code>{_e(data.get("endpoint"))}</code></p><pre><code>{_e(data.get("request"))}</code></pre>{resp}</section>'
    if kind == "version_availability":
        rows = "".join(
            f'<tr><td>{_e(i.get("target"))}</td><td>{_e(i.get("status"))}</td><td>{_e(i.get("note") or "")}</td></tr>'
            for i in data.get("items") or []
        )
        return f'<section class="sb-block sb-version-availability">{_title(data)}<div class="sb-table-wrap"><table class="sb-table"><tbody>{rows}</tbody></table></div></section>' if rows else ""
    return ""


def render_blocks_html(blocks, labels: dict | None = None, embeds: bool = True) -> str:
    """Semantic HTML of valid blocks; invalid or unknown blocks are left out, never an error. ``embeds=False``
    renders no iframe (see :func:`render_block_html`)."""
    clean, _errors = normalize_blocks(blocks)
    return "\n".join(part for part in (render_block_html(b, labels, embeds) for b in clean) if part)


# ------------------------------------------------------------------ HTML to blocks


class _Tree(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root: list = []
        self.stack: list[tuple[str, dict, list]] = []

    def _children(self) -> list:
        return self.stack[-1][2] if self.stack else self.root

    def handle_starttag(self, tag, attrs):
        node = (tag, dict(attrs), [])
        self._children().append(node)
        if tag not in _VOID:
            self.stack.append(node)

    def handle_endtag(self, tag):
        for i in range(len(self.stack) - 1, -1, -1):
            if self.stack[i][0] == tag:
                del self.stack[i:]
                return

    def handle_data(self, data):
        self._children().append(data)


def _serialize(node) -> str:
    if isinstance(node, str):
        return _html.escape(node, quote=False)
    tag, attrs, children = node
    attr = "".join(f' {k}="{_e(v)}"' for k, v in attrs.items() if v is not None)
    return (
        f"<{tag}{attr}>"
        if tag in _VOID
        else f"<{tag}{attr}>{''.join(map(_serialize, children))}</{tag}>"
    )


def _text(node) -> str:
    if isinstance(node, str):
        return node
    return " ".join(_text(c) for c in node[2])


def _find(node, tags) -> list:
    if isinstance(node, str):
        return []
    found = [node] if node[0] in tags else []
    for child in node[2]:
        found.extend(_find(child, tags))
    return found


def _clean_text(value: str) -> str:
    return re.sub(r"\s+", " ", value).strip()


def _raw_text(node) -> str:
    if isinstance(node, str):
        return node
    if node[0] == "br":
        return "\n"
    return "".join(_raw_text(c) for c in node[2])


def _code_block(node) -> dict | None:
    """``<pre>`` (optionally ``<code class="language-x">`` inside, in a ``<figure>`` with a ``<figcaption>``)."""
    pre = node if node[0] == "pre" else next(iter(_find(node, {"pre"})), None)
    if pre is None:
        return None
    inner = [c for c in pre[2] if not (isinstance(c, str) and not c.strip())]
    code = (
        inner[0]
        if len(inner) == 1 and not isinstance(inner[0], str) and inner[0][0] == "code"
        else None
    )
    css = (code[1].get("class") or "") if code else ""
    language = css[len("language-") :] if css.startswith("language-") else ""
    data = {"code": _raw_text(pre)[:8000], "language": language or "text"}
    caption = next(iter(_find(node, {"figcaption"})), None) if node[0] == "figure" else None
    if caption is not None:
        name = next((c for c in caption[2] if not isinstance(c, str) and c[0] == "code"), None)
        if name is not None:
            data["filename"] = _clean_text(_text(name))[:200]
        rest = [c for c in caption[2] if c is not name]
        text = _clean_text(" ".join(_text(c) for c in rest))
        if text:
            data["caption"] = text[:300]
    return {"type": "code", "data": data}


def _table_block(node, caption: str = "") -> dict | None:
    rows = [
        [
            _clean_text(_text(c))[:1000]
            for c in tr[2]
            if not isinstance(c, str) and c[0] in ("td", "th")
        ]
        for tr in _find(node, {"tr"})
    ]
    rows = [r for r in rows if r]
    if not rows:
        return None
    header = rows[0] if _find(node, {"th"}) else None
    body = rows[1:] if header else rows
    data = {"rows": body[:100] or [[""] * len(header)]} if header else {"rows": rows[:100]}
    if header:
        data["header"] = header[:10]
    if caption:
        data["caption"] = caption[:300]
    return {"type": "table", "data": data}


def _figure_table_blocks(node) -> list[dict]:
    """A ``<figure>`` around a table (a rendered ``chart``): a ``table`` block and the text beside it (the source).

    Never a ``chart`` again: HTML cannot show that the numbers were checked against a source."""
    caption = next(iter(_find(node, {"figcaption"})), None)
    table = next(iter(_find(node, {"table"})))
    block = _table_block(table, _clean_text(_text(caption)) if caption is not None else "")
    text = "".join(_serialize(c) for c in node[2] if not isinstance(c, str) and c[0] == "p")
    return [
        *([block] if block else []),
        *([{"type": "rich_text", "data": {"html": text}}] if html_to_text(text) else []),
    ]


def html_to_blocks(value: str, allowed=None) -> list[dict]:
    """Legacy or plain HTML to blocks: headings, lists of plain items, tables, rules and ``<pre>`` code become their
    own blocks, everything else stays in ``rich_text``. Plain text (no tags) becomes paragraphs split on blank lines.

    ``allowed`` (the site's declared types): ``<pre>`` becomes a ``code`` block only when it is allowed (or when
    ``allowed`` is ``None``); otherwise it stays in the surrounding ``rich_text``. A rendered ``chart`` becomes a
    ``table`` with its source and a rendered ``diagram`` a list in ``rich_text``: neither is rebuilt from HTML."""
    value = str(value or "").strip()
    if not value:
        return []
    if not _TAG.search(value):
        value = "".join(
            f"<p>{_html.escape(p.strip(), quote=False)}</p>"
            for p in re.split(r"\n\s*\n", value)
            if p.strip()
        )
    tree = _Tree()
    tree.feed(sanitize_html(value, "body"))
    tree.close()
    out: list[dict] = []
    buffer: list[str] = []

    def flush():
        joined = "".join(buffer).strip()
        buffer.clear()
        if html_to_text(joined):
            out.append({"type": "rich_text", "data": {"html": joined}})

    for node in tree.root:
        tag = None if isinstance(node, str) else node[0]
        if tag in ("h2", "h3", "h4") and _clean_text(_text(node)):
            flush()
            out.append(
                {
                    "type": "heading",
                    "data": {
                        "text": _clean_text(_text(node))[:200],
                        "level": int(tag[1]),
                    },
                }
            )
        elif tag in ("ul", "ol") and not _find(node, {"a", "ul", "ol"})[1:]:
            items = [
                _clean_text(_text(li))[:1000]
                for li in node[2]
                if not isinstance(li, str) and li[0] == "li"
            ]
            items = [i for i in items if i]
            if items:
                flush()
                out.append(
                    {
                        "type": "unordered_list" if tag == "ul" else "ordered_list",
                        "data": {"items": items[:50]},
                    }
                )
        elif tag == "table":
            block = _table_block(node)
            if block:
                flush()
                out.append(block)
        elif tag == "hr":
            flush()
            out.append({"type": "divider", "data": {}})
        elif (
            tag in ("pre", "figure")
            and (allowed is None or "code" in allowed)
            and (block := _code_block(node)) is not None
        ):
            flush()
            out.append(block)
        elif tag == "figure" and _find(node, {"table"}):
            flush()
            out.extend(_figure_table_blocks(node))
        else:
            buffer.append(_serialize(node))
    flush()
    clean, _errors = normalize_blocks(out)
    return clean
