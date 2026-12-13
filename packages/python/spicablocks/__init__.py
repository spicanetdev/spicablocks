"""SpicaBlocks: the shared content block kit, packaged.

The implementation is ``spicablocks.v1.spica_blocks``, an unchanged copy of the source contract
(``contracts/v1/spica_blocks.py``). This module re-exports its public API and points at the packaged resources.
Standard library only, with no network access and no runtime service.
"""

from __future__ import annotations

from pathlib import Path

from .v1.spica_blocks import (
    BLOCK_TYPES,
    DEFAULT_BLOCK_TYPES,
    DEFAULT_LABELS,
    MAX_BLOCKS,
    OPT_IN_TYPES,
    REF_LOOKUPS,
    REVISION,
    SCHEMA,
    VERSION,
    blocks_text,
    code_text,
    html_to_blocks,
    html_to_text,
    map_embed_src,
    map_links,
    normalize_blocks,
    parse_embed_url,
    render_block_html,
    render_blocks_html,
    sanitize_html,
    set_path,
    text_paths,
    validate_block,
    word_count,
)

__version__ = "@VERSION@"
KIT_DIR = Path(__file__).resolve().parent / "v1"


def resource(name: str) -> Path:
    """Path of a packaged contract file: ``blocks.schema.json``, ``parity-cases.json`` or ``spica-blocks.css``."""
    path = KIT_DIR / name
    if not path.is_file():
        raise FileNotFoundError(name)
    return path


__all__ = [
    "BLOCK_TYPES",
    "DEFAULT_BLOCK_TYPES",
    "DEFAULT_LABELS",
    "KIT_DIR",
    "MAX_BLOCKS",
    "OPT_IN_TYPES",
    "REF_LOOKUPS",
    "REVISION",
    "SCHEMA",
    "VERSION",
    "__version__",
    "blocks_text",
    "code_text",
    "html_to_blocks",
    "html_to_text",
    "map_embed_src",
    "map_links",
    "normalize_blocks",
    "parse_embed_url",
    "render_block_html",
    "render_blocks_html",
    "resource",
    "sanitize_html",
    "set_path",
    "text_paths",
    "validate_block",
    "word_count",
]
