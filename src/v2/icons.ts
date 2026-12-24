import { createHash } from 'crypto'
import fs from 'fs'
import { inflateSync } from 'zlib'
import type { Artifact, Item } from './types.js'

/**
 * Bungie's own icon files, unchanged, joined into one file per category (templates/v2/icons/), so
 * that the editor loads a category's icons with one request. An icon that several categories use is
 * in the file of the first one; each category in categories.json lists the files it needs (`icons`).
 *
 * A file is a 4-byte little-endian length, a JSON list of [icon path, bytes, modified] of that
 * length, and the pictures in the same order. `modified` is Bungie's Last-Modified in seconds, from
 * when the picture last changed. A file is named by its content: `<hash>.<category>.bin`.
 */
const host = 'https://www.bungie.net'
const parallel = 8
const attempts = 3
/** Bungie is down, not one picture missing: the other icons keep their pictures without being asked. */
const failuresInARow = 24

interface Icon { bytes: Buffer; modified: number }
interface IconCategory { id: string; artifacts?: Artifact[]; icons?: string[] }

/** A whole PNG whose pixels unpack, or a whole JPEG. Anything else must not replace a picture. */
export function isPicture(bytes: Buffer): boolean {
  if (bytes.length > 4 && bytes.readUInt16BE(0) === 0xffd8) return bytes.readUInt16BE(bytes.length - 2) === 0xffd9
  if (bytes.subarray(0, 8).toString('latin1') !== '\x89PNG\r\n\x1a\n') return false
  const pixels: Buffer[] = []
  for (let at = 8; at + 12 <= bytes.length;) {
    const end = at + 12 + bytes.readUInt32BE(at)
    const type = bytes.toString('latin1', at + 4, at + 8)
    if (type === 'IDAT') pixels.push(bytes.subarray(at + 8, end - 4))
    if (type === 'IEND') {
      try {
        return inflateSync(Buffer.concat(pixels)).length > 0
      } catch {
        return false
      }
    }
    at = end
  }
  return false
}

export function joinIcons(icons: [path: string, icon: Icon][]): Buffer {
  const list = Buffer.from(JSON.stringify(icons.map(([path, { bytes, modified }]) => [path, bytes.length, modified])))
  const length = Buffer.alloc(4)
  length.writeUInt32LE(list.length)
  return Buffer.concat([length, list, ...icons.map(([, { bytes }]) => bytes)])
}

export function splitIcons(file: Buffer): [path: string, icon: Icon][] {
  let at = 4 + file.readUInt32LE(0)
  const list = JSON.parse(file.toString('utf8', 4, at)) as [string, number, number][]
  return list.map(([path, length, modified]) => [path, { bytes: file.subarray(at, at += length), modified }])
}

/** The icon paths each category draws: its items', their exotic owners', and its artifacts'. */
export function categoryIcons(categories: IconCategory[], items: Record<string, Item>): Map<string, Set<string>> {
  const icons = new Map(categories.map(({ id, artifacts }) =>
    [id, new Set((artifacts ?? []).flatMap(({ icon }) => icon ? [icon] : []))]))
  for (const { categoryId, icon, ownerIcons } of Object.values(items)) {
    for (const path of [icon, ...Object.values(ownerIcons ?? {})]) if (path) icons.get(categoryId)?.add(path)
  }
  return icons
}

/**
 * Asks Bungie for every icon in `paths`: it can replace a picture without a new manifest. It answers
 * 304 without a body when the picture is not newer than the one in `known`. An icon that cannot be
 * loaded keeps its picture, or is missing from the result; it never fails the run.
 */
export async function loadIcons(paths: Iterable<string>, known: ReadonlyMap<string, Icon>, wait = 500): Promise<Map<string, Icon>> {
  const icons = new Map<string, Icon>()
  const queue = [...paths]
  const failed: string[] = []
  const count = { asked: 0, added: 0, changed: 0 }
  let inARow = 0

  const load = async (path: string) => {
    const old = known.get(path)
    let reason = ''
    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        const response = await fetch(host + path, {
          headers: old?.modified ? { 'If-Modified-Since': new Date(old.modified * 1000).toUTCString() } : {},
          signal: AbortSignal.timeout(20_000),
        })
        if (response.status === 304 && old) return old
        if (response.ok) {
          const bytes = Buffer.from(await response.arrayBuffer())
          if (isPicture(bytes)) {
            // Only new pixels count: a new date alone would change the file, and so make a commit.
            if (old?.bytes.equals(bytes)) return old
            count[old ? 'changed' : 'added']++
            return { bytes, modified: Math.floor(Date.parse(response.headers.get('last-modified') ?? '') / 1000) || 0 }
          }
          reason = 'not a readable picture'
        } else {
          await response.body?.cancel()
          reason = String(response.status)
          if (response.status < 500 && response.status !== 429) break
        }
      } catch (error) {
        reason = error instanceof Error ? error.message : String(error)
      }
      if (attempt < attempts) await new Promise(resolve => setTimeout(resolve, attempt * wait))
    }
    failed.push(`${path} (${reason}${old ? ', old picture kept' : ''})`)
    return undefined
  }

  await Promise.all(Array.from({ length: parallel }, async () => {
    for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
      const old = known.get(path)
      let icon = old
      if (inARow < failuresInARow) {
        count.asked++
        const loaded = await load(path)
        inARow = loaded ? 0 : inARow + 1
        icon = loaded ?? old
      }
      if (icon) icons.set(path, icon)
    }
  }))
  console.log(`icons: ${count.asked} asked, ${count.added} new, ${count.changed} changed, ${failed.length} failed`)
  if (inARow >= failuresInARow) console.warn(`icons: stopped asking after ${failuresInARow} failures in a row`)
  if (failed.length) console.warn(`icons that did not load:\n  ${failed.join('\n  ')}`)
  return icons
}

/** Writes the icon files, removes the outdated ones, and lists them in categories.json. */
export async function generateIcons(directory = './templates/v2', wait?: number): Promise<void> {
  const categoriesPath = `${directory}/categories.json`
  const categories = JSON.parse(fs.readFileSync(categoriesPath, 'utf8')) as IconCategory[]
  const items = JSON.parse(fs.readFileSync(`${directory}/items.json`, 'utf8')) as Record<string, Item>
  const folder = `${directory}/icons`
  fs.mkdirSync(folder, { recursive: true })
  const before = fs.readdirSync(folder)
  const known = new Map(before.flatMap(name => splitIcons(fs.readFileSync(`${folder}/${name}`))))

  const wanted = categoryIcons(categories, items)
  const icons = await loadIcons(new Set([...wanted.values()].flatMap(paths => [...paths])), known, wait)

  const home = new Map<string, string>()
  const files = new Map<string, Buffer>()
  for (const [id, paths] of wanted) {
    const own = [...paths].filter(path => icons.has(path) && !home.has(path)).sort()
    if (!own.length) continue
    const file = joinIcons(own.map(path => [path, icons.get(path)!]))
    // The category comes last, so that git finds the previous version and stores the difference.
    const name = `${createHash('sha256').update(file).digest('hex').slice(0, 16)}.${id}.bin`
    files.set(name, file)
    for (const path of own) home.set(path, name)
  }
  for (const [name, file] of files) if (!before.includes(name)) fs.writeFileSync(`${folder}/${name}`, file)
  for (const name of before) if (!files.has(name)) fs.rmSync(`${folder}/${name}`)
  for (const category of categories) {
    category.icons = [...new Set([...wanted.get(category.id)!].flatMap(path => home.get(path) ?? []))].sort()
  }
  fs.writeFileSync(categoriesPath, JSON.stringify(categories, undefined, 1) + '\n')
  const size = [...files.values()].reduce((sum, file) => sum + file.length, 0)
  console.log(`icons: ${home.size} pictures in ${files.size} files, ${(size / 1e6).toFixed(1)} MB`)
}
