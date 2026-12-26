import { DisplayDefinition, Manifest, SeasonDefinition } from './types.js'

export const pairingUrl = 'https://raw.githubusercontent.com/DestinyItemManager/d2-additional-info/master/output/trait-to-enhanced-trait.json'

/** "Attunement": the vendor where players pick the perks of the exotic class items (classItems.ts). */
export const attunementVendorHash = 2734167

export async function fetchJson(url: string): Promise<unknown> {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const response = await fetch(url)
    if (response.ok) return response.json()
    if (attempt === 3 || (response.status !== 429 && response.status < 500)) {
      throw new Error(`Fetch failed (${response.status}): ${url}`)
    }
    console.warn(`Fetch returned ${response.status}; retry ${attempt}/2: ${url}`)
    await new Promise(resolve => setTimeout(resolve, attempt * 500))
  }
  throw new Error(`Fetch attempts exhausted: ${url}`)
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseDefinitions(value: unknown): Record<string, DisplayDefinition> {
  if (!isRecord(value)) throw new Error('Expected manifest definition table')
  const definitions: Record<string, DisplayDefinition> = {}
  for (const [hash, entry] of Object.entries(value)) {
    if (!isRecord(entry) || entry.hash !== Number(hash) || !isRecord(entry.displayProperties) ||
      typeof entry.displayProperties.name !== 'string' || typeof entry.displayProperties.description !== 'string') {
      throw new Error(`Invalid display definition ${hash}`)
    }
    definitions[hash] = {
      hash: Number(hash),
      displayProperties: {
        name: entry.displayProperties.name,
        description: entry.displayProperties.description,
        icon: typeof entry.displayProperties.icon === 'string' ? entry.displayProperties.icon : undefined,
      },
      displayHint: typeof entry.displayHint === 'string' ? entry.displayHint : undefined,
      redacted: entry.redacted === true,
    }
  }
  return definitions
}

export function parseItemSets(value: unknown): NonNullable<Manifest['equipableItemSet']> {
  const display = parseDefinitions(value)
  const sets: NonNullable<Manifest['equipableItemSet']> = {}
  for (const [hash, definition] of Object.entries(display)) {
    const entry = (value as Record<string, { setPerks: unknown }>)[hash]
    if (!Array.isArray(entry.setPerks) || entry.setPerks.some(perk =>
      !isRecord(perk) || ![2, 4].includes(perk.requiredSetCount as number) ||
      !Number.isInteger(perk.sandboxPerkHash) || Number(perk.sandboxPerkHash) <= 0 || Number(perk.sandboxPerkHash) > 0xffffffff)) {
      throw new Error(`Invalid set perks ${hash}`)
    }
    sets[hash] = { ...definition, setPerks: entry.setPerks }
  }
  return sets
}

/** Seasons with their number, which orders artifacts. A season without one (unannounced) is kept without it. */
export function parseSeasons(value: unknown): Record<string, SeasonDefinition> {
  return Object.fromEntries(Object.entries(parseDefinitions(value)).map(([hash, definition]) => {
    const { seasonNumber } = (value as Record<string, { seasonNumber?: unknown }>)[hash]
    return [hash, typeof seasonNumber === 'number' ? { ...definition, seasonNumber } : definition]
  }))
}

export function parsePairings(value: unknown): Record<string, number> {
  if (!isRecord(value)) throw new Error('Expected DIM base-to-enhanced hash map')
  const pairs: Record<string, number> = {}
  for (const [base, enhanced] of Object.entries(value)) {
    if (!/^\d+$/.test(base) || Number(base) <= 0 || Number(base) > 0xffffffff ||
      typeof enhanced !== 'number' || !Number.isInteger(enhanced) || enhanced <= 0 || enhanced > 0xffffffff ||
      enhanced === Number(base)) {
      throw new Error(`Invalid DIM pairing ${base}: ${String(enhanced)}`)
    }
    pairs[base] = enhanced
  }
  return pairs
}

export async function fetchSupplemental() {
  const metadata = await fetchJson('https://www.bungie.net/Platform/Destiny2/Manifest/')
  if (!isRecord(metadata) || !isRecord(metadata.Response) ||
    !isRecord(metadata.Response.jsonWorldComponentContentPaths) ||
    !isRecord(metadata.Response.jsonWorldComponentContentPaths.en) ||
    typeof metadata.Response.version !== 'string') throw new Error('Invalid Bungie manifest metadata')
  const englishPaths = metadata.Response.jsonWorldComponentContentPaths.en
  const tableUrl = (languagePaths: Record<string, unknown>, name: string) => {
    const path = languagePaths[name]
    if (typeof path !== 'string' || !path.startsWith('/common/')) throw new Error(`Missing manifest table ${name}`)
    return `https://www.bungie.net${path}`
  }
  const table = async (name: string) => parseDefinitions(await fetchJson(tableUrl(englishPaths, name)))
  // The vendor table is 39 MB, so only the one vendor is kept. Without it the run goes on (classItems.ts).
  const vendor = async () => {
    try {
      const vendors = await fetchJson(tableUrl(englishPaths, 'DestinyVendorDefinition'))
      return isRecord(vendors) ? vendors[attunementVendorHash] : undefined
    } catch (error) {
      console.warn('The vendor table did not load:', error)
      return undefined
    }
  }
  const [sandboxPerk, trait, dim, equipableItemSet, season, attunementVendor] = await Promise.all([
    table('DestinySandboxPerkDefinition'),
    table('DestinyTraitDefinition'),
    fetchJson(pairingUrl).then(parsePairings),
    fetchJson(tableUrl(englishPaths, 'DestinyEquipableItemSetDefinition')).then(parseItemSets),
    fetchJson(tableUrl(englishPaths, 'DestinySeasonDefinition')).then(parseSeasons),
    vendor(),
  ])
  return { sandboxPerk, trait, dim, equipableItemSet, season, attunementVendor, version: metadata.Response.version }
}
