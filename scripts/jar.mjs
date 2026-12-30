import { inflateRawSync } from 'node:zlib'

/** Liest eine Datei aus einem ZIP-Archiv, ohne zusätzliche Pakete. */
export function unzip(buffer, name) {
  let end = buffer.length - 22
  while (end >= 0 && buffer.readUInt32LE(end) !== 0x06054b50) end--
  if (end < 0) throw new Error('kein ZIP-Archiv')
  let at = buffer.readUInt32LE(end + 16)
  for (let i = buffer.readUInt16LE(end + 10); i > 0; i--) {
    const nameLength = buffer.readUInt16LE(at + 28)
    if (buffer.toString('utf8', at + 46, at + 46 + nameLength) === name) {
      const local = buffer.readUInt32LE(at + 42)
      const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28)
      const data = buffer.subarray(start, start + buffer.readUInt32LE(at + 20))
      return buffer.readUInt16LE(at + 10) === 0 ? data : inflateRawSync(data)
    }
    at += 46 + nameLength + buffer.readUInt16LE(at + 30) + buffer.readUInt16LE(at + 32)
  }
  return null
}

/** Was eine Mod ist, mitbringt, braucht und nicht verträgt. contains: Kennung → Version, samt eingebetteter Mods. */
export function describe(buffer) {
  const raw = unzip(buffer, 'fabric.mod.json')
  if (!raw) return null
  // Manche Mods haben Zeilenumbrüche mitten im Text, das erlaubt JSON eigentlich nicht.
  const o = JSON.parse(raw.toString('utf8').replace(/^\uFEFF/, '').replace(/[\r\n\t]/g, ' '))
  const contains = { [o.id]: o.version }
  for (const id of o.provides ?? []) contains[id] ??= o.version
  for (const { file } of o.jars ?? []) {
    const inner = unzip(buffer, file)
    if (inner) for (const [id, version] of Object.entries(describe(inner)?.contains ?? {})) contains[id] ??= version
  }
  return { id: o.id, version: o.version, contains, depends: o.depends ?? {}, breaks: o.breaks ?? {} }
}
