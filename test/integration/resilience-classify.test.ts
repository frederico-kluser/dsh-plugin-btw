/**
 * Classificação TOTAL de falhas e decisão de retry do `/btw` (ROADMAP F1-08,
 * PASSO 5): tabela do PASSO 3 (um `it` por linha), mensagens de 1 linha,
 * fórmula do *backoff* com `Retry-After`, propriedade com PRNG semeado e o
 * teste de *drift* contra `LLM_FAILURE_CODES` do checkout do DSH.
 *
 * Sem `DSH_CHECKOUT` esta suíte roda inteira, menos o último `describe` (que
 * pula com motivo `DSH_CHECKOUT`). Nada aqui toca o DSH fora do *drift*.
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  CLASSIFIED_CODES,
  SIDE_RETRY_CEILING,
  SIDE_TRANSIENT_CODES,
  classifyFailure,
  decideRetry,
} from '../../src/host/retry.ts'
import type { FailureLike, RetryPolicyLike } from '../../src/host/retry.ts'
import { BTW_ERROR_CODES } from '../../src/shared/wire.ts'
import type { BtwErrorCode } from '../../src/shared/wire.ts'
import { dshSkip, loadDsh } from '../helpers/dsh-loader.ts'
import { createPrng, seedFromEnv } from '../helpers/prng.ts'

/** Linha da tabela do PASSO 3: código cru ⇒ código do fio + `retryable`. */
interface TableLine {
  readonly code: string
  readonly btw: BtwErrorCode
  readonly retryable: boolean
}

/** Tabela completa do PASSO 3 (≥ 28 linhas; os grupos cobrem os 54 códigos do DSH). */
const TABLE: readonly TableLine[] = Object.freeze([
  { code: 'ABORTED', btw: 'btw/aborted', retryable: false },
  { code: 'AUTH', btw: 'btw/provider', retryable: false },
  { code: 'MISSING_CREDENTIAL', btw: 'btw/provider', retryable: false },
  { code: 'INVALID_CREDENTIAL', btw: 'btw/provider', retryable: false },
  { code: 'ACCOUNT_SIGN_IN_REQUIRED', btw: 'btw/provider', retryable: false },
  { code: 'ACCOUNT_TOKEN_INVALID', btw: 'btw/provider', retryable: false },
  { code: 'CLIENT_UPGRADE_REQUIRED', btw: 'btw/provider', retryable: false },
  { code: 'QUOTA', btw: 'btw/provider', retryable: false },
  { code: 'ACCOUNT_QUOTA', btw: 'btw/provider', retryable: false },
  { code: 'RATE_LIMIT', btw: 'btw/provider', retryable: true },
  { code: 'SERVER', btw: 'btw/provider', retryable: true },
  { code: 'TIMEOUT', btw: 'btw/provider', retryable: true },
  { code: 'TRANSPORT', btw: 'btw/provider', retryable: true },
  { code: 'STREAM_CLOSED', btw: 'btw/provider', retryable: true },
  { code: 'EMPTY_RESPONSE', btw: 'btw/provider', retryable: true },
  { code: 'MALFORMED_RESPONSE', btw: 'btw/provider', retryable: true },
  { code: 'INVALID_RESPONSE', btw: 'btw/provider', retryable: true },
  { code: 'INVALID_TOOL_ARGUMENTS', btw: 'btw/provider', retryable: true },
  { code: 'CONTEXT_WINDOW_EXCEEDED', btw: 'btw/too-long', retryable: false },
  { code: 'IMAGE_OFFLOAD_REQUIRED', btw: 'btw/too-long', retryable: false },
  { code: 'INVALID_REQUEST', btw: 'btw/invalid-request', retryable: false },
  { code: 'MODEL_UNSUPPORTED', btw: 'btw/invalid-request', retryable: false },
  { code: 'UNKNOWN_MODEL', btw: 'btw/invalid-request', retryable: false },
  { code: 'CONTENT_REFUSED', btw: 'btw/invalid-request', retryable: false },
  { code: 'INVALID_CONFIG', btw: 'btw/invalid-request', retryable: false },
  { code: 'UNSUPPORTED_CONTENT', btw: 'btw/invalid-request', retryable: false },
  { code: 'UNSUPPORTED_OPTION', btw: 'btw/invalid-request', retryable: false },
  { code: 'UNSUPPORTED_REASONING_EFFORT', btw: 'btw/invalid-request', retryable: false },
  { code: 'INVALID_MODEL_CONTEXT', btw: 'btw/invalid-request', retryable: false },
  { code: 'INVALID_MODEL_INFO', btw: 'btw/invalid-request', retryable: false },
  { code: 'INVALID_MODEL_MAX_TOKENS', btw: 'btw/invalid-request', retryable: false },
  { code: 'INVALID_MODEL_REASONING', btw: 'btw/invalid-request', retryable: false },
  { code: 'REQUEST_EXTENSION', btw: 'btw/invalid-request', retryable: false },
  { code: 'REQUEST_HEADERS', btw: 'btw/invalid-request', retryable: false },
  { code: 'NO_ADAPTER', btw: 'btw/provider', retryable: false },
  { code: 'INVALID_ADAPTER', btw: 'btw/provider', retryable: false },
  { code: 'DUPLICATE_ADAPTER', btw: 'btw/provider', retryable: false },
  { code: 'REGISTRATION_DISPOSED', btw: 'btw/provider', retryable: false },
  { code: 'DISCOVERY_FAILED', btw: 'btw/provider', retryable: false },
  { code: 'DISCOVERY_UNSUPPORTED', btw: 'btw/provider', retryable: false },
  { code: 'NO_DISCOVERY', btw: 'btw/provider', retryable: false },
  { code: 'NO_CREDENTIAL_STORE', btw: 'btw/provider', retryable: false },
  { code: 'INVALID_CATALOG', btw: 'btw/provider', retryable: false },
  { code: 'INVALID_DIRECTORY', btw: 'btw/provider', retryable: false },
  { code: 'INVALID_DISCOVERY', btw: 'btw/provider', retryable: false },
  { code: 'DUPLICATE_DIRECTORY', btw: 'btw/provider', retryable: false },
  { code: 'DUPLICATE_DISCOVERY', btw: 'btw/provider', retryable: false },
  { code: 'PI_AI_ERROR', btw: 'btw/provider', retryable: false },
  { code: 'FILES_API', btw: 'btw/provider', retryable: false },
  { code: 'INVALID_PREPARED_CALL', btw: 'btw/internal', retryable: false },
  { code: 'INVALID_REPLAY_STATE', btw: 'btw/internal', retryable: false },
  { code: 'MODEL_SWITCH_COMPACTION_FAILED', btw: 'btw/internal', retryable: false },
  { code: 'UNSTORABLE_PROVIDER_ID', btw: 'btw/internal', retryable: false },
  { code: 'UNKNOWN', btw: 'btw/internal', retryable: false },
  { code: 'HTTP_422', btw: 'btw/invalid-request', retryable: false },
  { code: 'HTTP_500', btw: 'btw/provider', retryable: true },
  { code: 'HTTP_503', btw: 'btw/provider', retryable: true },
  { code: 'CODIGO_NOVO_DO_DSH', btw: 'btw/internal', retryable: false },
])

/** Fábrica de falha crua. */
function failure(code: string, extra: Partial<FailureLike> = {}): FailureLike {
  return { code, message: `falha ${code}\n  at foo (bar.ts:1:2)`, ...extra }
}

/** Política `normal` com os padrões do DSH (500/10 000/0,1) e `codes`. */
function policy(overrides: Partial<RetryPolicyLike> = {}): RetryPolicyLike {
  return {
    mode: 'normal',
    maxRetries: 5,
    retryableCodes: [...SIDE_TRANSIENT_CODES],
    initialDelayMs: 500,
    maxDelayMs: 10_000,
    jitterRatio: 0.1,
    ...overrides,
  }
}

/** Entrada de `decideRetry` com defaults determinísticos. */
function decide(overrides: Partial<Parameters<typeof decideRetry>[0]> = {}): ReturnType<typeof decideRetry> {
  return decideRetry({
    failure: failure('SERVER'),
    retriesDone: 0,
    policy: policy(),
    contentEmitted: false,
    aborted: false,
    random: () => 0.5,
    ...overrides,
  })
}

describe('classifyFailure: tabela do PASSO 3 (uma linha por caso)', () => {
  for (const line of TABLE) {
    it(`${line.code} ⇒ ${line.btw} (retryable=${line.retryable})`, () => {
      const classified = classifyFailure(failure(line.code))
      assert.equal(classified.code, line.btw)
      assert.equal(classified.retryable, line.retryable)
    })
  }

  it('CLASSIFIED_CODES tem os 54 códigos explícitos do DSH, sem repetição', () => {
    assert.equal(CLASSIFIED_CODES.length, 54)
    assert.equal(new Set(CLASSIFIED_CODES).size, CLASSIFIED_CODES.length)
    assert.ok(CLASSIFIED_CODES.includes('ABORTED'))
    assert.ok(CLASSIFIED_CODES.includes('RATE_LIMIT'))
    assert.ok(CLASSIFIED_CODES.includes('UNKNOWN'))
  })

  it('SIDE_TRANSIENT_CODES são exatamente os 6 transitórios da ALLOWLIST', () => {
    assert.deepEqual(
      [...SIDE_TRANSIENT_CODES],
      ['RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT', 'STREAM_CLOSED', 'EMPTY_RESPONSE'],
    )
  })

  it('toda mensagem é de 1 linha, ≤ 200 chars, sem stack/cause e com código estável válido', () => {
    for (const line of TABLE) {
      const classified = classifyFailure(failure(line.code))
      assert.ok(BTW_ERROR_CODES.includes(classified.code), `${line.code}: código de fio inválido`)
      assert.equal(classified.message.includes('\n'), false, `${line.code}: mensagem multilinha`)
      assert.equal(classified.message.includes('\t'), false, `${line.code}: tab na mensagem`)
      assert.ok(classified.message.length <= 200, `${line.code}: ${classified.message.length} chars`)
      assert.equal(classified.message.trim(), classified.message, `${line.code}: espaços nas pontas`)
      assert.doesNotMatch(classified.message, /\n\s+at /, `${line.code}: stack vazou`)
    }
  })

  it('mensagem de auth é acionável e cita o código; 429 explica a espera', () => {
    assert.match(classifyFailure(failure('AUTH')).message, /Credencial ausente ou recusada \(AUTH\)/)
    assert.match(classifyFailure(failure('RATE_LIMIT')).message, /429/)
    assert.match(classifyFailure(failure('CONTEXT_WINDOW_EXCEEDED')).message, /janela do modelo/)
  })

  it('texto do provedor em pedido inválido passa por oneLine (sem stack/quebra)', () => {
    const classified = classifyFailure({
      code: 'INVALID_REQUEST',
      message: 'recusado\n  at foo (x.ts:1:2)',
    })
    assert.equal(classified.code, 'btw/invalid-request')
    assert.equal(classified.message.includes('\n'), false)
    assert.match(classified.message, /recusado at foo/)
  })
})

describe('decideRetry: tabela de decisão e backoff', () => {
  it('RATE_LIMIT com providerRetryAfterMs 1000 ⇒ atraso do provedor (1000)', () => {
    const verdict = decide({ failure: failure('RATE_LIMIT', { providerRetryAfterMs: 1000 }), random: () => 0 })
    assert.deepEqual(verdict, { retry: true, delayMs: 1000 })
  })

  it('Retry-After 20 000 > maxDelayMs: normal não retenta; always usa o atraso local', () => {
    const rateLimited = failure('RATE_LIMIT', { providerRetryAfterMs: 20_000 })
    assert.deepEqual(decide({ failure: rateLimited }), { retry: false, reason: 'retry-after-exceeds-max' })
    assert.deepEqual(
      decide({ failure: rateLimited, policy: policy({ mode: 'always' }) }),
      { retry: true, delayMs: 500 },
    )
  })

  it('SERVER sem Retry-After ⇒ 500, 1000, 2000 e exhausted na 4.ª', () => {
    assert.deepEqual(decide({ retriesDone: 0 }), { retry: true, delayMs: 500 })
    assert.deepEqual(decide({ retriesDone: 1 }), { retry: true, delayMs: 1000 })
    assert.deepEqual(decide({ retriesDone: 2 }), { retry: true, delayMs: 2000 })
    assert.deepEqual(decide({ retriesDone: 3 }), { retry: false, reason: 'exhausted' })
  })

  it('teto próprio: maxRetries 5 ⇒ 3 retries; maxRetries 1 ⇒ 1 retry; maxRetries 0 ⇒ nenhum', () => {
    assert.equal(decide({ retriesDone: 2 }).retry, true)
    assert.deepEqual(decide({ retriesDone: 3 }), { retry: false, reason: 'exhausted' })
    assert.equal(decide({ retriesDone: 0, policy: policy({ maxRetries: 1 }) }).retry, true)
    assert.deepEqual(
      decide({ retriesDone: 1, policy: policy({ maxRetries: 1 }) }),
      { retry: false, reason: 'exhausted' },
    )
    assert.deepEqual(
      decide({ retriesDone: 0, policy: policy({ maxRetries: 0 }) }),
      { retry: false, reason: 'exhausted' },
    )
    assert.deepEqual(
      decide({ retriesDone: 0, policy: policy({ maxRetries: undefined }) }),
      { retry: false, reason: 'exhausted' },
    )
  })

  it('modo always: ignora maxRetries mas fica no teto 3 (4 chamadas no pior caso)', () => {
    const always = policy({ mode: 'always' })
    assert.equal(decide({ retriesDone: 2, policy: always }).retry, true)
    assert.deepEqual(decide({ retriesDone: SIDE_RETRY_CEILING, policy: always }), { retry: false, reason: 'exhausted' })
  })

  it('conteúdo emitido e abort vencem qualquer código transitório', () => {
    assert.deepEqual(decide({ contentEmitted: true }), { retry: false, reason: 'content-emitted' })
    assert.deepEqual(decide({ aborted: true }), { retry: false, reason: 'aborted' })
  })

  it('AUTH/QUOTA/CONTEXT_WINDOW_EXCEEDED/HTTP_422/MALFORMED_RESPONSE/INVALID_TOOL_ARGUMENTS ⇒ non-retryable', () => {
    for (const code of [
      'AUTH',
      'QUOTA',
      'CONTEXT_WINDOW_EXCEEDED',
      'HTTP_422',
      'MALFORMED_RESPONSE',
      'INVALID_TOOL_ARGUMENTS',
    ] as const) {
      assert.deepEqual(
        decide({ failure: failure(code) }),
        { retry: false, reason: 'non-retryable' },
        `${code}: nem com a política listando tudo`,
      )
    }
  })

  it('STREAM_CLOSED só retenta se a política o listar (normal)', () => {
    const failureStream = failure('STREAM_CLOSED')
    assert.deepEqual(
      decide({ failure: failureStream, policy: policy({ retryableCodes: ['RATE_LIMIT'] }) }),
      { retry: false, reason: 'non-retryable' },
    )
    assert.deepEqual(decide({ failure: failureStream }), { retry: true, delayMs: 500 })
  })

  it('jitter: random=0 ⇒ exp·(1−j); random=1 ⇒ min(exp·(1+j), max)', () => {
    assert.deepEqual(decide({ random: () => 0 }), { retry: true, delayMs: 450 })
    assert.deepEqual(decide({ random: () => 1 }), { retry: true, delayMs: 550 })
    assert.deepEqual(decide({ retriesDone: 2, random: () => 1 }), { retry: true, delayMs: 2200 })
    const capped = policy({ initialDelayMs: 800, maxDelayMs: 1000 })
    assert.deepEqual(decide({ policy: capped, retriesDone: 1, random: () => 1 }), { retry: true, delayMs: 1000 })
  })

  it('Retry-After inválido (0/NaN/Infinity) é ignorado e a fórmula local vale', () => {
    for (const providerRetryAfterMs of [0, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.deepEqual(
        decide({ failure: failure('SERVER', { providerRetryAfterMs }) }),
        { retry: true, delayMs: 500 },
      )
    }
  })

  it('propriedade (≥ 500 casos): atraso ∈ (0, maxDelayMs] e nunca retenta acima do teto', () => {
    const prng = createPrng(seedFromEnv())
    for (let index = 0; index < 600; index += 1) {
      const initialDelayMs = 10 + prng.int(2000)
      const maxDelayMs = initialDelayMs + prng.int(20_000)
      const jitterRatio = prng.next() * 0.9
      const mode = prng.bool(0.2) ? 'always' as const : 'normal' as const
      const code = prng.pick(SIDE_TRANSIENT_CODES)
      const retriesDone = prng.int(5)
      const maxRetries = prng.int(10)
      const verdict = decideRetry({
        failure: { code, message: `falha ${code}` },
        retriesDone,
        policy: { mode, maxRetries, retryableCodes: [...SIDE_TRANSIENT_CODES], initialDelayMs, maxDelayMs, jitterRatio },
        contentEmitted: false,
        aborted: false,
        random: () => prng.next(),
      })
      const label = `caso ${index}: ${code}/${mode}/retries=${retriesDone}`
      const allowance = mode === 'always' ? SIDE_RETRY_CEILING : Math.min(maxRetries, SIDE_RETRY_CEILING)
      if (retriesDone >= allowance) {
        assert.equal(verdict.retry, false, `${label}: retentou além do teto`)
        continue
      }
      assert.equal(verdict.retry, true, `${label}: deveria retentar`)
      if (verdict.retry) {
        assert.ok(verdict.delayMs > 0, `${label}: atraso não positivo (${verdict.delayMs})`)
        assert.ok(verdict.delayMs <= maxDelayMs, `${label}: atraso ${verdict.delayMs} > max ${maxDelayMs}`)
      }
    }
  })
})

describe('drift do DSH: LLM_FAILURE_CODES × classifyFailure/decideRetry', { skip: dshSkip(['llm']) }, () => {
  it('todo código do checkout tem regra explícita e só os 6 transitórios podem retentar', async () => {
    const dsh = await loadDsh(['llm'])
    const codes = Object.keys(dsh.llm.LLM_FAILURE_CODES)
    assert.ok(codes.length >= 50, `esperava o catálogo do checkout (veio ${codes.length})`)
    const missing = codes.filter(code => !CLASSIFIED_CODES.includes(code))
    assert.deepEqual(missing, [], `códigos do DSH SEM regra explícita em CLASSIFIED_CODES: ${missing.join(', ')}`)
    const retryable: string[] = []
    for (const code of codes) {
      const classified = classifyFailure({ code, message: `falha ${code}` })
      assert.ok(BTW_ERROR_CODES.includes(classified.code), `${code}: ${classified.code} não é BtwErrorCode`)
      const verdict = decideRetry({
        failure: { code, message: `falha ${code}` },
        retriesDone: 0,
        policy: policy({ retryableCodes: codes }),
        contentEmitted: false,
        aborted: false,
        random: () => 0.5,
      })
      if (verdict.retry) retryable.push(code)
    }
    assert.deepEqual(
      retryable.sort(),
      [...SIDE_TRANSIENT_CODES].sort(),
      'decideRetry só pode retentar a ALLOWLIST mesmo com a política listando TODOS os códigos',
    )
  })
})
