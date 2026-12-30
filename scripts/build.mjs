import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, readSource } from './catalog.mjs'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
if (process.argv.includes('--check')) console.log(`${readSource(root).instances.length} Instanzen geprüft`)
else await build(root)
