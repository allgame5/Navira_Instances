/** Versionen und Bedingungen, wie sie in einer fabric.mod.json stehen. */

const parse = (text) => {
  const [core, ...rest] = String(text).split('+')[0].split('-')
  const parts = core.split('.')
  if (!parts.every((p) => /^(\d+|x|X|\*)$/.test(p))) return null
  return { parts, pre: rest.length ? rest.join('-') : null }
}

/** null, wenn sich zwei Angaben nicht vergleichen lassen */
export function compare(a, b) {
  const [x, y] = [parse(a), parse(b)]
  if (!x || !y) return a === b ? 0 : null
  for (let i = 0; i < Math.max(x.parts.length, y.parts.length); i++) {
    const diff = Number(x.parts[i] ?? 0) - Number(y.parts[i] ?? 0)
    if (diff) return Math.sign(diff)
  }
  if (x.pre === y.pre) return 0
  // „1.21-beta“ kommt vor „1.21“.
  if (x.pre === null || y.pre === null) return x.pre === null ? 1 : -1
  const [p, q] = [x.pre.split('.'), y.pre.split('.')]
  for (let i = 0; i < Math.max(p.length, q.length); i++) {
    if (p[i] === q[i]) continue
    if (p[i] === undefined || q[i] === undefined) return p[i] === undefined ? -1 : 1
    const numbers = /^\d+$/.test(p[i]) && /^\d+$/.test(q[i])
    return numbers ? Math.sign(p[i] - q[i]) : p[i] < q[i] ? -1 : 1
  }
  return 0
}

function term(version, text) {
  const [, op, wanted] = /^(>=|<=|>|<|=|~|\^)?(.*)$/.exec(text)
  if (wanted === '*' || wanted === '') return true
  const want = parse(wanted)
  const have = parse(version)
  if (!want || !have) return !op || op === '=' ? version === wanted : true
  const wild = want.parts.findIndex((p) => /[xX*]/.test(p))
  const same = (count) => want.parts.slice(0, count).every((p, i) => Number(p) === Number(have.parts[i] ?? 0))
  if (wild >= 0) return same(wild)
  const c = compare(version, wanted)
  switch (op) {
    case '>=': return c >= 0
    case '<=': return c <= 0
    case '>': return c > 0
    case '<': return c < 0
    case '~': return c >= 0 && same(Math.min(2, want.parts.length))
    case '^': return c >= 0 && same(1)
    default: return c === 0
  }
}

/** Leerzeichen heißt „und“, eine Liste heißt „oder“. */
export const satisfies = (version, range) =>
  [range].flat().some((r) => String(r).trim().split(/\s+/).every((part) => term(version, part)))
