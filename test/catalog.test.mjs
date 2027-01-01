import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { build, readSource, reject } from '../scripts/catalog.mjs'

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'instances-'))
  for (const dir of ['instances', 'modules']) mkdirSync(join(root, dir))
  const write = (file, value) => writeFileSync(join(root, file), JSON.stringify(value))
  write('defaults.json', { loader: 'fabric', modules: ['base', 'navira'], subtitle: { de: 'a', en: 'b' }, images: ['x', 'y'] })
  write('modules/base.json', { mods: [{ modrinth: 'fabric-api', required: true }] })
  write('modules/navira.json', { mods: [{ github: 'allgame5/M', file: 'M.jar', from: '1.21', to: '1.21.1' }] })
  const versions = ['1.21.2', '1.21.1', '1.21', '1.20'].map((id, i) => ({ id, type: 'release', releaseTime: `2024-0${9 - i}-01T00:00:00` }))
  const net = { api: { 1.21: '1', '1.21.1': '1', '1.21.2': '1' }, release: 'v1', down: false }
  const json = async (url) => {
    if (net.down && url.includes('modrinth')) throw new Error('aus')
    if (url.includes('mojang')) return { versions }
    if (url.includes('github')) return { tag_name: net.release, assets: [{ name: 'M.jar', digest: `sha256:${net.release}`, size: 5, browser_download_url: `https://github.com/allgame5/M/releases/download/${net.release}/M.jar` }] }
    if (!url.includes('/version?')) return { id: 'P7', title: 'Fabric API' }
    return Object.entries(net.api).map(([minecraft, v]) => ({
      game_versions: [minecraft], version_type: 'release', version_number: v, dependencies: [],
      files: [{ primary: true, filename: `api-${v}.jar`, url: 'https://cdn.modrinth.com/a.jar', hashes: { sha1: `h${v}` }, size: 3 }]
    }))
  }
  const cache = new Proxy({}, { get: (_, key) => ({ id: key, version: '1', contains: { [key]: '1' }, depends: {}, breaks: {} }) })
  const run = async () => (await build(root, { net: { json }, cache, log: () => {} })).index
  const dist = (id) => JSON.parse(readFileSync(join(root, 'dist', 'instances', `${id}.json`), 'utf8'))
  return { root, net, run, dist, write }
}

test('legt jede Version an und nimmt nur passende Mods', async () => {
  const { run, dist, root } = setup()
  const index = await run()
  assert.deepEqual(index.map((i) => i.id), ['navira-1.21.2', 'navira-1.21.1', 'navira-1.21'])
  assert.deepEqual(dist('navira-1.21.1').files.map((f) => f.path), ['mods/api-1.jar', 'mods/M.jar'])
  assert.deepEqual(dist('navira-1.21.2').files.map((f) => f.path), ['mods/api-1.jar'])
  assert.deepEqual(JSON.parse(readFileSync(join(root, 'instances/navira-1.21.json'), 'utf8')), { minecraft: '1.21' })
})

test('die Revision ändert sich nur, wenn sich etwas geändert hat', async () => {
  const { run, net } = setup()
  const revisions = async () => Object.fromEntries((await run()).map((i) => [i.id, i.revision]))
  const first = await revisions()
  assert.deepEqual(await revisions(), first)
  net.api['1.21.2'] = '2'
  const second = await revisions()
  assert.notEqual(second['navira-1.21.2'], first['navira-1.21.2'])
  assert.equal(second['navira-1.21'], first['navira-1.21'])
})

test('ein Ausfall behält den letzten Stand, eine neue Version wartet auf ihre Pflicht-Mods', async () => {
  const { run, net, root } = setup()
  delete net.api['1.21.2']
  const first = await run()
  assert.equal(existsSync(join(root, 'instances/navira-1.21.2.json')), false)
  net.down = true
  assert.deepEqual(await run(), first)
  rmSync(join(root, 'instances/navira-1.21.json'))
  net.down = false
  net.api = { '1.21.1': '1' }
  assert.deepEqual((await run()).map((i) => i.id), ['navira-1.21.1'])
  assert.equal(existsSync(join(root, 'dist/instances/navira-1.21.json')), false)
})

test('Tippfehler fallen auf', () => {
  const { root, write } = setup()
  write('instances/a.json', { minecraft: '1.21', modules: ['fehlt'] })
  assert.throws(() => readSource(root), /Baustein fehlt gibt es nicht/)
  write('instances/a.json', { minecraft: '1.21' })
  write('modules/x.json', { mods: [{ github: 'fremd/Mod', file: 'x.jar' }] })
  assert.throws(() => readSource(root), /ungültige Mod/)
})

test('ein durchgefallener Stand geht zurück und wird nicht noch einmal versucht', async () => {
  const { run, net, dist, root } = setup()
  await run()
  const file = join(root, 'dist/instances/navira-1.21.json')
  const good = readFileSync(file, 'utf8')
  net.api['1.21'] = '2'
  await run()
  assert.equal(dist('navira-1.21').files[0].path, 'mods/api-2.jar')
  reject(root, ['navira-1.21'], () => good)
  assert.equal(readFileSync(file, 'utf8'), good)
  await run()
  assert.equal(readFileSync(file, 'utf8'), good)
  net.api['1.21'] = '3'
  await run()
  assert.equal(dist('navira-1.21').files[0].path, 'mods/api-3.jar')
})

test('Pakete liegen im richtigen Ordner und behalten ihren Namen, „without“ lässt Mods weg', async () => {
  const { run, dist, root, write } = setup()
  mkdirSync(join(root, 'packs'))
  writeFileSync(join(root, 'packs/eigen.zip'), 'zip')
  write('modules/looks.json', { mods: [
    { modrinth: 'glanz', type: 'shader', as: 'Glanz.zip' }, { local: 'packs/eigen.zip', type: 'resourcepack', as: 'Mein Paket.zip' }, { modrinth: 'weg' }
  ] })
  write('instances/schoen.json', { minecraft: '1.21', modules: ['looks'], without: ['weg'] })
  await run()
  const files = dist('schoen').files
  assert.deepEqual(files.map((f) => f.path), ['shaderpacks/Glanz.zip', 'resourcepacks/Mein Paket.zip'])
  assert.match(files[1].url, /^https:\/\/github\.com\/allgame5\/Navira_Instances\/raw\/[\w./-]+\/packs\/eigen\.zip$/)
  assert.equal(files[1].size, 3)
  write('instances/schoen.json', { minecraft: '1.21', modules: ['looks'], without: ['tippfehler'] })
  assert.throws(() => readSource(root), /tippfehler/)
  write('instances/schoen.json', { minecraft: '1.21', modules: ['looks'] })
  write('modules/looks.json', { mods: [{ modrinth: 'glanz', type: 'shader' }] })
  assert.throws(() => readSource(root), /ungültige Mod/)
})

test('Voreinstellungen: spätere gewinnen, ausgeschaltete Mods sind markiert', async () => {
  const { root, run, dist, write } = setup()
  for (const dir of ['presets/standard/config/a', 'presets/pvp']) mkdirSync(join(root, dir), { recursive: true })
  write('defaults.json', { loader: 'fabric', modules: ['base', 'navira'], presets: ['standard'], subtitle: { de: 'a', en: 'b' }, images: ['x'] })
  write('modules/navira.json', { mods: [{ github: 'allgame5/M', file: 'M.jar', disabled: true }] })
  write('presets/standard/preset.json', { ramMb: 4096, options: { fov: '0.0', maxFps: 260 } })
  writeFileSync(join(root, 'presets/standard/config/a/b.toml'), 'x = 1')
  write('presets/pvp/preset.json', { options: { fov: '1.0' } })
  write('instances/pvp.json', { minecraft: '1.21', presets: ['standard', 'pvp'], preset: { ramMb: 6144 } })
  const index = await run()
  assert.deepEqual(dist('pvp').preset, { ramMb: 6144, options: { fov: '1.0', maxFps: '260' }, files: [{ path: 'config/a/b.toml', text: 'x = 1' }] })
  assert.equal(dist('navira-1.21.1').preset.ramMb, 4096)
  assert.deepEqual(dist('pvp').files.map((f) => f.disabled), [undefined, true])
  assert.equal('preset' in index[0], false)
})

test('Voreinstellungen: Fehler fallen vor dem Veröffentlichen auf', () => {
  const { root, write } = setup()
  mkdirSync(join(root, 'presets/a/config'), { recursive: true })
  const check = (preset) => { write('instances/a.json', { minecraft: '1.21', presets: ['a'] }); write('presets/a/preset.json', preset); return () => readSource(root) }
  assert.doesNotThrow(check({}))
  assert.throws(check({ ram: 4096 }), /unbekannte Angabe/)
  assert.throws(check({ jvmArgs: '-Xmx4G' }), /ramMb/)
  assert.throws(check({ ramMb: 4 }), /1024/)
  writeFileSync(join(root, 'presets/a/config/x.exe'), '')
  assert.throws(check({}), /nimmt der Launcher nicht an/)
  write('instances/a.json', { minecraft: '1.21', presets: ['fehlt'] })
  assert.throws(() => readSource(root), /fehlt gibt es nicht/)
})
