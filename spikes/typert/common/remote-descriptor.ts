/**
 * Plano B: descritor Remote MANUAL, sem gerador Typert.
 *
 * O Host continua sendo o mesmo `BtwSidecarService` compilado sem minificação
 * (o Gateway cai no fallback SRC, que lê os nomes dos parâmetros de
 * `Function.prototype.toString`); o cliente recebe este
 * `createTypertRemoteInfo(spec, z)` montável, com codecs *strict* — o cliente
 * do DSH RECUSA montar descritor sem codec strict (`client/index.ts:816-817`).
 *
 * O teste de paridade (`plan-b/parity.test.mjs`) compara este descritor com o
 * artefato BUILD do Host e é o que impede o descritor de derivar em silêncio.
 */

import { z } from 'zod'
import { createTypertRemoteInfo } from '@deepseek-ai/dsh-typert-protocol/remote-info'
import type {
  TypertRemoteCodecSpec,
  TypertRemoteMethodSpec,
  TypertRemoteSpec,
} from '@deepseek-ai/dsh-typert-protocol'

/** Um codec strict com fábrica preguiçosa (o formato que o cliente exige). */
function codec(typeSymbol: string, create: () => z.ZodType): TypertRemoteCodecSpec {
  return { mode: 'strict', typeSymbol, create }
}

const stringCodec = (symbol: string): TypertRemoteCodecSpec => codec(symbol, () => z.string())
const numberCodec = (symbol: string): TypertRemoteCodecSpec => codec(symbol, () => z.number())

const usageSchema = (): z.ZodType => z.object({
  inputTokens: z.number(),
  cacheReadTokens: z.number(),
  cacheWriteTokens: z.number(),
  outputTokens: z.number(),
  cacheHitRatio: z.number().nullable(),
  costUsd: z.number().nullable(),
})

const exchangeSchema = (): z.ZodType => z.object({
  id: z.string(),
  question: z.string(),
  answer: z.string(),
  reasoning: z.string().optional(),
  at: z.string(),
  usage: usageSchema().optional(),
  degraded: z.union([z.literal('tool-call-attempt'), z.literal('max-tokens')]).optional(),
  openTurn: z.boolean(),
})

/** União JSON de BtwChunk — o codec que a amostra de cada `kind` exercita. */
const chunkSchema = (): z.ZodType => z.union([
  z.object({
    kind: z.literal('accepted'),
    exchangeId: z.string(),
    openTurn: z.boolean(),
    route: z.object({ provider: z.string(), model: z.string(), effort: z.string().optional() }),
  }),
  z.object({ kind: z.literal('reasoning-delta'), text: z.string() }),
  z.object({ kind: z.literal('text-delta'), text: z.string() }),
  z.object({
    kind: z.literal('degraded'),
    reason: z.union([z.literal('tool-call-attempt'), z.literal('max-tokens')]),
  }),
  z.object({ kind: z.literal('usage'), usage: usageSchema() }),
  z.object({ kind: z.literal('done'), exchange: exchangeSchema() }),
  z.object({ kind: z.literal('error'), code: z.string(), message: z.string(), retryable: z.boolean() }),
])

const requestSchema = (): z.ZodType => z.object({ question: z.string(), clientRequestId: z.string() })
const requestStrictSchema = (): z.ZodType => z.strictObject({ question: z.string(), clientRequestId: z.string() })

const statusSchema = (): z.ZodType => z.object({
  enabled: z.boolean(),
  compat: z.union([z.literal('ok'), z.literal('degraded')]),
  busy: z.boolean(),
  persistence: z.union([z.literal('memory'), z.literal('none'), z.literal('private-jsonl')]),
  promotion: z.union([z.literal('available'), z.literal('unavailable')]),
})

const promoteSchema = (): z.ZodType => z.object({ childId: z.string(), name: z.string() })
const startSchema = (): z.ZodType => z.object({ exchangeId: z.string() })
const unarySchema = (): z.ZodType => z.object({ ok: z.literal(true) })
const watchItemSchema = (): z.ZodType => z.object({
  kind: z.union([z.literal('baseline'), z.literal('live')]),
  seq: z.number(),
  count: z.number(),
  at: z.number(),
})
const probeLogSchema = (): z.ZodType => z.object({}).passthrough()

/** Códigos de erro do namespace `btw` (o Host é quem os lança). */
export const BTW_ERROR_CODES = [
  'btw/busy',
  'btw/invalid-request',
  'btw/aborted',
  'btw/internal',
] as const

function method(spec: Omit<TypertRemoteMethodSpec, 'service' | 'invocation'>): TypertRemoteMethodSpec {
  return { service: 'btw', invocation: { kind: 'direct' }, ...spec }
}

const parameters = {
  sessionId: {
    name: 'sessionId',
    description: 'Identidade da sessão-pai (o Gateway deriva o recurso `session` daqui).',
    source: 'json' as const,
    codec: stringCodec('string#SessionId'),
    strictCodec: stringCodec('string#SessionId'),
  },
  request: {
    name: 'request',
    description: 'Pedido da pergunta lateral.',
    source: 'json' as const,
    codec: codec('BtwAskRequest', requestSchema),
    strictCodec: codec('BtwAskRequest', requestStrictSchema),
  },
  exchangeId: {
    name: 'exchangeId',
    source: 'json' as const,
    codec: stringCodec('string#ExchangeId'),
    strictCodec: stringCodec('string#ExchangeId'),
  },
  count: {
    name: 'count',
    source: 'json' as const,
    codec: numberCodec('number#Count'),
    strictCodec: numberCodec('number#Count'),
  },
  delayMs: {
    name: 'delayMs',
    source: 'json' as const,
    codec: numberCodec('number#DelayMs'),
    strictCodec: numberCodec('number#DelayMs'),
  },
}

const cancellation = { parameter: 'signal' as const }

/** Spec completo do plano B: MESMOS endpoints/parâmetros/modos do Host. */
export const TYPERT_SPEC: TypertRemoteSpec = {
  package: 'dsh-btw-spike-typert',
  methods: {
    'btw/ask': method({
      description: 'Pergunta lateral de eco (stream cancelável).',
      mode: 'stream',
      parameters: [parameters.sessionId, parameters.request],
      cancellation,
      result: codec('BtwChunk', chunkSchema),
    }),
    'btw/list': method({
      description: 'Trocas guardadas em memória.',
      parameters: [parameters.sessionId],
      result: codec('BtwExchange[]', () => z.array(exchangeSchema())),
    }),
    'btw/clear': method({
      description: 'Descarta o estado em memória da sessão.',
      parameters: [parameters.sessionId],
      result: codec('void', () => z.void()),
    }),
    'btw/status': method({
      description: 'Estado do serviço.',
      parameters: [parameters.sessionId],
      result: codec('BtwStatus', statusSchema),
    }),
    'btw/promote': method({
      description: 'Recibo da promoção `f`.',
      parameters: [parameters.sessionId, parameters.exchangeId],
      result: codec('BtwPromoteReceipt', promoteSchema),
    }),
    'btw/spikeProbe': method({
      description: 'Probe do spike.',
      parameters: [parameters.sessionId],
      result: codec('ProbeLog', probeLogSchema),
    }),
    'btw/spikeStart': method({
      description: 'Padrão (b): inicia o buffer em segundo plano.',
      parameters: [parameters.sessionId, parameters.count, parameters.delayMs],
      result: codec('SpikeStartResult', startSchema),
    }),
    'btw/spikeWatch': method({
      description: 'Padrão (b): baseline + ticks ao vivo.',
      mode: 'stream',
      parameters: [parameters.sessionId, parameters.exchangeId],
      cancellation,
      result: codec('SpikeWatchItem', watchItemSchema),
    }),
    'btw/spikeCancel': method({
      description: 'Cancela e libera o buffer do exchange.',
      parameters: [parameters.sessionId, parameters.exchangeId],
      result: codec('boolean', () => z.boolean()),
    }),
    'btw/spikeUnary': method({
      description: 'Q13 unário: o signal continua vivo ao terminar?',
      parameters: [parameters.sessionId, parameters.delayMs],
      cancellation,
      result: codec('SpikeUnaryResult', unarySchema),
    }),
  },
}

/** Contribuição montável (`ctx.remote.$mount`) do plano B. */
export const TYPERT_REMOTE = createTypertRemoteInfo(TYPERT_SPEC, z)
export default TYPERT_REMOTE

