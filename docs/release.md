# Release and distribution

## Versions
- **Format:** `version` 1, `revision` "1.3", set in `blocks.schema.json`.
- **Package SemVer:** package major.minor equals the format revision. Patch releases never change the content format or its renderers: they are for packaging and for the block editor.

## Artifacts (`python3 tools/build.py`)
- `dist/python/spicablocks-<v>-py3-none-any.whl`
- `dist/npm/spicanet-blocks-core-<v>.tgz`, `dist/npm/spicanet-blocks-react-<v>.tgz`
- `dist/SHA256SUMS`

Builds are deterministic, with fixed zip timestamps and `npm pack`. CI rebuilds and compares checksums.

## Distribution
- **Where.** Releases are GitHub Releases on this repository. The tag is `v<version>`, the assets are the three artifacts plus `SHA256SUMS`, and the release is created from a green `main` commit. Release tags are never moved or deleted.
- **Pinning.** Consumers pin the exact version and SHA-256:
  - pip `--require-hashes`, or a checked-in wheel plus its checksum;
  - pnpm lockfile integrity for the tarballs.
- **Access.** Reading the assets needs read access to this repository.
  - In CI, use a scoped read credential.
  - In Docker, use a build secret mount. Never put a credential in an image layer or a log.
  - Nothing is downloaded at application runtime.
- **npm registry.** GitHub Packages requires the npm scope to match the owner (`@spicanetdev`). The packages are named `@spicanet/...` as the Blueprint specifies, so they ship as release tarballs until the owner picks a registry scope.

## Release gate
- `make check` and `make smoke` pass.
- CI is green on the release commit.
- For 1.3.0, SpicaSEO parity (SB02 step 1) is recorded in the Blueprint.
