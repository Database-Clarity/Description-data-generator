# Description data generator

Run on Node 18 or newer:

```
npm ci
npm run build
npm run generate
```

`npm run check:v2` builds and runs offline regression tests. Generation downloads the
current English Bungie manifest and DIM's
[trait-to-enhanced-trait.json](https://raw.githubusercontent.com/DestinyItemManager/d2-additional-info/master/output/trait-to-enhanced-trait.json).
Network failures or invalid supplemental data fail the run explicitly.

## Outputs

- `templates/*.json`: unchanged legacy generation and formats.
- `templates/v2/categories.json`: category metadata for supported in-game groupings; exotic enhanced placeholders are excluded.
  `legacyType` is the exact converter perk type used by core export; genuinely new
  categories such as verbs omit it. Labels are presentation text, not export mappings.
  The `artifact-perk` category also lists `artifacts`: each current (socketed) artifact's
  `hash`, `name`, `icon`, and the `perks` its sockets offer. The list order is newest first,
  by the `seasonNumber` of the artifact's season; an artifact without a known season number
  comes first, and ties go by name, then hash. Perks of no current artifact are in no list.
- `templates/v2/items.json`: object keyed by real inventory/trait hash; includes
  `name`, `icon` when available, `categoryId`, and `inGameDescription` for Bungie drift.
  Inventory plugs include `plugCategoryHash` for alias-decision revalidation.
  Exotic entries retain their owning `itemHash` and `itemName` where the legacy rule
  records one (exotic armor traits: first owner; other exotic perks: exactly one owner).
  `owners` lists every owning item hash of an exotic perk shared by two or more items.
  `ownerNames` maps those hashes to nonempty English inventory names where available;
  missing definitions or blank names have no entry. Both are editor-only metadata
  and are not exported to legacy outputs. Older catalogs may omit `ownerNames`.
  The checked-in `items.json` at this branch's initial refresh preserves the existing
  catalog and adds owner names from Bungie's English inventory manifest version
  `245114.26.10.13.2000-1-bnet.66137`, inventory file
  `DestinyInventoryItemDefinition-e677f6ea-2a1e-48d4-a8c8-700a39a62585.json`
  (SHA-256 `b47bba01acdcb7c08e28726647864efefea8ffe73a7098d1c725c7118545b94c`).
  This version matches the existing coverage record, but does not prove which
  exact inventory bytes were used in the previous generation run.
  Exotic class item perks (`exotic-class-item`) list only the class items they can drop on, and
  `perkColumn` is the perk's column there (1 or 2). Both come from Bungie's vendor "Attunement",
  joined by the perk's English name (`src/v2/classItems.ts`). A perk that the vendor does not
  answer for keeps its entry of the previous run; a new one gets all three class items and
  `perkColumn` "unknown". `classItemPerks` in `coverage.json` lists those perks with the reason,
  and the run prints one warning.
  `ownerIcons` maps the owning exotics' hashes (`owners`, else `itemHash`) to their icon paths.
- `templates/v2/icons/<hash>.<category>.bin`: Bungie's own icon files, unchanged, joined into
  one file per category. `icons` in `categories.json` names the files that hold every icon of a
  category: its items', their owners', and its artifacts'. An icon that several categories use
  is stored once. The hash is of the file's content, so an unchanged file keeps its name.
  Format: a 4-byte little-endian length, a JSON list of `[icon path, bytes, modified]` of that
  length, then the pictures in the same order (`src/v2/icons.ts`).
  Each run asks Bungie for every icon with `If-Modified-Since`, because Bungie can replace a
  picture without a new manifest. A new date alone changes no file. An icon that does not load,
  or is not a readable picture, keeps its previous one or is left out, and the run's log names it.
- `templates/v2/sandboxAliases.json`: sandbox hash -> selected inventory tooltip hash.
- `templates/v2/aliases.json`: generic `{ "<hash>": { to, kind: "sandbox" | "frame" } }`
  aliases. Sandbox targets are resolved through frame groups. This supersedes
  `sandboxAliases.json`, which remains unchanged for older consumers.
- `templates/v2/coverage.json`: per-category legacy/v2 counts, manifest version,
  pairing coverage/disagreements, unresolved candidates, shared sandbox aliases, and exotic
  class item perks without a known class.
- `templates/v2/aliasProposals.json`: manifest-only review proposals, never approvals.
  Kind S groups share name, category, enhanced status and plug category (subclass
  groups ignore plug category). Numbered exotic frames instead require the same
  unnumbered stem, plug category and owning exotic; the unnumbered frame is canonical.
  Kind X contains only non-exotic, non-enhanced DIM twins with identical in-game
  wording. Wording-different DIM pairs appear only in the separate `possibleEnhanced`
  maintainer-call list. Description and investment-stat differences are flags;
  investment stats themselves are not emitted.

V2 intentionally excludes all stat data (`stats`, `importStatsFrom`, investment
stats) and weapon formulas. Proposal difference flags are the only stat-related
metadata. Manifest inputs are projected onto the explicit item
fields rather than copied wholesale. Legacy stat/formula generation, including
`templates/weaponFormula.json`, is unchanged. Regression checks scan every v2 JSON
output and exercise stat-bearing inputs to prevent these fields from leaking.

See [category instructions](src/categories/README.md) to add a category. Existing
classification reuses the legacy filters; new pairing reads the **unfiltered**
manifest, including exotic and catalyst-upgraded intrinsics. Exotic origin-slot firing modes are classified as exotic weapon perks; exotics have no enhanced subgroups.

## Enhanced pairing

Manifest candidates must share the exact name, plug category and item-type family.
Shared plug sets or weapon sockets disambiguate duplicate definitions; otherwise
only a unique exact match is accepted. Explicit `Enhanced ...` item types identify
legendary enhanced plugs, including origin traits, mods, barrels and magazines,
and place them in enhanced categories. Exotic categories never get enhanced
pairings: numbered II/III/IV exotic intrinsics are alias proposals, not enhancements.
DIM is authoritative when its mapping disagrees; disagreements are logged and saved.
Missing DIM definitions and unresolved manifest candidates are reported, never guessed.

`baseHash` on an enhanced item points to its base. Bases expose `enhancedHashes`
for all variants and `enhancedHash` for a deterministic default (DIM preferred,
otherwise lowest hash). Consumers must keep all variants, not assume a one-to-one
intrinsic mapping. Non-enhanced DIM twins retain provenance as `dimBaseHash`, not
`baseHash`; their bases do not receive enhanced pointers. Coverage separates
`paired` real enhancements from `nonEnhancedDimPairs`.

The Phase A and other one-off category audits in `tests/` use historical category
keys and labels. Run them from the historical revision they verify, up to and
including `8b10cb9` before the category-key rename.

For a reproducible Phase A audit at that revision, set `ALIAS_AUDIT_DIR` to a
directory containing the pinned `manifest.json`, run `npm run check:v2`, then
`node tests\audit-alias-groups.mjs`. It generates before/after outputs only in that
directory, using `a2692d5` as the baseline (`ALIAS_BASE_REF` overrides it), and
records every changed item in `parity.json`. It does not refresh checked-in outputs.

## Sandbox and keywords

Legendary weapon frames across the base/enhanced frame categories share one tooltip when their names
match after trimming and case folding; icons do not matter. The canonical member
is the lowest non-enhanced hash and retains its category. Items keep their original
manifest facts and pairing. Coverage reports every group, mixed exotic/legendary
membership, differing in-game descriptions and punctuation-only near misses
(reported, never grouped). Consumers redirect aliases, list each group once, and
export its shared text under every member hash with that member's manifest facts.

Selected inventory tooltips retain all nonzero `perks[].perkHash` values in
`sandboxPerkHashes`. Valid sandbox definitions become aliases, **not categories,
associations, or separate tooltips**. When multiple selected items share a sandbox
hash, none of them gets it (`sandboxConflicts.json`), with three exceptions: they are one
frame group, a base and its enhanced versions (if each of those also has an effect of its own),
or a normal ability and its Prismatic copies. Then the frame, the base, or the normal ability
gets it.
All candidates and the chosen owner are recorded in coverage; authored per-item
differences cannot all be represented by one shared alias. Unselected manifest
items (weapons, quests, cosmetics, etc.) do not create new tooltips just because
they reference a sandbox perk.

The `keyword` category uses `DestinyTraitDefinition` entries with
`displayHint: "keyword"` and nonempty descriptions. These are real hashes, including
Scorch, Blind and **Jolted** (Bungie's name for Jolt). No invented or reserved IDs
are needed. `definitionType` identifies inventory vs trait hashes.

## Legacy compatibility check

Run the original generator before changes and save the three legacy JSON files.
Run the modified generator against the same manifest, then compare the files
byte-for-byte (for example with SHA-256). `coverage.json` also checks every legacy
hash and its category, not just totals; missing or duplicate entries fail generation.
Live manifest updates can change legacy files relative to Git even without code
changes, so the before/after run is the compatibility baseline.


### Armor set bonuses

`armor-set-bonus` entries come from `DestinyEquipableItemSetDefinition.setPerks`, keyed by
`sandboxPerkHash` with `definitionType: DestinySandboxPerkDefinition`. They carry `setHash`,
`setName` and `pieceCount` (2 or 4); there is no inventory-item owner or alias. The display name
includes the set, count and perk name. Existing set-conversion selector entries remain in the
catalog with `hiddenFromEditor: true`; that flag is editor-only and must not enter exports.

On the historical set-bonus revision being verified, generate against the pinned
manifest, then run `node tests/setbonus-parity.mjs <pre-change-commit> <evidence-json-path>`.
Use revisions from before the category-key rename so the script can compare every
set bonus and list each added or changed hash.
Consumers must look up Clarity text using `setPerks[].sandboxPerkHash`, rather than an armour
item or selector hash. No new text exists until editors create the corresponding tooltips.
