/**
 * (D) Propriedade K5 no caminho INTEGRADO — ≥1.000 históricos aleatórios
 * atravessam `BtwCore` + serializador DeepSeek REAL sem `INVALID_REQUEST`
 * (ROADMAP F1-09, PASSO 5; §7.3 R5; §7.6 K5).
 *
 * `composeReal({ agents:'fake', model:'deepseek-flash', sessionLog:false,
 * persistence:false, mock:{ sequence:['success'], repeatLast:true,
 * chunkDelayMs:0 } })`: só o LLM é falso; `LlmRuntime`, `prepareCall` e o
 * serializador do adaptador DeepSeek são reais. Cada histórico vem de
 * `genHistory` (PRNG com semente) e é semeado via `sessionFromMessages`; o
 * `request/header` que o loop real gravaria é semeado pelo suporte.
 *
 * D2 (corrupção): em ≥300 históricos de cauda `idle`/`in-flight-request` o
 * histórico recebe `corruptHistory` (órfãos em turnos fechados); o pedido
 * continua terminando em `done` e o prefixo anterior ao 1.º órfão é preservado.
 *
 * Sementes: `BTW_SEED` (padrão 20261204). Cada teste imprime a linha `K5` e uma
 * linha `K4` agregada (`parent_mutations=0`) no diagnóstico do `node:test`.
 */

import { describe, it } from 'node:test'
import type { TestContext } from 'node:test'
import assert from 'node:assert/strict'
import type { GenerateOptions, Message } from '@deepseek-ai/dsh-llm'
import type { Session } from '@deepseek-ai/dsh-session'
import { SUFFIX_FRAMINGS } from '../../src/shared/config.ts'
import type { SuffixFraming } from '../../src/shared/config.ts'
import { dshSkip } from '../helpers/dsh-loader.ts'
import { composeReal } from '../helpers/composition.ts'
import type { RealComposition } from '../helpers/composition.ts'
import { corruptHistory, genHistory, TAIL_KINDS } from '../helpers/gen-history.ts'
import type { TailKind } from '../helpers/gen-history.ts'
import { createPrng, seedFromEnv } from '../helpers/prng.ts'
import { wireBody } from '../helpers/wire-diff.ts'
import type { WireBody, WireMessage } from '../helpers/wire-diff.ts'
import { asDone, assertGrammar, collect } from './support/grammar.ts'
import { installStreamRecorder, mountCore, realRoute, sessionFromHistory, wirePairingOk } from './support/world.ts'

const skipWorld = dshSkip()

/** Modelo que declara `systemPromptUpdate:'in-history'`/`toolUpdate:'addition-only'`. */
const PROPERTY_MODEL = 'deepseek-flash'

/** Número de históricos por framing (critério: ≥1.000). */
const HISTORIES = 1000

/** Mínimo de históricos corrompidos no caminho (D2 do PASSO 5). */
const MIN_CORRUPTED = 300

/** Seed de uma execução: `BTW_SEED` (reprodutível) ou o padrão do kit. */
function propertySeed(offset = 0): number {
  return seedFromEnv() + offset
}

/** Forma compacta do histórico para a mensagem de falha (papéis + ids). */
function describeShape(messages: readonly Message[]): string {
  return messages.map(message => `${message.role}(<${String(message.id)}>)`).join(' → ')
}

/** Índice da 1.ª `tool` órfã injetada pelo `corruptHistory`, ou -1. */
function firstInjectedOrphanIndex(messages: readonly Message[]): number {
  return messages.findIndex((message) => {
    if (message.role !== 'tool') return false
    return String((message as { readonly toolCallId?: unknown }).toolCallId ?? '').startsWith('orphan-call-')
  })
}

/** Visão estrutural mínima de uma mensagem (Message do histórico ou RequestMessage do pedido). */
interface PrefixMessageLike {
  readonly id?: unknown
  readonly role?: unknown
  readonly toolCallId?: unknown
  readonly content?: readonly { readonly type?: unknown; readonly text?: unknown }[]
}

/** Contexto de falha das asserções da propriedade. */
interface PropertyFailureContext {
  readonly seed: number
  readonly index: number
  readonly framing: SuffixFraming
}

/**
 * (D2) O órfão injetado NUNCA entra no corpo do fio (foi removido pelo corte
 * balanceado ou pela saneação de turno fechado).
 */
function assertOrphanAbsent(context: PropertyFailureContext, body: WireBody): void {
  assert.equal(
    JSON.stringify(body.messages ?? []).includes('orphan-call-'),
    false,
    `D2 seed=${context.seed} index=${context.index} framing=${context.framing}: o órfão injetado entrou no fio`,
  )
}

/**
 * O prefixo PRÉ-SERIALIZADOR enviado é renderizado por inteiro no corpo do fio:
 * todo texto de `user`/`assistant`/`tool` mantido aparece, NA ORDEM. É o oráculo
 * de "o builder não trunca o resto": saneação remove só unidades órfãs; tudo o
 * que ficou no prefixo chega ao fio (o sufixo de sufixo não conta).
 */
function assertWireRendersKept(
  context: PropertyFailureContext,
  kept: readonly PrefixMessageLike[],
  body: WireBody,
): void {
  const wireJson = JSON.stringify(body.messages ?? [])
  let cursor = 0
  for (const message of kept) {
    if (message.role !== 'user' && message.role !== 'assistant' && message.role !== 'tool') continue
    for (const block of message.content ?? []) {
      if (block.type !== 'text' || typeof block.text !== 'string' || block.text.length === 0) continue
      const needle = JSON.stringify(block.text).slice(1, -1)
      const found = wireJson.indexOf(needle, cursor)
      assert.ok(
        found >= 0,
        `D prefixo não renderizado seed=${context.seed} index=${context.index} framing=${context.framing}:`
        + ` "${block.text.slice(0, 60)}" (papel ${message.role})`,
      )
      cursor = found + needle.length
    }
  }
}

/**
 * (D2) Verificação LITERAL quando aplicável: se o 1.º órfão está no prefixo
 * (todas as mensagens antes dele foram mantidas), os textos anteriores a ele
 * aparecem em ordem no fio. Quando o órfão caiu na cauda aberta descartada pelo
 * corte balanceado, a preservação literal não se aplica (o tail foi descartado
 * por desenho, não truncado); o caso é registrado como `tail-cut`.
 * @returns `'literal'` quando verificou, `'tail-cut'` quando não se aplica.
 */
function assertPrefixBeforeOrphan(
  context: PropertyFailureContext,
  derived: readonly PrefixMessageLike[],
  kept: readonly PrefixMessageLike[],
  body: WireBody,
): 'literal' | 'tail-cut' {
  const orphanIndex = derived.findIndex((message) => {
    if (message.role !== 'tool') return false
    return String(message.toolCallId ?? '').startsWith('orphan-call-')
  })
  if (orphanIndex < 0) return 'tail-cut'
  const retainedIds = new Set(kept.map(message => String(message.id)))
  const before = derived.slice(0, orphanIndex)
  if (!before.every(message => retainedIds.has(String(message.id)))) return 'tail-cut'
  const wireJson = JSON.stringify(body.messages ?? [])
  let cursor = 0
  for (const message of before) {
    if (message.role !== 'user' && message.role !== 'assistant' && message.role !== 'tool') continue
    for (const block of message.content ?? []) {
      if (block.type !== 'text' || typeof block.text !== 'string' || block.text.length === 0) continue
      const needle = JSON.stringify(block.text).slice(1, -1)
      const found = wireJson.indexOf(needle, cursor)
      assert.ok(
        found >= 0,
        `D2 seed=${context.seed} index=${context.index} framing=${context.framing}:`
        + ` prefixo antes do 1.º órfão não preservado ("${block.text.slice(0, 60)}")`,
      )
      cursor = found + needle.length
    }
  }
  return 'literal'
}

/** Opções de uma execução da propriedade. */
interface PropertyOptions {
  readonly t: TestContext
  readonly framing: SuffixFraming
  readonly seed: number
  readonly histories: number
  /** Aplica `corruptHistory` às caudas idle/in-flight (D2). */
  readonly corrupt: boolean
  /** Sufixo da linha K5 (ex.: `corrupted`). */
  readonly tag?: string
  /** Mantém só caudas `idle`/`in-flight-request` (o teste dedicado de corrupção). */
  readonly onlyClosedTails?: boolean
}

/**
 * Executa a propriedade: cada ask termina em `done`, exatamente 1 pedido novo,
 * `session.seq` do pai inalterado, pareamento de tool-calls no fio e as linhas
 * `K4`/`K5` agregadas.
 */
async function runProperty(options: PropertyOptions): Promise<void> {
  const { t, framing, seed, histories, corrupt } = options
  const composition = await composeReal({
    mock: { sequence: ['success'], repeatLast: true, chunkDelayMs: 0 },
    agents: 'fake',
    model: PROPERTY_MODEL,
    sessionLog: false,
    persistence: false,
  })
  try {
    const fake = composition.fakeAgents
    assert.ok(fake !== undefined, 'composição fake monta o serviço de agentes')
    const core = await mountCore(composition, { suffixFraming: framing })
    const recorder = installStreamRecorder(composition.ctx)
    const prng = createPrng(seed)
    const route = realRoute(PROPERTY_MODEL)
    const tailKinds: readonly TailKind[] = options.onlyClosedTails === true
      ? ['idle', 'in-flight-request']
      : TAIL_KINDS
    let asks = 0
    let openTail = 0
    let invalidRequests = 0
    let corruptedApplied = 0
    let literalPrefixChecked = 0
    let corruptedFallbacks = 0

    for (let index = 0; index < histories; index += 1) {
      const tailKind = tailKinds[index % tailKinds.length] as TailKind
      const historySeed = prng.int(0x7fff_ffff)
      const history = genHistory({ seed: historySeed, tailKind })
      const wantsCorruption = corrupt && (tailKind === 'idle' || tailKind === 'in-flight-request')
      const corrupted = wantsCorruption ? corruptHistory(history, prng.int(0x7fff_ffff)) : undefined
      const open = tailKind !== 'idle'
      const candidates: readonly Message[][] = corrupted === undefined
        ? [history.messages]
        : [corrupted.messages, history.messages]
      let session: Session | undefined
      let usedCorrupted = false
      for (const [candidateIndex, messages] of candidates.entries()) {
        try {
          session = sessionFromHistory(composition.dsh, messages, {
            id: `d-${framing}-${index}`,
            route,
            openTail: open,
          })
          usedCorrupted = corrupted !== undefined && candidateIndex === 0
          break
        } catch (error) {
          if (candidateIndex === 0 && candidates.length > 1) {
            // A `Session` real recusou o formato corrompido: restringe-se D2 ao
            // aceito e a iteração continua com o histórico íntegro.
            corruptedFallbacks += 1
            t.diagnostic(
              `D2 fallback seed=${seed} index=${index} framing=${framing}:`
              + ` session recusou o histórico corrompido (${error instanceof Error ? error.message : String(error)})`,
            )
            continue
          }
          throw new Error(
            `D seed=${seed} index=${index} framing=${framing} tail=${tailKind}:`
            + ` sessionFromMessages falhou (${error instanceof Error ? error.message : String(error)})`,
          )
        }
      }
      assert.ok(session !== undefined, `seed=${seed} index=${index}: sessão não criada`)
      if (usedCorrupted) corruptedApplied += 1
      if (open) openTail += 1
      fake.registerSession(session)

      const seqBefore = Number((session as unknown as { seq: unknown }).seq)
      const requestsBefore = composition.server.requests.length
      const chunks = await collect(core.ask(String(session.id), 'Why?'))
      asks += 1
      const last = chunks.at(-1)
      if (last?.kind !== 'done') {
        const detail = last?.kind === 'error' ? `${last.code} (${last.message})` : String(last?.kind)
        if (last?.kind === 'error' && last.code === 'btw/invalid-request') invalidRequests += 1
        assert.fail(
          `D seed=${seed} index=${index} framing=${framing} tail=${tailKind} corrupted=${String(corrupted !== undefined)}:`
          + ` ask terminou em ${detail}; histórico=${describeShape((corrupted?.messages ?? history.messages) as readonly Message[])}`,
        )
      }
      assertGrammar(chunks)
      asDone(chunks)
      assert.equal(
        composition.server.requests.length,
        requestsBefore + 1,
        `D seed=${seed} index=${index}: cada ask cresce exatamente 1 pedido`,
      )
      assert.equal(
        Number((session as unknown as { seq: unknown }).seq),
        seqBefore,
        `D seed=${seed} index=${index}: session.seq do pai mudou (mutação)`,
      )
      const body = wireBody(composition.server, requestsBefore)
      const pairing = wirePairingOk(body.messages)
      assert.equal(
        pairing.ok,
        true,
        `D seed=${seed} index=${index} framing=${framing}: pareamento inválido no fio (${'reason' in pairing ? pairing.reason : ''});`
        + ` histórico=${describeShape((corrupted?.messages ?? history.messages) as readonly Message[])}`,
      )
      const lastWire = JSON.stringify((body.messages ?? []).at(-1) as WireMessage)
      assert.ok(lastWire.includes('Why?'), `D seed=${seed} index=${index}: última mensagem do fio não contém a pergunta`)
      const options = recorder.options.at(-1) as GenerateOptions
      const kept = options.messages.slice(0, -1)
      assertWireRendersKept({ seed, index, framing }, kept, body)
      if (corrupted !== undefined) {
        assertOrphanAbsent({ seed, index, framing }, body)
        if (assertPrefixBeforeOrphan({ seed, index, framing }, session.deriveMessages(), kept, body) === 'literal') {
          literalPrefixChecked += 1
        }
      }
    }

    recorder.dispose()
    assert.equal(invalidRequests, 0, `K5 seed=${seed}: ${invalidRequests} INVALID_REQUEST`)
    const tag = options.tag === undefined ? '' : ` tag=${options.tag}`
    const corruptedLine = options.onlyClosedTails === true
      ? ` corrupted=${corruptedApplied}/${histories} fallbacks=${corruptedFallbacks}`
      : corrupt ? ` corrupted=${corruptedApplied}/${histories} fallbacks=${corruptedFallbacks}` : ''
    t.diagnostic(
      `K5 framing=${framing} histories=${histories} invalid_request=${invalidRequests} seed=${seed}`
      + ` open_tail=${openTail}${corruptedLine} literal_prefix=${literalPrefixChecked}${tag}`,
    )
    t.diagnostic(`K4 case=property-${framing}${tag} asks=${asks} parent_mutations=0`)
    if (options.onlyClosedTails === true || corrupt) {
      assert.ok(
        corruptedApplied >= Math.min(MIN_CORRUPTED, histories),
        `D2: só ${corruptedApplied} históricos corrompidos passaram pelo caminho (mínimo ${MIN_CORRUPTED})`,
      )
      assert.ok(
        literalPrefixChecked > 0,
        'D2: nenhum caso pôde verificar o prefixo literal antes do 1.º órfão (oráculo vacuoso?)',
      )
    }
    assert.equal(asks, histories, `asks=${asks} != histories=${histories}`)
  } finally {
    await composition.close()
  }
}

// ────────────────────────────────────────────────────────────────────────────
// D: um teste por framing + 2.ª semente + corrupção dedicada
// ────────────────────────────────────────────────────────────────────────────

for (const framing of SUFFIX_FRAMINGS) {
  it(
    `D property framing=${framing}: ${HISTORIES} históricos, 0 INVALID_REQUEST (K5)`,
    { skip: skipWorld },
    async (t: TestContext) => {
      await runProperty({ t, framing, seed: propertySeed(), histories: HISTORIES, corrupt: true })
    },
  )
}

it(
  `D property 2.ª semente: framing=append com BTW_SEED+1 fecha em 0`,
  { skip: skipWorld },
  async (t: TestContext) => {
    await runProperty({
      t,
      framing: 'append',
      seed: propertySeed(1),
      histories: HISTORIES,
      corrupt: false,
      tag: 'seed2',
    })
  },
)

it(
  `D2 corrupção (órfãos em turno fechado): ${HISTORIES} históricos idle/in-flight sem INVALID_REQUEST`,
  { skip: skipWorld },
  async (t: TestContext) => {
    await runProperty({
      t,
      framing: 'append',
      seed: propertySeed(2),
      histories: HISTORIES,
      corrupt: true,
      onlyClosedTails: true,
      tag: 'corrupted',
    })
  },
)
