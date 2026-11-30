# How to add a category

1. Add `<id>.ts` exporting a default `Category` with `id`, `label`, `group`, `order`, and `select(manifest)`.
2. `select` returns inventory or trait entries with real hashes and `inGameDescription`.
3. Use `legacyCategory` for an exact converter `legacyType`; omit `legacyType` for genuinely new categories.
4. Import the file and add it to the single `categories` list in `index.ts`.
5. Add the classifier ID, published ID, and published label to the output table in `../v2/categoryKeys.ts`.
6. Run `npm run check:v2` and inspect generated coverage against the same manifest. Preserve legacy counts and hashes.

Classifier IDs drive selection, pairing, and aliasing. The output table gives each category its
published kebab-case ID and label while preserving `legacyType`. Orders control navigation.
Duplicate classifier IDs or hashes fail generation. The historical Combat Mods classifier remains
registered for validation. Its output is retired, and generation fails if it selects any items.
Sandbox hashes are aliases and do not get their own tooltip entries.
