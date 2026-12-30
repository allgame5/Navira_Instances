import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const OLDEST = '1.21'
const MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json'
const MODRINTH = 'https://api.modrinth.com/v2'
const LOADERS = ['fabric', 'quilt', 'forge', 'neoforge']
const OWNER = 'allgame5/'

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (e) {
    throw new Error(`${file}: ${e.message}`)
  }
}
const print = (value) => `${JSON.stringify(value, null, 2)}\n`
const names = (dir) => readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort()

async function online(url) {
  const headers = { 'User-Agent': 'allgame5/Navira_Instances' }
  if (url.startsWith('https://api.github.com/') && process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) }).catch((e) => ({ ok: false, status: e.message }))
    if (res.ok) return res.json()
    if (attempt === 4) throw new Error(`${url}: ${res.status}`)
    await new Promise((r) => setTimeout(r, 2000 * attempt))
  }
}

/** Prüft die Dateien in modules/ und instances/, damit ein Tippfehler auffällt, bevor ihn ein Launcher sieht. */
export function readSource(root) {
  const defaults = readJson(join(root, 'defaults.json'))
  const modules = Object.fromEntries(names(join(root, 'modules')).map((name) => [name, readJson(join(root, 'modules', `${name}.json`))]))
  for (const [name, { mods }] of Object.entries(modules)) {
    if (!Array.isArray(mods)) throw new Error(`modules/${name}.json: „mods“ fehlt`)
    for (const mod of mods) {
      const valid = /^[\w-]+$/.test(mod.modrinth ?? '') || (mod.github?.startsWith(OWNER) && /^[\w.+-]+\.jar$/.test(mod.file ?? ''))
      if (!valid) throw new Error(`modules/${name}.json: ungültige Mod ${JSON.stringify(mod)}`)
    }
  }
  const instances = names(join(root, 'instances')).map((id) => {
    const instance = { id, ...defaults, ...readJson(join(root, 'instances', `${id}.json`)) }
    const fail = (text) => { throw new Error(`instances/${id}.json: ${text}`) }
    if (!/^[a-z0-9.-]+$/.test(id)) fail('Dateiname nur aus Kleinbuchstaben, Ziffern, Punkt und Bindestrich')
    if (!instance.minecraft) fail('„minecraft“ fehlt')
    if (!LOADERS.includes(instance.loader)) fail(`unbekannter Loader ${instance.loader}`)
    for (const m of instance.modules) if (!modules[m]) fail(`Baustein ${m} gibt es nicht`)
    if (!instance.subtitle?.de || !instance.subtitle?.en) fail('„subtitle“ braucht de und en')
    return instance
  })
  return { defaults, modules, instances }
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

/** Baut aus Bausteinen und Instanzen den Ordner dist/, den der Launcher liest. */
export async function build(root, { get = online, log = console.log } = {}) {
  const source = readSource(root)
  const manifest = await get(MANIFEST)
  const all = manifest.versions.filter((v) => v.type === 'release')
  const start = all.find((v) => v.id === OLDEST).releaseTime
  /** Älteste zuerst, damit Bilder und Vergleiche stabil bleiben, wenn eine Version dazukommt */
  const releases = all.filter((v) => v.releaseTime >= start).sort((a, b) => a.releaseTime.localeCompare(b.releaseTime))
  const order = new Map(releases.map((v, i) => [v.id, i]))
  const position = (version) => {
    if (!order.has(version)) throw new Error(`Minecraft ${version} gibt es nicht`)
    return order.get(version)
  }

  const cache = new Map()
  const once = (url) => cache.get(url) ?? cache.set(url, get(url)).get(url)

  async function findMod(mod, { minecraft, loader }) {
    const at = position(minecraft)
    if ((mod.from && at < position(mod.from)) || (mod.to && at > position(mod.to))) return null
    if (mod.github) {
      const release = await once(`https://api.github.com/repos/${mod.github}/releases/latest`)
      const asset = release.assets.find((a) => a.name === mod.file)
      const sha256 = asset?.digest?.replace(/^sha256:/, '')
      if (!sha256) throw new Error(`${mod.github}: ${mod.file} fehlt im neuesten Release`)
      return { mod: mod.github, title: mod.github.split('/')[1], version: release.tag_name, path: `mods/${mod.file}`, url: asset.browser_download_url, sha256, size: asset.size }
    }
    const query = new URLSearchParams({ game_versions: JSON.stringify([minecraft]), loaders: JSON.stringify([loader]) })
    const [project, versions] = await Promise.all([once(`${MODRINTH}/project/${mod.modrinth}`), once(`${MODRINTH}/project/${mod.modrinth}/version?${query}`)])
    const version = versions.find((v) => v.version_type === 'release') ?? versions[0]
    if (!version) return null
    const file = version.files.find((f) => f.primary) ?? version.files[0]
    return { mod: project.id, title: project.title, version: version.version_number, path: `mods/${file.filename}`, url: file.url, sha1: file.hashes.sha1, size: file.size }
  }

  async function resolve(instance) {
    const files = []
    for (const mod of instance.modules.flatMap((m) => source.modules[m].mods)) {
      const file = await findMod(mod, instance)
      if (file) files.push(file)
      else if (mod.required) throw new Error(`${mod.modrinth ?? mod.github} gibt es dafür noch nicht`)
    }
    const at = position(instance.minecraft)
    return {
      format: 1,
      id: instance.id,
      name: instance.name ?? `Navira ${instance.minecraft}`,
      subtitle: instance.subtitle,
      minecraft: instance.minecraft,
      loader: instance.loader,
      loaderVersion: instance.loaderVersion ?? null,
      image: `preset:${instance.image ?? instance.images[at % instance.images.length]}`,
      published: instance.published ?? releases[at].releaseTime.slice(0, 10),
      files
    }
  }

  await addVersions(root, source, releases, resolve, log)

  const dist = join(root, 'dist', 'instances')
  mkdirSync(dist, { recursive: true })
  const index = []
  for (const instance of source.instances) {
    const file = join(dist, `${instance.id}.json`)
    let text
    try {
      text = print(await resolve(instance))
    } catch (e) {
      // Ein Aussetzer bei Modrinth darf keine Instanz verschwinden lassen.
      log(`::warning::${instance.id}: ${e.message}`)
      if (!existsSync(file)) continue
      text = readFileSync(file, 'utf8')
    }
    writeFileSync(file, text)
    const { files, format, loaderVersion, ...entry } = JSON.parse(text)
    index.push({ ...entry, mods: files.map((f) => f.title), revision: createHash('sha256').update(text).digest('hex') })
  }
  const kept = new Set(index.map((e) => e.id))
  for (const id of names(dist)) if (!kept.has(id)) rmSync(join(dist, `${id}.json`))
  index.sort((a, b) => position(b.minecraft) - position(a.minecraft) || a.id.localeCompare(b.id))
  writeFileSync(join(root, 'dist', 'index.json'), print({ format: 1, instances: index }))
  log(`${index.length} Instanzen`)
  return index
}
