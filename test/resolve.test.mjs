import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deflateRawSync } from 'node:zlib'
import { describe } from '../scripts/jar.mjs'
import { choose } from '../scripts/resolve.mjs'
import { compare, satisfies } from '../scripts/versions.mjs'

test('Bedingungen wie bei Fabric', () => {
  const cases = [
    ['1.21.4', '>=1.21.4', true], ['1.21.4', '>=1.21 <1.21.4', false], ['1.21.4', '~1.21.2', true], ['1.22', '~1.21', false],
    ['0.6.13+mc1.21.4', '0.6.x', true], ['0.7.0-beta.2', '>=0.7.0', false], ['0.7.0-beta.2', '>=0.7.0-', true], ['0.7.0-beta.10', '>0.7.0-beta.9', true],
    ['1.21.1', ['1.21', '1.21.1'], true], ['2.0', '^1.5', false], ['1.9', '^1.5', true], ['1.21', '1.21.0', true], ['5', '*', true], ['26.4.1', '>=26.4', true]
  ]
  for (const [version, range, expected] of cases) assert.equal(satisfies(version, range), expected, `${version} ${range}`)
  assert.equal(compare('1.0-alpha', '1.0'), -1)
})

/** Kleinstes ZIP mit einer Datei je Eintrag */
function zip(files) {
  const parts = []
  const central = []
  let at = 0
  for (const [name, content] of Object.entries(files)) {
    const data = deflateRawSync(content)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(name.length, 26)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0)
    entry.writeUInt16LE(8, 10)
    entry.writeUInt32LE(data.length, 20)
    entry.writeUInt16LE(name.length, 28)
    entry.writeUInt32LE(at, 42)
    parts.push(local, Buffer.from(name), data)
    central.push(entry, Buffer.from(name))
    at += 30 + name.length + data.length
  }
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(Object.keys(files).length, 10)
  end.writeUInt32LE(at, 16)
  return Buffer.concat([...parts, ...central, end])
}

test('Beschreibung einer Jar samt eingebetteter Mods', () => {
  const inner = zip({ 'fabric.mod.json': '{"id":"lib","version":"2"}' })
  const jar = zip({ 'fabric.mod.json': '{"id":"a","version":"1","description":"zwei\nZeilen","provides":["alt"],"jars":[{"file":"lib.jar"}],"depends":{"b":">=1"}}', 'lib.jar': inner })
  assert.deepEqual(describe(jar), { id: 'a', version: '1', contains: { a: '1', alt: '1', lib: '2' }, depends: { b: '>=1' }, breaks: {} })
  assert.equal(describe(zip({ x: '1' })), null)
})

const mods = (list) => async (mod) => (list[mod.modrinth] ?? []).map((f) => ({
  mod: mod.modrinth, title: mod.modrinth, needs: [], incompatible: [], source: mod, ...f,
  meta: { contains: { [mod.modrinth]: f.version }, depends: f.depends ?? {}, breaks: f.breaks ?? {} }
}))
const pick = async (wanted, list) => {
  const { picks, skipped } = await choose(wanted.map((modrinth) => ({ modrinth })), '1.21.4', mods(list))
  return [picks.map((p) => `${p.mod} ${p.version}`), skipped.map((s) => s.name)]
}

test('nimmt eine ältere Version, wenn nur die zu einer anderen Mod passt', async () => {
  const sodium = [{ version: '0.7.0' }, { version: '0.6.5' }]
  assert.deepEqual(await pick(['sodium', 'iris'], { sodium, iris: [{ version: '1', depends: { sodium: '0.6.x' } }] }), [['sodium 0.6.5', 'iris 1'], []])
  assert.deepEqual(await pick(['sodium', 'extra'], { sodium, extra: [{ version: '2', breaks: { sodium: '>=0.6' } }, { version: '1' }] }), [['sodium 0.7.0', 'extra 1'], []])
})

test('holt Abhängigkeiten dazu und lässt Unpassendes weg', async () => {
  const list = { more: [{ version: '1', needs: ['cloth'], depends: { cloth: '*' } }], cloth: [{ version: '5' }], bad: [{ version: '1', depends: { fehlt: '*' } }], foe: [{ version: '1', incompatible: ['more'] }] }
  assert.deepEqual(await pick(['more', 'bad', 'foe', 'gibtsnicht'], list), [['more 1', 'cloth 5'], ['bad', 'foe', 'gibtsnicht']])
  await assert.rejects(choose([{ modrinth: 'bad', required: true }], '1.21.4', mods(list)), /braucht fehlt/)
})
