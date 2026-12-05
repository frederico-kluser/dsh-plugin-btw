// Repro estático para docs/upstream/00-update-10753.md — não usa rede nem API key.
// Uso: DSH_CHECKOUT=/caminho/do/deepseek-harness node docs/upstream/repro/00-10753.mjs
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = process.env.DSH_CHECKOUT
if (!root) {
  console.error('DSH_CHECKOUT não definido')
  process.exit(2)
}

const read = path => readFileSync(join(root, path), 'utf8')
const schedule = read('packages/schedule/tool-schedule/src/index.ts')
const fork = read('packages/core/session/src/fork.ts')
const injectMount = /ctx\.inject\(\['schedule'\],\s*registerScheduleTools\)/.test(schedule)
const rootOnly = /export const inject = \['tools',\s*'systemPrompt'\]/.test(schedule)
const forkSeed = /export function buildForkSeed/.test(fork)

console.log('EXPECTED  schedule tools mounted in a scope a fork cannot inherit')
console.log('OBTAINED  inject=tools,systemPrompt | mount_registration=%s | buildForkSeed=%s', injectMount, forkSeed)
if (!injectMount || !rootOnly || !forkSeed) {
  console.error('REPRO 00 DIVERGIU')
  process.exit(1)
}
console.log('REPRO 00 OK — a forked child cannot inherit the mount-scoped declaration; cache key changes')

// Passo manual (não automatizado): medir cache-hit de um fork com experimental-schedule ativo exige
// tráfego real de modelo; a nossa medição de /btw está em docs/validation/rc-report.md.
