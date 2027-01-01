import { satisfies } from './versions.mjs'

/** Bringt Java oder der Fabric Loader mit. Ob die Version reicht, zeigt der Starttest. */
const GIVEN = new Set(['java', 'fabricloader', 'fabric-loader', 'quilt_loader', 'mixinextras'])

/** Erster Widerspruch in einer Auswahl oder null. with: Projekt, mit dem es sich beißt. */
export function conflict(picks, minecraft) {
  const present = new Map([['minecraft', { version: minecraft }]])
  for (const pick of picks) for (const [id, version] of Object.entries(pick.meta.contains)) if (!present.has(id)) present.set(id, { version, pick })
  for (const pick of picks) {
    for (const [id, range] of Object.entries(pick.meta.depends)) {
      if (GIVEN.has(id)) continue
      const found = present.get(id)
      if (!found) return { text: `${pick.title} braucht ${id}` }
      if (!satisfies(found.version, range)) return { text: `${pick.title} ${pick.version} braucht ${id} ${[range].flat().join(' oder ')}, da ist ${found.version}`, pair: [pick, found.pick] }
    }
    for (const [id, range] of Object.entries(pick.meta.breaks)) {
      const found = present.get(id)
      if (found && found.pick !== pick && satisfies(found.version, range)) return { text: `${pick.title} ${pick.version} verträgt sich nicht mit ${id} ${found.version}`, pair: [pick, found.pick] }
    }
    const enemy = picks.find((p) => pick.incompatible.includes(p.mod))
    if (enemy) return { text: `${pick.title} verträgt sich nicht mit ${enemy.title}` }
  }
  return null
}

/**
 * Wählt zu jeder Mod die neueste Version, die zu allen anderen passt. Beißt sie sich mit einer schon gewählten, wird für
 * beide auch eine ältere probiert. Was gar nicht passt, bleibt weg und steht mit Grund in skipped.
 *
 * candidates(mod): passende Dateien einer Mod, die beste zuerst
 */
export async function choose(mods, minecraft, candidates) {
  let picks = []
  const skipped = []

  /** Nimmt eine Datei samt Pflicht-Abhängigkeiten dazu. null, wenn das nicht aufgeht. */
  async function extend(base, file, trail = []) {
    let next = [...base, file]
    for (const id of file.needs) {
      if (next.some((p) => p.mod === id) || trail.includes(id)) continue
      let added = null
      for (const option of await candidates({ modrinth: id })) {
        added = await extend(next, option, [...trail, file.mod])
        if (added) break
      }
      if (!added) return null
      next = added
    }
    return next
  }

  async function add(mod) {
    const options = await candidates(mod)
    if (!options.length) return `gibt es für ${minecraft} nicht`
    if (picks.some((p) => p.mod === options[0].mod)) return null
    let reason = 'eine Abhängigkeit fehlt'
    for (const file of options) {
      const next = await extend(picks, file)
      if (!next) continue
      const problem = conflict(next, minecraft)
      if (!problem) {
        picks = next
        return null
      }
      if (reason === 'eine Abhängigkeit fehlt') reason = problem.text
      // Vielleicht geht es mit einer anderen Version der Mod, die schon da ist.
      const other = problem.pair?.find((p) => p && p !== file && picks.includes(p))
      for (const swap of other ? await candidates(other.source) : []) {
        const changed = next.map((p) => (p === other ? swap : p))
        if (!conflict(changed, minecraft)) {
          picks = changed
          return null
        }
      }
    }
    return reason
  }

  for (const mod of mods) {
    const reason = await add(mod)
    if (!reason) continue
    const name = mod.modrinth ?? mod.github ?? mod.local
    if (mod.required) throw new Error(`${name}: ${reason}`)
    skipped.push({ name, reason })
  }
  return { picks, skipped }
}
