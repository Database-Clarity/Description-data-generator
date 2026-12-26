import { InventoryItems } from '@icemourne/tool-box'
import { isRecord } from './fetch.js'
import { Item } from './types.js'

// Which exotic class item (Titan, Hunter, or Warlock) can drop with which "Spirit of ..." perk,
// and in which of its two columns.
//
// The perks themselves do not say: Bungie marks all of them as "any class". The only place in the
// whole manifest that knows is the vendor "Attunement" (attunementVendorHash in fetch.ts), where
// players pick the perk they want. It sorts its offers into one category per class and column, and
// those categories have fixed, untranslated identifiers. All 98 manifest tables were searched for
// the perks' hashes on 2026-12-26, and no other table has the class.
//
// The vendor sells its own items, not the perks. Offer and perk share nothing but their English
// name, so the name is the only way to connect them.

const categoryPattern = /^attunement_exotic_class_item_(titan|hunter|warlock)_column([12])_name$/
const classTypes: Record<string, number> = { titan: 0, hunter: 1, warlock: 2 }

type Place = { classType: number; column: number }

/** Every offer name with its classes and columns. Undefined when any of the six categories has no offers. */
function readVendor(vendor: unknown, inventory: InventoryItems): Map<string, Place[]> | undefined {
  if (!isRecord(vendor) || !Array.isArray(vendor.displayCategories) || !Array.isArray(vendor.itemList)) return undefined
  const places = new Map<string, Place[]>()
  const filled = new Set<string>()
  for (const offer of vendor.itemList) {
    const identifier = vendor.displayCategories[offer?.displayCategoryIndex]?.identifier
    const match = categoryPattern.exec(String(identifier))
    const name = inventory[offer?.itemHash]?.displayProperties?.name
    if (!match || !name) continue
    filled.add(identifier)
    places.set(name, [...(places.get(name) ?? []), { classType: classTypes[match[1]], column: Number(match[2]) }])
  }
  // With a category missing, a perk of all three classes would look like a perk of only two.
  return filled.size === 6 ? places : undefined
}

/** Keeps only these owners in every field of the item that lists owners. */
function setOwners(item: Item, owners: number[]) {
  const pick = <T>(record: Record<string, T> | undefined) =>
    record && Object.fromEntries(Object.entries(record).filter(([owner]) => owners.includes(Number(owner))))
  item.owners = owners
  item.ownerNames = pick(item.ownerNames)
  item.ownerClasses = pick(item.ownerClasses)
  if (item.ownerIcons) item.ownerIcons = pick(item.ownerIcons)
}

/**
 * Narrows each perk, which arrives with all three class items, to the ones it can drop on.
 *
 * A change at Bungie must never stop the item list, so nothing here throws. A perk that the vendor
 * does not answer for keeps what the previous items.json says; a new perk keeps all three class
 * items. Both are listed in coverage.json, and the run prints one warning.
 */
export function assignClassItems(
  items: Record<string, Item>, inventory: InventoryItems, vendor: unknown, previous: Record<string, Item> = {},
) {
  const perks = Object.values(items).filter(item => item.categoryId === 'armor-trait-exotic-class-item')
  const places = readVendor(vendor, inventory)
  const unresolved: { hash: number; name: string; reason: string }[] = []

  for (const perk of perks) {
    const found = places?.get(perk.name) ?? []
    const columns = new Set(found.map(place => place.column))
    const owners = (perk.owners ?? []).filter(owner =>
      found.some(place => place.classType === perk.ownerClasses?.[owner]))
    const reason =
      !places ? 'vendor missing or incomplete' :
      !found.length ? 'name not at the vendor' :
      perks.filter(other => other.name === perk.name).length > 1 ? 'several perks with this name' :
      columns.size > 1 ? 'listed in both columns' :
      !owners.length ? 'no class item of the listed class' : undefined

    if (!reason) {
      setOwners(perk, owners)
      perk.perkColumn = [...columns][0]
      continue
    }
    unresolved.push({ hash: perk.hash, name: perk.name, reason })
    const old = previous[perk.hash]
    const oldOwners = (perk.owners ?? []).filter(owner => old?.owners?.includes(owner))
    if (oldOwners.length) {
      setOwners(perk, oldOwners)
      perk.perkColumn = old.perkColumn
    }
  }
  if (unresolved.length) {
    console.log(`::warning::${unresolved.length} exotic class item perks kept their previous class items: ` +
      unresolved.map(perk => `${perk.name} (${perk.hash}, ${perk.reason})`).join('; '))
  }
  return { report: { unresolved } }
}
