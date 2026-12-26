import { InventoryItems, PlugSets } from '@icemourne/tool-box'
import { PerkTypes } from '@icemourne/description-converter'
import { RawDataList } from '../rawData.js'

export interface DisplayDefinition {
  hash: number
  displayProperties: { name: string; description: string; icon?: string }
  displayHint?: string
  redacted?: boolean
}

export interface SeasonDefinition extends DisplayDefinition {
  seasonNumber?: number
}

export interface Manifest {
  inventoryItem: InventoryItems
  plugSet: PlugSets
  legacy: RawDataList
  sandboxPerk: Record<string, DisplayDefinition>
  trait: Record<string, DisplayDefinition>
  equipableItemSet?: Record<string, DisplayDefinition & { setPerks: { requiredSetCount: number; sandboxPerkHash: number }[] }>
  season?: Record<string, SeasonDefinition>
  extraTypes: Record<string, string>
  /** The vendor that knows the classes of the exotic class item perks (classItems.ts). */
  attunementVendor?: unknown
  /** The items.json of the run before this one. */
  previousItems?: Record<string, Item>
}

export interface Item {
  hash: number
  name: string
  icon?: string
  categoryId: string
  itemHash?: number
  itemName?: string
  owners?: number[]
  ownerNames?: Record<string, string>
  /** Icon paths of the owning exotic items (`owners`, else `itemHash`), by item hash. */
  ownerIcons?: Record<string, string>
  ownerClasses?: Record<string, number>
  perkColumn?: number | 'unknown'
  enhancedHash?: number
  enhancedHashes?: number[]
  plugCategoryHash?: number
  dimBaseHash?: number
  baseHash?: number
  sandboxPerkHashes?: number[]
  inGameDescription: string
  setHash?: number
  setName?: string
  pieceCount?: 2 | 4
  hiddenFromEditor?: boolean
  definitionType: 'DestinyInventoryItemDefinition' | 'DestinyTraitDefinition' | 'DestinySandboxPerkDefinition'
}

/** A current artifact and the artifact perks its sockets offer (categories.json, newest artifact first). */
export interface Artifact {
  hash: number
  name: string
  icon?: string
  perks: number[]
}

export interface Category {
  id: string
  label: string
  group: string
  order: number
  legacyType?: Exclude<PerkTypes, 'none'> | 'Exotic Class Item Perk' | 'Weapon Trait Origin Enhanced' | 'Weapon Trait Origin Enhanced Exotic' | 'Weapon Perk Enhanced' | 'Weapon Perk Enhanced Exotic' | 'Weapon Mod Enhanced' | 'Weapon Mod Enhanced Exotic'
  select(manifest: Manifest): Item[]
}
