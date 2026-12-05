// Repro estático para docs/upstream/01-balanced-prefix-api.md — não usa rede nem API key.
// Uso: DSH_CHECKOUT=/caminho/do/deepseek-harness node docs/upstream/repro/01-balanced-prefix.mjs
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = process.env.DSH_CHECKOUT
if (!root) {
  console.error('DSH_CHECKOUT não definido')
  process.exit(2)
}

const source = readFileSync(join(root, 'packages/llm/llm-deepseek/src/serialize.ts'), 'utf8')
const lines = source.split('\n')
const guardLine = lines.findIndex(line => line.includes('tool calls need immediate results')) + 1
const guard = guardLine > 0
const publicHelper = /export function balancedPrefix|export .*balancedPrefix/.test(source)

console.log('EXPECTED  INVALID_REQUEST guard at the serializer, public balancedPrefix in dsh-session')
console.log('OBTAINED  guard_line=%s public_balanced_prefix=%s', guardLine || 'missing', publicHelper)
if (!guard || publicHelper) {
  console.error('REPRO 01 DIVERGIU')
  process.exit(1)
}
console.log('REPRO 01 OK — the denial is serializer-private; plugins must reimplement the cut')

// Verificação do nosso corte (v0.1.0): o teste de propriedade sobre 1.000 históricos
// (test/dsh/invariants-property-1000.test.ts) roda sem API key; cite-o na proposta.
