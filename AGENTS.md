# SpicaBlocks agent instructions

Read the [Blueprint SpicaBlocks foundation](https://github.com/spicanetdev/spicanet-blueprint/blob/main/specs/spicablocks-foundation.md) before changing anything here.

## Rules
- **Library only.** No database, HTTP service, domain, runtime, telemetry or network access, and no dependency on any Spica product.
- **One source contract.** `contracts/v1/` holds the source. Change a kit file only as a new format revision:
  - update the file;
  - update the pinned hashes in `test_spica_blocks_kit.py` and `SOURCE.json`;
  - regenerate the fixtures;
  - bump `VERSION` (package major.minor = format revision).
- **Never edit generated output.** Do not hand-edit `dist/`, `build/` or the generated files in `fixtures/v1/`.
- **Stored v1 blocks are never reinterpreted.** Revisions are additive; new block types are opt-in (`x-opt-in`).
- **The renderer has one raw-HTML sink.** That is `rich_text`, and its HTML must come from `normalize_blocks`/`sanitize_html`. Tests enforce this.
- **Releases.** Releases are immutable and pinned by exact version and SHA-256. Never move or reuse a tag.
- **Consumers.** Migrate one consumer at a time, after parity (SEO → Bagus Bali → CMS). Never mass-upgrade.

## Checks
Run `make check` before every commit. Run `make smoke` before a release.
