import fs from 'fs'

import { PerkTypes } from '@icemourne/description-converter'
import { fetchBungieManifest } from '@icemourne/tool-box'

import { createDescriptionData } from './descriptionData.js'
import { createRawData } from './rawData.js'
import { InventoryItemEnums } from './utils/enums.js'
import { createWeaponFormulaData } from './weaponFormulaData.js'
import { fetchSupplemental } from './v2/fetch.js'
import { generateV2 } from './v2/generate.js'
import { generateIcons } from './v2/icons.js'
import { generateNames } from './v2/names.js'

export type PerkData = {
  appearsOn: Set<string | number>
  name: string
  hash: number
  type: PerkTypes
}

export type PerkDataList = {
  [key: string]: PerkData
}
;(async () => {
  const { inventoryItem, plugSet, socketType } = await fetchBungieManifest(['inventoryItem', 'plugSet', 'socketType'])
  if (inventoryItem === undefined || plugSet === undefined || socketType === undefined) {
    throw new Error('Failed to fetch manifest')
  }

  const fullInventory = { ...inventoryItem }
  for (const key in inventoryItem) {
    const item = inventoryItem[key]

    if (
      item.itemTypeDisplayName === 'Shader' ||
      item.itemTypeDisplayName === 'Deprecated Armor Mod' ||
      item.displayProperties.name === 'Crucible Tracker' ||
      item.displayProperties.name === 'Kill Tracker' ||
      item.displayProperties.name === 'Tracker Disabled' ||
      item.displayProperties.name === 'Classified' ||
      item.displayProperties.name === 'Default Shader' ||
      item.displayProperties.name.match(/Empty [A-z]+ Socket/) ||
      item.displayProperties.name.match(/ Mod Socket$/) ||
      item.displayProperties.name.match(/ Damage Mod$/) ||
      item.displayProperties.name.match(/[A-z]+ Memento Tracker/) ||
      item.hash === InventoryItemEnums.osteoStrigaCatalyst || // not equippable
      item.hash === InventoryItemEnums.transformative || //      no reason to have placeholder perk
      item.hash === InventoryItemEnums.aeonSafe || //            dummy item
      item.hash === InventoryItemEnums.aeonSoul || //            dummy item
      item.hash === InventoryItemEnums.aeonSwift || //           dummy item
      item.hash === InventoryItemEnums.weaponAttackMod //        removed mod
    ) {
      delete inventoryItem[key]
    }
  }

  if (!fs.existsSync('./templates')) {
    fs.mkdirSync('./templates')
  }

  const rawData = createRawData(inventoryItem, plugSet, socketType)
  fs.writeFileSync('./templates/rawData.json', JSON.stringify(rawData, undefined, 1))

  const descriptionData = createDescriptionData(inventoryItem, rawData)
  fs.writeFileSync('./templates/descriptions.json', JSON.stringify(descriptionData, undefined, 1))

  const weaponFormula = createWeaponFormulaData(inventoryItem, rawData)
  fs.writeFileSync('./templates/weaponFormula.json', JSON.stringify(weaponFormula, undefined, 1))

  const supplemental = await fetchSupplemental()
  const itemsFile = './templates/v2/items.json'
  generateV2({
    inventoryItem: fullInventory,
    plugSet,
    legacy: rawData,
    sandboxPerk: supplemental.sandboxPerk,
    trait: supplemental.trait,
    equipableItemSet: supplemental.equipableItemSet,
    season: supplemental.season,
    attunementVendor: supplemental.attunementVendor,
    previousItems: fs.existsSync(itemsFile) ? JSON.parse(fs.readFileSync(itemsFile, 'utf8')) : {},
    extraTypes: {},
  }, supplemental.dim, supplemental.version)

  await generateIcons()

  // Official names per language for the editor's translate mode, from the items just written.
  await generateNames(JSON.parse(fs.readFileSync(itemsFile, 'utf8')))

  console.log('Completed')
})().catch(error => {
  console.error('Generator failed:', error)
  process.exitCode = 1
})
