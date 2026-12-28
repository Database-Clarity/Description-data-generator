import { PerkTypes } from '@icemourne/description-converter'
import { InventoryItem, InventoryItems, PlugSets } from '@icemourne/tool-box'

import { PerkData } from '../main.js'
import { SocketCategoryEnums } from '../utils/enums.js'
import { getAllFromSocket } from '../utils/getAllFromSocket.js'

export const subclass = (
  inventoryItems: InventoryItems,
  plugSets: PlugSets,
  inventoryItemSubclass: InventoryItem[]
) => {
  const data: { [key: string]: PerkData } = {}

  const addData = (armor: InventoryItem, perk: InventoryItem, type: PerkTypes) => {
    const armorType = armor.itemTypeDisplayName
    if (armorType === undefined) return

    if (data[perk.hash] !== undefined) {
      data[perk.hash].appearsOn.add(armorType)
      return
    }

    data[perk.hash] = {
      appearsOn: new Set([armorType]),
      name: perk.displayProperties.name,
      hash: Number(perk.hash),
      type,
    }
  }

  inventoryItemSubclass.forEach((subclass) => {
    const subclassSockets = subclass.sockets
    if (subclassSockets === undefined) return

    // A Prismatic subclass has two: its abilities, and Transcendence, which also holds its Prismatic grenade.
    const abilitiesCategories = subclassSockets.socketCategories.filter(
      (socketCategory) => 
        socketCategory.socketCategoryHash === SocketCategoryEnums.abilities ||
        socketCategory.socketCategoryHash === SocketCategoryEnums.abilitiesIkora ||
        socketCategory.socketCategoryHash === SocketCategoryEnums.transcendence
    )
    const superCategory = subclassSockets.socketCategories.find(
      (socketCategory) => socketCategory.socketCategoryHash === SocketCategoryEnums.super
    )
    const aspectsCategory = subclassSockets.socketCategories.find(
      (socketCategory) => 
        socketCategory.socketCategoryHash === SocketCategoryEnums.aspectsIkora ||
        socketCategory.socketCategoryHash === SocketCategoryEnums.aspectsStranger ||
        socketCategory.socketCategoryHash === SocketCategoryEnums.aspectsNeomuna ||
        socketCategory.socketCategoryHash === SocketCategoryEnums.aspectsTraveler
    )
    const fragmentsCategory = subclassSockets.socketCategories.find(
      (socketCategory) => 
        socketCategory.socketCategoryHash === SocketCategoryEnums.fragmentsIkora ||
        socketCategory.socketCategoryHash === SocketCategoryEnums.fragmentsStranger ||
        socketCategory.socketCategoryHash === SocketCategoryEnums.fragmentsNeomuna ||
        socketCategory.socketCategoryHash === SocketCategoryEnums.fragmentsTraveler
    )

    abilitiesCategories.flatMap((category) => category.socketIndexes).forEach((socketIndex) => {
      const perkArr = getAllFromSocket(inventoryItems, plugSets, subclassSockets.socketEntries[socketIndex])

      perkArr.forEach((hash) => {
        const perk = inventoryItems[hash]

        if (perk.itemTypeDisplayName?.includes('Melee')) {
          addData(subclass, perk, 'Subclass Melee')
          return
        }
        if (perk.itemTypeDisplayName?.includes('Grenade')) {
          addData(subclass, perk, 'Subclass Grenade')
          return
        }
        if (perk.itemTypeDisplayName === 'Movement Ability') {
          addData(subclass, perk, 'Subclass Movement')
          return
        }
        // "Utility Ability" is Transcendence.
        if (perk.itemTypeDisplayName === 'Class Ability' || perk.itemTypeDisplayName === 'Utility Ability') {
          addData(subclass, perk, 'Subclass Class')
        }
      })
    })
    superCategory?.socketIndexes.forEach((socketIndex) => {
      const perkArr = getAllFromSocket(inventoryItems, plugSets, subclassSockets.socketEntries[socketIndex])

      perkArr.forEach((hash) => {
        const perk = inventoryItems[hash]

        // "Super Ability", or on a Prismatic subclass for example "Arc Super | Light Ability"
        if (perk.itemTypeDisplayName?.includes('Super')) {
          addData(subclass, perk, 'Subclass Super')
        }
      })
    })
    aspectsCategory?.socketIndexes.forEach((socketIndex) => {
      const perkArr = getAllFromSocket(inventoryItems, plugSets, subclassSockets.socketEntries[socketIndex])

      perkArr.forEach((hash) => {
        const perk = inventoryItems[hash]

        if (perk.itemTypeDisplayName?.includes('Aspect')) {
          addData(subclass, perk, 'Subclass Aspect')
        }
      })
    })
    fragmentsCategory?.socketIndexes.forEach((socketIndex) => {
      const perkArr = getAllFromSocket(inventoryItems, plugSets, subclassSockets.socketEntries[socketIndex])

      perkArr.forEach((hash) => {
        const perk = inventoryItems[hash]

        if (perk.itemTypeDisplayName?.includes('Fragment')) {
          addData(subclass, perk, 'Subclass Fragment')
        }
      })
    })
  })

  return data
}
