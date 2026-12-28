import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { deflateSync } from 'node:zlib'
import { categories } from '../generator/categories/index.js'
import { fetchJson, fetchSupplemental, parseDefinitions, parsePairings, parseSeasons } from '../generator/v2/fetch.js'
import { generateV2 } from '../generator/v2/generate.js'
import { legacyCategory, legacyOwner } from '../generator/v2/legacyCategory.js'
import { derivePairings, isEnhanced, weaponCategory } from '../generator/v2/pairing.js'
import { associateSandbox } from '../generator/v2/sandbox.js'
import { aliasProposals } from '../generator/v2/proposals.js'
import { groupFrames } from '../generator/v2/frames.js'
import { generateIcons, joinIcons, splitIcons } from '../generator/v2/icons.js'
import { generateNames, nameLanguages, namesFor } from '../generator/v2/names.js'
import { armorMods } from '../generator/filters/armorMod.js'
import { subclass } from '../generator/filters/subclass.js'
import { artifactMods, isCurrentArtifact } from '../generator/filters/artifactMod.js'
import { currentArtifacts } from '../generator/v2/artifacts.js'
import { assignClassItems } from '../generator/v2/classItems.js'

function plug(hash, name, type = 'Trait', tierType = 2) {
  return {
    hash, displayProperties: { name, description: `${name} description`, icon: '/icon.png' },
    itemTypeDisplayName: type, itemType: 19, inventory: { tierType },
    plug: { plugCategoryHash: type.includes('Intrinsic') ? 10 : 20 },
  }
}

function socket(...hashes) {
  return { singleInitialItemHash: hashes[0], reusablePlugItems: hashes.map(plugItemHash => ({ plugItemHash })) }
}

function weapon(hash, hashes, tierType = 6) {
  return { hash, itemType: 3, inventory: { tierType }, sockets: { socketEntries: [socket(...hashes)] } }
}

function byHash(...items) {
  return Object.fromEntries(items.map(item => [item.hash, item]))
}

function assertNoStatData(value) {
  if (value === null || typeof value !== 'object') return
  for (const [key, entry] of Object.entries(value)) {
    assert.doesNotMatch(key, /stat|formula/i, `Unexpected v2 stat/formula field: ${key}`)
    assertNoStatData(entry)
  }
}

test('all generated v2 outputs exclude stat data and weapon formula files', () => {
  const directory = new URL('../templates/v2/', import.meta.url)
  // The refresh workflow adds the new worklist after the source-only merge.
  assert.deepEqual(fs.readdirSync(directory).filter(name => !['aliasProposals.json', 'icons', 'sandboxConflicts.json'].includes(name)).sort(), [
    'aliases.json', 'categories.json', 'coverage.json', 'items.json', 'names', 'sandboxAliases.json',
  ])
  for (const name of fs.readdirSync(directory)) {
    if (name === 'icons') continue
    if (name === 'names') {
      for (const language of fs.readdirSync(new URL('names/', directory)))
        assertNoStatData(JSON.parse(fs.readFileSync(new URL(`names/${language}`, directory))))
      continue
    }
    if (name !== 'aliasProposals.json') assertNoStatData(JSON.parse(fs.readFileSync(new URL(name, directory))))
  }
})

test('checked-in shared owner metadata covers the pinned references without inventing owners', () => {
  const items = JSON.parse(fs.readFileSync(new URL('../templates/v2/items.json', import.meta.url)))
  const coverage = JSON.parse(fs.readFileSync(new URL('../templates/v2/coverage.json', import.meta.url)))
  const pinned = JSON.parse(fs.readFileSync(new URL('./pinned-shared-owners.json', import.meta.url)))
  const shared = Object.values(items).filter(item => item.owners?.length >= 2)
  assert.equal(Object.keys(pinned.shared).length, 139)
  assert.equal(Object.values(pinned.shared).flat().length, 291)
  if (coverage.manifestVersion === pinned.manifestVersion) {
    for (const [hash, owners] of Object.entries(pinned.shared)) {
      for (const owner of owners) {
        if (items[hash]?.owners?.includes(owner)) {
          assert.ok(items[hash].ownerNames?.[owner]?.trim(), `${hash} missing pinned owner ${owner}`)
        }
      }
    }
    if (items[8507332]?.owners?.includes(1906093346)) {
      assert.equal(items[8507332].ownerNames?.[1906093346], 'Contraverse Hold')
    }
  }
  for (const item of shared) {
    for (const [owner, name] of Object.entries(item.ownerNames ?? {})) {
      assert.ok(item.owners.includes(Number(owner)))
      assert.ok(name.trim())
    }
  }
})

test('registry contains supported categories with stable unique IDs/orders', () => {
  assert.equal(categories.length, 30)
  assert.equal(new Set(categories.map(category => category.id)).size, categories.length)
  assert.equal(new Set(categories.map(category => category.order)).size, categories.length)
  assert.equal(categories.some(category => category.id === 'sandbox-perk'), false)
  assert.deepEqual(categories.map(category => category.order), categories.map(category => category.order).sort((a, b) => a - b))
})

test('registry maps supported converter types and omits removed exotic placeholders', () => {
  const converterTypes = fs.readFileSync(
    new URL('../node_modules/@icemourne/description-converter/src/livePerkTypes.d.ts', import.meta.url), 'utf8',
  ).match(/export type LivePerkTypes = ([^;]+);/)[1]
  const expected = [...converterTypes.matchAll(/'([^']+)'/g)].map(match => match[1]).filter(type => type !== 'Weapon Trait Origin Exotic' && !type.includes('Enhanced Exotic')).concat('Exotic Class Item Perk').sort()
  const legacyCategories = categories.filter(category => category.legacyType !== undefined)
  assert.equal(legacyCategories.length, 28)
  assert.deepEqual([...new Set(legacyCategories.map(category => category.legacyType))].sort(), expected)
  for (const category of legacyCategories) {
    if (!category.id.includes('perk-enhanced') && !category.id.includes('origin-enhanced') && !category.id.includes('mod-enhanced') && category.id !== 'armor-trait-exotic-class-item') assert.equal(category.legacyType, category.label)
  }
  assert.equal(Object.hasOwn(categories.find(category => category.id === 'verbs'), 'legacyType'), false)
})

test('legacy selection uses legacyType independently of a presentation label', () => {
  const category = legacyCategory('trait', 'Weapon Trait', 'Weapons', 1)
  category.label = 'Translated weapon traits'
  const inventory = byHash(plug(1, 'One'))
  const manifest = {
    inventoryItem: inventory, extraTypes: {},
    legacy: { 1: { hash: 1, type: 'Weapon Trait', appearsOn: [] } },
  }
  assert.equal(category.legacyType, 'Weapon Trait')
  assert.deepEqual(category.select(manifest).map(item => item.hash), [1])
})

test('v2 generation rejects a populated retired Combat Mods category before writing files', () => {
  const inventoryItem = byHash(plug(1, 'Combat Mod'))
  const legacy = { 1: { hash: 1, type: 'Armor Mod Combat', appearsOn: [] } }
  const cwd = process.cwd()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retired-category-'))
  try {
    process.chdir(dir)
    assert.throws(() => generateV2({ inventoryItem, legacy, plugSet: {}, extraTypes: {}, trait: {}, sandboxPerk: {} }, {}, 'fixture'),
      /Retired category armor-mod-combat contains 1 items/)
    assert.equal(fs.existsSync('templates'), false)
  } finally {
    process.chdir(cwd)
    fs.rmSync(dir, { recursive: true })
  }
})

test('pairing is exact, distinguishes prefix names, and requires a verified alias group for duplicate bases', () => {
  const inventory = byHash(plug(1, 'Rampage'), plug(2, 'Rampage Plus'),
    plug(3, 'Rampage Plus', 'Enhanced Trait', 3), plug(4, 'Rampage Plus'))
  assert.equal(derivePairings(inventory, {}, {}).byEnhanced[3], undefined)
  inventory[10] = weapon(10, [2, 3])
  assert.equal(derivePairings(inventory, {}, {}).byEnhanced[3], 2)
})

test('shared plug sets resolve duplicate exact names', () => {
  const inventory = byHash(plug(1, 'One'), plug(2, 'One'), plug(3, 'One', 'Enhanced Trait', 3))
  const sets = { 100: { hash: 100, reusablePlugItems: [{ plugItemHash: 2 }, { plugItemHash: 3 }] } }
  assert.equal(derivePairings(inventory, sets, {}).byEnhanced[3], 2)
})

test('DIM wins disagreements in both directions and reports absent definitions', () => {
  const inventory = byHash(plug(1, 'One'), plug(2, 'One', 'Enhanced Trait', 3),
    plug(3, 'Two', 'Enhanced Trait', 3), plug(4, 'Four'))
  const pairs = derivePairings(inventory, {}, { 1: 3, 4: 2, 999: 1000 })
  assert.deepEqual(pairs.byEnhanced, { 2: 4, 3: 1 })
  assert.ok(pairs.report.disagreements.length >= 1)
  assert.deepEqual(pairs.report.missingDim, [{ baseHash: 999, enhancedHash: 1000 }])
})

test('all DIM mappings survive cross-swapped manifest disagreements', () => {
  const inventory = byHash(plug(1, 'One'), plug(2, 'One', 'Enhanced Trait', 3),
    plug(3, 'Four', 'Enhanced Trait', 3), plug(4, 'Four'))
  assert.deepEqual(derivePairings(inventory, {}, { 1: 3, 4: 2 }).byEnhanced, { 2: 4, 3: 1 })
  assert.throws(() => derivePairings(inventory, {}, { 1: 2, 4: 2 }), /Conflicting DIM owners/)
})

test('exotic traits and numbered intrinsics never become enhanced pairs, including DIM overrides', () => {
  const inventory = byHash(plug(1, 'Exotic Trait', 'Trait', 6), plug(2, 'Exotic Trait', 'Enhanced Trait', 6),
    plug(3, "Hunter's Trace", 'Intrinsic', 6), plug(4, "Hunter's Trace II", 'Intrinsic', 6),
    plug(5, "Hunter's Trace III", 'Intrinsic', 6))
  assert.equal(derivePairings(inventory, {}, {}).byEnhanced[4], undefined)
  inventory[10] = weapon(10, [1, 2, 3, 4, 5])
  const pairs = derivePairings(inventory, {}, {})
  assert.deepEqual(pairs.byEnhanced, {})
  assert.deepEqual(derivePairings(inventory, {}, {1:2,3:4}).byEnhanced, {})
  assert.equal(pairs.exotic.has(2), true)
})

test('invalid upstream schemas fail explicitly', () => {
  assert.throws(() => parsePairings({ 1: '2' }), /Invalid DIM pairing/)
  assert.throws(() => parsePairings({ 1: 1 }), /Invalid DIM pairing/)
  assert.throws(() => parseDefinitions({ 1: { hash: 2, displayProperties: {} } }), /Invalid display definition/)
  assert.deepEqual(parsePairings({ 1: 2 }), { 1: 2 })
})

test('transient HTTP errors retry; permanent failures reject explicitly', async () => {
  const original = globalThis.fetch
  let calls = 0
  try {
    globalThis.fetch = async () => ++calls === 1
      ? new Response('', { status: 500 })
      : new Response('{"ok":true}')
    assert.deepEqual(await fetchJson('https://example.invalid/fixture'), { ok: true })
    assert.equal(calls, 2)
    calls = 0
    globalThis.fetch = async () => {
      calls++
      return new Response('', { status: 404 })
    }
    await assert.rejects(fetchJson('https://example.invalid/missing'), /Fetch failed \(404\)/)
    assert.equal(calls, 1)
  } finally {
    globalThis.fetch = original
  }
})

test('sandbox references are deduplicated aliases; shared ownership and missing definitions are reported', () => {
  const inventory = byHash(plug(1, 'One'), plug(2, 'Two'))
  inventory[1].perks = [{ perkHash: 100 }, { perkHash: 100 }, { perkHash: 0 }, { perkHash: 999 }]
  inventory[2].perks = [{ perkHash: 100 }]
  const items = Object.fromEntries([2, 1].map(hash => [hash, { hash, definitionType: 'DestinyInventoryItemDefinition' }]))
  const result = associateSandbox(items, inventory, { 100: { hash: 100 } })
  assert.deepEqual(result.aliases, {})
  assert.deepEqual(result.conflicts, { 100: [1, 2] })
  assert.deepEqual(result.report.ambiguous, [{ sandboxPerkHash: 100, itemHashes: [1, 2] }])
  assert.equal(result.report.aliases, 0)
  assert.deepEqual(items[1].sandboxPerkHashes, [100, 999])
  assert.equal(items[1].autoAssociated, undefined)
  assert.equal(result.report.ambiguous.length, 1)
  assert.deepEqual(result.report.missingDefinitions, [999])
  assert.equal(Object.keys(items).length, 2)
})

test('sandbox candidates that share a generated frame identity keep the existing alias owner', () => {
  const inventory = byHash(plug(1, 'Frame', 'Intrinsic'), plug(2, ' Frame ', 'Intrinsic'))
  for (const definition of Object.values(inventory)) definition.perks = [{ perkHash: 100 }]
  const items = Object.fromEntries([2, 1].map(hash => [hash, {
    hash, name: inventory[hash].displayProperties.name, categoryId: 'weapon-frame',
    definitionType: 'DestinyInventoryItemDefinition', inGameDescription: '',
  }]))
  const result = associateSandbox(items, inventory, { 100: { hash: 100 } }, groupFrames(items).aliases)
  assert.deepEqual(result.aliases, { 100: 1 })
  assert.deepEqual(result.conflicts, {})
  assert.deepEqual(result.report.ambiguous, [{ sandboxPerkHash: 100, itemHashes: [1, 2], selected: 1 }])
  assert.deepEqual(associateSandbox(Object.fromEntries(Object.entries(items).reverse()), inventory,
    { 100: { hash: 100 } }, groupFrames(items).aliases), result)
})

test('a shared sandbox effect points to the paired base when each enhanced owner has its own effect', () => {
  const inventory = byHash(plug(1, 'Enhanced'), plug(2, 'Base'), plug(3, 'Enhanced again'), plug(4, 'Base'))
  const items = Object.fromEntries([1, 2, 3, 4].map(hash => [hash, {
    hash, definitionType: 'DestinyInventoryItemDefinition',
  }]))
  items[1].baseHash = items[3].baseHash = 2
  inventory[1].perks = inventory[3].perks = [{ perkHash: 100 }, { perkHash: 101 }]
  inventory[2].perks = [{ perkHash: 100 }]
  const sandbox = () => associateSandbox(items, inventory, { 100: { hash: 100 }, 101: { hash: 101 } })
  const result = sandbox()
  assert.equal(result.aliases[100], 2)
  assert.equal(result.conflicts[100], undefined)
  assert.deepEqual(result.report.ambiguous.find(row => row.sandboxPerkHash === 100),
    { sandboxPerkHash: 100, itemHashes: [1, 2, 3], selected: 2 })

  inventory[3].perks = [{ perkHash: 100 }]
  assert.deepEqual(sandbox().conflicts[100], [1, 2, 3])
  inventory[3].perks = inventory[1].perks
  items[3].baseHash = 4
  assert.deepEqual(sandbox().conflicts[100], [1, 2, 3])
  items[3].baseHash = 2
  inventory[4].perks = [{ perkHash: 101 }]
  assert.deepEqual(sandbox().conflicts[100], [1, 2, 3])
  inventory[4].perks = [{ perkHash: 100 }]
  assert.deepEqual(sandbox().conflicts[100], [1, 2, 3, 4])
})

test('a sandbox effect shared only with Prismatic copies points to the normal version', () => {
  // 1 and 5 are Prismatic copies of 2; 3 is a Prismatic ability of another name; 4 is a second normal one.
  const names = { 1: 'Knockout', 2: 'Knockout', 3: 'Grapple', 4: 'Knockout', 5: 'Knockout' }
  const inventory = byHash(...Object.entries(names).map(([hash, name]) => plug(Number(hash), name)))
  for (const [hash, item] of Object.entries(inventory)) {
    item.plug.plugCategoryIdentifier = ['2', '4'].includes(hash) ? 'titan.arc.aspects' : 'titan.prism.aspects'
  }
  const share = (hashes, change = {}) => {
    const items = Object.fromEntries(Object.entries(names).map(([hash, name]) => [hash, {
      hash: Number(hash), name, categoryId: 'subclass-aspect', definitionType: 'DestinyInventoryItemDefinition',
      ...change[hash],
    }]))
    for (const item of Object.values(inventory)) item.perks = hashes.includes(item.hash) ? [{ perkHash: 100 }] : []
    return associateSandbox(items, inventory, { 100: { hash: 100 } })
  }
  const pair = share([1, 2])
  assert.deepEqual([pair.aliases, pair.conflicts], [{ 100: 2 }, {}])
  assert.deepEqual(pair.report.ambiguous, [{ sandboxPerkHash: 100, itemHashes: [1, 2], selected: 2 }])
  assert.deepEqual(share([1, 2, 5]).aliases, { 100: 2 })
  // No normal version, two of them, or an ability of another name or category: nobody gets it.
  for (const hashes of [[1, 5], [1, 3], [1, 2, 4], [1, 2, 3]]) {
    assert.deepEqual([share(hashes).aliases, share(hashes).conflicts], [{}, { 100: hashes }])
  }
  assert.deepEqual(share([1, 2], { 1: { categoryId: 'subclass-melee' } }).conflicts, { 100: [1, 2] })
  // A base and its enhanced version keep their own rule.
  assert.deepEqual(share([2, 4], { 4: { baseHash: 2 } }).conflicts, { 100: [2, 4] })
})

test('a shared base effect canonicalises frame owners and the enhanced pairing endpoint', () => {
  const inventory = byHash(plug(1, 'Frame'), plug(2, ' Frame '), plug(3, 'Enhanced frame'), plug(4, 'Frame'))
  const items = Object.fromEntries([1, 2, 3, 4].map(hash => [hash, {
    hash, name: inventory[hash].displayProperties.name,
    categoryId: hash === 3 ? 'weapon-frame-enhanced' : 'weapon-frame',
    definitionType: 'DestinyInventoryItemDefinition', inGameDescription: '',
  }]))
  items[3].baseHash = 4
  inventory[2].perks = [{ perkHash: 100 }]
  inventory[3].perks = [{ perkHash: 100 }, { perkHash: 101 }]
  const definitions = { 100: { hash: 100 }, 101: { hash: 101 } }
  assert.deepEqual(associateSandbox(items, inventory, definitions).conflicts, { 100: [2, 3] })
  assert.deepEqual(associateSandbox(items, inventory, definitions, groupFrames(items).aliases).aliases,
    { 100: 1, 101: 3 })
})

test('sandbox and inventory hashes can legitimately be identical, but cannot alias another tooltip', () => {
  const inventory = byHash(plug(1, 'One'), plug(2, 'Two'))
  inventory[1].perks = [{ perkHash: 1 }]
  const items = { 1: { hash: 1, definitionType: 'DestinyInventoryItemDefinition' } }
  assert.deepEqual(associateSandbox(items, inventory, { 1: { hash: 1 } }).aliases, { 1: 1 })
  inventory[1].perks = [{ perkHash: 2 }]
  items[2] = { hash: 2, definitionType: 'DestinyInventoryItemDefinition' }
  assert.throws(() => associateSandbox(items, inventory, { 2: { hash: 2 } }), /collides/)
})

test('end-to-end v2 writes preserve legacy hashes/categories and propose owner-scoped exotic frames', () => {
  const inventory = byHash(plug(1, "Hunter's Trace", 'Intrinsic', 6),
    plug(2, "Hunter's Trace II", 'Intrinsic', 6), plug(3, "Hunter's Trace III", 'Intrinsic', 6),
    plug(4, 'Shared Exotic Perk', 'Trait', 6))
  inventory[10] = weapon(10, [1, 2, 3])
  inventory[10].displayProperties = { name: 'Fixture Weapon', description: '', icon: '/fixture.jpg' }
  inventory[20] = weapon(20, [4])
  inventory[20].displayProperties = { name: 'First Exotic', description: '', icon: '/first.jpg' }
  inventory[30] = weapon(30, [4])
  inventory[30].displayProperties = { name: 'Second Exotic', description: '' }
  inventory[1].perks = [{ perkHash: 100 }, { perkHash: 101 }]
  inventory[4].perks = [{ perkHash: 101 }]
  inventory[1].stats = { stats: { 10: { value: 42 } } }
  inventory[1].investmentStats = [{ statTypeHash: 10, value: 42 }]
  const legacy = {
    1: { hash: 1, name: "Hunter's Trace", type: 'Weapon Frame Exotic', appearsOn: [10] },
    2: {hash:2,name:"Hunter's Trace II",type:'Weapon Frame Exotic',appearsOn:[10]},
    3: {hash:3,name:"Hunter's Trace III",type:'Weapon Frame Exotic',appearsOn:[10]},
    4: { hash: 4, name: 'Shared Exotic Perk', type: 'Weapon Perk Exotic', appearsOn: [20, 30, 40] },
  }
  legacy[1].stats = { Damage: 42 }
  legacy[1].importStatsFrom = 10
  legacy[1].weaponFormula = { damage: '42' }
  const manifest = {
    inventoryItem: inventory, plugSet: {}, legacy, extraTypes: {},
    sandboxPerk: { 100: { hash: 100 }, 101: { hash: 101 } },
    trait: {
      200: { hash: 200, displayHint: 'keyword', displayProperties: { name: 'Scorch', description: 'Burn' } },
      201: { hash: 201, displayHint: 'other', displayProperties: { name: 'Other', description: 'Not a verb' } },
    },
  }
  const cwd = process.cwd()
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'clarity-generator-v2-'))
  try {
    process.chdir(directory)
    generateV2(manifest, { 1: 999 }, 'fixture')
    const items = JSON.parse(fs.readFileSync(path.join('templates', 'v2', 'items.json')))
    const emittedCategories = JSON.parse(fs.readFileSync(path.join('templates', 'v2', 'categories.json')))
    assert.equal(emittedCategories.find(category => category.id === 'exotic-frame').legacyType, 'Weapon Frame Exotic')
    assert.equal(emittedCategories.find(category => category.id === 'grenade-ability').label, 'Grenade Abilities')
    assert.equal(Object.hasOwn(emittedCategories.find(category => category.id === 'keyword'), 'legacyType'), false)
    assert.equal(emittedCategories.some(category => category.id === 'armor-mod-combat' || category.id === 'combat-mod'), false)
    assert.equal(items[1].enhancedHashes, undefined)
    assert.equal(items[1].enhancedHash, undefined)
    assert.equal(items[2].plugCategoryHash, inventory[2].plug.plugCategoryHash)
    assert.equal(items[2].baseHash, undefined)
    assert.equal(items[3].baseHash, undefined)
    assert.equal(items[1].itemHash, 10)
    assert.equal(items[1].itemName, 'Fixture Weapon')
    assert.equal(items[1].owners, undefined)
    assert.deepEqual(items[4].owners, [20, 30, 40])
    assert.deepEqual(items[4].ownerNames, { 20: 'First Exotic', 30: 'Second Exotic' })
    // By owner hash; an owner without an icon or a definition is left out.
    assert.deepEqual(items[4].ownerIcons, { 20: '/first.jpg' })
    assert.deepEqual(items[1].ownerIcons, { 10: '/fixture.jpg' })
    assert.equal(items[200].ownerIcons, undefined)
    for (const hash of [2, 3]) {
      assert.equal(items[hash].itemHash, 10)
      assert.equal(items[hash].itemName, 'Fixture Weapon')
    }
    assert.equal(items[2].categoryId, 'exotic-frame')
    const proposal = JSON.parse(fs.readFileSync('templates/v2/aliasProposals.json')).proposals.find(p=>p.basis.exoticFrameOwner === 10)
    assert.deepEqual(proposal.members,[1,2,3])
    assert.equal(proposal.canonical,1)
    assert.equal(proposal.basis.categoryId, 'exotic-frame')
    const coverage = JSON.parse(fs.readFileSync('templates/v2/coverage.json')).categories
    assert.deepEqual(Object.keys(coverage), emittedCategories.map(category => category.id))
    assert.equal(coverage['exotic-frame'].v2, 3)
    assert.equal(items[200].definitionType, 'DestinyTraitDefinition')
    assert.equal(items[200].inGameDescription, 'Burn')
    assert.equal(items[201], undefined)
    assert.equal(items[100], undefined)
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join('templates', 'v2', 'sandboxAliases.json'))), { 100: 1 })
    assert.deepEqual(JSON.parse(fs.readFileSync('templates/v2/sandboxConflicts.json')), { 101: [1, 4] })
    assert.equal(JSON.parse(fs.readFileSync('templates/v2/aliases.json'))[101], undefined)
    assert.deepEqual(legacy[1].appearsOn, [10])
    assert.deepEqual(fs.readdirSync(path.join('templates', 'v2')).sort(), [
      'aliasProposals.json', 'aliases.json', 'categories.json', 'coverage.json', 'items.json', 'sandboxAliases.json', 'sandboxConflicts.json',
    ])
    for (const name of fs.readdirSync(path.join('templates', 'v2'))) {
      if (name !== 'aliasProposals.json') assertNoStatData(JSON.parse(fs.readFileSync(path.join('templates', 'v2', name))))
    }
    assert.deepEqual(inventory[1].investmentStats, [{ statTypeHash: 10, value: 42 }])
    assert.deepEqual(legacy[1].stats, { Damage: 42 })
    assert.equal(legacy[1].importStatsFrom, 10)
    assert.deepEqual(legacy[1].weaponFormula, { damage: '42' })
  } finally {
    process.chdir(cwd)
    fs.rmSync(directory, { recursive: true })
  }
})

test('frames group exact normalized names across legendary categories only, with deterministic non-enhanced ownership', () => {
  const member = (hash, name, categoryId, inGameDescription = 'one') =>
    ({ hash, name, categoryId, inGameDescription })
  const items = byHash(
    member(1, ' Adaptive Frame ', 'weapon-frame-enhanced'),
    member(20, 'adaptive frame', 'weapon-frame-exotic', 'two'),
    member(10, 'Adaptive Frame', 'weapon-frame'),
    member(30, 'Adaptive-Frame', 'weapon-frame'),
    member(40, 'Adaptive Frame', 'weapon-trait'),
    member(50, 'Adaptive Frame', 'weapon-frame-exotic'),
  )
  const result = groupFrames(items)
  assert.deepEqual(result.aliases, {
    1: { to: 10, kind: 'frame' },
  })

  assert.equal(result.report.groups[0].mixedExotic, false)
  assert.equal(result.report.groups[0].differingDescriptions, false)
  assert.deepEqual(result.report.nearMisses, [['adaptive frame', 'adaptive-frame']])
  assert.deepEqual(groupFrames(Object.fromEntries(Object.entries(items).reverse())), result)
  assert.throws(() => groupFrames(byHash(member(1, 'Only', 'weapon-frame-enhanced'),
    member(2, 'Only', 'weapon-frame-enhanced'))), /no non-enhanced/)
  // Exotic frames never join a group, not even with another exotic of the same name.
  assert.deepEqual(groupFrames(byHash(member(1, 'Trait', 'weapon-frame-exotic'),
    member(2, 'Trait', 'weapon-frame-exotic'), member(3, 'Trait', 'weapon-frame-exotic'))), {
    aliases: {}, report: { groups: [], nearMisses: [] },
  })
})

test('generation flattens sandbox owners through same-name frame groups without altering legacy aliases', () => {
  const inventory = byHash(plug(1, 'Frame', 'Intrinsic'), plug(2, ' Frame ', 'Intrinsic'),
    plug(3, 'Frame', 'Enhanced Intrinsic', 3))
  inventory[2].perks = [{ perkHash: 100 }]
  const legacy = Object.fromEntries([1, 2].map(hash => [hash, {
    hash, name: inventory[hash].displayProperties.name, type: 'Weapon Frame', appearsOn: [],
  }]))
  const cwd = process.cwd()
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'clarity-frame-aliases-'))
  try {
    process.chdir(directory)
    generateV2({
      inventoryItem: inventory, plugSet: {}, legacy, extraTypes: {}, trait: {},
      sandboxPerk: { 100: { hash: 100 } },
    }, { 1: 3 }, 'fixture')
    const read = name => JSON.parse(fs.readFileSync(path.join('templates', 'v2', `${name}.json`)))
    assert.deepEqual(read('aliases'), {
      2: { to: 1, kind: 'frame' }, 3: { to: 1, kind: 'frame' },
      100: { to: 1, kind: 'sandbox' },
    })
    assert.deepEqual(read('sandboxAliases'), { 100: 2 })
    assert.equal(read('items')[3].categoryId, 'enhanced-frame')
    assert.equal(read('items')[1].categoryId, 'weapon-frame')
  } finally {
    process.chdir(cwd)
    fs.rmSync(directory, { recursive: true })
  }
})

test('legacyOwner mirrors the legacy generator owner rule', () => {
  assert.equal(legacyOwner('Armor Trait Exotic', [5, 6]), 5)
  assert.equal(legacyOwner('Armor Trait Exotic', []), undefined)
  assert.equal(legacyOwner('Weapon Frame Exotic', [5]), 5)
  assert.equal(legacyOwner('Weapon Frame Exotic', [5, 6]), undefined)
  assert.equal(legacyOwner('Weapon Trait Exotic', [5, 'Sword']), undefined)
  assert.equal(legacyOwner('Weapon Trait', [5]), undefined)
  assert.equal(legacyOwner('Weapon Perk Exotic', ['Sword']), undefined)
})

test('exotic armor traits prefer current owners and retain the first current owner on ties', () => {
  const inventory = byHash(plug(5, 'Old'), plug(6, 'Current'), plug(7, 'Also current'), plug(8, 'Redacted'))
  inventory[6].collectibleHash = 60
  inventory[7].collectibleHash = 70
  inventory[8].collectibleHash = 80
  inventory[8].redacted = true
  assert.equal(legacyOwner('Armor Trait Exotic', [5, 6], inventory), 6)
  assert.equal(legacyOwner('Armor Trait Exotic', [5, 7, 6], inventory), 7)
  assert.equal(legacyOwner('Armor Trait Exotic', [8, 5, 6], inventory), 6)
  assert.equal(legacyOwner('Armor Trait Exotic', [5, 8], inventory), 5)
  assert.equal(legacyOwner('Armor Trait Exotic', [5], inventory), 5)
  assert.equal(legacyOwner('Weapon Frame Exotic', [5, 6], inventory), undefined)
  const selected = legacyCategory('armor-trait-exotic', 'Armor Trait Exotic', 'Armor', 1).select({
    inventoryItem: { ...inventory, 1: plug(1, 'Trait') }, extraTypes: {},
    legacy: { 1: { hash: 1, type: 'Armor Trait Exotic', appearsOn: [5, 6] } },
  })[0]
  assert.equal(selected.itemHash, 6)
  assert.equal(selected.itemName, 'Current')
  assert.deepEqual(selected.owners, [5, 6])
})

test('legacy selection records owner name, shared owners, and fails on a missing owner definition', () => {
  const holder = hash => ({ hash, displayProperties: { name: `Holder ${hash}`, description: '' } })
  const inventory = byHash(plug(1, 'One', 'Intrinsic', 6), plug(2, 'Two', 'Intrinsic', 6),
    plug(3, 'Three', 'Intrinsic', 6), plug(4, 'Four', 'Intrinsic', 6),
    plug(5, 'Five', 'Intrinsic', 6), holder(50), holder(51), holder(52))
  inventory[52].displayProperties.name = ' '
  const entry = (hash, type, appearsOn) => ({ hash, type, appearsOn })
  const legacy = {
    1: entry(1, 'Weapon Frame Exotic', [50]),
    2: entry(2, 'Weapon Frame Exotic', [50, 51, 50]),
    3: entry(3, 'Weapon Frame Exotic', ['Sword']),
    4: entry(4, 'Weapon Frame Exotic', [51, 'Sword']),
    5: entry(5, 'Weapon Frame Exotic', [50, 999, 52]),
  }
  const select = (manifest) => legacyCategory('weapon-frame-exotic', 'Weapon Frame Exotic', 'Weapons', 1).select(manifest)
  const items = Object.fromEntries(select({ inventoryItem: inventory, extraTypes: {}, legacy }).map(item => [item.hash, item]))
  assert.deepEqual([items[1].itemHash, items[1].itemName, items[1].owners], [50, 'Holder 50', undefined])
  assert.deepEqual([items[2].itemHash, items[2].itemName, items[2].owners], [undefined, undefined, [50, 51]])
  assert.deepEqual(items[2].ownerNames, { 50: 'Holder 50', 51: 'Holder 51' })
  assert.deepEqual(items[5].owners, [50, 999, 52])
  assert.deepEqual(items[5].ownerNames, { 50: 'Holder 50' })
  assert.deepEqual([items[3].itemHash, items[3].itemName, items[3].owners], [undefined, undefined, undefined])
  assert.deepEqual([items[4].itemHash, items[4].itemName, items[4].owners], [undefined, undefined, undefined])
  assert.equal(items[1].ownerNames, undefined)
  const armor = legacyCategory('armor-trait-exotic', 'Armor Trait Exotic', 'Armor', 1).select({
    inventoryItem: inventory, extraTypes: {},
    legacy: { 2: entry(2, 'Armor Trait Exotic', [50, 51]) },
  })[0]
  assert.equal(armor.itemHash, 50)
  assert.equal(armor.itemName, 'Holder 50')
  assert.deepEqual(armor.ownerNames, { 50: 'Holder 50', 51: 'Holder 51' })
  legacy[5].appearsOn = [999, 52]
  assert.equal(select({ inventoryItem: inventory, extraTypes: {}, legacy })[4].ownerNames, undefined)
  legacy[1].appearsOn = [999]
  assert.throws(() => select({ inventoryItem: inventory, extraTypes: {}, legacy }), /Missing inventory definition/)
})

test('legacyOwner reproduces the checked-in descriptions.json owners and names', () => {
  const read = name => JSON.parse(fs.readFileSync(new URL(`../templates/${name}.json`, import.meta.url)))
  const rawData = read('rawData')
  const { perks } = read('descriptions')
  const names = new Map()
  let hashes = 0
  let shared = 0
  for (const [hash, raw] of Object.entries(rawData)) {
    hashes++
    assert.equal(legacyOwner(raw.type, raw.appearsOn), perks[hash]?.itemHash, `owner of ${hash}`)
    if (raw.type.endsWith(' Exotic') && new Set(raw.appearsOn.filter(value => typeof value === 'number')).size >= 2) shared++
  }
  for (const perk of Object.values(perks)) {
    if (perk.itemHash === undefined) continue
    assert.equal(typeof perk.itemName, 'string')
    assert.ok(names.get(perk.itemHash) === undefined || names.get(perk.itemHash) === perk.itemName,
      `owner ${perk.itemHash} has two names`)
    names.set(perk.itemHash, perk.itemName)
  }
  for (const [hash, raw] of Object.entries(rawData)) {
    const owner = legacyOwner(raw.type, raw.appearsOn)
    if (owner !== undefined) assert.ok(names.has(owner), `owner ${owner} of ${hash} has a name`)
  }
  assert.ok(hashes > 0)
  assert.ok(shared > 0)
  console.log(`legacyOwner parity: ${hashes} hashes, ${shared} with 2+ exotic owners`)
})


test('weapon appearances do not constrain generated base or enhanced items', () => {
  const inventory = byHash(plug(1, 'One'), plug(2, 'One', 'Enhanced Trait', 3))
  const legacy = { 1: { hash: 1, type: 'Weapon Trait', appearsOn: ['Sword', 'Combat Bow'] } }
  const cwd = process.cwd()
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'clarity-full-perks-'))
  try {
    process.chdir(directory)
    generateV2({ inventoryItem: inventory, plugSet: {}, legacy, extraTypes: {}, trait: {}, sandboxPerk: {} }, { 1: 2 }, 'fixture')
    const output = path.join('templates', 'v2')
    const items = JSON.parse(fs.readFileSync(path.join(output, 'items.json')))
    assert.equal(items[2].plugCategoryHash, inventory[2].plug.plugCategoryHash)
    assert.equal(items[2].baseHash, 1)
    assert.equal(Object.hasOwn(items[1], 'weaponTypes'), false)
    assert.equal(Object.hasOwn(items[2], 'weaponTypes'), false)
    assert.equal(fs.existsSync(path.join(output, 'weaponTypes.json')), false)
    assert.equal(Object.hasOwn(JSON.parse(fs.readFileSync(path.join(output, 'coverage.json'))), 'weaponTypeLabels'), false)
  } finally {
    process.chdir(cwd)
    fs.rmSync(directory, { recursive: true })
  }
})

test('all enhanced families classify from manifest fields, never a perk name', () => {
  for (const family of ['Trait', 'Origin Trait', 'Weapon Mod', 'Magazine', 'Barrel', 'Battery', 'Intrinsic']) {
    const item = plug(1, 'Not an enhanced name', 'Enhanced ' + family);
    assert.ok(isEnhanced(item));
    assert.match(weaponCategory(item, false), / Enhanced$/);
    assert.doesNotMatch(weaponCategory(item, true), /Enhanced/);
    assert.doesNotMatch(weaponCategory(plug(2, 'Enhanced name', family), false), /Enhanced/);
  }
});

test('proposals split enhanced, exotic, plug categories; exclude aliases and frames; compare wording/numbers/stats', () => {
  const inventory = byHash(...Array.from({length:10}, (_, i) => plug(i+1, 'Same')));
  inventory[3].itemTypeDisplayName = 'Enhanced Trait';
  inventory[5].plug.plugCategoryHash = 30;
  inventory[2].investmentStats = [{statTypeHash:1,value:5}];
  const items = Object.fromEntries(Object.values(inventory).map(i => [i.hash, {
    hash:i.hash,name:'Same',categoryId:'weapon-perk',inGameDescription:'Gain 5 seconds.',
    definitionType:'DestinyInventoryItemDefinition',
  }]));
  items[4].categoryId = 'weapon-perk-exotic';
  items[6].categoryId = 'weapon-frame';
  items[7].dimBaseHash = 1;
  items[7].inGameDescription = 'Grants 5 seconds.';
  items[8].inGameDescription = 'Gain 10 seconds.';
  const aliases = {9:{to:1,kind:'sandbox'},10:{to:1,kind:'frame'}};
  const result = aliasProposals(items,inventory,aliases);
  const same = result.proposals.find(p => p.kind === 'S');
  assert.deepEqual(same.members, [1,2,8]);
  assert.equal(same.descriptionDiff,'numbers');
  assert.equal(same.statsDiff,true);
  assert.equal(result.proposals.some(p => p.kind === 'X'),false);
  assert.deepEqual(result.possibleEnhanced,[{baseHash:1,variantHash:7,reason:'possible enhanced — maintainer call'}]);
  assert.deepEqual(result, aliasProposals(Object.fromEntries(Object.entries(items).reverse()),inventory,aliases));
});

test('subclass proposals ignore plug category and flag differing wording for individual review', () => {
  const inventory = byHash(plug(1,'Grenade'),plug(2,'Grenade'));
  inventory[2].plug.plugCategoryHash = 30;
  const items = {1:{hash:1,name:'Grenade',categoryId:'subclass-grenade',inGameDescription:'Same'},
    2:{hash:2,name:'Grenade',categoryId:'subclass-grenade',inGameDescription:'Different'}};
  assert.equal(aliasProposals(items,inventory,{}).proposals[0].descriptionDiff, 'wording');
});

test('emitted proposal members carry the manifest plug category without enrichment', () => {
  const inventory = byHash(plug(1, 'Shared'), plug(2, 'Shared'));
  const legacy = Object.fromEntries([1,2].map(hash => [hash, {
    hash, type:'Weapon Trait', appearsOn:[],
  }]));
  const cwd = process.cwd(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alias-facts-'));
  try {
    process.chdir(dir);
    generateV2({inventoryItem:inventory,plugSet:{},legacy,extraTypes:{},trait:{},sandboxPerk:{}}, {}, 'fixture');
    const items=JSON.parse(fs.readFileSync('templates/v2/items.json'));
    const proposals=JSON.parse(fs.readFileSync('templates/v2/aliasProposals.json')).proposals;
    assert.equal(proposals.length,1);
    for(const hash of proposals[0].members) {
      assert.equal(items[hash].plugCategoryHash,inventory[hash].plug.plugCategoryHash);
      assert.equal(items[hash].plugCategoryHash,proposals[0].basis.plugCategoryHash);
    }
  } finally {process.chdir(cwd);fs.rmSync(dir,{recursive:true});}
});

test('exotic numbered frame proposals require common owner and never group different exotics or legendary frames', () => {
  const inventory=byHash(plug(1,'Frame','Intrinsic',6),plug(2,'Frame II','Intrinsic',6),
    plug(3,'Frame III','Intrinsic',6),plug(4,'Frame IV','Intrinsic',6),plug(5,'Frame II','Intrinsic'));
  inventory[2].investmentStats=[{statTypeHash:1,value:10}];
  const items=Object.fromEntries(Object.values(inventory).map(i=>[i.hash,{hash:i.hash,name:i.displayProperties.name,
    categoryId:i.hash===5?'weapon-frame':'weapon-frame-exotic',inGameDescription:'Same',itemHash:i.hash===3?200:100}]));
  const proposals=aliasProposals(items,inventory,{}).proposals;
  assert.equal(proposals.length,1);
  assert.deepEqual(proposals[0].members,[1,2,4]);
  assert.equal(proposals[0].canonical,1);
  assert.equal(proposals[0].statsDiff,true);
  assert.equal(proposals[0].basis.exoticFrameOwner,100);
  assert.equal(proposals[0].basis.isEnhanced,false);
});

test('only identical DIM twins become Kind X; wording differences go to a separate list', () => {
  const inventory=byHash(plug(1,'Twin'),plug(2,'Twin'),plug(3,'Twin'));
  const items={1:{hash:1,name:'Twin',categoryId:'weapon-perk',inGameDescription:'Same'},
    2:{hash:2,name:'Twin',categoryId:'weapon-perk',inGameDescription:'Same',dimBaseHash:1},
    3:{hash:3,name:'Twin',categoryId:'weapon-perk',inGameDescription:'Longer duration',dimBaseHash:1}};
  const result=aliasProposals(items,inventory,{});
  assert.deepEqual(result.proposals.filter(p=>p.kind==='X').map(p=>p.members),[[1,2]]);
  assert.equal(result.proposals.some(p=>p.members.includes(3)),false);
  assert.deepEqual(result.possibleEnhanced,[{baseHash:1,variantHash:3,reason:'possible enhanced — maintainer call'}]);
});

test('generation separates real enhanced pointers from identical and uncertain DIM twins', () => {
  const inventory = byHash(plug(1, 'Drop Mag', 'Magazine'), plug(2, 'Drop Mag', 'Magazine'),
    plug(3, 'Assault'), plug(4, 'Assault'), plug(5, 'Origin', 'Origin Trait'),
    plug(6, 'Origin', 'Enhanced Origin Trait'))
  inventory[4].displayProperties.description = 'Further increases handling.'
  const legacy = Object.fromEntries(Object.values(inventory).map(item => [item.hash, {
    hash: item.hash, name: item.displayProperties.name, type: 'Weapon Perk', appearsOn: [],
  }]))
  const cwd = process.cwd(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alias-pairing-'))
  try {
    process.chdir(dir)
    generateV2({ inventoryItem: inventory, plugSet: {}, legacy, extraTypes: {}, trait: {}, sandboxPerk: {} },
      { 1: 2, 3: 4, 5: 6 }, 'fixture')
    const items = JSON.parse(fs.readFileSync('templates/v2/items.json'))
    for (const [base, twin] of [[1, 2], [3, 4]]) {
      assert.equal(items[twin].dimBaseHash, base)
      assert.equal(items[twin].baseHash, undefined)
      assert.equal(items[base].enhancedHash, undefined)
      assert.equal(items[base].enhancedHashes, undefined)
    }
    assert.equal(items[6].baseHash, 5)
    assert.equal(items[6].dimBaseHash, undefined)
    assert.equal(items[6].categoryId, 'enhanced-origin-trait')
    const emittedCategories = JSON.parse(fs.readFileSync('templates/v2/categories.json'))
    assert.equal(emittedCategories.find(category => category.id === items[6].categoryId).legacyType, 'Weapon Trait Origin')
    assert.deepEqual(items[5].enhancedHashes, [6])
    assert.equal(items[5].enhancedHash, 6)
    const proposals = JSON.parse(fs.readFileSync('templates/v2/aliasProposals.json'))
    assert.deepEqual(proposals.proposals.filter(p => p.kind === 'X').map(p => p.members), [[1, 2]])
    assert.equal(proposals.proposals.some(p => p.members.includes(4) || p.members.includes(6)), false)
    assert.deepEqual(proposals.possibleEnhanced, [
      { baseHash: 3, variantHash: 4, reason: 'possible enhanced — maintainer call' },
    ])
    const { pairing } = JSON.parse(fs.readFileSync('templates/v2/coverage.json'))
    assert.equal(pairing.paired, 1)
    assert.equal(pairing.nonEnhancedDimPairs, 2)
  } finally {
    process.chdir(cwd)
    fs.rmSync(dir, { recursive: true })
  }
})

test('notification fallback requires an exact base and keeps exotics and unrelated styles out', async () => {
  const { enhancedFallbacks } = await import('../generator/v2/pairing.js')
  const mark = item => ({ ...item, tooltipNotifications: [{ displayStyle: 'ui_display_style_enhanced_perk' }] })
  const inventory = byHash(plug(1, 'Assault', 'Origin Trait'), mark(plug(2, 'Assault', 'Origin Trait')),
    mark(plug(3, 'Orphan')), plug(4, 'Exotic', 'Trait', 6), mark(plug(5, 'Exotic', 'Trait', 6)),
    plug(6, 'Wrong category'), mark(plug(7, 'Wrong category')), plug(8, 'Other style'), plug(9, 'Other style'),
    plug(10, 'Label only', 'Enhanced Trait'))
  inventory[7].plug.plugCategoryHash = 99
  inventory[9].tooltipNotifications = [{ displayStyle: 'ui_display_style_other' }]
  const fallback = enhancedFallbacks(inventory)
  assert.deepEqual([...fallback], [2])
  assert.equal(isEnhanced(inventory[10], fallback), true)
  assert.equal(weaponCategory(inventory[2], false, fallback), 'Weapon Trait Origin Enhanced')
  assert.equal(weaponCategory(inventory[5], true, fallback), 'Weapon Trait Exotic')
  assert.equal(derivePairings(inventory, {}, {}).byEnhanced[2], 1)
  const legacy = Object.fromEntries(Object.values(inventory).map(item => [item.hash, {
    hash: item.hash, type: item.inventory.tierType === 6 ? 'Weapon Trait Exotic' : 'Weapon Perk', appearsOn: [],
  }]))
  inventory[2].displayProperties.description = 'Further increases reload speed.'
  const cwd = process.cwd(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'enhanced-fallback-'))
  try {
    process.chdir(dir)
    generateV2({ inventoryItem: inventory, plugSet: {}, legacy, extraTypes: {}, trait: {}, sandboxPerk: {} }, {1:2}, 'fixture')
    const items = JSON.parse(fs.readFileSync('templates/v2/items.json'))
    const proposals = JSON.parse(fs.readFileSync('templates/v2/aliasProposals.json'))
    assert.equal(items[2].categoryId, 'enhanced-origin-trait')
    assert.equal(items[2].baseHash, 1)
    assert.equal(items[2].dimBaseHash, undefined)
    assert.deepEqual(items[1].enhancedHashes, [2])
    assert.deepEqual(proposals.possibleEnhanced, [])
    assert.equal(proposals.proposals.some(p => p.members.includes(2)), false)
  } finally {
    process.chdir(cwd)
    fs.rmSync(dir, {recursive:true})
  }
})

test('set bonuses are sandbox identities grouped by set and ordered by piece count', () => {
  const category = categories.find(category => category.id === 'armor-set-bonus')
  const manifest = {
    sandboxPerk: byHash(plug(701, 'Second Bonus'), plug(702, 'First Bonus')),
    equipableItemSet: { 901: { ...plug(901, 'Example Set'), setPerks: [
      { requiredSetCount: 4, sandboxPerkHash: 701 }, { requiredSetCount: 2, sandboxPerkHash: 702 },
    ] } },
  }
  const entries = category.select(manifest)
  assert.deepEqual(entries.map(item => item.hash), [702, 701])
  assert.deepEqual(entries.map(item => item.pieceCount), [2, 4])
  for (const item of entries) {
    assert.equal(item.definitionType, 'DestinySandboxPerkDefinition')
    assert.equal(item.setHash, 901)
    assert.equal(item.setName, 'Example Set')
    assert.equal(item.itemHash, undefined)
    assert.equal(item.inGameDescription, manifest.sandboxPerk[item.hash].displayProperties.description)
  }
  delete manifest.sandboxPerk[701]
  assert.throws(() => category.select(manifest), /Missing set-bonus/)
})

test('checked-in set bonuses cover 56 sets with no selector deletions or aliases', () => {
  const items = JSON.parse(fs.readFileSync(new URL('../templates/v2/items.json', import.meta.url)))
  const aliases = JSON.parse(fs.readFileSync(new URL('../templates/v2/aliases.json', import.meta.url)))
  const entries = Object.values(items).filter(item => item.categoryId === 'armor-set-bonus')
  assert.equal(entries.length, 112)
  const sets = new Map()
  for (const item of entries) {
    assert.equal(item.definitionType, 'DestinySandboxPerkDefinition')
    assert.equal(aliases[item.hash], undefined)
    sets.set(item.setHash, [...(sets.get(item.setHash) ?? []), item.pieceCount])
  }
  assert.equal(sets.size, 56)
  for (const counts of sets.values()) assert.deepEqual(counts.sort(), [2, 4])
  const selectors = Object.values(items).filter(item => item.hiddenFromEditor)
  assert.equal(selectors.length, 18)
  for (const item of selectors) assert.match(item.name, /^Set Bonus:/)
})

test('duplicate bases preserve multiple enhanced variants despite a DIM preferred variant', () => {
  const inventory = byHash(plug(9, 'Osmosis'), plug(1, 'Osmosis'),
    plug(3, 'Osmosis', 'Enhanced Trait'), plug(4, 'Osmosis', 'Enhanced Trait'))
  const pairing = derivePairings(inventory, {}, { 1: 3 }, new Map([[1,1],[9,1]]))
  assert.deepEqual(pairing.byEnhanced, { 3: 1, 4: 1 })
  assert.deepEqual(pairing.report.unresolved, [])
  const items = Object.fromEntries(Object.values(inventory).map(i => [i.hash, {
    hash: i.hash, name: 'Osmosis', categoryId: i.hash === 1 || i.hash === 9 ? 'weapon-trait' : 'weapon-trait-enhanced',
    inGameDescription: 'Same', ...(i.hash === 1 ? { enhancedHashes: [3,4] } : {}),
  }]))
  const proposals = aliasProposals(items, inventory, {}).proposals
  assert.deepEqual(proposals.find(p=>p.canonical===1).members, [1,9])
  assert.equal(proposals.find(p=>p.canonical===1).enhancedLink, 3)
})


test('legendary intrinsic frames pair through their shared group, never across groups', () => {
  const inventory = byHash(plug(1, 'Aggressive Frame', 'Intrinsic'),
    plug(2, 'Aggressive Frame', 'Intrinsic'), plug(3, 'Aggressive Frame', 'Enhanced Intrinsic'))
  inventory[1].displayProperties.description = 'Heavy glaive slam'
  inventory[2].displayProperties.description = 'Reduced fusion bolts'
  inventory[3].displayProperties.description = 'Reduced fusion bolts with enhanced stats'
  assert.equal(derivePairings(inventory, {}, {}, new Map([[1,1],[2,1]])).byEnhanced[3], 1)
  assert.equal(derivePairings(inventory, {}, {}, new Map()).byEnhanced[3], undefined)
  assert.equal(derivePairings(inventory, {}, {}, new Map([[1,1],[2,2]])).byEnhanced[3], undefined)
})

// Origin-slot exotic firing modes are weapon perks, never enhanced subgroups.
test('exotic firing modes and enhanced-looking plugs use existing exotic categories', () => {
  assert.equal(weaponCategory(plug(1, 'Häkke Heavy Burst Fire', 'Origin Trait'), true), 'Weapon Perk Exotic')
  assert.equal(weaponCategory(plug(2, 'Trait', 'Enhanced Trait'), true), 'Weapon Trait Exotic')
  assert.equal(weaponCategory(plug(3, 'Frame', 'Enhanced Intrinsic'), true), 'Weapon Frame Exotic')
  assert.ok(categories.every(category => !category.id.includes('enhanced-exotic') && category.id !== 'weapon-trait-origin-exotic'))
  const items = JSON.parse(fs.readFileSync(new URL('../templates/v2/items.json', import.meta.url)))
  for (const hash of [2206869417, 4152458172]) {
    assert.equal(items[hash].categoryId, 'exotic-weapon-part')
    assert.equal(items[hash].itemName, 'Revision Zero')
  }
})

test('generation pairs cross-weapon legendary frames to the existing frame canonical', () => {
  const inventory = byHash(plug(9, 'Aggressive Frame', 'Intrinsic'), plug(1, 'Aggressive Frame', 'Intrinsic'),
    plug(3, 'Aggressive Frame', 'Enhanced Intrinsic'), plug(4, 'Aggressive Frame', 'Enhanced Intrinsic', 6))
  const legacy = Object.fromEntries(Object.values(inventory).map(i => [i.hash, {
    hash: i.hash, type: i.hash === 4 ? 'Weapon Frame Exotic' : 'Weapon Frame', appearsOn: [],
  }]))
  const cwd = process.cwd(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'frame-enh-'))
  try {
    process.chdir(dir)
    generateV2({ inventoryItem: inventory, plugSet: {}, legacy, extraTypes: {}, trait: {}, sandboxPerk: {} }, {}, 'fixture')
    const items = JSON.parse(fs.readFileSync('templates/v2/items.json'))
    assert.equal(items[3].baseHash, 1)
    assert.deepEqual(items[1].enhancedHashes, [3])
    assert.equal(items[4].baseHash, undefined)
  } finally {
    process.chdir(cwd)
    fs.rmSync(dir, {recursive:true})
  }
})

function mod(hash, name, type, plugCategoryIdentifier, tierType = 5) {
  return { ...plug(hash, name, type, tierType), plug: { plugCategoryHash: 30, plugCategoryIdentifier } }
}

test('activity armor mods classify by plug category, so a new raid needs no name rule', () => {
  const inventory = byHash(
    mod(1, 'Old Raid Mod', 'Deep Stone Crypt Raid Mod', 'enhancements.raid_descent'),
    mod(2, 'Future Raid Mod', 'Unheard-Of Armor Mod', 'enhancements.raid_v999'),
    mod(3, 'Empty Mod Socket', 'Unheard-Of Armor Mod', 'enhancements.raid_v999'),
    mod(4, 'Hands-On', 'General Armor Mod', 'enhancements.v2_general'),
    mod(5, 'Seasonal Activity Mod', 'Activity Mod', 'enhancements.season_outlaw'),
  )
  const armor = { hash: 100, itemTypeDisplayName: 'Helmet', sockets: {
    socketCategories: [{ socketCategoryHash: 590099826, socketIndexes: [0] }],
    socketEntries: [socket(1, 2, 3, 4, 5)],
  } }
  const types = Object.fromEntries(Object.values(armorMods(inventory, {}, [armor])).map(perk => [perk.hash, perk.type]))
  assert.deepEqual(types, {
    1: 'Armor Mod Activity', 2: 'Armor Mod Activity', 4: 'Armor Mod General', 5: 'Armor Mod Activity',
  })
})

test('current artifacts are the socketed Artifact items; their perks are listed once beside preview-only perks', () => {
  const owners = [23349941, 1014202826, 1504442987, 3518286241, 2180638678, 1770364095, 3821685388]
  const perk = (hash, name) => mod(hash, name, 'Artifact Perk', 'artifact_perks')
  const artifacts = owners.map((hash, index) => ({
    hash, itemTypeDisplayName: 'Artifact', inventory: { tierType: 6 },
    sockets: { socketEntries: [
      { singleInitialItemHash: 0, reusablePlugItems: [], reusablePlugSetHash: 900 + index },
      { singleInitialItemHash: 500, reusablePlugItems: [{ plugItemHash: 500 }], randomizedPlugSetHash: 999 },
    ] },
  }))
  const old = { hash: 7, itemTypeDisplayName: 'Artifact', inventory: { tierType: 6 },
    preview: { derivedItemCategories: [{ items: [{ itemHash: 600 }, { itemHash: 601 }] }] } }
  const unsocketed = { hash: 8, itemTypeDisplayName: 'Artifact', inventory: { tierType: 6 }, sockets: { socketEntries: [] } }
  const inventory = byHash(...artifacts, old, unsocketed,
    ...owners.map((_, index) => perk(1000 + index, `Perk ${index}`)), perk(500, 'Shared Perk'),
    perk(600, 'Old Perk'), plug(601, 'Old Common Plug', 'Artifact Perk', 2), plug(700, 'Not A Perk', 'Artifact Mod', 5),
    { hash: 0, displayProperties: { name: '' } })
  const plugSets = {
    ...Object.fromEntries(owners.map((_, index) => [900 + index, { reusablePlugItems: [{ plugItemHash: 1000 + index }, { plugItemHash: 700 }] }])),
    999: { reusablePlugItems: [{ plugItemHash: 500 }] },
  }
  const items = Object.values(inventory).filter(item => item.itemTypeDisplayName === 'Artifact')
  assert.deepEqual(items.filter(isCurrentArtifact).map(item => item.hash).sort(), [...owners].sort())
  const data = artifactMods(inventory, plugSets, items)
  assert.deepEqual(Object.keys(data).map(Number).sort((a, b) => a - b),
    [500, 600, ...owners.map((_, index) => 1000 + index)])
  assert.ok(Object.values(data).every(perk => perk.type === 'Armor Mod Seasonal'))
  assert.deepEqual([...data[500].appearsOn], ['Artifact'])
})

test('artifacts list their perks newest season first; a new artifact needs no code change', () => {
  const perk = (hash) => mod(hash, `Perk ${hash}`, 'Artifact Perk', 'artifact_perks')
  const artifact = (hash, name, seasonHash, ...perks) => ({
    hash, itemTypeDisplayName: 'Artifact', seasonHash,
    displayProperties: { name, icon: `/${hash}.jpg` }, sockets: { socketEntries: [socket(...perks)] },
  })
  const inventoryItem = byHash(
    artifact(10, 'Old', 1, 100, 101), artifact(11, 'New', 2, 101, 102),
    artifact(12, 'Invented', 3, 101, 103), // a later season than any other
    artifact(13, 'Unknown Season', 99, 104), artifact(14, 'No Season', undefined, 104),
    artifact(16, 'Tie B', 1, 100), artifact(15, 'Tie A', 1, 100),
    artifact(17, 'No Listed Perk', 3, 900, 901),
    { hash: 18, itemTypeDisplayName: 'Artifact', displayProperties: { name: 'Past' }, sockets: { socketEntries: [] } },
    perk(100), perk(101), perk(102), perk(103), perk(104), perk(900), plug(901, 'Not A Perk'),
  )
  const items = Object.fromEntries([100, 101, 102, 103, 104, 901].map(hash => [hash, { hash }]))
  const season = parseSeasons(Object.fromEntries([1, 2, 3].map(hash =>
    [hash, { hash, seasonNumber: 20 + hash, displayProperties: { name: `Season ${hash}`, description: '' } }])))
  const artifacts = currentArtifacts({ inventoryItem, plugSet: {}, season }, items)
  assert.deepEqual(artifacts.map(({ name, perks }) => [name, perks]), [
    ['No Season', [104]], ['Unknown Season', [104]], ['Invented', [101, 103]], ['New', [101, 102]],
    ['Old', [100, 101]], ['Tie A', [100]], ['Tie B', [100]],
  ])
  assert.equal(artifacts[2].icon, '/12.jpg')
})

test('exotic class item perks derive signatures from initial sockets, with structural owners and unknown columns', () => {
  const category = categories.find(category => category.id === 'armor-trait-exotic-class-item')
  const perk = (hash, classType = 3, style = 'perk-info') => ({
    ...plug(hash, `Unrelated localized label ${hash}`, 'Intrinsic', 6), classType,
    tooltipNotifications: [{ displayStyle: style, displayString: 'Translated text' }],
  })
  const owner = (hash, classType, first, second) => ({
    hash, classType, itemType: 2, itemSubType: 30, inventory: { tierType: 6 },
    displayProperties: { name: `Owner ${hash}` },
    sockets: { socketEntries: [...Array.from({ length: 10 }, () => socket(0)), socket(first), socket(second)] },
  })
  const inventoryItem = byHash(perk(1), perk(2), perk(3), perk(4), perk(5), perk(6),
    perk(7, 0), perk(8, 1), perk(9, 2), { ...perk(11), redacted: true },
    perk(12, 3, 'unrelated'), { ...perk(13), plug: { plugCategoryHash: 999 } },
    { ...perk(14), plug: undefined }, owner(101, 0, 1, 2), owner(102, 1, 3, 4), owner(103, 2, 5, 6))
  // Names, localized notification text, and itemTypeDisplayName are not membership signals.
  inventoryItem[9].itemTypeDisplayName = 'Translated intrinsic'
  inventoryItem[10] = { ...perk(10), tooltipNotifications: [] }
  inventoryItem[104] = { ...owner(104, 0, 12, 12), inventory: { tierType: 5 } }
  inventoryItem[105] = { ...owner(105, 0, 12, 12), itemSubType: 26 }
  const items = category.select({ inventoryItem })
  assert.deepEqual(items.map(item => item.hash), [1, 2, 3, 4, 5, 6, 7, 8, 9])
  for (const item of items.filter(item => item.hash <= 6)) {
    assert.deepEqual(item.owners, [101, 102, 103])
    assert.deepEqual(item.ownerClasses, { 101: 0, 102: 1, 103: 2 })
    assert.equal(item.perkColumn, 'unknown')
  }
  for (const [hash, holder] of [[7, 101], [8, 102], [9, 103]]) assert.deepEqual(items.find(item => item.hash === hash).owners, [holder])
  assert.equal(category.legacyType, 'Exotic Class Item Perk')
  const split = structuredClone(inventoryItem)
  for (const hash of [2, 4, 6]) split[hash].tooltipNotifications[0].displayStyle = 'second-column'
  const columns = category.select({ inventoryItem: split })
  assert.equal(columns.find(item => item.hash === 1).perkColumn, 1)
  assert.equal(columns.find(item => item.hash === 2).perkColumn, 2)
  delete split[1]
  assert.throws(() => category.select({ inventoryItem: split }), /Missing class item initial perk/)
})

// Three class items (101 Titan, 102 Hunter, 103 Warlock), one perk per case, and the vendor's own offers.
function classItemFixture() {
  const perk = (hash, name) => [hash, {
    hash, name, categoryId: 'armor-trait-exotic-class-item', owners: [101, 102, 103],
    ownerNames: { 101: 'Stoicism', 102: 'Relativism', 103: 'Solipsism' }, ownerClasses: { 101: 0, 102: 1, 103: 2 },
    ownerIcons: { 101: '/t.jpg', 102: '/h.jpg', 103: '/w.jpg' }, perkColumn: 'unknown',
  }]
  const items = Object.fromEntries([perk(1, 'Titan Perk'), perk(2, 'Hunter Perk'), perk(3, 'Shared Perk')])
  const identifiers = ['attunement', ...['hunter', 'titan', 'warlock'].flatMap(name =>
    [1, 2].map(column => `attunement_exotic_class_item_${name}_column${column}_name`))]
  const inventory = {}
  const vendor = { displayCategories: identifiers.map(identifier => ({ identifier })), itemList: [] }
  const offer = (name, ...places) => places.forEach(place => {
    const itemHash = 900 + vendor.itemList.length
    inventory[itemHash] = { hash: itemHash, displayProperties: { name } }
    vendor.itemList.push({ itemHash, displayCategoryIndex: identifiers.indexOf(`attunement_exotic_class_item_${place}_name`) })
  })
  offer('Titan Perk', 'titan_column2')
  offer('Hunter Perk', 'hunter_column1')
  offer('Shared Perk', 'hunter_column2', 'titan_column2', 'warlock_column2')
  offer('Other Perk', 'titan_column1', 'warlock_column1')
  return { items, inventory, vendor, offer }
}

function assignQuietly(...input) {
  const original = console.log
  const lines = []
  console.log = line => lines.push(line)
  try {
    return { ...assignClassItems(...input).report, lines }
  } finally {
    console.log = original
  }
}

test('exotic class item perks get the class items and column of the Attunement vendor', () => {
  const { items, inventory, vendor } = classItemFixture()
  const { unresolved, lines } = assignQuietly(items, inventory, vendor)
  assert.deepEqual([unresolved, lines], [[], []])
  const { owners, ownerNames, ownerClasses, ownerIcons, perkColumn } = items[1]
  assert.deepEqual({ owners, ownerNames, ownerClasses, ownerIcons, perkColumn }, {
    owners: [101], ownerNames: { 101: 'Stoicism' }, ownerClasses: { 101: 0 }, ownerIcons: { 101: '/t.jpg' }, perkColumn: 2,
  })
  assert.deepEqual([items[2].owners, items[2].perkColumn], [[102], 1])
  assert.deepEqual([items[3].owners, items[3].perkColumn], [[101, 102, 103], 2])
})

test('without a complete Attunement vendor, perks keep their previous class items and nothing throws', () => {
  const complete = classItemFixture().vendor
  const withoutCategory = { ...complete, itemList: complete.itemList.filter(offer => offer.displayCategoryIndex !== 5) }
  for (const vendor of [undefined, null, {}, { displayCategories: [null], itemList: [null, {}] }, withoutCategory]) {
    const { items, inventory } = classItemFixture()
    const before = structuredClone(items[2])
    const { unresolved, lines } = assignQuietly(items, inventory, vendor, { 1: { owners: [101], perkColumn: 2 } })
    assert.deepEqual([items[1].owners, items[1].ownerNames, items[1].perkColumn], [[101], { 101: 'Stoicism' }, 2])
    assert.deepEqual(items[2], before)
    assert.deepEqual(unresolved.map(perk => [perk.hash, perk.reason]), [1, 2, 3].map(hash => [hash, 'vendor missing or incomplete']))
    assert.equal(lines.length, 1)
    assert.match(lines[0], /^::warning::3 exotic class item perks/)
  }
})

test('a perk that the Attunement vendor lacks or contradicts keeps its previous class items', () => {
  const { items, inventory, vendor, offer } = classItemFixture()
  items[4] = { ...structuredClone(items[1]), hash: 4, name: 'New Perk' }
  for (const hash of [5, 6]) items[hash] = { ...structuredClone(items[1]), hash, name: 'Twin Perk' }
  offer('Twin Perk', 'titan_column1')
  offer('Hunter Perk', 'hunter_column2')
  const { unresolved, lines } = assignQuietly(items, inventory, vendor, { 2: { owners: [102], perkColumn: 1 } })
  assert.deepEqual([items[2].owners, items[2].perkColumn], [[102], 1])
  for (const hash of [4, 5, 6]) assert.deepEqual([items[hash].owners, items[hash].perkColumn], [[101, 102, 103], 'unknown'])
  assert.deepEqual(items[1].owners, [101])
  assert.deepEqual(unresolved, [
    { hash: 2, name: 'Hunter Perk', reason: 'listed in both columns' },
    { hash: 4, name: 'New Perk', reason: 'name not at the vendor' },
    { hash: 5, name: 'Twin Perk', reason: 'several perks with this name' },
    { hash: 6, name: 'Twin Perk', reason: 'several perks with this name' },
  ])
  assert.equal(lines.length, 1)
})

test('a vendor table that does not load leaves the rest of the manifest data intact', async () => {
  const original = [globalThis.fetch, console.warn]
  const paths = Object.fromEntries(['SandboxPerk', 'Trait', 'EquipableItemSet', 'Season', 'Vendor']
    .map(name => [`Destiny${name}Definition`, `/common/${name}`]))
  let vendor
  const load = async () => {
    globalThis.fetch = async url => {
      if (url.endsWith('/Manifest/')) {
        return Response.json({ Response: { version: 'fixture', jsonWorldComponentContentPaths: { en: paths } } })
      }
      return url.endsWith('/Vendor') ? vendor() : Response.json({})
    }
    return fetchSupplemental()
  }
  try {
    console.warn = () => {}
    vendor = () => Response.json({ 1: { other: true }, 2734167: { itemList: [] } })
    assert.deepEqual((await load()).attunementVendor, { itemList: [] })
    for (vendor of [() => new Response('', { status: 404 }), () => new Response('{'), () => { throw new TypeError('fetch failed') }]) {
      const loaded = await load()
      assert.deepEqual([loaded.version, loaded.attunementVendor], ['fixture', undefined])
    }
    delete paths.DestinyVendorDefinition
    assert.equal((await load()).attunementVendor, undefined)
  } finally {
    [globalThis.fetch, console.warn] = original
  }
})

test('names files carry only the names of what items.json lists, per definition table', () => {
  const display = name => ({ displayProperties: { name, description: '' } })
  const items = {
    1: { hash: 1, name: 'Voltshot', categoryId: 'weapon-trait', inGameDescription: '', definitionType: 'DestinyInventoryItemDefinition', itemHash: 10 },
    2: { hash: 2, name: 'Jolted', categoryId: 'verbs', inGameDescription: '', definitionType: 'DestinyTraitDefinition' },
    3: { hash: 3, name: 'Perk', categoryId: 'armor-trait-exotic', inGameDescription: '', definitionType: 'DestinySandboxPerkDefinition', owners: [11, 12] },
    4: { hash: 4, name: 'Two Piece', categoryId: 'armor-set-bonus', inGameDescription: '', definitionType: 'DestinyInventoryItemDefinition', setHash: 20 },
    5: { hash: 5, name: 'Unknown', categoryId: 'weapon-trait', inGameDescription: '', definitionType: 'DestinyInventoryItemDefinition' },
  }
  const tables = {
    // Hash 2 in the item table must not name the trait 2: each item reads its own table.
    item: { 1: display('Voltschuss'), 2: display('Falsch'), 4: display('Zweiteilig'), 10: display('Waffe'), 11: display('Helm'), 12: display('  ') },
    sandboxPerk: { 3: display('Vorteil') },
    trait: { 2: display('Aufgeschreckt') },
    itemSet: { 20: display('Set') },
  }
  assert.deepEqual(namesFor(items, tables, 'de', 'v1'), {
    v: 1, lang: 'de', manifestVersion: 'v1',
    names: { 1: 'Voltschuss', 2: 'Aufgeschreckt', 3: 'Vorteil', 4: 'Zweiteilig' },
    itemNames: { 10: 'Waffe', 11: 'Helm' },
    setNames: { 20: 'Set' },
    descriptions: {},
    sandboxPerks: {},
  })
  assert.deepEqual(nameLanguages, ['de', 'es', 'es-mx', 'fr', 'it', 'ja', 'ko', 'pl', 'pt-br', 'ru', 'zh-chs', 'zh-cht'])
})

test('localised manifest text uses each definition table and only linked sandbox perks', () => {
  const display = (name, description) => ({ displayProperties: { name, description } })
  const items = {
    1: { hash: 1, definitionType: 'DestinyInventoryItemDefinition', sandboxPerkHashes: [8, 8, 9, 10] },
    2: { hash: 2, definitionType: 'DestinyTraitDefinition' },
    3: { hash: 3, definitionType: 'DestinySandboxPerkDefinition' },
  }
  const result = namesFor(items, {
    item: { 1: display('Eins', 'Eigener Text'), 2: display('Falsch', 'Falscher Text') },
    trait: { 2: display('Zwei', 'Merkmal') },
    sandboxPerk: { 3: display('Drei', 'Vorteil'), 8: display('', 'Verknüpfter Text'), 9: display('Nur Name', ''), 11: display('Nicht verknüpft', 'Ignorieren') },
    itemSet: {},
  }, 'de', 'm1')
  assert.deepEqual(result.descriptions, { 1: 'Eigener Text', 2: 'Merkmal', 3: 'Vorteil' })
  assert.deepEqual(result.sandboxPerks, { 8: ['', 'Verknüpfter Text'] })
})

test('inventory-sourced consumable armor mods need a compatible real socket, never reusable membership', () => {
  const consumable = (hash, overrides = {}) => ({
    ...mod(hash, `Inventory Mod ${hash}`, 'General Armor Mod', 'enhancements.destination'),
    itemType: 19, inventory: { maxStackSize: 1000 }, ...overrides,
  })
  const inventory = byHash(consumable(1), consumable(2, { redacted: true }),
    consumable(3, { itemTypeDisplayName: 'Deprecated Armor Mod' }),
    consumable(4, { displayProperties: { name: 'Legacy mod', description: 'This mod has been deprecated.' } }),
    consumable(5, { blacklisted: true }), consumable(6, { inventory: { maxStackSize: 1 } }),
    consumable(7, { plug: { plugCategoryHash: 31 } }),
    consumable(8, { plug: { plugCategoryHash: 30, isDummyPlug: true } }),
    consumable(9, { displayProperties: { name: 'Empty Mod Socket', description: '' } }))
  const armor = { hash: 100, itemTypeDisplayName: 'Helmet', sockets: {
    socketCategories: [{ socketCategoryHash: 590099826, socketIndexes: [0] }],
    socketEntries: [{ ...socket(0), socketTypeHash: 200, plugSources: 1 }],
  } }
  const types = { 200: { plugWhitelist: [{ categoryHash: 30 }] } }
  assert.deepEqual(Object.keys(armorMods(inventory, {}, [armor], types)), ['1'])
  assert.equal(armorMods(inventory, {}, [armor], types)[1].type, 'Armor Mod General')
  assert.deepEqual([...armorMods(inventory, {}, [armor], types)[1].appearsOn], ['Helmet'])
  assert.deepEqual(armorMods(inventory, {}, [armor], {}), {})
  armor.sockets.socketEntries[0].plugSources = 2
  assert.deepEqual(armorMods(inventory, {}, [armor], types), {})
  armor.sockets.socketEntries[0].plugSources = 1
  armor.sockets.socketCategories[0].socketCategoryHash = 999
  assert.deepEqual(armorMods(inventory, {}, [armor], types), {})
})

test('a Prismatic subclass gives its abilities, Transcendence, and the Prismatic grenade', () => {
  const inventory = byHash(plug(1, 'Dodge', 'Class Ability'), plug(2, 'Transcendence', 'Utility Ability'),
    plug(3, 'Prismatic Spike', 'Prismatic Grenade'), plug(4, 'Other Grenade', 'Prismatic Grenade'))
  const prismatic = { hash: 100, itemTypeDisplayName: 'Hunter Subclass', sockets: {
    socketCategories: [
      { socketCategoryHash: 309722977, socketIndexes: [0] },
      { socketCategoryHash: 1905270138, socketIndexes: [1, 2] },
      { socketCategoryHash: 999, socketIndexes: [3] },
    ],
    socketEntries: [socket(1), socket(2), socket(3), socket(4)],
  } }
  const data = subclass(inventory, {}, [prismatic])
  assert.deepEqual(Object.values(data).map(({ hash, type }) => [hash, type]), [[1, 'Subclass Class'], [2, 'Subclass Class'], [3, 'Subclass Grenade']])
  assert.deepEqual([...data[3].appearsOn], ['Hunter Subclass'])
})

test('a Prismatic subclass gives its supers and aspects, whose types and socket category are its own', () => {
  const inventory = byHash(plug(1, 'Thundercrash', 'Arc Super | Light Ability'), plug(2, 'Thundercrash', 'Super Ability'),
    plug(3, 'Knockout', 'Arc Aspect | Light Ability'), plug(4, 'Empty Aspect Socket', ''), plug(5, 'Other', 'Shader'))
  const prismatic = { hash: 100, itemTypeDisplayName: 'Titan Subclass', sockets: {
    socketCategories: [
      { socketCategoryHash: 457473665, socketIndexes: [0, 1, 4] },
      { socketCategoryHash: 2047681910, socketIndexes: [2, 3] },
    ],
    socketEntries: [socket(1), socket(2), socket(3), socket(4), socket(5)],
  } }
  const data = subclass(inventory, {}, [prismatic])
  assert.deepEqual(Object.values(data).map(({ hash, type }) => [hash, type]),
    [[1, 'Subclass Super'], [2, 'Subclass Super'], [3, 'Subclass Aspect']])
})

test('names generation never fails the run: bad metadata or a failing language keeps the previous files', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'names-'))
  fs.writeFileSync(path.join(dir, 'de.json'), 'previous\n')
  const items = { 1: { hash: 1, definitionType: 'DestinyInventoryItemDefinition' } }
  const warn = console.warn
  console.warn = () => {}
  try {
    // The metadata request fails, then answers malformed: nothing written, nothing thrown.
    assert.equal(await generateNames(items, dir, async () => { throw new Error('offline') }), 0)
    assert.equal(await generateNames(items, dir, async () => ({ Response: {} })), 0)
    // German's tables fail, French's arrive: German keeps its file, French is written.
    const table = (lang) => Object.fromEntries(
      ['DestinyInventoryItemLiteDefinition', 'DestinySandboxPerkDefinition', 'DestinyTraitDefinition', 'DestinyEquipableItemSetDefinition']
        .map((name) => [name, `/common/${lang}/${name}.json`]))
    const fetch = async (url) => {
      if (url.endsWith('/Manifest/')) return { Response: { version: 'v9', jsonWorldComponentContentPaths: { de: table('de'), fr: table('fr') } } }
      if (url.includes('/de/')) throw new Error('timeout')
      return url.includes('LiteDefinition') ? { 1: { displayProperties: { name: 'Voltigeur' } } } : {}
    }
    assert.equal(await generateNames(items, dir, fetch), 1)
    assert.equal(fs.readFileSync(path.join(dir, 'de.json'), 'utf8'), 'previous\n')
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'fr.json'), 'utf8')).names, { 1: 'Voltigeur' })
  } finally {
    console.warn = warn
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

/** Runs `use` on a folder of two categories whose icons an imitation of Bungie serves. */
async function withIcons(use) {
  const chunk = (type, data = Buffer.alloc(0)) => {
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    return Buffer.concat([length, Buffer.from(type), data, Buffer.alloc(4)])
  }
  const png = (seed) => Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'),
    chunk('IHDR', Buffer.alloc(13)), chunk('IDAT', deflateSync(Buffer.from(seed))), chunk('IEND')])
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'icons-'))
  const json = (name) => path.join(directory, `${name}.json`)
  const items = {
    1: { hash: 1, categoryId: 'trait', icon: '/a.png' },
    2: { hash: 2, categoryId: 'trait', icon: '/b.png', ownerIcons: { 9: '/gun.jpg' } },
    3: { hash: 3, categoryId: 'enhanced', icon: '/a.png' },
    4: { hash: 4, categoryId: 'mod', icon: '/m.png' },
    5: { hash: 5, categoryId: 'mod' },
  }
  const day = (n) => `Tue, 0${n} Dec 2026 00:00:00 GMT`
  const bungie = {
    '/a.png': { bytes: png('a'), date: day(1) }, '/b.png': { bytes: png('b'), date: day(1) },
    '/gun.jpg': { bytes: Buffer.from([0xff, 0xd8, 0xff, 1, 2, 0xff, 0xd9]), date: day(1) },
    '/m.png': { bytes: png('m'), date: day(1) }, '/relic.png': { bytes: png('relic'), date: day(1) },
  }
  const original = { fetch: globalThis.fetch, log: console.log, warn: console.warn }
  const state = { requests: [], log: [], bungie, items, png, day }
  globalThis.fetch = async (url, { headers }) => {
    const { pathname } = new URL(url)
    const since = headers['If-Modified-Since']
    state.requests.push([pathname, since])
    const { status = 200, bytes, date } = bungie[pathname] ?? { status: 404 }
    if (status !== 200) return new Response(null, { status })
    if (since && Date.parse(date) <= Date.parse(since)) return new Response(null, { status: 304 })
    return new Response(bytes, { headers: date ? { 'Last-Modified': date } : {} })
  }
  console.log = console.warn = (line) => state.log.push(line)
  /** One run; the files by category, and the pictures the site finds for each category. */
  state.run = async () => {
    fs.writeFileSync(json('items'), JSON.stringify(items))
    // As generateV2 writes them: without the files of the last run.
    fs.writeFileSync(json('categories'), JSON.stringify([
      { id: 'trait', order: 1 }, { id: 'enhanced', order: 2 },
      { id: 'mod', order: 3, artifacts: [{ hash: 7, name: 'Relic', icon: '/relic.png', perks: [4] }] }, { id: 'empty', order: 4 },
    ]))
    state.requests.length = state.log.length = 0
    await generateIcons(directory, 0)
    const read = (name) => fs.readFileSync(path.join(directory, 'icons', name))
    const categories = JSON.parse(fs.readFileSync(json('categories')))
    return {
      files: Object.fromEntries(fs.readdirSync(path.join(directory, 'icons')).map(name => [name.split('.')[1], name])),
      listed: Object.fromEntries(categories.map(({ id, icons }) => [id, icons])),
      pictures: Object.fromEntries(categories.map(({ id, icons }) =>
        [id, Object.fromEntries(icons.flatMap(name => splitIcons(read(name)).map(([icon, { bytes }]) => [icon, bytes])))])),
    }
  }
  try {
    await use(state)
  } finally {
    globalThis.fetch = original.fetch
    console.log = original.log
    console.warn = original.warn
    fs.rmSync(directory, { recursive: true, force: true })
  }
}

test('icon files hold every picture of a category unchanged, and a run without news changes nothing', () => withIcons(async (state) => {
  const first = await state.run()
  assert.deepEqual(Object.keys(first.files).sort(), ['mod', 'trait'])
  assert.deepEqual(first.listed, { trait: [first.files.trait], enhanced: [first.files.trait], mod: [first.files.mod], empty: [] })
  assert.deepEqual(Object.keys(first.pictures.trait), ['/a.png', '/b.png', '/gun.jpg'])
  assert.deepEqual(Object.keys(first.pictures.mod), ['/m.png', '/relic.png'])
  for (const [icon, bytes] of Object.entries({ ...first.pictures.trait, ...first.pictures.mod }))
    assert.deepEqual(bytes, state.bungie[icon].bytes)
  assert.equal(state.requests.length, 5)

  // Asked with the date of the last change; Bungie answers 304.
  assert.deepEqual(await state.run(), first)
  assert.deepEqual(state.requests.map(([, since]) => since), Array(5).fill(state.day(1)))
  // The same picture with a new date, or without one, is no change.
  state.bungie['/a.png'].date = state.day(3)
  assert.deepEqual(await state.run(), first)
  assert.match(state.log[0], /5 asked, 0 new, 0 changed, 0 failed/)
}))

test('a changed, new, or dropped icon changes only the files of its category', () => withIcons(async (state) => {
  const first = await state.run()
  state.bungie['/m.png'] = { bytes: state.png('new art'), date: state.day(2) }
  const second = await state.run()
  assert.equal(second.files.trait, first.files.trait)
  assert.notEqual(second.files.mod, first.files.mod)
  assert.deepEqual(second.pictures.mod['/m.png'], state.png('new art'))
  assert.match(state.log[0], /5 asked, 0 new, 1 changed, 0 failed/)
  delete state.items[2]
  const third = await state.run()
  assert.deepEqual(Object.keys(third.pictures.trait), ['/a.png'])
  assert.equal(third.files.mod, second.files.mod)
}))

test('an icon that does not load keeps its picture or is left out, and never fails the run', () => withIcons(async (state) => {
  const good = { ...state.bungie['/a.png'] }
  delete state.bungie['/b.png']
  state.bungie['/m.png'] = { status: 503 }
  const first = await state.run()
  assert.deepEqual(Object.keys(first.pictures.trait), ['/a.png', '/gun.jpg'])
  // A missing one is asked for once, a server error three times.
  assert.deepEqual(['/b.png', '/m.png'].map(icon => state.requests.filter(([asked]) => asked === icon).length), [1, 3])
  assert.match(state.log[1], /\/b\.png \(404\)/)
  assert.match(state.log[1], /\/m\.png \(503\)/)

  const broken = [Buffer.alloc(0), Buffer.from('<html>Maintenance</html>'), good.bytes.subarray(0, -14),
    Buffer.concat([good.bytes.subarray(0, 45), Buffer.from('damaged'), good.bytes.subarray(52)]), state.bungie['/gun.jpg'].bytes.subarray(0, 5)]
  for (const bytes of broken) {
    state.bungie['/a.png'] = { bytes, date: state.day(5) }
    assert.deepEqual(await state.run(), first)
    assert.match(state.log[1], /\/a\.png \(not a readable picture, old picture kept\)/)
  }
}))

test('when Bungie is down, a run stops asking soon and keeps every picture', () => withIcons(async (state) => {
  for (let n = 10; n < 110; n++) {
    state.items[n] = { hash: n, categoryId: 'mod', icon: `/${n}.png` }
    state.bungie[`/${n}.png`] = { bytes: state.png(String(n)), date: state.day(1) }
  }
  const first = await state.run()
  for (const icon of Object.keys(state.bungie)) state.bungie[icon] = { status: 503 }
  assert.deepEqual(await state.run(), first)
  assert.ok(state.requests.length < 100, `${state.requests.length} requests`)
  assert.match(state.log[1], /stopped asking/)
}))

test('a joined icon file reads back as it was', () => {
  const icons = [['/a.png', { bytes: Buffer.from('one'), modified: 5 }], ['/\u00fc.jpg', { bytes: Buffer.alloc(0), modified: 0 }]]
  assert.deepEqual(splitIcons(joinIcons(icons)), icons)
})
