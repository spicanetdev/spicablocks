# Writing blocks as an agent

1. Load the schema: `spicablocks.resource("blocks.schema.json")` or `@spicanet/blocks-core/blocks.schema.json`.
   - Each type has `description`, `data` (fields with `x-origin`, `x-format`, `x-lookup`) and an `example`.
   - Use only the types the target site allows.
2. Fill `data` only with what you know.
   - Do not invent entity ids (`x-lookup`), coordinates, embed addresses or chart numbers. Those come from verified sources.
3. Run `normalize_blocks(blocks, allowed=...)` and fix every reported error. Never store unnormalized blocks.
4. Translators change only the strings `text_paths()` returns. Code is never translated.

The deterministic schema and validation make agent output portable across every Spica product; no extra service is needed.
