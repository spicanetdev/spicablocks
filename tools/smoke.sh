#!/usr/bin/env bash
# SB01: install the built artifacts into a clean Django project and a clean Next.js app, then render the fixtures.
# Needs dist/ from tools/build.py. Pulls Django, Next and React from the public registries (no private access).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VERSION="$(cat "$ROOT/VERSION")"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

echo "== Django"
python3 -m venv "$WORK/venv"
"$WORK/venv/bin/pip" install -q --disable-pip-version-check "Django>=5.2,<7" "$ROOT/dist/python/spicablocks-$VERSION-py3-none-any.whl"
mkdir -p "$WORK/django/templates"
cat > "$WORK/django/templates/article.html" <<'HTML'
<article class="sb">{{ body }}</article>
HTML
(cd "$WORK/django" && "$WORK/venv/bin/python" -I - "$ROOT/fixtures/v1" <<'PY'
import json, pathlib, sys
import django
from django.conf import settings
settings.configure(TEMPLATES=[{"BACKEND": "django.template.backends.django.DjangoTemplates", "DIRS": ["templates"]}])
django.setup()
from django.template.loader import render_to_string
from django.utils.safestring import mark_safe
import spicablocks as sb
fx = pathlib.Path(sys.argv[1])
blocks, errors = sb.normalize_blocks(json.loads((fx / "all-blocks.json").read_text())["blocks"], allowed=sb.BLOCK_TYPES)
assert not errors, errors
html = render_to_string("article.html", {"body": mark_safe(sb.render_blocks_html(blocks))})
assert html.strip() == '<article class="sb">' + (fx / "all-blocks.html").read_text().rstrip("\n") + "</article>", "Django render differs"
print(f"django {django.get_version()}: {len(blocks)} blocks render to the reference HTML")
PY
)

echo "== Next.js"
APP="$WORK/next"
mkdir -p "$APP/app"
cp "$ROOT"/dist/npm/*.tgz "$APP/"
cat > "$APP/package.json" <<JSON
{
  "name": "spicablocks-next-smoke",
  "private": true,
  "scripts": { "build": "next build" },
  "dependencies": {
    "next": "16.5.0",
    "react": "19.2.7",
    "react-dom": "19.2.7",
    "@spicanet/blocks-core": "file:./spicanet-blocks-core-$VERSION.tgz",
    "@spicanet/blocks-react": "file:./spicanet-blocks-react-$VERSION.tgz"
  },
  "devDependencies": { "typescript": "6.0.3", "@types/react": "19.2.17", "@types/node": "^24.0.0" }
}
JSON
cp "$ROOT/fixtures/v1/all-blocks.json" "$APP/app/fixture.json"
cat > "$APP/app/layout.tsx" <<'TSX'
import "@spicanet/blocks-react/spica-blocks.css";
import type { ReactNode } from "react";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (<html lang="en"><body>{children}</body></html>);
}
TSX
cat > "$APP/app/page.tsx" <<'TSX'
import { SPICA_BLOCK_TYPES, type SpicaBlockType } from "@spicanet/blocks-core";
import { SpicaBlocks, type SpicaBlock } from "@spicanet/blocks-react";
import fixture from "./fixture.json";

const first: SpicaBlockType = SPICA_BLOCK_TYPES[0];

export default function Page() {
  return (<main data-first={first}><SpicaBlocks blocks={fixture.blocks as unknown as SpicaBlock[]} /></main>);
}
TSX
cat > "$APP/tsconfig.json" <<'JSON'
{ "compilerOptions": { "target": "ES2022", "lib": ["dom", "esnext"], "module": "esnext", "moduleResolution": "bundler",
  "jsx": "react-jsx", "strict": true, "skipLibCheck": true, "resolveJsonModule": true, "isolatedModules": true,
  "esModuleInterop": true, "noEmit": true, "incremental": true, "plugins": [{ "name": "next" }] },
  "include": ["**/*.ts", "**/*.tsx"], "exclude": ["node_modules"] }
JSON
(cd "$APP" && pnpm install --silent --prefer-offline --config.confirmModulesPurge=false >/dev/null && NEXT_TELEMETRY_DISABLED=1 pnpm build >"$WORK/next-build.log" 2>&1) || { tail -40 "$WORK/next-build.log"; exit 1; }
PAGE="$APP/.next/server/app/index.html"
grep -q 'class="sb-' "$PAGE" && grep -q 'data-first="rich_text"' "$PAGE"
echo "next $(cd "$APP" && node -p "require(\"next/package.json\").version"): static build server-rendered the fixture blocks into index.html"
