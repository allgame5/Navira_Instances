import { spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/**
 * Startet eine Instanz mit dem echten Code des Navira Launchers und lädt darin eine Welt.
 * start.mjs <Instanz> <Ordner des Launchers>
 */
const [id, launcher] = process.argv.slice(2)
const root = dirname(dirname(fileURLToPath(import.meta.url)))
const code = (file) => import(pathToFileURL(resolve(launcher, 'src/main', file)).href)
const work = join(root, '.test')
const gameDir = join(work, 'instances', id)

const { initPaths } = await code('core/paths.ts')
const { downloadAll } = await code('core/http.ts')
const { install } = await code('services/installer.ts')
const { buildCommand } = await code('services/command.ts')
const { getVersionJson } = await code('services/manifest.ts')
const { parseManifest } = await code('services/navira/catalog.ts')
const { applyManifest } = await code('services/navira/files.ts')

const minutes = (n) => n * 60_000

/** Startet ein Programm und wartet auf eine Zeile in der Ausgabe. */
function run(command, args, cwd, { until, within }) {
  const child = spawn(command, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] })
  let output = ''
  const ended = new Promise((r) => child.once('close', r))
  const seen = new Promise((done, fail) => {
    const timer = setTimeout(() => fail(new Error(`Nach ${within / 60_000} Minuten nicht fertig`)), within)
    const read = (chunk) => {
      output += chunk
      if (until.test(output)) { clearTimeout(timer); done() }
    }
    child.stdout.setEncoding('utf8').on('data', read)
    child.stderr.setEncoding('utf8').on('data', read)
    void ended.then((exit) => { clearTimeout(timer); fail(new Error(`Beendet mit Code ${exit}`)) })
  })
  return { child, seen, ended, output: () => output }
}

/** Eine Welt derselben Version, erzeugt vom Server von Mojang. Erst in einer Welt werden viele Mods wirklich aktiv. */
async function makeWorld(minecraft, java, landscape) {
  const dir = join(work, 'server')
  const { server } = (await getVersionJson(minecraft)).downloads
  await downloadAll([{ url: server.url, sha1: server.sha1, size: server.size, path: join(dir, 'server.jar') }])
  let jar = 'server.jar'
  if (landscape) {
    // Neue Landschaften entstehen nur mit den Mods. Was nur der Client braucht, lässt der Server von selbst weg.
    const [{ loader }] = await (await fetch(`https://meta.fabricmc.net/v2/versions/loader/${minecraft}`)).json()
    const [installer] = await (await fetch('https://meta.fabricmc.net/v2/versions/installer')).json()
    const res = await fetch(`https://meta.fabricmc.net/v2/versions/loader/${minecraft}/${loader.version}/${installer.version}/server/jar`)
    writeFileSync(join(dir, (jar = 'fabric.jar')), Buffer.from(await res.arrayBuffer()))
    cpSync(join(gameDir, 'mods'), join(dir, 'mods'), { recursive: true })
  }
  writeFileSync(join(dir, 'eula.txt'), 'eula=true\n')
  writeFileSync(join(dir, 'server.properties'), 'online-mode=false\nlevel-name=test\nview-distance=4\nspawn-protection=0\ndifficulty=easy\n' + (landscape ? 'level-seed=navira\n' : ''))
  const game = run(java, [landscape ? '-Xmx5G' : '-Xmx1500M', '-jar', jar, 'nogui'], dir, { until: /Done \(/, within: minutes(5) })
  await game.seen.catch((e) => { console.log(game.output().split('\n').slice(-80).join('\n')); throw e })
  game.child.stdin.write('stop\n')
  await game.ended
  cpSync(join(dir, 'test'), join(gameDir, 'saves', 'test'), { recursive: true })
}

function explain(output) {
  const reports = join(gameDir, 'crash-reports')
  if (existsSync(reports)) for (const f of readdirSync(reports)) console.log(readFileSync(join(reports, f), 'utf8').split('\n').slice(0, 60).join('\n'))
  console.log(output.split('\n').filter((l) => /error|exception|incompatible|requires|caused by|mixin apply|failed/i.test(l)).slice(-60).join('\n'))
  console.log('--- Ende der Ausgabe ---')
  console.log(output.split('\n').slice(-40).join('\n'))
}

initPaths(work)
mkdirSync(gameDir, { recursive: true })
const manifest = parseManifest(readFileSync(join(root, 'dist', 'instances', `${id}.json`), 'utf8'))
await applyManifest(gameDir, manifest)
const installation = await install({ mcVersion: manifest.minecraft, loader: manifest.loader, loaderVersion: manifest.loaderVersion, javaPath: null, gameDir }, () => {})
await makeWorld(manifest.minecraft, installation.javaPath, manifest.files.some((f) => f.title === 'Terralith'))
// Testrechner haben keine Grafikkarte, damit läuft OpenGL zuverlässiger als Vulkan.
const preset = Object.entries(manifest.preset?.options ?? {}).filter(([k]) => /resourcePacks/i.test(k)).map(([k, v]) => `${k}:${v}\n`).join('')
writeFileSync(join(gameDir, 'options.txt'), preset + 'preferredGraphicsBackend:"opengl"\nonboardAccessibility:false\nnarrator:0\nrenderDistance:4\nsimulationDistance:5\nmaxFps:30\ntutorialStep:none\npauseOnLostFocus:false\n')

const { jvm, mainClass, game } = buildCommand(installation, { name: 'Navira', uuid: '0'.repeat(32), accessToken: '0', xuid: '0', clientId: '0' },
  { gameDir, ramMb: preset ? 7000 : 3072, jvmArgs: `-Drenderpearl.vulkan.allowcpudevice=true ${manifest.preset?.jvmArgs ?? ''}`, width: 1280, height: 720, fullscreen: false })
const client = run(installation.javaPath, [...jvm, mainClass, ...game, '--quickPlaySingleplayer', 'test'], gameDir, { until: /joined the game/, within: minutes(8) })
try {
  await client.seen
  // Weiterspielen lassen, bis Chunks geladen und gezeichnet sind.
  const crashed = await Promise.race([client.ended.then((exit) => exit), new Promise((r) => setTimeout(() => r(null), preset ? 90_000 : 40_000))])
  if (crashed !== null) throw new Error(`In der Welt abgestürzt (Code ${crashed})`)
  if (existsSync(join(gameDir, 'crash-reports'))) throw new Error('Es gibt einen Absturzbericht')
  // Minecraft lässt Ressourcenpakete, die ihm nicht passen, ohne Fehler einfach weg.
  for (const pack of JSON.parse(manifest.preset?.options?.resourcePacks ?? '[]')) {
    if (!client.output().split('\n').some((l) => l.includes('Reloading ResourceManager') && l.includes(pack))) throw new Error(`Ressourcenpaket ${pack} ist nicht aktiv`)
  }
  console.log(`${id} läuft mit ${manifest.files.length} Mods, Java: ${jvm.filter((a) => a.startsWith('-XX')).join(' ')}`)
} catch (e) {
  explain(client.output())
  console.log(`::error::${id}: ${e.message}`)
  process.exitCode = 1
} finally {
  client.child.kill('SIGKILL')
}
process.exit()
