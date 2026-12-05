/**
 * test/e2e/phases-contract.test.ts — contrato dos arquivos de fase (F2-08).
 *
 * Trava o que o carregador do `scripts/e2e/ui-e2e.mjs` pressupõe:
 *
 * - cada arquivo de `scripts/e2e/phases/*.mjs` exporta `default` FUNÇÃO e
 *   `meta.name` IGUAL ao nome do arquivo (o watchdog usa `meta.budgetMs`);
 * - `scripts/e2e/phases.txt` lista EXATAMENTE esses arquivos — sem órfão (linha
 *   sem arquivo) nem ausente (arquivo sem linha) — e as fases-base da F2-08
 *   aparecem na ordem do ROADMAP (a F2-09 acrescenta as avançadas no fim);
 * - `scripts/e2e/lib/**` não usa timer fixo (`setTimeout(`, `waitForTimeout`,
 *   `sleep …`): as esperas são por estado/arquivo com timeout (delay de
 *   `node:timers/promises` dentro de laço de condição é o permitido).
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Raiz do repositório (`test/e2e/phases-contract.test.ts` → três níveis). */
const REPO_ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
/** Diretório das fases. */
const PHASES_DIR = join(REPO_ROOT, 'scripts', 'e2e', 'phases')
/** Lista ordenada de fases da suíte. */
const PHASES_TXT = join(REPO_ROOT, 'scripts', 'e2e', 'phases.txt')
/** Fases-base da F2-08, na ordem do ROADMAP (F2-09 acrescenta as avançadas). */
const BASELINE_PHASES = ['basic', 'reopen', 'cancel', 'parent-running', 'hero', 'approval']
/**
 * Lista oficial COMPLETA (F2-08 + F2-09), na ordem do ROADMAP: as 6 fases
 * básicas seguidas das 9 avançadas (`cross-cancel`, `parent-edit`, `expanded`,
 * `tool-attempt`, `errors`, `light`, `reload`, `lan`, `two-sessions`). A suíte
 * `run-ui-suite.sh` roda exatamente esta ordem quando `PHASES` não vem do
 * ambiente.
 */
const OFFICIAL_PHASES = [
  ...BASELINE_PHASES,
  'cross-cancel',
  'parent-edit',
  'expanded',
  'tool-attempt',
  'errors',
  'light',
  'reload',
  'lan',
  'two-sessions',
]

/** Nomes dos arquivos de fase (`<nome>.mjs`) em ordem alfabética. */
function phaseFiles(): string[] {
  return readdirSync(PHASES_DIR)
    .filter((name) => name.endsWith('.mjs'))
    .map((name) => name.slice(0, -4))
    .sort()
}

/** Linhas efetivas de `phases.txt` (sem comentários nem vazias). */
function phaseList(): string[] {
  return readFileSync(PHASES_TXT, 'utf8')
    .split('\n')
    .map((line) => line.replace(/#.*$/u, '').trim())
    .filter((line) => line !== '')
}

/** Arquivos `.mjs` sob um diretório (recursivo). */
function walkMjs(dir: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) files.push(...walkMjs(full))
    else if (entry.name.endsWith('.mjs')) files.push(full)
  }
  return files.sort()
}

test('cada arquivo de fase exporta default função e meta.name = nome do arquivo', async () => {
  const files = phaseFiles()
  assert.ok(files.length >= BASELINE_PHASES.length, `fases insuficientes: ${files.join(', ')}`)
  for (const name of files) {
    const module = await import(new URL(`../../scripts/e2e/phases/${name}.mjs`, import.meta.url).href)
    assert.equal(typeof module.default, 'function', `${name}.mjs: default precisa ser função run(h)`)
    assert.ok(module.meta !== null && typeof module.meta === 'object', `${name}.mjs: exporte meta`)
    assert.equal(module.meta.name, name, `${name}.mjs: meta.name deve ser '${name}'`)
    if (module.meta.budgetMs !== undefined) {
      assert.equal(typeof module.meta.budgetMs, 'number', `${name}.mjs: meta.budgetMs numérico`)
      // F2-09: a fase `errors` pede 150 s (retries do `BtwCore` + ERR503_ALWAYS).
      assert.ok(module.meta.budgetMs >= 1000 && module.meta.budgetMs <= 150000, `${name}.mjs: budgetMs dentro do orçamento (1–150 s)`)
    }
  }
})

test('phases.txt lista exatamente os arquivos de phase/ (sem órfãos nem ausentes)', () => {
  const files = phaseFiles()
  const listed = phaseList()
  assert.deepEqual([...listed].sort(), files, 'phases.txt ⇔ scripts/e2e/phases/*.mjs')
  assert.equal(new Set(listed).size, listed.length, 'phases.txt sem fase duplicada')
  for (const phase of BASELINE_PHASES) assert.ok(listed.includes(phase), `fase-base ausente em phases.txt: ${phase}`)
  const indexes = BASELINE_PHASES.map((phase) => listed.indexOf(phase))
  assert.deepEqual(indexes, [...indexes].sort((left, right) => left - right), 'fases-base na ordem do ROADMAP')
})

test('phases.txt = lista oficial das 15 fases na ordem do ROADMAP (F2-08 + F2-09)', () => {
  const listed = phaseList()
  assert.equal(listed.length, OFFICIAL_PHASES.length, `phases.txt com ${listed.length} fases (esperado ${OFFICIAL_PHASES.length})`)
  assert.deepEqual(listed, OFFICIAL_PHASES, 'phases.txt fora da ordem oficial do ROADMAP')
  assert.equal(phaseFiles().length, OFFICIAL_PHASES.length, 'scripts/e2e/phases/ com número de fases diferente da lista oficial')
})

test('scripts/e2e/lib/** não usa timer fixo (esperas só por estado/arquivo)', () => {
  const forbidden = [
    { pattern: /setTimeout\s*\(/u, label: 'setTimeout(' },
    { pattern: /waitForTimeout\s*\(/u, label: 'waitForTimeout(' },
    { pattern: /\bsleep\s+/u, label: 'sleep ' },
  ]
  const files = walkMjs(join(REPO_ROOT, 'scripts', 'e2e', 'lib'))
  assert.ok(files.length >= 4, `libs do E2E: ${files.join(', ')}`)
  for (const file of files) {
    const text = readFileSync(file, 'utf8')
    for (const { pattern, label } of forbidden) {
      const match = pattern.exec(text)
      assert.equal(match, null, `${file}: padrão proibido '${label}' — use espera por estado/arquivo com timeout`)
    }
  }
})

test('scripts/e2e/lib/** existe com as quatro bibliotecas da F2-08', () => {
  for (const name of ['btw-log.mjs', 'btw-mock.mjs', 'btw-page.mjs', 'btw-sel.mjs']) {
    const file = join(REPO_ROOT, 'scripts', 'e2e', 'lib', name)
    assert.equal(statSync(file).isFile(), true, `lib ausente: ${name}`)
  }
})

test('gancho da F5-02: o carregador aceita PHASES_DIR e a suíte tem 12 fases', () => {
  const loader = readFileSync(join(REPO_ROOT, 'scripts', 'e2e', 'ui-e2e.mjs'), 'utf8')
  assert.match(loader, /PHASES_DIR/u, 'ui-e2e.mjs precisa honrar PHASES_DIR (fases da F5-02)')
  assert.match(loader, /phasesDirUrl\(/u, 'ui-e2e.mjs precisa resolver PHASES_DIR em phasesDirUrl()')
  const suitePhases = readdirSync(join(REPO_ROOT, 'scripts', 'e2e', 'suite', 'phases'))
    .filter((name) => name.endsWith('.mjs'))
  assert.equal(suitePhases.length, 12, `scripts/e2e/suite/phases/ com ${suitePhases.length} fases (esperado 12)`)
  const runGroup = readFileSync(join(REPO_ROOT, 'scripts', 'e2e', 'suite', 'run-group.sh'), 'utf8')
  assert.match(runGroup, /PHASES_DIR=scripts\/e2e\/suite\/phases/u, 'run-group.sh precisa passar PHASES_DIR ao carregador')
})
