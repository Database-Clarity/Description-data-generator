import type { aliasProposals } from './proposals.js'
import type { Category, Item } from './types.js'

type CategoryMetadata = Pick<Category, 'id' | 'label' | 'group' | 'order' | 'legacyType'>
type CategoryCoverage = Record<string, { legacy: number; v2: number }>

const categoryKeys: Record<string, readonly [id: string, label: string]> = {
  'armor-trait-exotic': ['exotic-armor', 'Exotic Armor'],
  'armor-trait-exotic-class-item': ['exotic-class-item', 'Exotic Class Items'],
  'armor-mod-general': ['armor-mod', 'Armor Mods'],
  'armor-set-bonus': ['armor-set-bonus', 'Armor Set Bonuses'],
  'armor-mod-activity': ['activity-mod', 'Activity Mods'],
  'armor-mod-seasonal': ['artifact-perk', 'Artifact Perks'],
  'ghost-mod': ['ghost-mod', 'Ghost Mods'],
  'weapon-perk': ['weapon-part', 'Weapon Parts'],
  'weapon-perk-exotic': ['exotic-weapon-part', 'Exotic Weapon Parts'],
  'weapon-trait': ['weapon-trait', 'Weapon Traits'],
  'weapon-trait-exotic': ['exotic-weapon-trait', 'Exotic Weapon Traits'],
  'weapon-trait-origin': ['origin-trait', 'Origin Traits'],
  'weapon-trait-enhanced': ['enhanced-weapon-trait', 'Enhanced Weapon Traits'],
  'weapon-frame': ['weapon-frame', 'Weapon Frames'],
  'weapon-frame-exotic': ['exotic-frame', 'Exotic Frames'],
  'weapon-frame-enhanced': ['enhanced-frame', 'Enhanced Frames'],
  'weapon-catalyst-exotic': ['exotic-catalyst', 'Exotic Catalysts'],
  'weapon-mod': ['weapon-mod', 'Weapon Mods'],
  'weapon-perk-enhanced': ['enhanced-weapon-part', 'Enhanced Weapon Parts'],
  'weapon-trait-origin-enhanced': ['enhanced-origin-trait', 'Enhanced Origin Traits'],
  'weapon-mod-enhanced': ['enhanced-weapon-mod', 'Enhanced Weapon Mods'],
  'subclass-fragment': ['fragment', 'Fragments'],
  'subclass-aspect': ['aspect', 'Aspects'],
  'subclass-super': ['super', 'Supers'],
  'subclass-grenade': ['grenade-ability', 'Grenade Abilities'],
  'subclass-melee': ['melee-ability', 'Melee Abilities'],
  'subclass-class': ['class-ability', 'Class Abilities'],
  'subclass-movement': ['movement-ability', 'Movement Abilities'],
  verbs: ['keyword', 'Keywords'],
}

const retiredCategoryId = 'armor-mod-combat'

function emittedCategory(key: string) {
  if (!Object.hasOwn(categoryKeys, key)) throw new Error(`No v2 output category for ${key}`)
  const [id, label] = categoryKeys[key]
  return { id, label }
}

export function prepareCategoryOutput(
  categories: CategoryMetadata[],
  items: Record<string, Item>,
  coverage: CategoryCoverage,
  proposals: ReturnType<typeof aliasProposals>,
): { outputCategories: CategoryMetadata[]; outputCoverage: CategoryCoverage } {
  const { [retiredCategoryId]: retired, ...activeCoverage } = coverage
  if (retired.v2 !== 0) throw new Error(`Retired category ${retiredCategoryId} contains ${retired.v2} items`)
  const outputCategories = categories.filter(({ id }) => id !== retiredCategoryId).map(({ id, group, order, legacyType }) => ({
    ...emittedCategory(id), group, order, legacyType,
  }))
  const outputCoverage = Object.fromEntries(Object.entries(activeCoverage).map(([id, counts]) => [emittedCategory(id).id, counts]))
  for (const proposal of proposals.proposals) proposal.basis.categoryId = emittedCategory(proposal.basis.categoryId).id
  for (const item of Object.values(items)) item.categoryId = emittedCategory(item.categoryId).id
  return { outputCategories, outputCoverage }
}
