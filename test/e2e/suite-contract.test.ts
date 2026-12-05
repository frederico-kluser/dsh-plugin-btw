/**
 * test/e2e/suite-contract.test.ts — contrato da suíte de browser da F5-02.
 *
 * Trava o que o runner (`scripts/e2e/run-suite.sh`) e o carregador do
 * `ui-e2e.mjs` pressupõem:
 *
 * - cada `scripts/e2e/suite/phases/<fase>.mjs` exporta `default` FUNÇÃO e
 *   `meta.name` IGUAL ao nome do arquivo, com `meta.covers` ⊆ o conjunto de
 *   requisitos do aceite e `meta.budgetMs` no orçamento (1 s–6 min);
 * - `groups.txt` lista cada fase EXATAMENTE uma vez, cobre as 12 fases da suíte e
 *   só o grupo de reinício usa `--boot-per-phase`;
 * - toda fase tem ≥ 6 `h.check(...)` e TODOS começam por `<fase>/`, com um check
 *   `<fase>/r2` (o gate de zero escrita na sessão-pai);
 * - `scripts/e2e/suite/**` (e `scripts/e2e/lib/suite-*.mjs`) não usa timer fixo
 *   nem seletor por classe/`nth-child` (esperas por estado/arquivo com timeout);
 * - `package.json` expõe `test:e2e:suite` = `check:lib` + `run-suite.sh`, e o
 *   runner tem `--runs/--jobs/--phases/--keep/--write-doc` + agregador/render.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Raiz do repositório (`test/e2e/suite-contract.test.ts` → três níveis). */
const REPO_ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
/** Diretório da suíte. */
const SUITE_DIR = join(REPO_ROOT, 'scripts', 'e2e', 'suite')
/** Diretório das fases da suíte. */
const PHASES_DIR = join(SUITE_DIR, 'phases')
/** Grupos da suíte. */
const GROUPS_TXT = join(SUITE_DIR, 'groups.txt')
/** Requisitos que `meta.covers` pode declarar. */
const ALLOWED_COVERS = ['R1', 'R2', 'R3', 'R4', 'R6', 'R7', 'R8', 'N5', 'N6', 'N8']
/** As 12 fases da F5-02 (todas precisam existir e estar em groups.txt). */
const EXPECTED_PHASES = [
  'followup',
  'keys',
  'insert',
  'narrow',
  'esc-parent',
  'busy',
  'promote',
  'retry-ux',
  'reload-reopen',
  'restart-a',
  'restart-b',
  'xss-corpus',
]
/** Padrões proibidos nos scripts da suíte (timers fixos e seletores frágeis). */
const FORBIDDEN = [
  { pattern: /setTimeout\s*\(/u, label: 'setTimeout(' },
  { pattern: /waitForTimeout\s*\(/u, label: 'waitForTimeout(' },
  { pattern: /\bsleep\s+/u, label: 'sleep ' },
  { pattern: /\[class/u, label: '[class' },
  { pattern: /nth-child/u, label: 'nth-child' },
]

/** Nomes dos arquivos de fase (`<nome>.mjs`), em ordem alfabética. */
function phaseFiles(): string[] {
  return readdirSync(PHASES_DIR)
    .filter((name) => name.endsWith('.mjs'))
    .map((name) => name.slice(0, -4))
    .sort()
}

/**
 * Lê `groups.txt` (linhas `#` comentam; `--boot-per-phase` é opcional).
 * @returns {{ name: string, bootPerPhase: boolean, phases: string[] }[]} os grupos.
 */
function readGroups(): { name: string, bootPerPhase: boolean, phases: string[] }[] {
  return readFileSync(GROUPS_TXT, 'utf8')
    .split('\n')
    .map((line) => line.replace(/#.*$/u, '').trim())
    .filter((line) => line !== '')
    .map((line) => {
      const tokens = line.split(/\s+/u)
      const bootPerPhase = tokens[1] === '--boot-per-phase'
      return {
        name: tokens[0] as string,
        bootPerPhase,
        phases: tokens.slice(bootPerPhase ? 2 : 1),
      }
    })
}

/** Arquivos regulares sob um diretório (recursivo), sem `node_modules`. */
function walkFiles(dir: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) files.push(...walkFiles(full))
    else if (entry.isFile()) files.push(full)
  }
  return files.sort()
}

/** Texto de um arquivo. */
function readText(file: string): string {
  return readFileSync(file, 'utf8')
}

test('cada fase da suíte exporta default run(h) e meta.name = nome do arquivo', async () => {
  const files = phaseFiles()
  assert.equal(files.length, EXPECTED_PHASES.length, `esperava ${EXPECTED_PHASES.length} fases: ${files.join(', ')}`)
  for (const name of files) {
    const module = await import(new URL(`../../scripts/e2e/suite/phases/${name}.mjs`, import.meta.url).href)
    assert.equal(typeof module.default, 'function', `${name}.mjs: default precisa ser função run(h)`)
    assert.ok(module.meta !== null && typeof module.meta === 'object', `${name}.mjs: exporte meta`)
    assert.equal(module.meta.name, name, `${name}.mjs: meta.name deve ser '${name}'`)
    assert.ok(Array.isArray(module.meta.covers), `${name}.mjs: meta.covers precisa ser array`)
    for (const requirement of module.meta.covers) {
      assert.ok(ALLOWED_COVERS.includes(requirement), `${name}.mjs: cover desconhecido: ${requirement}`)
    }
    assert.equal(typeof module.meta.budgetMs, 'number', `${name}.mjs: meta.budgetMs numérico`)
    assert.ok(module.meta.budgetMs >= 1000 && module.meta.budgetMs <= 360000, `${name}.mjs: budgetMs no orçamento (1 s–6 min)`)
  }
})

test('groups.txt lista cada fase exatamente uma vez e cobre as 12 fases', () => {
  const groups = readGroups()
  const listed = groups.flatMap((group) => group.phases)
  assert.deepEqual([...listed].sort(), [...EXPECTED_PHASES].sort(), 'groups.txt ⇔ fases oficiais da F5-02')
  assert.equal(new Set(listed).size, listed.length, 'groups.txt sem fase duplicada')
  assert.deepEqual([...phaseFiles()].sort(), [...EXPECTED_PHASES].sort(), 'scripts/e2e/suite/phases/ tem exatamente as fases oficiais')
})

test('só o grupo de reinício usa --boot-per-phase (g5: restart-a e restart-b)', () => {
  const groups = readGroups()
  const bootGroups = groups.filter((group) => group.bootPerPhase)
  assert.equal(bootGroups.length, 1, 'exatamente um grupo com --boot-per-phase')
  assert.deepEqual(bootGroups[0]?.phases, ['restart-a', 'restart-b'], '--boot-per-phase só nas fases de reinício')
  for (const group of groups) assert.match(group.name, /^g\d+$/u, `nome de grupo inválido: ${group.name}`)
})

test('toda fase tem >= 6 checks nomeados <fase>/ e um check <fase>/r2', () => {
  for (const name of phaseFiles()) {
    const text = readText(join(PHASES_DIR, `${name}.mjs`))
    const names = [...text.matchAll(/h\.check\(\s*[`'"]([^`'"\n]+)/gu)].map((match) => match[1] as string)
    assert.ok(names.length >= 6, `${name}.mjs: ${names.length} checks (mínimo 6)`)
    for (const checkName of names) {
      assert.ok(checkName.startsWith(`${name}/`), `${name}.mjs: check fora do prefixo da fase: '${checkName}'`)
    }
    assert.ok(
      names.some((checkName) => checkName.startsWith(`${name}/r2`)),
      `${name}.mjs: falta o check '${name}/r2' (zero escrita na sessão-pai)`,
    )
  }
})

test('scripts/e2e/suite/** e libs suite-* sem timer fixo nem seletor por classe', () => {
  const files = [
    ...walkFiles(SUITE_DIR),
    ...walkFiles(join(REPO_ROOT, 'scripts', 'e2e', 'lib')).filter((file) => file.includes('suite-')),
  ]
  assert.ok(files.length >= 10, `arquivos da suíte: ${files.join(', ')}`)
  for (const file of files) {
    if (/\.(?:png|json)$/u.test(file)) continue
    const text = readText(file)
    for (const { pattern, label } of FORBIDDEN) {
      const match = pattern.exec(text)
      assert.equal(match, null, `${file}: padrão proibido '${label}' — use espera por estado/arquivo com timeout e seletores data-*`)
    }
  }
})

test('package.json expõe test:e2e:suite = check:lib + run-suite.sh', () => {
  const manifest = JSON.parse(readText(join(REPO_ROOT, 'package.json'))) as { scripts?: Record<string, string> }
  const script = manifest.scripts?.['test:e2e:suite']
  assert.equal(typeof script, 'string', 'package.json sem o script test:e2e:suite')
  assert.match(script as string, /check:lib/u, 'test:e2e:suite precisa rodar check:lib antes (lib/ reprodutível)')
  assert.match(script as string, /scripts\/e2e\/run-suite\.sh/u, 'test:e2e:suite precisa chamar scripts/e2e/run-suite.sh')
})

test('runner, agregador e render estão presentes e plugados', () => {
  const runner = readText(join(REPO_ROOT, 'scripts', 'e2e', 'run-suite.sh'))
  for (const flag of ['--runs', '--jobs', '--phases', '--keep', '--write-doc']) {
    assert.ok(runner.includes(flag), `run-suite.sh não aceita ${flag}`)
  }
  assert.match(runner, /aggregate\.mjs --final/u, 'run-suite.sh precisa chamar o agregador final')
  assert.match(runner, /render-report\.mjs/u, 'run-suite.sh --write-doc precisa chamar o render-report')
  assert.match(runner, /CLEANUP ok pids=/u, 'run-suite.sh precisa imprimir a linha CLEANUP')
  const aggregate = readText(join(SUITE_DIR, 'aggregate.mjs'))
  assert.match(aggregate, /SUITE_RESULT runs=/u, 'aggregate.mjs precisa imprimir SUITE_RESULT')
  assert.match(aggregate, /byRequirement/u, 'aggregate.mjs precisa agregar por requisito')
  assert.equal(statSync(join(SUITE_DIR, 'render-report.mjs')).isFile(), true, 'render-report.mjs ausente')
  assert.equal(statSync(join(SUITE_DIR, 'build-corpus.mjs')).isFile(), true, 'build-corpus.mjs ausente')
  assert.equal(statSync(join(SUITE_DIR, 'scan-secrets.mjs')).isFile(), true, 'scan-secrets.mjs ausente')
})
