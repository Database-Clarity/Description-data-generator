import { isArtifactPerk, isCurrentArtifact } from '../filters/artifactMod.js'
import { getAllFromSocket } from '../utils/getAllFromSocket.js'
import { Artifact, Item, Manifest } from './types.js'

/**
 * The current artifacts with the listed artifact perks their sockets offer, newest first: highest
 * `seasonNumber` of the season the artifact's `seasonHash` names. An artifact without a known
 * season number is listed first (it is newer than the season data); ties go by name, then hash.
 */
export function currentArtifacts(
  { inventoryItem, plugSet, season }: Pick<Manifest, 'inventoryItem' | 'plugSet' | 'season'>,
  items: Record<string, Item>,
): Artifact[] {
  const number = (hash: number) => season?.[inventoryItem[hash].seasonHash ?? '']?.seasonNumber ?? Number.MAX_SAFE_INTEGER
  return Object.values(inventoryItem)
    .filter(isCurrentArtifact)
    .map((artifact): Artifact => {
      const offered = artifact.sockets!.socketEntries.flatMap(entry => getAllFromSocket(inventoryItem, plugSet, entry))
      return {
        hash: artifact.hash,
        name: artifact.displayProperties.name,
        ...(artifact.displayProperties.icon ? { icon: artifact.displayProperties.icon } : {}),
        perks: [...new Set(offered)].filter(hash => items[hash] && isArtifactPerk(inventoryItem[hash])).sort((a, b) => a - b),
      }
    })
    .filter(artifact => artifact.perks.length)
    .sort((a, b) => number(b.hash) - number(a.hash) || a.name.localeCompare(b.name) || a.hash - b.hash)
}
