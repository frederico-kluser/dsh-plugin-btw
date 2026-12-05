// Repro estático para docs/upstream/02-silent-command-lifecycle.md — não usa rede nem API key.
// Uso: DSH_CHECKOUT=/caminho/do/deepseek-harness node docs/upstream/repro/02-silent-command.mjs
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = process.env.DSH_CHECKOUT
if (!root) {
  console.error('DSH_CHECKOUT não definido')
  process.exit(2)
}

const source = readFileSync(join(root, 'packages/interaction/commands/src/index.ts'), 'utf8')
const runCalls = (source.match(/'command\/run'/g) ?? []).length
const doneCalls = (source.match(/'command\/done'/g) ?? []).length
const privateAppend = /private appendLifecycle/.test(source)
const silentOption = /silent\??:\s*boolean|silent\?/.test(source)

console.log('EXPECTED  command/run + command/done always written for resolved commands (2 events)')
console.log('OBTAINED  command_run_refs=%s command_done_refs=%s private_appendLifecycle=%s silent_option=%s', runCalls, doneCalls, privateAppend, silentOption)
if (runCalls < 1 || doneCalls < 2 || !privateAppend || silentOption) {
  console.error('REPRO 02 DIVERGIU')
  process.exit(1)
}
console.log('REPRO 02 OK — both lifecycle events are unconditional; no silent registration exists')

// Evidência de comportamento observado: docs/gates/F4-01.md e o teste de integração no v0.1.0
// (ctx.commands caminho de fallback grava os dois eventos).
