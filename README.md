# SpicaBlocks

SpicaBlocks is the shared Spica content block kit (format **v1, revision 1.3**, 25 block types), packaged as a library.

It has no database, no HTTP API, no hostname and no runtime service, and it makes no network access at render time.

| Artifact | For | Contents |
|---|---|---|
| `spicablocks` (Python wheel) | Django and Python services | `normalize_blocks`, `validate_block`, `sanitize_html`, `render_blocks_html`, `html_to_blocks`, `word_count`, `text_paths`, embed/map allowlist, schema resources |
| `@spicanet/blocks-core` | TypeScript | Block registry (`SPICA_BLOCK_TYPES`, opt-in/default sets), `SpicaBlockType`, envelope type, schema JSON, parity fixtures |
| `@spicanet/blocks-react` | React / Next.js | `SpicaBlocks` renderer: server-rendering safe, no client JS, no global styles. Includes scoped `spica-blocks.css` (`sb-*` classes, `--sb-*` tokens). |

## Layout

- `contracts/v1/`: **the single source contract.** It holds the canonical kit files unchanged, the conformance test, and `SOURCE.json` (origin commit and SHA-256 of every file).
- `packages/`: thin package wrappers. Every artifact is generated from `contracts/v1` by `tools/build.py`; nothing is synchronized by hand.
- `fixtures/v1/`: shared fixtures. Each has one normalized block per type, with the reference HTML (Python) and server markup (React) pinned.
- `tests/`: checks on the built packages. Covers installed-wheel conformance, React parity against the source, the registry, no network access, and the single raw-HTML sink.
- `tools/`: `build.py` (deterministic build and `dist/SHA256SUMS`), `fixtures.py`, `smoke.sh` (clean Django and Next.js installs).

## Commands

```bash
make install   # pnpm dev tooling
make check     # verify contract + fixtures, build dist/, Python and TS tests, typecheck
make smoke     # install the artifacts into a clean Django project and a clean Next.js app
```

See [docs/consumers.md](docs/consumers.md) for adoption, [docs/release.md](docs/release.md) for versioning and distribution, and [AGENTS.md](AGENTS.md) for agent rules.

## License

Source code is licensed under [Apache-2.0](LICENSE).
