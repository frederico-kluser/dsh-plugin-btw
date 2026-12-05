/**
 * test/e2e/client-audit.test.ts — auditoria da suíte de cliente (F2-08).
 *
 * (a) TODO módulo de `src/client/*.ts(x)` precisa aparecer na suíte de cliente
 *     `test/client/**` (por import ou por `transpileSrc().load(...)`), com uma
 *     allowlist explícita e justificada — senão a F2-04/F2-05 pode ganhar código
 *     sem teste e o E2E seria a única rede.
 * (b) HIGIENE da suíte de cliente: nada de `Math.random(`, `waitForTimeout(`,
 *     `listen(<porta literal>)` nem `new Promise(… setTimeout …)` — use
 *     `mock.timers`/`Deferred` (allowlist vazia; o padrão vale para todos).
 *
 * Roda no `pnpm run test:e2e:selftest` (NÃO no `pnpm test`): quem criar módulo
 * novo em `src/client` precisa rodar o selftest — item registrado para a F3 no
 * F2-GATE.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Raiz do repositório (`test/e2e/client-audit.test.ts` → três níveis). */
const REPO_ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
/** Diretórios auditados. */
const SRC_CLIENT = join(REPO_ROOT, 'src', 'client')
const TEST_CLIENT = join(REPO_ROOT, 'test', 'client')

/**
 * Allowlist EXPLÍCITA de `src/client` sem teste próprio (arquivo → motivo).
 * `index.ts` é o entrypoint da fábrica do bundle (coberto por
 * `test/unit/client-bundle.test.ts`, fora de `test/client`);
 * `remote.d.ts` é uma declaração AMBIENTE (`declare module`), não um módulo
 * importável pela suíte.
 */
const ALLOWLIST: Record<string, string> = {
  'index.ts': 'entrypoint da fábrica CJS — coberto por test/unit/client-bundle.test.ts (fora de test/client)',
  'remote.d.ts': 'declaração ambiente `declare module` (não é módulo importável pela suíte)',
}

/** Arquivos `.ts`/`.tsx` de um diretório (sem recursão), em ordem. */
function clientModules(): string[] {
  return readdirSync(SRC_CLIENT)
    .filter((name) => name.endsWith('.ts') || name.endsWith('.tsx'))
    .sort()
}

/** Arquivos `.ts`/`.tsx` de `test/client/**` (recursivo). */
function testFiles(): string[] {
  const files: string[] = []
  const visit = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) visit(full)
      else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) files.push(full)
    }
  }
  visit(TEST_CLIENT)
  return files.sort()
}

/** Conteúdo concatenado de `test/client/**`. */
function testSuiteText(): string {
  return testFiles().map((file) => readFileSync(file, 'utf8')).join('\n')
}

test('todo módulo de src/client aparece em pelo menos um teste de cliente', () => {
  const suite = testSuiteText()
  assert.ok(suite.includes('src/client/'), 'a suíte de cliente precisa referenciar src/client/<arquivo>')
  const missing: string[] = []
  for (const name of clientModules()) {
    if (name in ALLOWLIST) continue
    if (!suite.includes(`src/client/${name}`)) missing.push(name)
  }
  assert.deepEqual(missing, [], `módulos de src/client sem teste em test/client: ${missing.join(', ')}`)
})

test('a allowlist de src/client é explícita e justificada (sem entrada morta)', () => {
  const modules = clientModules()
  for (const [name, reason] of Object.entries(ALLOWLIST)) {
    assert.ok(modules.includes(name), `allowlist aponta para módulo inexistente: ${name}`)
    assert.ok(reason.trim().length >= 20, `allowlist sem justificativa: ${name}`)
  }
  // `index.ts` hoje é o único módulo sem teste próprio; um novo módulo exige
  // teste OU uma entrada nova aqui (decisão registrada no PR).
  assert.ok(Object.keys(ALLOWLIST).length <= 2, 'allowlist não pode crescer sem revisão')
})

test('higiene da suíte de cliente: sem timer/aleatoriedade/porta literal', () => {
  const forbidden = [
    { pattern: /Math\.random\s*\(/u, label: 'Math.random(' },
    { pattern: /waitForTimeout\s*\(/u, label: 'waitForTimeout(' },
    { pattern: /\.listen\s*\(\s*\d/u, label: 'listen(<porta literal>)' },
    { pattern: /new Promise\s*\([\s\S]{0,240}?setTimeout/u, label: 'new Promise(… setTimeout …)' },
  ]
  /** @type {string[]} */
  const violations = []
  for (const file of testFiles()) {
    const text = readFileSync(file, 'utf8')
    for (const { pattern, label } of forbidden) {
      if (pattern.test(text)) violations.push(`${file}: ${label}`)
    }
  }
  assert.deepEqual(violations, [], `violações de higiene: ${violations.join(' | ')}`)
})

test('test/client tem arquivos (a auditoria não é vacuosa)', () => {
  const files = testFiles()
  assert.ok(files.length >= 5, `poucos arquivos em test/client: ${files.length}`)
  assert.equal(statSync(TEST_CLIENT).isDirectory(), true)
})
