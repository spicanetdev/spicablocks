.PHONY: install verify build test test-python test-ts typecheck smoke check

install:
	pnpm install --frozen-lockfile

verify:
	python3 tools/build.py --verify
	python3 tools/fixtures.py --check
	python3 tools/editor_texts.py --check

build:
	python3 tools/build.py

test-python:
	python3 -m unittest discover -s tests/python -t . -v
	cd contracts/v1 && python3 -m unittest -q test_spica_blocks_kit

test-ts:
	node_modules/.bin/vitest run

typecheck:
	node_modules/.bin/tsc -p tsconfig.json

# Clean Django and Next.js installs of the built artifacts (needs public registry access).
smoke:
	tools/smoke.sh

check: verify build test-python test-ts typecheck
