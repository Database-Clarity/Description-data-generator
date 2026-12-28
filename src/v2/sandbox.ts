import { InventoryItems } from '@icemourne/tool-box'
import { DisplayDefinition, Item } from './types.js'
import { Alias } from './frames.js'

export function associateSandbox(items: Record<string, Item>, inventory: InventoryItems,
  definitions: Record<string, DisplayDefinition>, canonicalAliases: Record<string, Alias> = {}) {
  const owners = new Map<number, number[]>()
  const missingDefinitions = new Set<number>()
  for (const item of Object.values(items)) {
    if (item.definitionType !== 'DestinyInventoryItemDefinition') continue
    const hashes = [...new Set(inventory[item.hash].perks?.map(perk => perk.perkHash).filter(Boolean) ?? [])]
      .sort((a, b) => a - b)
    if (!hashes.length) continue
    item.sandboxPerkHashes = hashes
    for (const hash of hashes) {
      if (!definitions[hash]) {
        missingDefinitions.add(hash)
        continue
      }
      const list = owners.get(hash) ?? []
      list.push(item.hash)
      owners.set(hash, list)
    }
  }
  const aliases: Record<string, number> = {}
  const conflicts: Record<string, number[]> = {}
  const ambiguous: { sandboxPerkHash: number; itemHashes: number[]; selected?: number }[] = []
  const rank = (hash: number) => inventory[hash].plug ? 0 : 1
  const canonical = (hash: number) => canonicalAliases[hash]?.to ?? hash
  const baseHash = (hash: number) => items[hash].baseHash ?? items[canonical(hash)]?.baseHash
  const sharedBase = (hash: number, candidates: number[]) => {
    // Pairings are only available in the final pass, after frame and base-group selection.
    const bases = new Set(candidates.filter(candidate => baseHash(candidate) === undefined).map(canonical))
    if (bases.size !== 1) return
    const [base] = bases
    const enhanced = candidates.filter(candidate => baseHash(candidate) !== undefined)
    if (enhanced.length && enhanced.every(candidate =>
      canonical(baseHash(candidate)!) === base &&
      items[candidate].sandboxPerkHashes?.some(other => other !== hash &&
        owners.get(other)?.every(owner => baseHash(owner) !== undefined)))) return base
  }
  // A Prismatic subclass has its own copy of some abilities, with the name of the normal version.
  const prismatic = (hash: number) => inventory[hash].plug?.plugCategoryIdentifier?.includes('.prism.')
  const normalVersion = (candidates: number[]) => {
    const normal = candidates.filter(candidate => !prismatic(candidate))
    if (normal.length === 1 && candidates.every(candidate =>
      items[candidate].name === items[normal[0]].name &&
      items[candidate].categoryId === items[normal[0]].categoryId)) return normal[0]
  }
  for (const [hash, candidates] of owners) {
    candidates.sort((a, b) => rank(a) - rank(b) || a - b)
    // Frame/name grouping, rather than raw item count, defines tooltip identity.
    const identities = new Set(candidates.map(canonical))
    const owner = identities.size === 1 ? candidates[0] : sharedBase(hash, candidates) ?? normalVersion(candidates)
    if (owner === undefined) {
      conflicts[hash] = [...candidates].sort((a, b) => a - b)
      ambiguous.push({ sandboxPerkHash: hash, itemHashes: conflicts[hash] })
      continue
    }
    if (items[hash] && hash !== owner) throw new Error(`Sandbox alias ${hash} collides with an inventory/trait tooltip`)
    aliases[hash] = owner
    if (candidates.length > 1) ambiguous.push({ sandboxPerkHash: hash, itemHashes: candidates, selected: owner })
  }
  if (missingDefinitions.size) console.warn(`v2: ${missingDefinitions.size} referenced sandbox definitions missing; see coverage.json`)
  if (ambiguous.length) console.warn(`v2: ${ambiguous.length} shared sandbox hashes; ${Object.keys(conflicts).length} conflicts have no alias; see coverage.json`)
  return {
    aliases,
    conflicts,
    report: {
      aliases: Object.keys(aliases).length,
      inventoryItemsWithPerks: Object.values(inventory).filter(item => item.perks?.some(perk => perk.perkHash)).length,
      selectedItemsWithPerks: Object.values(items).filter(item => item.sandboxPerkHashes?.length).length,
      ambiguous,
      missingDefinitions: [...missingDefinitions],
    },
  }
}
