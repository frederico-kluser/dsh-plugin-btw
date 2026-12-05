#!/usr/bin/env node
/**
 * examples/headless/run.mjs — driver DIDÁTICO do harness headless da F4-05.
 *
 * Prova, num `dsh` real, sem UI e sem chave de API, que um plugin de Host pode
 * consumir `ctx.btw` (a API pública da F4-01): faz um turno de aquecimento,
 * adota a MESMA sessão persistida com `--session-id` e chama a ferramenta do
 * probe, que executa `ctx.btw.ask()` dentro do turno do pai. Imprime a
 * resposta, o `usage` e o veredito de zero-escrita (seq antes == depois e
 * nenhum evento durante o `ask()`).
 *
 *   node examples/headless/run.mjs --dsh-root <checkout> --question "…" [--work <dir>] [--keep]
 *
 * - `--dsh-root` cai para `$DSH_CHECKOUT`, `~/Projects/deepseek-harness` e
 *   `/Volumes/Ext2TB/Projects/deepseek-harness` (o checkout precisa estar
 *   buildado: `apps/cli/lib/bin.js`);
 * - `--work` (padrão `<repo>/.e2e`, gitignored) guarda o DSH_HOME descartável e
 *   o repo git de brinquedo; é REMOVIDO no fim, salvo `--keep`;
 * - o ambiente do filho é o do chamador SEM `*_API_KEY`/`*TOKEN*`/`*SECRET*`
 *   (G3), com `DSH_HOME` isolado e `DSH_PERMISSION_MODE=danger-full-access`
 *   (headless não tem canal de aprovação; processo descartável).
 *
 * Requisitos: checkout do DSH buildado e o repo do plugin buildado
 * (`pnpm run build` → `lib/index.js`); `node_modules/@deepseek-ai/*` ligados ao
 * MESMO checkout (`pnpm run setup:dev`) — o harness valida os dois.
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

import {
  REPO_ROOT,
  assertDevSymlinks,
  die,
  parseReport,
  prepareCase,
  removeCase,
  runDsh,
  validateDshRoot,
  writeOverlay,
} from './harness.mjs'

/** Remove `token=<valor>` de uma saída de diagnóstico (nunca imprime segredo). */
function redact(text) {
  return String(text).replace(/token=\S+/gi, 'token=REDACTED')
}

/** Últimas `count` linhas de um texto. */
function tail(text, count) {
  const lines = String(text).trimEnd().split('\n')
  return lines.slice(Math.max(0, lines.length - count)).join('\n')
}

/** Falha do driver no formato obrigatório, com o stderr redigido do filho. */
function fail(what, solution, invocation) {
  console.error(`Erro: ${what} — Solução: ${solution}`)
  if (invocation !== undefined) {
    if (invocation.stderr.trim() !== '') console.error(`--- stderr (redigido) ---\n${redact(tail(invocation.stderr, 25))}`)
    if (invocation.stdout.trim() !== '') console.error(`--- stdout (redigido) ---\n${redact(tail(invocation.stdout, 10))}`)
  }
  process.exit(1)
}

/** Valida que a invocação concluiu o turno com exit 0 e evento `final`. */
function assertConcluded(label, invocation) {
  if (invocation.timedOut) fail(`${label}: timeout de 180 s sem concluir`, 'rode de novo; use --keep para inspecionar o home')
  if (invocation.status !== 0) {
    fail(
      `${label}: o dsh headless saiu com ${invocation.status}`,
      'veja o stderr redigido abaixo; confira o build do DSH e os symlinks de desenvolvimento',
      invocation,
    )
  }
  if (invocation.final === undefined) {
    fail(`${label}: o NDJSON não trouxe evento 'final'`, 'um erro fora do turno gera um evento error no lugar; veja a saída', invocation)
  }
}

function main() {
  let parsed
  try {
    parsed = parseArgs({
      options: {
        'dsh-root': { type: 'string' },
        question: { type: 'string' },
        work: { type: 'string' },
        keep: { type: 'boolean', default: false },
        help: { type: 'boolean', default: false },
      },
      allowPositionals: false,
      strict: true,
    })
  } catch (error) {
    die(`argumentos inválidos: ${String(error.message)}`, 'use --dsh-root <checkout> --question "<texto>" [--work <dir>] [--keep]')
  }
  const values = parsed.values
  if (values.help === true) {
    console.log('uso: node examples/headless/run.mjs --dsh-root <checkout> --question "<texto>" [--work <dir>] [--keep]')
    return
  }
  if (typeof values.question !== 'string' || values.question.trim() === '') {
    die('--question é obrigatório', 'ex.: node examples/headless/run.mjs --question "o que mudou?"')
  }

  const dshRoot = validateDshRoot(values['dsh-root'])
  assertDevSymlinks(dshRoot)

  const work = values.work === undefined ? join(REPO_ROOT, '.e2e') : values.work
  const keep = values.keep === true
  // G9: só apaga no fim a raiz que ESTA execução criou; um `--work` pré-existente
  // pertence ao usuário e nunca é removido sem `--keep` explícito.
  const workExisted = existsSync(work)
  let created = false
  try {
    const { home, ws } = prepareCase(work)
    created = true
    const overlay = writeOverlay({ dir: work, dshRoot })

    console.log(`dsh-root: ${dshRoot}`)
    console.log(`work: ${work}`)
    console.log(`home isolado: ${home}`)
    console.log('modelo: e2e-mock (LLM falso do harness; nenhuma chave de API lida)')

    // Turno 1: sessão persistida nasce (o `session` do --json traz o id).
    const warmup = runDsh({ dshRoot, home, cwd: ws, patch: overlay, task: 'E2E_TURN hello' })
    assertConcluded('turno 1', warmup)
    if (warmup.sessionId === undefined) fail('turno 1: evento session sem sessionId', 'veja o NDJSON do --json', warmup)
    if (!warmup.finalText.includes('E2E_TURN_DONE')) {
      fail(`turno 1: resposta inesperada: ${JSON.stringify(warmup.finalText.slice(0, 200))}`, 'o LLM falso da F4-05 deve responder E2E_TURN_DONE')
    }
    console.log(`turno 1: exit 0; sessionId=${warmup.sessionId}; resposta=${warmup.finalText.trim()}`)

    // Turno 2: MESMO cwd + --session-id; a ferramenta chama ctx.btw.ask() no turno.
    const second = runDsh({
      dshRoot,
      home,
      cwd: ws,
      patch: overlay,
      sessionId: warmup.sessionId,
      task: `E2E_BTW_ASK ${values.question}`,
    })
    assertConcluded('turno 2 (E2E_BTW_ASK)', second)
    const report = parseReport(second.finalText)
    if (report === undefined) {
      fail(
        `turno 2: o 'final' não trouxe E2E_BTW_REPORT (texto: ${JSON.stringify(second.finalText.slice(0, 300))})`,
        'confira se a ferramenta btw_probe_ask foi registrada (--dump-config) e se o mock chamou a ferramenta',
        second,
      )
    }
    const answer = typeof report.answer === 'string' ? report.answer : ''
    const usage = report.usage
    const zeroWrite = report.seqBefore === report.seqAfter
      && Array.isArray(report.eventsDuringAsk)
      && report.eventsDuringAsk.length === 0
      && report.listBefore === 0
      && report.listAfter === 1
      && report.listAfterClear === 0
    console.log(`pergunta: E2E_Q: ${values.question}`)
    console.log(`resposta: ${answer}`)
    console.log(`usage: ${JSON.stringify(usage ?? null)}`)
    console.log(`chunks: ${JSON.stringify(report.kinds ?? [])}`)
    console.log(`zero-write: seq ${String(report.seqBefore)}→${String(report.seqAfter)}; eventos durante o ask: ${JSON.stringify(report.eventsDuringAsk ?? [])}`)
    console.log(`ctx.btw.list/clear: antes=${String(report.listBefore)}; após ask=${String(report.listAfter)}; após clear=${String(report.listAfterClear)}`)
    console.log(`status.apiVersion=${String(report.status?.apiVersion)}; compat=${String(report.status?.compat)}; fallbackCommand.registered=${String(report.status?.fallbackCommand?.registered)}`)
    if (!zeroWrite) fail('veredito de zero-escrita FALHOU (R2): o pai mudou durante o ask', 'reporte: um evento a mais no pai é bug do núcleo', second)
    console.log('zero-write: OK')
  } finally {
    if (!keep && created && !workExisted) {
      removeCase(work, work)
      console.log('work removido (use --keep para preservar)')
    } else if (keep) {
      console.log(`work preservado (--keep): ${work}`)
    } else if (workExisted) {
      console.log(`work pré-existente preservado (${work}); use --keep para manter também a próxima execução`)
    }
  }
}

try {
  main()
} catch (error) {
  if (error instanceof Error && error.name === 'HarnessEnvironmentError') {
    console.error(error.message)
    process.exit(2)
  }
  throw error
}
