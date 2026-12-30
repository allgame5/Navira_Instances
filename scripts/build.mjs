import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, overview, print, readJson, readSource, reject } from './catalog.mjs'

/**
 * build.mjs           baut dist/ und meldet der Action, welche Instanzen getestet werden müssen
 * build.mjs --check   prüft nur die Schreibweise der Dateien
 * build.mjs --reject  nimmt die genannten Instanzen auf den letzten Stand in Git zurück
 */
const root = dirname(dirname(fileURLToPath(import.meta.url)))
const [mode, ...ids] = process.argv.slice(2)

if (mode === '--check') console.log(`${readSource(root).instances.length} Instanzen geprüft`)
else if (mode === '--reject') {
  const previous = (id) => {
    try {
      return execFileSync('git', ['show', `HEAD:dist/instances/${id}.json`], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    } catch {
      return null
    }
  }
  reject(root, ids, previous)
  console.log(`Zurückgenommen: ${ids.join(', ')}`)
} else {
  const store = join(root, '.cache', 'jars.json')
  const cache = existsSync(store) ? readJson(store) : {}
  const { changed, notes } = await build(root, { cache })
  mkdirSync(dirname(store), { recursive: true })
  writeFileSync(store, print(cache))
  writeFileSync(join(root, 'dist', 'MODS.md'), overview(notes))
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `changed=${JSON.stringify(changed)}\n`)
}
