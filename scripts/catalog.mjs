import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { describe } from './jar.mjs'
import { choose } from './resolve.mjs'

const OLDEST = '1.21'
const MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json'
const MODRINTH = 'https://api.modrinth.com/v2'
const LOADERS = ['fabric', 'quilt', 'forge', 'neoforge']
const OWNER = 'allgame5/'
/** Was neben Mods in eine Instanz kann. loader: so heißt es bei Modrinth */
const PACKS = { resourcepack: { folder: 'resourcepacks', loader: 'minecraft' }, shader: { folder: 'shaderpacks', loader: 'iris' } }
/** So viele Versionen einer Mod werden höchstens probiert. */
const OPTIONS = 8

export const readJson = (file, fallback) => {
  if (fallback !== undefined && !existsSync(file)) return fallback
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (e) {
    throw new Error(`${file}: ${e.message}`)
  }
}
export const print = (value) => `${JSON.stringify(value, null, 2)}\n`
const names = (dir) => readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort()
const revisionOf = (text) => createHash('sha256').update(text).digest('hex')

async function request(url) {
  const headers = { 'User-Agent': 'allgame5/Navira_Instances' }
  if (url.startsWith('https://api.github.com/') && process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(60_000) }).catch((e) => ({ ok: false, status: e.message }))
    if (res.ok) return res
    if (res.status === 404 || attempt === 5) throw new Error(`${url}: ${res.status}`)
    await new Promise((r) => setTimeout(r, 3000 * attempt))
  }
}
const online = {
  json: async (url) => (await request(url)).json(),
  file: async (url) => Buffer.from(await (await request(url)).arrayBuffer())
}

/** Dieselben Regeln wie im Launcher (navira/catalog.ts): Was er ablehnt, soll gar nicht erst veröffentlicht werden. */
const CONFIG = /^config\/[\w./ -]+\.(json5?|jsonc|toml|properties|cfg|conf|ya?ml|txt)$/

function checkPreset(where, { ramMb, jvmArgs, options, ...rest }) {
  const fail = (text) => { throw new Error(`${where}: ${text}`) }
  if (Object.keys(rest).length) fail(`unbekannte Angabe „${Object.keys(rest)[0]}“`)
  if (ramMb !== undefined && !(Number.isSafeInteger(ramMb) && ramMb >= 1024)) fail('„ramMb“ ist eine ganze Zahl ab 1024')
  if (jvmArgs !== undefined && !(typeof jvmArgs === 'string' && jvmArgs.split(/\s+/).every((a) => !a || /^-(XX:|D)/.test(a)))) fail('„jvmArgs“ erlaubt nur -XX: und -D, den Speicher regelt „ramMb“')
  for (const [key, value] of Object.entries(options ?? {})) {
    if (!/^[\w.:-]+$/.test(key) || /[\r\n]/.test(String(value)) || typeof value === 'object') fail(`ungültige Einstellung „${key}“`)
  }
}

function readPreset(root, name) {
  const dir = join(root, 'presets', name)
  const values = readJson(join(dir, 'preset.json'), {})
  checkPreset(`presets/${name}/preset.json`, values)
  const config = join(dir, 'config')
  const files = !existsSync(config) ? [] : readdirSync(config, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => {
    const file = join(f.parentPath, f.name)
    const path = relative(dir, file).split(sep).join('/')
    if (!CONFIG.test(path)) throw new Error(`presets/${name}/${path}: diese Datei nimmt der Launcher nicht an`)
    return { path, text: readFileSync(file, 'utf8') }
  })
  return { ...values, files }
}

/** Legt Voreinstellungen übereinander, die spätere gewinnt. Ohne Angaben bleibt die Instanz ohne „preset“. */
function mergePresets(list) {
  const pick = (key) => list.findLast((p) => p[key] !== undefined)?.[key]
  const options = Object.fromEntries(list.flatMap((p) => Object.entries(p.options ?? {})).map(([k, v]) => [k, String(v)]))
  const files = [...new Map(list.flatMap((p) => p.files ?? []).map((f) => [f.path, f])).values()].sort((a, b) => (a.path < b.path ? -1 : 1))
  const [ramMb, jvmArgs] = [pick('ramMb'), pick('jvmArgs')]
  const preset = {
    ...(ramMb && { ramMb }), ...(jvmArgs && { jvmArgs }),
    ...(Object.keys(options).length && { options }), ...(files.length && { files })
  }
  return Object.keys(preset).length ? preset : null
}

/** Prüft die Dateien in modules/ und instances/, damit ein Tippfehler auffällt, bevor ihn ein Launcher sieht. */
export function readSource(root) {
  const defaults = readJson(join(root, 'defaults.json'))
  const modules = Object.fromEntries(names(join(root, 'modules')).map((name) => [name, readJson(join(root, 'modules', `${name}.json`))]))
  for (const [name, { mods }] of Object.entries(modules)) {
    if (!Array.isArray(mods)) throw new Error(`modules/${name}.json: „mods“ fehlt`)
    for (const mod of mods) {
      const valid = /^[\w-]+$/.test(mod.modrinth ?? '') || (mod.local && /^packs\/[\w.-]+\.zip$/.test(mod.local) && existsSync(join(root, mod.local))) || (mod.github?.startsWith(OWNER) && /^[\w.+-]+\.jar$/.test(mod.file ?? ''))
      const pack = !mod.type || (PACKS[mod.type] && (mod.modrinth || mod.local) && /^[\w +-]+\.zip$/.test(mod.as ?? ''))
      if (!valid || !pack || !Array.isArray(mod.skip ?? [])) throw new Error(`modules/${name}.json: ungültige Mod ${JSON.stringify(mod)}`)
    }
  }
  const instances = names(join(root, 'instances')).map((id) => {
    const instance = { id, ...defaults, ...readJson(join(root, 'instances', `${id}.json`)) }
    const fail = (text) => { throw new Error(`instances/${id}.json: ${text}`) }
    if (!/^[a-z0-9.-]+$/.test(id)) fail('Dateiname nur aus Kleinbuchstaben, Ziffern, Punkt und Bindestrich')
    if (!instance.minecraft) fail('„minecraft“ fehlt')
    if (!LOADERS.includes(instance.loader)) fail(`unbekannter Loader ${instance.loader}`)
    for (const m of instance.modules) if (!modules[m]) fail(`Baustein ${m} gibt es nicht`)
    for (const w of instance.without ?? []) if (!instance.modules.some((m) => modules[m].mods.some((mod) => mod.modrinth === w))) fail(`„without“: ${w} steckt in keinem Baustein`)
    for (const p of instance.presets ?? []) if (!existsSync(join(root, 'presets', p))) fail(`Voreinstellung ${p} gibt es nicht`)
    if (instance.preset) checkPreset(`instances/${id}.json`, instance.preset)
    if (!instance.subtitle?.de || !instance.subtitle?.en) fail('„subtitle“ braucht de und en')
    return instance
  })
  const presets = Object.fromEntries([...new Set([defaults, ...instances].flatMap((i) => i.presets ?? []))].map((name) => [name, readPreset(root, name)]))
  return { defaults, modules, instances, presets }
}

/** Sucht die Dateien einer Mod. Beschreibungen aus den Jars merkt sich cache, damit sie nur einmal geladen werden. */
function finder(net, position, cache, root) {
  const pending = new Map()
  const once = (key, load) => pending.get(key) ?? pending.set(key, load()).get(key)

  const metaOf = (hash, url) => once(hash, async () => (cache[hash] ??= describe(await net.file(url)) ?? { none: true }))

  async function fromGithub(mod) {
    const release = await once(mod.github, () => net.json(`https://api.github.com/repos/${mod.github}/releases/latest`))
    const asset = release.assets.find((a) => a.name === mod.file)
    const sha256 = asset?.digest?.replace(/^sha256:/, '')
    if (!sha256) throw new Error(`${mod.github}: ${mod.file} fehlt im neuesten Release`)
    return [{
      mod: mod.github, title: mod.github.split('/')[1], version: release.tag_name, path: `mods/${mod.file}`, url: asset.browser_download_url,
      hash: { sha256 }, size: asset.size, needs: [], incompatible: []
    }]
  }

  /** Eigene Pakete aus packs/, der Launcher lädt sie direkt aus diesem Repository. */
  function fromHere(mod) {
    const data = readFileSync(join(root, mod.local))
    return [{
      mod: `${OWNER}Navira_Instances/${mod.local}`, title: mod.as.slice(0, -4), version: '1', path: `${PACKS[mod.type].folder}/${mod.as}`,
      url: `https://github.com/${OWNER}Navira_Instances/raw/${process.env.GITHUB_REF_NAME ?? 'main'}/${mod.local}`,
      hash: { sha256: createHash('sha256').update(data).digest('hex') }, size: data.length, needs: [], incompatible: []
    }]
  }

  async function fromModrinth(mod, minecraft, loader) {
    const id = mod.modrinth
    const pack = PACKS[mod.type]
    if (pack) loader = pack.loader
    const project = await once(`project ${id}`, () => net.json(`${MODRINTH}/project/${id}`))
    const query = new URLSearchParams({ loaders: JSON.stringify([loader]), include_changelog: 'false' })
    const versions = await once(`versions ${project.id} ${loader}`, () => net.json(`${MODRINTH}/project/${project.id}/version?${query}`))
    const fits = versions.filter((v) => v.game_versions.includes(minecraft))
    // Fertige Versionen zuerst, Beta und Alpha nur, wenn es nichts anderes gibt.
    const order = ['release', 'beta', 'alpha'].flatMap((type) => fits.filter((v) => v.version_type === type)).slice(0, OPTIONS)
    const related = (v, type) => v.dependencies.filter((d) => d.dependency_type === type && d.project_id).map((d) => d.project_id)
    return order.map((v) => {
      const file = v.files.find((f) => f.primary) ?? v.files[0]
      return {
        mod: project.id, title: project.title, version: v.version_number, path: pack ? `${pack.folder}/${mod.as}` : `mods/${file.filename}`, url: file.url,
        hash: { sha1: file.hashes.sha1 }, size: file.size, needs: pack ? [] : related(v, 'required'), incompatible: pack ? [] : related(v, 'incompatible')
      }
    })
  }

  return async (mod, { minecraft, loader }) => {
    const at = position(minecraft)
    if ((mod.from && at < position(mod.from)) || (mod.to && at > position(mod.to)) || mod.skip?.includes(minecraft)) return []
    const files = await (mod.local ? fromHere(mod) : mod.github ? fromGithub(mod) : fromModrinth(mod, minecraft, loader))
    const described = await Promise.all(files.map(async (f) => ({ ...f, source: mod, meta: mod.type ? { contains: {}, depends: {}, breaks: {} } : await metaOf(Object.values(f.hash)[0], f.url) })))
    return described.filter((f) => !f.meta.none)
  }
}

/** Legt für jede neue Minecraft-Version eine Instanz an, sobald alle Pflicht-Mods dafür da sind. */
async function addVersions(root, source, releases, resolve, log) {
  const known = new Set(source.instances.map((i) => i.minecraft))
  for (const { id: minecraft } of releases) {
    if (known.has(minecraft)) continue
    const instance = { id: `navira-${minecraft}`, ...source.defaults, minecraft }
    try {
      await resolve(instance)
    } catch (e) {
      log(`Noch keine Instanz für ${minecraft}: ${e.message}`)
      continue
    }
    writeFileSync(join(root, 'instances', `${instance.id}.json`), print({ minecraft }))
    source.instances.push(instance)
    log(`Neu: ${instance.id}`)
  }
}

/** Schreibt die Liste, die der Launcher zuerst lädt. */
export function writeIndex(root) {
  const dist = join(root, 'dist', 'instances')
  const entries = names(dist).map((id) => {
    const text = readFileSync(join(dist, `${id}.json`), 'utf8')
    const { files, format, loaderVersion, preset, ...entry } = JSON.parse(text)
    return { ...entry, mods: files.map((f) => f.title), revision: revisionOf(text) }
  })
  entries.sort((a, b) => b.published.localeCompare(a.published) || a.id.localeCompare(b.id))
  writeFileSync(join(root, 'dist', 'index.json'), print({ format: 1, instances: entries }))
  return entries
}

/** Baut dist/ aus Bausteinen und Instanzen. Gibt zurück, was sich geändert hat und deshalb einen Starttest braucht. */
export async function build(root, { net = online, cache = {}, log = console.log } = {}) {
  const source = readSource(root)
  const manifest = await net.json(MANIFEST)
  const all = manifest.versions.filter((v) => v.type === 'release')
  const start = all.find((v) => v.id === OLDEST).releaseTime
  /** Älteste zuerst, damit Bilder und Vergleiche stabil bleiben, wenn eine Version dazukommt */
  const releases = all.filter((v) => v.releaseTime >= start).sort((a, b) => a.releaseTime.localeCompare(b.releaseTime))
  const order = new Map(releases.map((v, i) => [v.id, i]))
  const position = (version) => {
    if (!order.has(version)) throw new Error(`Minecraft ${version} gibt es nicht`)
    return order.get(version)
  }
  const find = finder(net, position, cache, root)
  const notes = []

  async function resolve(instance) {
    const { picks, skipped } = await choose(instance.modules.flatMap((m) => source.modules[m].mods).filter((mod) => !instance.without?.includes(mod.modrinth)), instance.minecraft, (mod) => find(mod, instance))
    const at = position(instance.minecraft)
    const preset = mergePresets([...(instance.presets ?? []).map((p) => source.presets[p]), instance.preset ?? {}])
    return {
      skipped,
      manifest: {
        format: 1,
        id: instance.id,
        name: instance.name ?? `Navira ${instance.minecraft}`,
        subtitle: instance.subtitle,
        minecraft: instance.minecraft,
        loader: instance.loader,
        loaderVersion: instance.loaderVersion ?? null,
        image: `preset:${instance.image ?? instance.images[at % instance.images.length]}`,
        published: instance.published ?? releases[at].releaseTime.slice(0, 10),
        files: picks.map(({ mod, title, version, path, url, hash, size, source = {} }) => ({ mod, title, version, path, url, ...hash, size, ...(source.disabled && { disabled: true }) })),
        ...(preset && { preset })
      }
    }
  }

  await addVersions(root, source, releases, resolve, log)

  const dist = join(root, 'dist', 'instances')
  mkdirSync(dist, { recursive: true })
  const rejected = readJson(join(root, 'dist', 'rejected.json'), {})
  const changed = []
  for (const instance of source.instances) {
    const file = join(dist, `${instance.id}.json`)
    try {
      const result = await resolve(instance)
      const text = print(result.manifest)
      notes.push({ name: result.manifest.name, minecraft: instance.minecraft, id: instance.id, files: result.manifest.files, skipped: result.skipped })
      // Dieser Stand ist im Starttest schon einmal durchgefallen.
      if (rejected[instance.id] === revisionOf(text)) continue
      if (existsSync(file) && readFileSync(file, 'utf8') === text) continue
      writeFileSync(file, text)
      changed.push(instance.id)
    } catch (e) {
      // Ein Aussetzer bei Modrinth darf keine Instanz verschwinden lassen.
      log(`::warning::${instance.id}: ${e.message}`)
    }
  }
  const wanted = new Set(source.instances.map((i) => i.id))
  for (const id of names(dist)) if (!wanted.has(id)) rmSync(join(dist, `${id}.json`))
  const index = writeIndex(root)
  log(`${index.length} Instanzen, geändert: ${changed.join(', ') || 'keine'}`)
  return { index, changed, notes }
}

/** Nimmt Instanzen zurück, die nicht starten. Es gilt wieder der letzte funktionierende Stand. */
export function reject(root, ids, previous) {
  const file = join(root, 'dist', 'rejected.json')
  const rejected = readJson(file, {})
  for (const id of ids) {
    const path = join(root, 'dist', 'instances', `${id}.json`)
    rejected[id] = revisionOf(readFileSync(path, 'utf8'))
    const before = previous(id)
    if (before) writeFileSync(path, before)
    else rmSync(path)
  }
  writeFileSync(file, print(rejected))
  return writeIndex(root)
}

/** Übersicht für Menschen: welche Mod in welcher Version steckt und warum eine fehlt. */
export function overview(notes) {
  const lines = ['# Mods je Instanz', '', 'Wird automatisch erzeugt.', '']
  for (const n of [...notes].reverse()) {
    lines.push(n.name === `Navira ${n.minecraft}` ? `## Minecraft ${n.minecraft}` : `## ${n.name} (Minecraft ${n.minecraft})`, '', n.files.map((f) => `${f.title} (${f.version})`).join(', '), '')
    if (n.skipped.length) lines.push('Nicht dabei:', '', ...n.skipped.map((s) => `- ${s.name}: ${s.reason}`), '')
  }
  return lines.join('\n')
}
