#!/usr/bin/env node
/**
 * scripts/e2e/suite/render-report.mjs — gera `docs/validation/f5-e2e.md` a partir
 * do `suite-report.json` produzido por `run-suite.sh` + `aggregate.mjs`.
 *
 *   node scripts/e2e/suite/render-report.mjs --runs-root <DIR> [--out <ARQUIVO>]
 *
 * O documento é GERADO — nunca editado à mão: traz Ambiente, a matriz
 * fase × execução, `byRequirement` (R1–R8/N5/N6/N8), a tabela fase × requisitos ×
 * oráculos, as decisões gravadas pelas fases (`suite-notes.json`), a lista de
 * flakes, os artefatos e o estado da lane A.
 *
 * NENHUM token/URL pode entrar no documento: todo texto passa por `safe()`, que
 * troca `token=<valor>` por `token:REDACTED` (o formatador de doc não tem acesso
 * à URL do servidor — ela só existe no ambiente do filho do `with-server.sh`).
 *
 * @module suite/render-report
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/** Raiz do repositório (`scripts/e2e/suite/render-report.mjs` → quatro níveis). */
const REPO_ROOT = dirname(dirname(dirname(dirname(fileURLToPath(import.meta.url)))))
/** Destino padrão do relatório. */
const DEFAULT_OUT = join(REPO_ROOT, 'docs', 'validation', 'f5-e2e.md')

/**
 * Remove qualquer `token=…` de um texto (última barreira do doc público).
 * @param {unknown} value - valor a sanitizar.
 * @returns {string} o texto seguro.
 */
function safe(value) {
  return String(value ?? '').replace(/token=[^\s&"'`]+/gu, 'token:REDACTED')
}

/**
 * Lê um JSON, devolvendo `null` quando ausente/corrompido.
 * @param {string} path - arquivo.
 * @returns {any} o valor ou `null`.
 */
function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

/**
 * Célula de tabela Markdown (escapa `|`, colapsa espaços, corta o tamanho).
 * @param {unknown} value - valor.
 * @param {number} [max] - teto de caracteres.
 * @returns {string} a célula.
 */
function cell(value, max = 160) {
  const text = safe(value).replace(/\s+/gu, ' ').replace(/\|/gu, '\\|').trim()
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

/**
 * Formata um ms como segundos com uma casa.
 * @param {number} ms - milissegundos.
 * @returns {string} o texto.
 */
function seconds(ms) {
  return `${(Number(ms ?? 0) / 1000).toFixed(1)}s`
}

/**
 * Seção Ambiente.
 * @param {Record<string, unknown> | null} environment - `environment.json`.
 * @param {string} runsRoot - raiz das execuções.
 * @returns {string[]} linhas Markdown.
 */
function environmentSection(environment, runsRoot) {
  const env = environment ?? {}
  const lines = ['## Ambiente', '', '| Item | Valor |', '|---|---|']
  lines.push(`| Data | ${cell(env.startedAt ?? new Date().toISOString())} |`)
  lines.push(`| Host | ${cell(env.host ?? 'não registrado')} |`)
  lines.push(`| Commit | ${cell(env.commit ?? 'não registrado')} |`)
  lines.push(`| DSH | ${cell(env.dshTag ?? 'não registrado')} |`)
  lines.push(`| Node | ${cell(env.node ?? process.version)} |`)
  lines.push(`| playwright-core | ${cell(env.playwrightCore ?? 'não registrado')} |`)
  lines.push(`| Execuções | ${cell(env.runs ?? '?')} |`)
  lines.push(`| Jobs (grupos paralelos) | ${cell(env.jobs ?? '?')} |`)
  lines.push(`| Fases | ${cell(env.phases ?? '?')} |`)
  lines.push(`| Corpus XSS | ${cell(env.corpusEntries ?? '?')} payloads |`)
  lines.push('| Artefatos | `<runs-root>` (fora do repositório, sob o HD externo) |')
  lines.push('')
  return lines
}

/**
 * Seção Resultado (linhas SUITE_RESULT/VERIFY do agregador).
 * @param {Record<string, any>} report - `suite-report.json`.
 * @returns {string[]} linhas Markdown.
 */
function resultSection(report) {
  const r2 = report.r2Checks ?? { ok: 0, total: 0 }
  const maxRunMs = Number(report.maxRunMs ?? 0)
  const green = Number(report.greenRuns ?? 0)
  const runs = Array.isArray(report.runs) ? report.runs.length : 0
  const phases = Number(report.phasesCount ?? 0)
  const flaky = Array.isArray(report.flakes) ? report.flakes.length : 0
  const lines = ['## Resultado', '', '```text']
  lines.push(`SUITE_RESULT runs=${runs} green=${green} phases=${phases} max_run_ms=${maxRunMs}`)
  lines.push(
    `VERIFY pageerrors=${report.pageErrors ?? 0} warnings=${report.bootWarnings ?? 0}`
    + ` r2_checks=${r2.ok}/${r2.total} screenshots=${report.screenshots ?? 0}`
    + ` token_leaks=${report.tokenLeaks ?? 0} flaky=${flaky}`,
  )
  lines.push('```', '')
  lines.push(`Cada execução tem no máximo **${seconds(maxRunMs)}** (teto de 600 s do aceite).`, '')
  return lines
}

/**
 * Matriz fase × execução.
 * @param {Record<string, any>} report - `suite-report.json`.
 * @returns {string[]} linhas Markdown.
 */
function matrixSection(report) {
  const phases = Array.isArray(report.phases) ? report.phases : []
  const runCount = phases.reduce((max, phase) => Math.max(max, Array.isArray(phase.runs) ? phase.runs.length : 0), 0)
  const head = ['| Fase | Grupo | Requisitos |', ...Array.from({ length: runCount }, (_, index) => ` run${index + 1} |`)].join('')
  const lines = ['## Matriz fase × execução', '', head, `|---|---|---|${'---|'.repeat(runCount)}`]
  for (const phase of phases) {
    const cells = Array.from({ length: runCount }, (_, index) => {
      const run = Array.isArray(phase.runs) ? phase.runs[index] : undefined
      if (run === undefined) return ' ausente |'
      return run.ok ? ` PASS ${run.checks}/${run.total} · ${seconds(run.durationMs)} |` : ` FAIL ${run.checks}/${run.total} |`
    })
    lines.push(`| \`${cell(phase.phase)}\` | ${cell(phase.group)} | ${cell((phase.covers ?? []).join(' '))} |${cells.join('')}`)
  }
  lines.push('')
  const flakes = Array.isArray(report.flakes) ? report.flakes : []
  lines.push(`**Flakes:** ${flakes.length === 0 ? 'nenhum (matriz idêntica entre as execuções).' : `**${flakes.length}** — ${flakes.map((item) => `\`${cell(item)}\``).join(', ')}`}`, '')
  return lines
}

/**
 * Tabela por requisito.
 * @param {Record<string, any>} report - `suite-report.json`.
 * @returns {string[]} linhas Markdown.
 */
function requirementSection(report) {
  const byRequirement = report.byRequirement ?? {}
  const lines = ['## Requisitos cobertos (`byRequirement`)', '', '| Requisito | ok/total | Fases |', '|---|---|---|']
  for (const [requirement, slot] of Object.entries(byRequirement)) {
    const total = Number(slot?.total ?? 0)
    const ok = Number(slot?.ok ?? 0)
    lines.push(`| ${cell(requirement)} | ${ok}/${total} | ${cell(Array.isArray(slot?.phases) ? slot.phases.join(', ') : '')} |`)
  }
  lines.push('', '`R3` e `N8` entram como cobertura informativa (`R8`/`N8` na matriz de requisitos do aceite).', '')
  return lines
}

/**
 * Tabela fase × requisitos × oráculos.
 * @param {Record<string, any>} report - `suite-report.json`.
 * @returns {string[]} linhas Markdown.
 */
function oracleSection(report) {
  const phases = Array.isArray(report.phases) ? report.phases : []
  const lines = ['## Fases e oráculos', '', '| Fase | Requisitos | Checks | Oráculos |', '|---|---|---|---|']
  for (const phase of phases) {
    const checks = Array.isArray(phase.checks) ? phase.checks : []
    const short = checks.map((name) => {
      const text = String(name)
      const index = text.indexOf(':')
      return index < 0 ? text : text.slice(0, index)
    })
    lines.push(`| \`${cell(phase.phase)}\` | ${cell((phase.covers ?? []).join(' '))} | ${checks.length} | ${cell(short.join(' · '), 420)} |`)
  }
  lines.push('')
  return lines
}

/**
 * Notas de decisão gravadas pelas fases (`suite-notes.json`).
 * @param {Record<string, any>} report - `suite-report.json`.
 * @returns {string[]} linhas Markdown.
 */
function notesSection(report) {
  const notes = report.notes ?? {}
  const lines = ['## Decisões e achados registrados pelas fases', '']
  const keys = Object.keys(notes)
  if (keys.length === 0) {
    lines.push('Nenhuma nota de decisão foi gravada nesta execução.', '')
    return lines
  }
  lines.push('| Grupo | Chave | Valor observado |', '|---|---|---|')
  for (const group of keys) {
    const groupNotes = notes[group] ?? {}
    for (const [key, value] of Object.entries(groupNotes)) lines.push(`| ${cell(group)} | ${cell(key)} | ${cell(value, 320)} |`)
  }
  lines.push('')
  return lines
}

/**
 * Artefatos e gate de segredos.
 * @param {Record<string, any>} report - `suite-report.json`.
 * @param {string} runsRoot - raiz das execuções.
 * @returns {string[]} linhas Markdown.
 */
function artifactSection(report, runsRoot) {
  const leaks = Array.isArray(report.leakFiles) ? report.leakFiles : []
  const lines = ['## Artefatos e higiene', '', '- Raiz: `<runs-root>` (relatórios e capturas ficam fora do repositório).']
  lines.push(`- Relatórios por fase: \`<run>/<grupo>/out/<fase>.report.json\` e \`crash.json\` em caso de falha.`)
  lines.push(`- Screenshots (PNG > 1 KiB): **${report.screenshots ?? 0}**.`)
  lines.push(`- Gate de segredos: \`token_leaks=${report.tokenLeaks ?? 0}\`${leaks.length === 0 ? ' (nenhum arquivo de `out/` com `token`).' : ` — arquivos: ${leaks.map((file) => `\`${cell(file)}\``).join(', ')}`}`)
  lines.push(`- ` + '`pageerrors=' + String(report.pageErrors ?? 0) + '` e `warnings=' + String(report.bootWarnings ?? 0) + '` (tripwire do DSH).')
  lines.push('')
  return lines
}

/**
 * Lane A (opcional, fora do aceite).
 * @returns {string[]} linhas Markdown.
 */
function laneASection() {
  return [
    '## Lane A (opcional, fora do aceite)',
    '',
    'Não executada nesta rodada: a lane A exige um worktree descartável do DSH com `apps/web/dist`',
    'e um fixture de *listener* `llm/stream`; o aceite da F5-02 é a lane B (12 fases acima).',
    '',
  ]
}

/**
 * Renderiza o documento completo.
 * @param {string} runsRoot - raiz das execuções.
 * @returns {string} o Markdown.
 * @throws {Error} quando `suite-report.json` está ausente.
 */
export function renderReport(runsRoot) {
  const reportPath = join(runsRoot, 'suite-report.json')
  if (!existsSync(reportPath)) {
    throw new Error(`Erro: ${reportPath} não existe — Solução: rode bash scripts/e2e/run-suite.sh --write-doc (o agregador grava o suite-report.json)`)
  }
  const report = readJson(reportPath)
  if (report === null || typeof report !== 'object') {
    throw new Error(`Erro: ${reportPath} inválido — Solução: rode bash scripts/e2e/run-suite.sh novamente`)
  }
  const environment = readJson(join(runsRoot, 'environment.json'))
  const lines = [
    '# F5-02 — suíte complementar de browser (lane B): evidência das execuções',
    '',
    '> **Gerado automaticamente** por `scripts/e2e/run-suite.sh --write-doc` a partir de',
    '> `suite-report.json`; não editar à mão. Comando: `pnpm run test:e2e:suite`',
    '> (ou `bash scripts/e2e/run-suite.sh --runs N --write-doc`).',
    '',
    'A suíte cobre 12 fases que o `test:e2e:ui` (F2-08/F2-09) não cobre: follow-up com prefixo',
    'estável, atalhos e foco, inserir no rascunho, `Esc` com o pai rodando, `btw/busy`, promoção `f`,',
    'UX de retry, reabrir após `reload`, reinício do servidor e o corpus XSS no DOM real.',
    '',
    ...environmentSection(environment, runsRoot),
    ...resultSection(report),
    ...matrixSection(report),
    ...requirementSection(report),
    ...oracleSection(report),
    ...notesSection(report),
    ...artifactSection(report, runsRoot),
    ...laneASection(),
    '## Como reproduzir',
    '',
    '```bash',
    'bash scripts/e2e/run-suite.sh --runs 3 --write-doc',
    '```',
    '',
    'O runner cria `$RUNS_ROOT` em `/Volumes/Ext2TB/State/dsh-plugin-btw/runs/<carimbo>-suite`',
    '(fora do repositório), roda os grupos de `scripts/e2e/suite/groups.txt` e remove `home/`, `ws/` e',
    '`server.log` de cada grupo ao final (sem `--keep`).',
    '',
  ]
  return safe(lines.join('\n'))
}

/**
 * CLI.
 * @returns {void}
 */
function main() {
  const argv = process.argv.slice(2)
  const readFlag = (name) => {
    const index = argv.indexOf(name)
    return index < 0 ? undefined : argv[index + 1]
  }
  const runsRoot = readFlag('--runs-root')
  const out = readFlag('--out') ?? DEFAULT_OUT
  if (runsRoot === undefined || runsRoot === '') {
    console.error('Erro: --runs-root ausente — Solução: node scripts/e2e/suite/render-report.mjs --runs-root <DIR> [--out <ARQUIVO>]')
    process.exit(2)
  }
  try {
    const markdown = renderReport(runsRoot)
    mkdirSync(dirname(out), { recursive: true })
    writeFileSync(out, markdown)
    console.log(`render-report: ${out} (${markdown.length} bytes)`)
  } catch (error) {
    console.error(String(error?.message ?? error))
    process.exit(1)
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) main()
