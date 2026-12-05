// Repro estático para docs/upstream/03-external-plugin-surfaces.md — sem rede/API key.
// Uso: DSH_CHECKOUT=/caminho/do/deepseek-harness node docs/upstream/repro/03-surfaces.mjs
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = process.env.DSH_CHECKOUT
if (!root) {
  console.error('DSH_CHECKOUT não definido')
  process.exit(2)
}

const has = path => existsSync(join(root, path))
const checks = [
  ['inputTriggers contract', 'packages/client/ui-input-trigger/src/client/contract.ts', 'InputTriggerServiceContract'],
  ['sidebarRight face', 'packages/client/ui-sidebar-right/src/client/service.ts', 'Cross-plugin right-Sidebar face'],
  ['client bundle handoff', 'packages/client/web/src/boot.ts', '__ModuleLoader__'],
  ['typert workspace root', 'packages/typert/generator/src/workspace.ts', 'findWorkspaceRoot'],
]
let ok = true
for (const [label, path, needle] of checks) {
  const present = has(path) && readFileSync(join(root, path), 'utf8').includes(needle)
  if (!present) ok = false
  console.log(`${label.padEnd(28)} present=${present}`)
}
const catalog = has('docs/plugin-services.md') || has('docs/catalog')
console.log('EXPECTED  all 3 surfaces exist in the checkout and are not in a public catalog')
console.log('OBTAINED  surfaces_present=%s public_catalog=%s', ok, catalog)
if (!ok || catalog) {
  console.error('REPRO 03 DIVERGIU')
  process.exit(1)
}
console.log('REPRO 03 OK — the surfaces are load-bearing for external plugins but not catalogued')

// Passo manual (não automatizado): empacotar um bundle externo usando só a documentação pública.
