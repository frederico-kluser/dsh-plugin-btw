/**
 * F2-07 — ordem de fontes e colisão de nomes no `ui-input-trigger` (N6; RC-26,
 * RC-28; E3 de `docs/spikes/client-seams.md`).
 *
 * O que a F2-03 JÁ prova (não repetir): T9 (`matchSpace` ordenado por `order`),
 * W7a/W7b (rival `command` antes devolvendo `undefined`/rejeitando) e W2 (com
 * chip ativo o Enter vai direto ao `claim.submit`, sem `matchEnter`). Aqui
 * ficam a matriz ordem × rival e a colisão de IDS.
 *
 * Fontes do DSH replicadas (0.2.3-alpha.3, commit `841f76d3c5`):
 * - `packages/client/ui-input-trigger/src/client/service.ts:55-77` —
 *   `registerSource` LANÇA em duplicata `(trigger, name)` e o disposer remove;
 * - `.../controller.ts:386-399` — `adjudicate` percorre as fontes na ORDEM DE
 *   REGISTRO, `line.startsWith(trigger)`, o 1º não-`undefined` vence;
 *   rejeição de qualquer fonte rejeita tudo;
 * - `service.ts:103` — o roster por trigger (`onSpace`/`matchSpace`) é
 *   `sort((a, b) => (a.order ?? 0) - (b.order ?? 0))`: a ordem de REGISTRO não
 *   decide o Espaço, só o `order`;
 * - `packages/client/ui-commands/src/client/service.ts:305-368` — `matchEnter`
 *   da fonte `command`: `await ensureReady()` ANTES de consultar o catálogo
 *   (`commands.list` falhando rejeita a adjudicação); sem descritor ⇒
 *   `undefined`; com `input` ⇒ `{ claim }`; token NU sem `input` ⇒ executa e
 *   grava `command/run` (devolve `'handled'`).
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BTW_CLIENT_MAX_QUESTION_CHARS, createBtwSource } from '../../src/client/source.ts'
import type { BtwSourceDeps } from '../../src/client/source.ts'
import { BtwStores } from '../../src/client/store.ts'
import { NS, en } from '../../src/client/locales.ts'
import type { BtwKey } from '../../src/client/locales.ts'
import { createFakeCtx } from './helpers/fake-ctx.ts'
import { loadClient } from './helpers/tsx.ts'
import { FakeBtwRemote } from './helpers/fake-remote.ts'

/** Projeção de sessão usada nos testes. */
const SESSION = { sessionId: 's1' } as const

/** Sinal de tentativa de submit já válido (nada nestes casos aborta). */
const SIGNAL = new AbortController().signal

/** Envelope de submissão (só os anexos importam para a adjudicação). */
const ENVELOPE = { attachments: 0 } as const

/** Teto de caracteres do cliente (o Host é autoritativo). */
const MAX_QUESTION = BTW_CLIENT_MAX_QUESTION_CHARS

/** Ids genéricos prováveis de OUTROS plugins `/btw` (lista local, NÃO verificada). */
const GENERIC_RIVAL_IDS = ['btw', 'side', 'dsh-btw-marginalia'] as const

/** `t` de teste sobre o dicionário inglês (mesmo contrato do `locale.bind`). */
function translate(key: BtwKey, params: Record<string, unknown> = {}): string {
  const template = en[key]
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match)
}

/** Claim estrutural que as fontes devolvem. */
interface ClaimLike {
  readonly name: string
  readonly token: string
  readonly submit: (
    args: string,
    actx?: unknown,
    attachments?: readonly unknown[],
  ) => Promise<{ readonly kind: 'success' | 'error'; readonly text?: string }>
}

/** Outcome de adjudicação (`PickOutcome` do DSH, subconjunto). */
type Outcome = { readonly claim: ClaimLike } | 'handled' | undefined

/** Fonte estrutural registrada no fake (nossa ou rival). */
interface SourceLike {
  readonly trigger: string
  readonly name: string
  readonly order?: number
  matchEnter?(
    session: { readonly sessionId: string },
    line: string,
    signal: AbortSignal,
    envelope: { readonly attachments: number },
  ): Promise<unknown>
  matchSpace?(session: { readonly sessionId: string }, token: string): unknown
  matchClaim?(
    session: { readonly sessionId: string },
    token: string,
    signal?: AbortSignal,
  ): Promise<unknown>
}

/** `true` quando o outcome traz um claim (o resto é `'handled'`/`undefined`). */
function isClaim(value: unknown): value is { readonly claim: ClaimLike } {
  return typeof value === 'object' && value !== null && 'claim' in value
}

/**
 * Réplica da metade de registro/poll do `ui-input-trigger` (ver cabeçalho).
 * Fica no teste (e não no produto) porque é um contrato do DSH, não código do
 * plugin.
 */
class FakeInputTriggers {
  /** Fontes na ORDEM DE REGISTRO (é o que `adjudicate` percorre). */
  readonly sources: SourceLike[] = []

  /**
   * `registerSource`: duplicata `(trigger, name)` lança; o disposer remove
   * (service.ts:55-77).
   * @param source - fonte a registrada.
   * @returns o disposer idempotente.
   */
  registerSource(source: SourceLike): () => void {
    if (this.sources.some((candidate) => candidate.trigger === source.trigger && candidate.name === source.name)) {
      throw new Error(`slash source "${source.trigger}${source.name}" is already registered`)
    }
    this.sources.push(source)
    return (): void => {
      const at = this.sources.indexOf(source)
      if (at < 0) return
      this.sources.splice(at, 1)
    }
  }

  /**
   * Roster de um trigger ORDENADO por `order` (service.ts:103).
   * @param trigger - trigger do roster (`/`).
   * @returns as fontes na ordem do poll do Espaço.
   */
  roster(trigger: string): SourceLike[] {
    return this.sources
      .filter((source) => source.trigger === trigger)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
  }

  /**
   * Laço `adjudicate` (controller.ts:386-399): ordem de REGISTRO, 1º
   * não-`undefined` vence; rejeição propaga.
   * @param line - rascunho aparado.
   * @param envelope - anexos da submissão.
   * @returns o outcome vencedor ou `undefined` (default sink).
   */
  async adjudicate(line: string, envelope: { readonly attachments: number }): Promise<unknown> {
    for (const source of this.sources) {
      if (source.matchEnter === undefined || !line.startsWith(source.trigger)) continue
      const outcome = await source.matchEnter(SESSION, line, SIGNAL, envelope)
      if (outcome !== undefined) return outcome
    }
    return undefined
  }

  /**
   * Poll do Espaço (`onSpace` → `matchSpace`), roster por `order`.
   * @param token - token recém-completado (ex.: `/btw`).
   * @returns o 1º outcome não-`undefined` do roster.
   */
  onSpace(token: string): unknown {
    for (const source of this.roster('/')) {
      if (source.matchSpace === undefined) continue
      const outcome = source.matchSpace(SESSION, token)
      if (outcome !== undefined) return outcome
    }
    return undefined
  }
}

/**
 * Réplica da fonte `command` do `ui-commands` (alpha.3, service.ts:305-368):
 * `ensureReady` antes do catálogo; `undefined` sem descritor; `{claim}` para
 * `input`; token nu sem `input` executa e grava `command/run` (`'handled'`).
 */
class FakeCommandSource implements SourceLike {
  readonly trigger = '/'
  readonly name = 'command'
  /** `ui-commands` NÃO declara `order` ⇒ 0 (service.ts:117-125). */
  readonly order = 0
  /** Catálogo do Host: nome → descritor (`input` = leadingInput). */
  readonly catalog = new Map<string, { readonly input?: object }>()
  /** `ensureReady` injetável: resolve (padrão) ou rejeita (catálogo frio). */
  ensureReady: () => Promise<void> = async (): Promise<void> => {}
  /** Efeito colateral do token NU executado por ESTE plugin (`command/run`). */
  loggedCommandRun = false
  /** Quantas vezes o `matchEnter` foi consultado (espião). */
  enterCalls = 0
  /** Quantas vezes o `matchSpace` foi consultado (espião). */
  spaceCalls = 0

  /** Claim fake da fonte `command` (o conteúdo não importa). */
  private claim(): ClaimLike {
    return { name: 'command', token: '/command ', submit: async () => ({ kind: 'success' }) }
  }

  async matchEnter(
    _session: { readonly sessionId: string },
    line: string,
    _signal: AbortSignal,
    _envelope: { readonly attachments: number },
  ): Promise<Outcome> {
    this.enterCalls += 1
    const trimmed = line.trim()
    if (!trimmed.startsWith('/')) return undefined
    const ws = trimmed.search(/\s/u)
    const token = ws === -1 ? trimmed : trimmed.slice(0, ws)
    const bare = ws === -1
    const typedName = token.slice(1)
    if (typedName === '') return undefined
    // alpha.3: `await ensureReady()` ANTES de consultar o catálogo.
    await this.ensureReady()
    const desc = this.catalog.get(typedName)
    if (desc === undefined) return undefined
    if (desc.input !== undefined) return { claim: this.claim() }
    if (!bare) return undefined
    this.loggedCommandRun = true
    return 'handled'
  }

  matchSpace(_session: { readonly sessionId: string }, token: string): Outcome {
    this.spaceCalls += 1
    const desc = this.catalog.get(token.replace(/^\//u, ''))
    return desc?.input === undefined ? undefined : { claim: this.claim() }
  }
}

/** Harness do teste: fontes falsas + fonte REAL do plugin sobre stores reais. */
interface Harness {
  readonly triggers: FakeInputTriggers
  readonly ours: ReturnType<typeof createBtwSource>
  readonly command: FakeCommandSource
  readonly remote: FakeBtwRemote
  readonly stores: BtwStores
}

/**
 * Cria a fonte `/btw` REAL (stores reais sobre o Remote falso) e registra as
 * fontes na ordem pedida.
 * @param order - ordem de REGISTRO das fontes.
 * @param configure - ajustes do catálogo/ensureReady do `command`.
 * @returns o harness.
 */
function createHarness(
  order: 'command-first' | 'ours-first',
  configure: (command: FakeCommandSource) => void = () => {},
): Harness {
  const remote = new FakeBtwRemote()
  let counter = 0
  const stores = new BtwStores({
    remote,
    newId: (): string => {
      counter += 1
      return `req-${counter}`
    },
    t: translate,
    ackTimeoutMs: 15_000,
  })
  const deps: BtwSourceDeps = {
    stores,
    t: translate,
    isSubagent: () => false,
    maxQuestionChars: MAX_QUESTION,
  }
  const ours = createBtwSource(deps)
  const command = new FakeCommandSource()
  configure(command)
  const triggers = new FakeInputTriggers()
  const sources: SourceLike[] = order === 'command-first' ? [command, ours] : [ours, command]
  for (const source of sources) triggers.registerSource(source)
  return { triggers, ours, command, remote, stores }
}

/** Extrai o claim de um outcome (falha com mensagem clara quando não veio). */
function claimOf(outcome: unknown): ClaimLike {
  if (!isClaim(outcome)) assert.fail(`o outcome deveria trazer um claim: ${String(outcome)}`)
  return outcome.claim
}

test('SO1a [command, dsh-btw] catálogo SEM btw: as 3 linhas /btw são NOSSAS e nada grava command/run', async () => {
  const harness = createHarness('command-first')
  for (const line of ['/btw pergunta', '/btw', '/btw   ']) {
    const outcome = await harness.triggers.adjudicate(line, ENVELOPE)
    const claim = claimOf(outcome)
    assert.equal(claim.name, 'btw', `linha ${JSON.stringify(line)} deve ser reclamada por nós`)
    const submitted = await claim.submit(line.slice(4).trim())
    assert.deepEqual(submitted, { kind: 'success' }, 'o submit resolve no ACK')
  }
  // `/btw` vazio reabre (0 asks); `/btw pergunta` abre 1 — total 1.
  assert.equal(harness.remote.asks.length, 1, 'só a linha com pergunta chama o Host')
  assert.equal(harness.command.loggedCommandRun, false, 'NENHUM command/run gerado')
  assert.equal(harness.command.enterCalls, 3, 'a fonte command foi consultada primeiro e devolveu undefined')
})

test('SO1b [dsh-btw, command] mesmos resultados: command NUNCA é consultado', async () => {
  const harness = createHarness('ours-first')
  for (const line of ['/btw pergunta', '/btw', '/btw   ']) {
    const claim = claimOf(await harness.triggers.adjudicate(line, ENVELOPE))
    assert.equal(claim.name, 'btw')
    assert.deepEqual(await claim.submit(line.slice(4).trim()), { kind: 'success' })
  }
  assert.equal(harness.command.enterCalls, 0, 'a ordem de registro nos protege: command nem é polled')
  assert.equal(harness.command.loggedCommandRun, false)
  assert.equal(harness.remote.asks.length, 1)
})

test('SO2 [dsh-btw, command(ensureReady REJEITANDO)]: a ordem de registro resolve a linha a nosso favor', async () => {
  const harness = createHarness('ours-first', (command) => {
    command.ensureReady = async () => { throw new Error('commands.list failed (catálogo frio)') }
  })
  const claim = claimOf(await harness.triggers.adjudicate('/btw x', ENVELOPE))
  assert.equal(claim.name, 'btw', 'o /btw é nosso mesmo com o catálogo do command quebrado')
  assert.equal(harness.command.enterCalls, 0)
  // Limite CONHECIDO (documentado): na ordem inversa [command, dsh-btw] a
  // rejeição do ensureReady do command rejeita a adjudicação ANTES de nós —
  // é o W7b de F2-03 (source-machine.test.ts), não repetido aqui.
})

test('SO3a colisão com Host /btw COM input: o command (registrado antes) leva a linha — ordem de poll não é controlável', async () => {
  const harness = createHarness('command-first', (command) => {
    command.catalog.set('btw', { input: { hint: 'do outro plugin' } })
  })
  const outcome = await harness.triggers.adjudicate('/btw x', ENVELOPE)
  assert.equal(claimOf(outcome).name, 'command', 'o outro plugin /btw com input vence na linha colada')
  assert.equal(harness.command.enterCalls, 1)
  assert.equal(harness.command.loggedCommandRun, false, 'a colisão foi resolvida por CLAIM, não por execução')
  // O plugin SÓ controla o `order` (Espaço/chip) — ver SO3c; o Enter sem chip
  // segue a ordem de registro e o README da F5-06 deve mandar desativar o rival.
})

test('SO3b colisão SEM input (token nu): /btw é EXECUTADO pelo outro plugin; nosso submit nunca é chamado', async () => {
  const harness = createHarness('command-first', (command) => {
    command.catalog.set('btw', {})
  })
  const outcome = await harness.triggers.adjudicate('/btw', ENVELOPE)
  assert.equal(outcome, 'handled', 'o token nu vira execução no outro plugin')
  assert.equal(harness.command.loggedCommandRun, true, "é o command/run do OUTRO plugin (efeito dele, não nosso)")
  assert.equal(harness.remote.asks.length, 0, 'nosso submit nunca rodou')
  assert.equal(isClaim(outcome), false)
})

test('SO3c matchSpace(/btw) devolve o NOSSO claim nas DUAS ordens de registro', () => {
  for (const order of ['command-first', 'ours-first'] as const) {
    const harness = createHarness(order, (command) => {
      command.catalog.set('btw', { input: {} })
    })
    assert.equal(harness.ours.order, -10, 'order negativo é o que vence o Espaço')
    const claim = claimOf(harness.triggers.onSpace('/btw'))
    assert.equal(claim.name, 'btw', `ordem ${order}: o chip /btw é SEMPRE nosso`)
    assert.equal(harness.command.spaceCalls, 0, `ordem ${order}: o rival nem é consultado no Espaço`)
    assert.equal(harness.command.loggedCommandRun, false)
  }
})

/** Casa do dock com a semântica REAL do slot: id repetido SUBSTITUI a célula. */
class FakeSlots {
  /** Células por id (`id → dono`). */
  readonly cells = new Map<string, string>()

  /**
   * Registra uma célula; id repetido SUBSTITUI (não lança, um disposer antigo
   * não remove a célula nova).
   * @param id - id estável da célula.
   * @param owner - dono da célula (diagnóstico).
   * @returns o disposer desta célula.
   */
  register(id: string, owner: string): () => void {
    const cell = { id, owner }
    this.cells.set(id, owner)
    return (): void => {
      if (this.cells.get(cell.id) === owner) this.cells.delete(cell.id)
    }
  }

  /**
   * Dono atual de uma célula.
   * @param id - id da célula.
   * @returns o dono, ou `undefined` quando não existe.
   */
  ownerOf(id: string): string | undefined {
    return this.cells.get(id)
  }
}

/** Contribuição Typert falsa (o conteúdo não importa à montagem). */
const CONTRIBUTION = { package: 'dsh-btw-sidecar' }

/** Carrega `mountBtw` pelo transpilador real do cliente. */
async function loadMount(): Promise<(ctx: unknown, contribution: unknown, options?: unknown) => Promise<() => Promise<void>>> {
  const loaded = await loadClient<{
    mountBtw: (ctx: unknown, contribution: unknown, options?: unknown) => Promise<() => Promise<void>>
  }>('src/client/mount.ts')
  return loaded.mountBtw
}

test('SO4a ids do plugin (dock/fonte/locale) usam o prefixo dsh-btw e nunca o genérico btw', async (t) => {
  const fake = createFakeCtx()
  t.after(() => fake.restore())
  const mountBtw = await loadMount()
  const dispose = await mountBtw(fake.ctx, CONTRIBUTION)
  try {
    const dock = fake.slots.registrations[0]
    assert.ok(dock !== undefined, 'célula do dock registrada')
    const dockId = String(dock.options['id'])
    const source = fake.inputTriggers.sources[0] as { readonly name?: unknown }
    const ourIds = [dockId, String(source.name), NS]
    assert.deepEqual(ourIds, ['dsh-btw', 'dsh-btw', 'dsh-btw'], 'os três registros usam o mesmo prefixo')
    for (const generic of GENERIC_RIVAL_IDS) {
      for (const id of ourIds) assert.notEqual(id, generic, `o id genérico "${generic}" NÃO é nosso`)
    }
    // Semântica real do slot: células de ids DIFERENTES coexistem (sem colisão
    // com os nomes genéricos prováveis de outros plugins `/btw`).
    const slots = new FakeSlots()
    for (const id of GENERIC_RIVAL_IDS) assert.doesNotThrow(() => slots.register(id, 'rival'))
    assert.doesNotThrow(() => slots.register(dockId, 'dsh-btw-sidecar'))
    assert.equal(slots.cells.size, GENERIC_RIVAL_IDS.length + 1)
    assert.equal(slots.ownerOf('btw'), 'rival', "o nome genérico 'btw' pertence ao rival")
    assert.equal(slots.ownerOf(dockId), 'dsh-btw-sidecar')
    assert.equal(fake.warnings.length, 0)
  } finally {
    await dispose()
  }
})

test('SO4b rival registra o id dsh-btw DEPOIS (substitui, sem exceção) e fonte ocupada degrada sem command/*', async (t) => {
  // (1) Semântica do slot: um 2º plugin que registra `dsh-btw` depois SUBSTITUI
  // a célula do nosso cartão, sem exceção (documentado no relatório).
  const slots = new FakeSlots()
  const disposeOurs = slots.register('dsh-btw', 'dsh-btw-sidecar')
  assert.doesNotThrow(() => slots.register('dsh-btw', 'outro-plugin-dsh-btw'))
  assert.equal(slots.ownerOf('dsh-btw'), 'outro-plugin-dsh-btw')
  disposeOurs()
  assert.equal(slots.ownerOf('dsh-btw'), 'outro-plugin-dsh-btw', 'o disposer antigo não apaga a célula nova')

  // (2) A fonte `dsh-btw` já ocupada: `mountBtw` degrada com UM aviso, sem
  // lançar, sem tocar o cartão e sem gerar NENHUM `command/*` (M6 de F2-02).
  const fake = createFakeCtx()
  t.after(() => fake.restore())
  fake.inputTriggers.sources.push({ trigger: '/', name: 'dsh-btw' })
  const warnings: string[] = []
  const mountBtw = await loadMount()
  const dispose = await mountBtw(fake.ctx, CONTRIBUTION, { warn: (line: string) => { warnings.push(line) } })
  try {
    assert.equal(warnings.length, 1, 'UM aviso de degradação')
    assert.equal(fake.slots.registrations.length, 0, 'o cartão não ocupou o id')
    assert.equal(fake.inputTriggers.sources.length, 1, 'a fonte do outro plugin fica intacta')
    assert.equal(fake.remote.asks.length, 0, 'nenhum ask (e nenhum command/*) gerado')
    assert.equal(fake.locale.disposed, 1, 'o registro de locale foi desfeito')
    await assert.doesNotReject(async () => { await dispose() })
    assert.equal(fake.mountDisposes(), 1, 'o disposer segue válido')
  } finally {
    // o `t.after` restaura o console; nada mais a soltar aqui
  }
})
