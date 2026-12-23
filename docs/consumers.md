# Using SpicaBlocks in a product

## Data
A block is `{id, type, version, data, settings: {width, style}}`. Each type's `data` is described in `contracts/v1/blocks.schema.json`.
- `code`, `chart`, `diagram`, `embed` and `map` are opt-in. A site enables them by listing them in its `x-block-types`.
- Stored v1 blocks keep their meaning in every 1.x package.

## Python (Django or any service)
```python
import spicablocks as sb

blocks, errors = sb.normalize_blocks(payload["blocks"], allowed=site_block_types)  # validate + sanitize
html = sb.render_blocks_html(blocks)      # neutral semantic HTML for legacy body, RSS, search, email
words = sb.word_count(blocks)
schema_path = sb.resource("blocks.schema.json")
```
- Always store the normalized blocks.
- `rich_text` HTML is safe only after `normalize_blocks` or `sanitize_html`.

## React / Next.js
```tsx
import "@spicanet/blocks-react/spica-blocks.css";
import { SpicaBlocks } from "@spicanet/blocks-react";

<SpicaBlocks blocks={blocks} labels={labels} components={overrides} />
```
- The renderer is a plain server component: no hooks, no client JavaScript, no data fetching.
- Theme it with the `--sb-*` CSS variables. Keep the `sb-*` classes.
- A player (`embed`) or a map is loaded from its provider only after the visitor presses it. Until then the frame holds a small page of ours with one link, so nothing is sent to the provider and it also works without JavaScript. The label `embedNote` says who the provider is: translate it with the other labels.
- `@spicanet/blocks-core` gives the registry and types (`SPICA_BLOCK_TYPES`, `SpicaBlockType`, `isSpicaBlockType`) without React.

## Moving from a vendored kit copy (SB02)
Migrate one consumer at a time, in this order: SpicaSEO → Bagus Bali → SpicaCMS.

1. **Prove parity.** Run `python3 tools/parity.py <consumer kit dir> --tsx <consumer SpicaBlocks.tsx>`, which reads the consumer and never writes to it. The consumer's vendored files have the hashes in `contracts/v1/SOURCE.json`.
   - Its own fixtures, plus `fixtures/v1/all-blocks.json`, must give the same normalized blocks, HTML and React markup through the vendored copy and the package.
   - Check TOC/anchor ids, JSON-LD and URLs, light and dark themes, and responsive layout.
2. **Switch.** Change imports to the package, pinned to an exact version and checksum. Keep the vendored files in place for one release.
3. **Roll back** by restoring the previous import. Stored data does not change, so no data migration is needed either way.
4. **Remove** the vendored copy only after a verified production release on the package.

## Never
- Do not fetch the kit at runtime, or download packages during the application's runtime.
- Do not copy a new vendored kit into a repository once a certified package release exists.

## The editor in other languages

The block editor is written in English. `editor-texts.json` (in the npm package, the wheel and `dist/browser`) lists every text it can show: buttons, and the names of blocks, groups, fields and choices. Add the list to the project's texts for SpicaTranslate and give the translations to the editor:

- React: `<SpicaBlocksEditor texts={{ "Add block": "Block hinzufügen" }} … />`.
- Django templates: a JSON script with the id `spica-blocks-texts` on the page (or another id in `data-texts-script`).

A text without a translation stays in English. The content of the blocks is translated separately, as content of the page.
