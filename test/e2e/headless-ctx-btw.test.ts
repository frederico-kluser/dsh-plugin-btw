/**
 * F4-05 — E2E HEADLESS keyless do `ctx.btw` (ROADMAP §7.2 T9; critérios de
 * aceite E1–E7).
 *
 * Roda o `dsh` REAL em `--profile headless --json`, com `DSH_HOME` isolado,
 * overlay `--patch` (LLM falso `e2e-mock`, plugin por caminho, probe) e cwd num
 * repo git de brinquedo. Nenhuma chave de API entra no ambiente do filho; o
 * teste AFIRMA isso (G3/G8). Cada invocação tem timeout de 180 s.
 *
 * Como rodar (sempre pelo runner — ele exporta `BTW_E2E_DSH_ROOT/WORK`):
 *
 *   pnpm run test:e2e --dsh-root /Volumes/Ext2TB/Projects/deepseek-harness
 *
 * Sem `BTW_E2E_DSH_ROOT`/`BTW_E2E_WORK` o arquivo é SKIP (ele não pertence ao
 * `pnpm test`: a suíte principal continua sem DSH/build).
 *
 * Casos:
 *   E1 `--dump-config` mostra mock, `dsh-btw-sidecar` e probe;
 *   E2 turno de aquecimento (`E2E_TURN`) conclui e abre a sessão persistida;
 *   E3 `--session-id` + `E2E_BTW_ASK` ⇒ relatório do probe com chunks/usage
 *      exatos, `seqBefore === seqAfter` e `eventsDuringAsk` vazio (R2);
 *   E4 oráculo de mundo: sequência de TIPOS de evento do JSONL persistido do
 *      pai idêntica ao controle `E2E_BTW_SKIP`, 0 `command/*`, 0
 *      `session-log-deepseek/*`, 1 sessão em disco;
 *   E5 aborto em < 1 s e o pai conclui;
 *   E6 erro `btw/*` tipado sem derrubar o pai;
 *   E7 plugin montado pela camada `dsh.bundle.patch` (pacote `pnpm pack` +
 *      `dsh plugin add link:`) passa E1–E3.
 *
 * O JSONL persistido do headless usa `compression: 'zstd'` (padrão do DSH): o
 * harness decodifica frame a frame com `node:zlib` (`scanZstdFrames` copia o
 * scanner do próprio DSH porque a API pública do Node não expõe bytes
 * consumidos). Rota registrada: Node >= 24 `zstdDecompressSync` + scanner
 * estrutural; `zstd -dc` NÃO é necessário.
 */

import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import {
  REPO_ROOT,
  childEnv,
  cleanEnv,
  dumpConfig,
  linkBundleDependencies,
  parseReport,
  prepareCase,
  readSessionLogs,
  runDsh,
  writeOverlay,
} from '../../examples/headless/harness.mjs'

/** Checkout buildado do DSH (exportado por `scripts/e2e.mjs`). */
const DSH_ROOT = process.env.BTW_E2E_DSH_ROOT
/** Raiz de trabalho descartável (exportada por `scripts/e2e.mjs`). */
const WORK = process.env.BTW_E2E_WORK
/** `1` preserva os diretórios dos casos (evidência de falha). */
const KEEP = process.env.BTW_E2E_KEEP === '1'
/** Spec de instalação alternativo do E7 (ex.: `link:` para outro pacote). */
const INSTALL_SPEC = process.env.BTW_E2E_INSTALL

/** Motivo de skip: só roda pelo runner (que exporta as duas variáveis). */
const SKIP_REASON = DSH_ROOT === undefined || WORK === undefined
  ? 'rode via `pnpm run test:e2e --dsh-root <checkout>` (BTW_E2E_DSH_ROOT/BTW_E2E_WORK ausentes)'
  : false

/** Task do turno de aquecimento (sem sentinela ⇒ o mock responde E2E_TURN_DONE). */
const WARMUP_TASK = 'E2E_TURN hello'
/** Pergunta lateral exata (o mock lateral devolve `E2E_BTW_ANSWER: <q>`). */
const QUESTION = 'qual e a cor do ceu?'
/** Caminho do binário do DSH no checkout. */
const DSH_BIN = DSH_ROOT === undefined ? '' : join(DSH_ROOT, 'apps', 'cli', 'lib', 'bin.js')

/**
 * Overlay comum: desliga a geração ASSÍNCRONA de título de sessão no home
 * descartável. Motivo DECLARADO: o plugin de título dispara um pedido auxiliar
 * concorrente e grava `session/title`/`session/title-llm-request` no log do
 * pai; nenhuma relação com o `ask()`. O E4 compara a sequência de TIPOS de duas
 * execuções e uma fonte concorrente tornaria o oráculo não-determinístico —
 * desligar a fonte (em vez de filtrar tipos no teste) mantém o oráculo estrito.
 */
const QUIET_TITLE_LAYER: readonly string[] = [
  '# Desliga a geração assíncrona de título (pedido LLM auxiliar concorrente) para',
  '# o oráculo E4 comparar sequências determinísticas; não toca no ctx.btw.',
  '- id: session-title',
  '  disabled: true',
  '- id: session-title-llm',
  '  disabled: true',
]

/** Um caso E2E isolado (home descartável + workspace + overlay). */
interface E2eCase {
  readonly dir: string
  readonly home: string
  readonly ws: string
  readonly overlay: string
}

/** Diretórios criados por este arquivo (limpos no fim salvo `--keep`). */
const created: string[] = []

/** Garante que o arquivo só executa com o runner. */
function requireEnv(): { dshRoot: string; work: string } {
  assert.equal(SKIP_REASON, false)
  return { dshRoot: DSH_ROOT as string, work: WORK as string }
}

/**
 * Cria um caso novo (home/ws/overlay), removendo resíduo de uma execução
 * anterior com o mesmo nome.
 * @param name - nome do diretório do caso.
 * @param withSidecar - `false` no modo bundle (a camada do pacote monta o plugin).
 * @returns o caso.
 */
function newCase(name: string, withSidecar = true): E2eCase {
  const { dshRoot, work } = requireEnv()
  const dir = join(work, name)
  rmSync(dir, { recursive: true, force: true })
  const { home, ws } = prepareCase(dir)
  const overlay = writeOverlay({ dir, dshRoot, withSidecar, extraLines: [...QUIET_TITLE_LAYER] })
  created.push(dir)
  return { dir, home, ws, overlay }
}

/**
 * Executa o turno de aquecimento e devolve a sessão persistida.
 * @param e2eCase - caso alvo.
 * @returns o id da sessão e o resultado bruto da invocação.
 */
function startSession(e2eCase: E2eCase): { sessionId: string; run: ReturnType<typeof runDsh> } {
  const { dshRoot } = requireEnv()
  const run = runDsh({
    dshRoot,
    home: e2eCase.home,
    cwd: e2eCase.ws,
    patch: e2eCase.overlay,
    task: WARMUP_TASK,
  })
  assert.equal(run.status, 0, `turno de aquecimento falhou (exit ${run.status}): ${run.stderr}`)
  assert.notEqual(run.final, undefined, 'turno de aquecimento sem evento final')
  assert.match(run.finalText, /E2E_TURN_DONE/, `final inesperado: ${JSON.stringify(run.finalText.slice(0, 200))}`)
  assert.equal(typeof run.sessionId, 'string', 'NDJSON sem evento session/sessionId')
  return { sessionId: run.sessionId as string, run }
}

/** Asserções do relatório do E3 (reaproveitadas no E7). */
function assertAskReport(report: Record<string, any> | undefined, label: string): void {
  assert.notEqual(report, undefined, `${label}: final sem E2E_BTW_REPORT`)
  const kinds = report?.kinds as string[]
  assert.ok(Array.isArray(kinds), `${label}: kinds não é array`)
  assert.equal(kinds[0], 'accepted', `${label}: o primeiro chunk deve ser accepted (veio ${JSON.stringify(kinds)})`)
  assert.ok(kinds.includes('text-delta'), `${label}: falta text-delta em ${JSON.stringify(kinds)}`)
  assert.ok(kinds.includes('usage'), `${label}: falta usage em ${JSON.stringify(kinds)}`)
  assert.equal(kinds[kinds.length - 1], 'done', `${label}: o stream deve terminar em done (veio ${JSON.stringify(kinds)})`)
  assert.equal(report?.answer, `E2E_BTW_ANSWER: ${QUESTION}`, `${label}: resposta inesperada`)
  assert.deepEqual(
    report?.usage,
    {
      inputTokens: 40,
      cacheReadTokens: 160,
      cacheWriteTokens: 0,
      outputTokens: 6,
      cacheHitRatio: 0.8,
      costUsd: null,
    },
    `${label}: usage deve ser exatamente o do mock (hit-ratio 0,8; custo null fora da tabela)`,
  )
  assert.equal(report?.seqBefore, report?.seqAfter, `${label}: R2 violado — seq do pai mudou durante o ask`)
  assert.deepEqual(report?.eventsDuringAsk, [], `${label}: R2 violado — houve evento no pai durante o ask`)
  const status = report?.status
  assert.equal(status?.enabled, true, `${label}: status.enabled`)
  assert.equal(status?.compat, 'ok', `${label}: status.compat`)
  assert.equal(status?.apiVersion, 1, `${label}: status.apiVersion`)
  assert.equal(status?.fallbackCommand?.registered, false, `${label}: fallback deve estar desligado (padrão opt-in)`)
  // ask/list/clear/status sem UI: os três verbos da API pública num só turno.
  assert.equal(report?.listBefore, 0, `${label}: list antes do ask`)
  assert.equal(report?.listAfter, 1, `${label}: a troca concluída deve aparecer em ctx.btw.list`)
  assert.equal(report?.listAfterClear, 0, `${label}: ctx.btw.clear deve descartar o fio`)
}

/** Lista de tipos de evento do ÚNICO log de sessão de um home. */
function singleSessionTypes(home: string, label: string): string[] {
  const logs = readSessionLogs(home)
  assert.equal(logs.files.length, 1, `${label}: esperava exatamente 1 sessão em disco, achei ${logs.files.length}`)
  return logs.sessions[0]?.types as string[]
}

/** Assinaturas de evento que NUNCA podem existir no log do pai (R2/ADR-04). */
const FORBIDDEN_EVENT_TYPES = ['command/run', 'command/done']

describe('F4-05 E2E headless keyless do ctx.btw (E1–E7)', { skip: SKIP_REASON }, () => {
  /** Caso do E2/E3 (aquecimento + pergunta lateral). */
  const askCase: { value?: E2eCase; sessionId?: string } = {}
  /** Caso do E1 (dump-config independente, sem tocar no home do E3). */
  const dumpCase: { value?: E2eCase } = {}

  before(() => {
    dumpCase.value = newCase('e1-dump-config')
    askCase.value = newCase('e3-ask')
  })

  after(() => {
    if (KEEP) {
      console.log(`[e2e] E1–E7 preservados (--keep) em ${WORK}`)
      return
    }
    for (const dir of created) rmSync(dir, { recursive: true, force: true })
  })

  it('E1: --dump-config lista o mock, o dsh-btw-sidecar e o probe', () => {
    const { dshRoot } = requireEnv()
    const e2eCase = dumpCase.value as E2eCase
    const dump = dumpConfig({ dshRoot, home: e2eCase.home, cwd: e2eCase.ws, patch: e2eCase.overlay })
    assert.equal(dump.status, 0, `--dump-config saiu com ${dump.status}: ${dump.stderr}`)
    assert.match(dump.stdout, /id: dsh-btw-e2e-mock-llm/, 'o mock e2e-mock não aparece no dump')
    assert.match(dump.stdout, /id: dsh-btw-sidecar/, 'o plugin dsh-btw-sidecar não aparece no dump')
    assert.match(dump.stdout, /id: dsh-btw-headless-probe/, 'o probe não aparece no dump')
    assert.match(dump.stdout, /provider: e2e-mock/, 'agent-default-model não aponta para o provider falso')
    assert.match(dump.stdout, /model: e2e-mock/, 'agent-default-model não aponta para o modelo falso')
    console.log('[E1] --dump-config: mock + dsh-btw-sidecar + probe + agent-default-model(e2e-mock) OK')
  })

  it('E2: turno do pai conclui (session + final) e o ambiente do filho é keyless', () => {
    const e2eCase = askCase.value as E2eCase
    const started = startSession(e2eCase)
    askCase.sessionId = started.sessionId
    const types = started.run.events.map((event: any) => event.type)
    assert.ok(types.includes('session'), 'NDJSON sem evento session')
    assert.ok(types.includes('final'), 'NDJSON sem evento final')
    assert.match(started.run.finalText, /E2E_TURN_DONE/)

    // G3/G8: o env passado ao filho NÃO pode conter chave alguma — e o filtro
    // tem de remover chaves mesmo que o chamador as tenha no ambiente.
    const { dshRoot } = requireEnv()
    const childEnvironment = childEnv({ home: e2eCase.home, dshRoot })
    assert.equal(childEnvironment.DSH_HOME, e2eCase.home)
    assert.equal(childEnvironment.DSH_PERMISSION_MODE, 'danger-full-access')
    for (const key of Object.keys(childEnvironment)) {
      assert.ok(!/API_KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL/i.test(key), `env do filho contém ${key} (G3)`)
    }
    assert.ok(!('DEEPSEEK_API_KEY' in childEnvironment), 'DEEPSEEK_API_KEY não pode ser herdada (G8)')
    const synthetic = cleanEnv({ ...process.env, DEEPSEEK_API_KEY: 'sk-e2e', GITHUB_TOKEN: 'e2e', OPENROUTER_API_KEY: 'e2e' })
    assert.equal(synthetic.DEEPSEEK_API_KEY, undefined, 'cleanEnv não removeu DEEPSEEK_API_KEY')
    assert.equal(synthetic.GITHUB_TOKEN, undefined, 'cleanEnv não removeu GITHUB_TOKEN')
    assert.equal(synthetic.OPENROUTER_API_KEY, undefined, 'cleanEnv não removeu OPENROUTER_API_KEY')
    console.log(`[E2] turno do pai OK; sessionId=${started.sessionId}; events=${JSON.stringify(types)}`)
  })

  it('E3: --session-id + E2E_BTW_ASK ⇒ resposta, usage e zero-escrita (R2)', () => {
    const e2eCase = askCase.value as E2eCase
    const { dshRoot } = requireEnv()
    assert.notEqual(askCase.sessionId, undefined, 'E2 precisa rodar antes do E3')
    const run = runDsh({
      dshRoot,
      home: e2eCase.home,
      cwd: e2eCase.ws,
      patch: e2eCase.overlay,
      sessionId: askCase.sessionId,
      task: `E2E_BTW_ASK ${QUESTION}`,
    })
    assert.equal(run.status, 0, `E3 saiu com ${run.status}: ${run.stderr}`)
    assert.notEqual(run.final, undefined, 'E3 sem evento final')
    const report = parseReport(run.finalText)
    assertAskReport(report, 'E3')
    console.log(`[E3] E2E_BTW_REPORT=${run.finalText.trim()}`)
  })

  it('E4: mundo do pai idêntico ao controle E2E_BTW_SKIP (0 command/*, 0 session-log-deepseek/*, 1 sessão)', () => {
    // Nota de decisão: `test/helpers/diff-session.ts` é o oráculo do kit para
    // uma composição VIVA (`snapshotWorld`/`eventsOf` recebem um `Session`);
    // aqui o headless roda em processo FILHO, então o mesmo oráculo é aplicado
    // sobre o JSONL persistido (sequência de tipos + contagens), com o controle
    // `E2E_BTW_SKIP` num home novo — nenhum filtro genérico, nenhum mascaramento.
    const ask = askCase.value as E2eCase
    const control = newCase('e4-control')
    const { dshRoot } = requireEnv()
    const warmed = startSession(control)
    const skippedRun = runDsh({
      dshRoot,
      home: control.home,
      cwd: control.ws,
      patch: control.overlay,
      sessionId: warmed.sessionId,
      task: `E2E_BTW_SKIP ${QUESTION}`,
    })
    assert.equal(skippedRun.status, 0, `controle E2E_BTW_SKIP saiu com ${skippedRun.status}: ${skippedRun.stderr}`)
    const skippedReport = parseReport(skippedRun.finalText)
    assert.deepEqual(skippedReport, { skipped: true }, 'o probe no modo skip deve devolver {skipped:true}')

    const askTypes = singleSessionTypes(ask.home, 'E4/ask')
    const controlTypes = singleSessionTypes(control.home, 'E4/controle')
    const firstDifference = askTypes.findIndex((type, index) => type !== controlTypes[index])
    assert.deepEqual(
      askTypes,
      controlTypes,
      `E4: a sequência de tipos divergiu na posição ${firstDifference} `
        + `(ask=${askTypes[firstDifference] ?? 'EOF'} × controle=${controlTypes[firstDifference] ?? 'EOF'}); `
        + 'um evento a mais no pai é bug do núcleo (R2)',
    )
    for (const type of askTypes) {
      assert.ok(!FORBIDDEN_EVENT_TYPES.includes(type), `E4: tipo proibido no log do pai: ${type}`)
      assert.ok(!type.startsWith('session-log-deepseek/'), `E4: evento de upload no log do pai: ${type}`)
    }
    console.log(`[E4] sequências idênticas (${askTypes.length} tipos); 0 command/*; 0 session-log-deepseek/*; 1 sessão em disco`)
    console.log(`[E4] tipos: ${JSON.stringify(askTypes)}`)
  })

  it('E5: E2E_BTW_ABORT cancela em < 1 s, sem done, e o pai conclui', () => {
    const abortCase = newCase('e5-abort')
    const { dshRoot } = requireEnv()
    const warmed = startSession(abortCase)
    const run = runDsh({
      dshRoot,
      home: abortCase.home,
      cwd: abortCase.ws,
      patch: abortCase.overlay,
      sessionId: warmed.sessionId,
      task: `E2E_BTW_ABORT ${QUESTION}`,
    })
    assert.equal(run.status, 0, `E5: o pai deve concluir (exit ${run.status}): ${run.stderr}`)
    assert.notEqual(run.final, undefined, 'E5 sem evento final (o pai foi derrubado)')
    const report = parseReport(run.finalText)
    assert.notEqual(report, undefined, 'E5: final sem E2E_BTW_REPORT')
    const kinds = report?.kinds as string[]
    assert.ok(Array.isArray(kinds), 'E5: kinds não é array')
    assert.ok(!kinds.includes('done'), `E5: o stream abortado NÃO pode ter done (veio ${JSON.stringify(kinds)})`)
    const last = kinds[kinds.length - 1]
    if (report?.error !== undefined) {
      assert.equal(report.error.code, 'btw/aborted', `E5: erro terminal deve ser btw/aborted (veio ${report.error.code})`)
      assert.equal(last, 'error', 'E5: o chunk terminal de erro deve ser o último')
      console.log(`[E5] rota: chunk terminal error{code:'btw/aborted'} após ${kinds.length} chunks`)
    } else {
      // Rota alternativa aceita pela spec: o iterador acaba sem chunk terminal.
      assert.notEqual(last, 'done', 'E5: sem erro e sem done é a única rota sem terminal')
      console.log(`[E5] rota: iterador termina SEM chunk terminal (último kind=${String(last)})`)
    }
    assert.equal(report?.seqBefore, report?.seqAfter, 'E5: o abort não pode escrever no pai')
    assert.ok((report?.elapsedMs as number) < 1000, `E5: cancelamento deve terminar em < 1 s (medido ${String(report?.elapsedMs)} ms)`)
    console.log(`[E5] elapsedMs=${String(report?.elapsedMs)}; kinds=${JSON.stringify(kinds)}`)
  })

  it('E6: E2E_BTW_429 vira erro btw/* tipado sem derrubar o pai', () => {
    const rateCase = newCase('e6-rate-limit')
    const { dshRoot } = requireEnv()
    const warmed = startSession(rateCase)
    const run = runDsh({
      dshRoot,
      home: rateCase.home,
      cwd: rateCase.ws,
      patch: rateCase.overlay,
      sessionId: warmed.sessionId,
      task: `E2E_BTW_429 what about E2E_BTW_429`,
    })
    assert.equal(run.status, 0, `E6: o pai deve concluir (exit ${run.status}): ${run.stderr}`)
    assert.notEqual(run.final, undefined, 'E6 sem evento final (o pai foi derrubado)')
    const report = parseReport(run.finalText)
    assert.notEqual(report, undefined, 'E6: final sem E2E_BTW_REPORT')
    const error = report?.error
    assert.notEqual(error, undefined, `E6: esperava chunk terminal de erro (kinds=${JSON.stringify(report?.kinds)})`)
    assert.match(String(error?.code), /^btw\//, `E6: código deve ser btw/* (veio ${String(error?.code)})`)
    assert.equal(typeof error?.retryable, 'boolean', 'E6: retryable deve ser booleano')
    const kinds = report?.kinds as string[]
    assert.equal(kinds[kinds.length - 1], 'error', `E6: o último chunk deve ser error (veio ${JSON.stringify(kinds)})`)
    assert.equal(report?.seqBefore, report?.seqAfter, 'E6: a falha lateral não pode escrever no pai')
    console.log(`[E6] error=${JSON.stringify(error)}; kinds=${JSON.stringify(kinds)}`)
  })

  it('E7: pacote distribuído via dsh.bundle.patch (pnpm pack + dsh plugin add) passa E1–E3', () => {
    const { dshRoot } = requireEnv()
    const bundleCase = newCase('e7-bundle', false)
    // 1. Pacote limpo e sem node_modules.
    const pkgRoot = join(bundleCase.dir, 'pkg')
    mkdirSync(pkgRoot, { recursive: true })
    const packed = spawnSync('pnpm', ['pack', '--pack-destination', pkgRoot], {
      cwd: REPO_ROOT,
      env: { ...cleanEnv(), DSH_CHECKOUT: dshRoot },
      encoding: 'utf8',
      timeout: 180000,
    })
    assert.equal(packed.status, 0, `pnpm pack falhou: ${String(packed.stderr ?? '').slice(-2000)}`)
    const tarballs = readdirSync(pkgRoot).filter((name) => name.endsWith('.tgz'))
    assert.equal(tarballs.length, 1, `esperava 1 tarball em ${pkgRoot}, achei ${JSON.stringify(tarballs)}`)
    execFileSync('tar', ['-xzf', join(pkgRoot, tarballs[0] as string), '-C', pkgRoot], { stdio: 'ignore' })
    const packageDir = join(pkgRoot, 'package')
    assert.ok(existsSync(join(packageDir, 'package.json')), 'tarball sem package.json extraído')
    assert.equal(existsSync(join(packageDir, 'node_modules')), false, 'o tarball de `pnpm pack` deve vir sem node_modules')
    // 2. Symlinks do checkout (mesma identidade de módulo do host): o Node
    //    resolve `@deepseek-ai/*` a partir do realpath de lib/index.js.
    const linked = linkBundleDependencies(packageDir, dshRoot)
    assert.ok(linked.includes('@deepseek-ai/dsh-typert-protocol'), `symlinks insuficientes: ${JSON.stringify(linked)}`)
    // 3. Instala no perfil headless; a camada `dsh.bundle.patch` o monta.
    const spec = INSTALL_SPEC ?? `link:${packageDir}`
    const installArgs = INSTALL_SPEC === undefined
      // `--offline` (repassado ao pnpm) prova que o E7 não depende de registro:
      // o `link:` é local e o único pacote remoto referenciado (zod) já está no
      // store do pnpm da instalação do plugin.
      ? [DSH_BIN, 'plugin', '--profile', 'headless', 'add', '--offline', spec]
      : [DSH_BIN, 'plugin', '--profile', 'headless', 'add', spec]
    const install = spawnSync(process.execPath, installArgs, {
      cwd: bundleCase.ws,
      env: childEnv({ home: bundleCase.home, dshRoot }),
      encoding: 'utf8',
      timeout: 180000,
    })
    assert.equal(install.status, 0, `dsh plugin add ${spec} falhou: ${String(install.stderr ?? '').slice(-2000)}`)
    const profileManifest = JSON.parse(readFileSync(join(bundleCase.home, 'profiles', 'headless', 'package.json'), 'utf8'))
    assert.ok(profileManifest.dependencies?.['dsh-btw-sidecar'] !== undefined, 'o perfil não declara dsh-btw-sidecar')
    assert.ok(
      (profileManifest.dsh?.profile?.bundles ?? []).includes('dsh-btw-sidecar'),
      `a camada dsh.bundle.patch não foi ativada: ${JSON.stringify(profileManifest.dsh)}`,
    )
    // 4. E1 sem a linha manual do plugin: só o probe e o mock no overlay.
    const dump = dumpConfig({ dshRoot, home: bundleCase.home, cwd: bundleCase.ws, patch: bundleCase.overlay })
    assert.equal(dump.status, 0, `E7 --dump-config saiu com ${dump.status}: ${dump.stderr}`)
    assert.match(dump.stdout, /id: dsh-btw-sidecar/, 'a linha do bundle não aparece no --dump-config')
    assert.match(dump.stdout, /id: dsh-btw-e2e-mock-llm/, 'o mock não aparece no --dump-config')
    assert.match(dump.stdout, /id: dsh-btw-headless-probe/, 'o probe não aparece no --dump-config')
    // 5. E2 + E3 com o plugin vindo do pacote.
    const started = startSession(bundleCase)
    const run = runDsh({
      dshRoot,
      home: bundleCase.home,
      cwd: bundleCase.ws,
      patch: bundleCase.overlay,
      sessionId: started.sessionId,
      task: `E2E_BTW_ASK ${QUESTION}`,
    })
    assert.equal(run.status, 0, `E7 turno do ask saiu com ${run.status}: ${run.stderr}`)
    const report = parseReport(run.finalText)
    assertAskReport(report, 'E7')
    console.log(`[E7] install=${spec}; symlinks=${JSON.stringify(linked)}; E1–E3 verdes com o bundle`)
  })
})
