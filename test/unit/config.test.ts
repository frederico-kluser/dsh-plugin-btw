import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  BtwConfigError,
  DEFAULT_BTW_CONFIG,
  resolveConfig,
  type BtwConfig,
} from '../../src/shared/config.ts'

const LITERAL: BtwConfig = {
  enabled: true,
  persistence: 'memory',
  privateJsonl: { ttlDays: 7, maxRecords: 500 },
  history: { maxExchanges: 20 },
  limits: {
    maxQuestionChars: 8000,
    maxAnswerBytes: 262144,
    maxActivePerSession: 1,
    maxActiveGlobal: 4,
    watchdogMs: 600000,
  },
  resilience: {
    stalledNoticeMs: 8000,
    stalledRepeatMs: 10000,
    firstChunkTimeoutMs: 180000,
  },
  model: { sideEffort: 'inherit', maxTokens: 1536 },
  providerPolicy: {
    toolChoiceNone: false,
    piAiSessionId: 'inherit',
    families: {},
    maxTokensByFamily: {},
  },
  sessionIdPolicy: 'omit',
  suffixFraming: 'append',
  expanded: 'auto',
  promotion: { enabled: true, delivery: 'parent' },
  fallbackCommand: { enabled: false, name: 'btw', maxResultChars: 4000, showUsage: false },
  allowSubagentSessions: false,
  cost: { show: true },
}

function bad(value: unknown): BtwConfigError {
  try {
    resolveConfig(value as never)
  } catch (error) {
    assert.ok(error instanceof BtwConfigError, 'deve lançar BtwConfigError')
    return error
  }
  assert.fail('resolveConfig deveria lançar BtwConfigError')
}

test('DEFAULT_BTW_CONFIG é exatamente a tabela §5.4', () => {
  assert.deepEqual(DEFAULT_BTW_CONFIG, LITERAL)
})

test('resolveConfig() / ({}) / (undefined) devolvem o padrão em objeto NOVO', () => {
  for (const value of [resolveConfig(), resolveConfig({}), resolveConfig(undefined)]) {
    assert.deepEqual(value, LITERAL)
    assert.notEqual(value, DEFAULT_BTW_CONFIG)
    assert.notEqual(value.limits, DEFAULT_BTW_CONFIG.limits)
  }
})

test('merge parcial muda só o que foi passado', () => {
  const config = resolveConfig({ limits: { watchdogMs: 60000 }, history: { maxExchanges: 5 }, persistence: 'none' })
  assert.equal(config.limits.watchdogMs, 60000)
  assert.equal(config.history.maxExchanges, 5)
  assert.equal(config.persistence, 'none')
  assert.equal(config.limits.maxQuestionChars, 8000)
  assert.equal(config.model.maxTokens, 1536)
})

test('resultado é congelado em profundidade e mutação lança TypeError', () => {
  const config = resolveConfig()
  assert.ok(Object.isFrozen(config))
  assert.ok(Object.isFrozen(config.limits))
  assert.ok(Object.isFrozen(config.privateJsonl))
  assert.throws(() => {
    ;(config as { limits: { watchdogMs: number } }).limits.watchdogMs = 1
  }, TypeError)
})

test('valores inválidos são rejeitados com o caminho exato no problema', () => {
  const cases: Array<[unknown, string]> = [
    [{ persistence: 'disk' }, 'persistence'],
    [{ history: { maxExchanges: 0 } }, 'history.maxExchanges'],
    [{ history: { maxExchanges: 101 } }, 'history.maxExchanges'],
    [{ history: { maxExchanges: 2.5 } }, 'history.maxExchanges'],
    [{ limits: { maxQuestionChars: -1 } }, 'limits.maxQuestionChars'],
    [{ limits: { maxActivePerSession: 5, maxActiveGlobal: 2 } }, 'limits.maxActivePerSession'],
    [{ model: { sideEffort: '' } }, 'model.sideEffort'],
    [{ model: { sideEffort: 'Max' } }, 'model.sideEffort'],
    [{ model: { maxTokens: 8 } }, 'model.maxTokens'],
    [{ sessionIdPolicy: 'x' }, 'sessionIdPolicy'],
    [{ suffixFraming: 'x' }, 'suffixFraming'],
    [{ expanded: 'x' }, 'expanded'],
    [{ promotion: { delivery: 'x' } }, 'promotion.delivery'],
    [{ enabled: 'yes' }, 'enabled'],
    [{ fallbackCommand: { enabled: 1 } }, 'fallbackCommand.enabled'],
    [{ fallbackCommand: { name: '' } }, 'fallbackCommand.name'],
    [{ fallbackCommand: { name: 'Btw' } }, 'fallbackCommand.name'],
    [{ fallbackCommand: { name: '/btw' } }, 'fallbackCommand.name'],
    [{ fallbackCommand: { maxResultChars: 199 } }, 'fallbackCommand.maxResultChars'],
    [{ fallbackCommand: { maxResultChars: 100001 } }, 'fallbackCommand.maxResultChars'],
    [{ fallbackCommand: { maxResultChars: 200.5 } }, 'fallbackCommand.maxResultChars'],
    [{ fallbackCommand: { showUsage: 1 } }, 'fallbackCommand.showUsage'],
    [{ privateJsonl: { ttlDays: 0 } }, 'privateJsonl.ttlDays'],
    [{ cost: { pricingOverride: { 'a/b': { offPeak: { hit: -1, miss: 0, out: 0 } } } } }, 'cost.pricingOverride.a/b.offPeak.hit'],
    [{ providerPolicy: { piAiSessionId: 'side' } }, 'providerPolicy.piAiSessionId'],
    [{ providerPolicy: { toolChoiceNone: 'yes' } }, 'providerPolicy.toolChoiceNone'],
    [{ providerPolicy: { families: { 'acme-gateway': 'mainframe' } } }, 'providerPolicy.families.acme-gateway'],
    [{ providerPolicy: { families: 'deepseek' } }, 'providerPolicy.families'],
    [{ providerPolicy: { maxTokensByFamily: { deepseek: 8 } } }, 'providerPolicy.maxTokensByFamily.deepseek'],
    [{ providerPolicy: { maxTokensByFamily: { mainframe: 100 } } }, 'providerPolicy.maxTokensByFamily.mainframe'],
    [{ providerPolicy: { toolChoiceNone: false, extra: true } }, 'providerPolicy.extra'],
    [{ limitz: {} }, 'limitz'],
    [{ limits: { watchdog: {} } }, 'limits.watchdog'],
    [{ resilience: { stalledNoticeMs: 999 } }, 'resilience.stalledNoticeMs'],
    [{ resilience: { stalledRepeatMs: 999 } }, 'resilience.stalledRepeatMs'],
    [{ resilience: { firstChunkTimeoutMs: 1000 } }, 'resilience.firstChunkTimeoutMs'],
    [{ resilience: { firstChunkTimeoutMs: 900000 } }, 'resilience.firstChunkTimeoutMs'],
    [{ resilience: { extra: true } }, 'resilience.extra'],
  ]
  for (const [value, path] of cases) {
    const error = bad(value)
    assert.equal(error.problems[0]?.path, path, `caminho do problema em ${JSON.stringify(value)}`)
    assert.match(error.message, /^Erro: .+ — Solução: .+/m)
  }
})

test('agrega múltiplos problemas numa chamada', () => {
  const error = bad({ history: { maxExchanges: 0 }, model: { maxTokens: 8 } })
  const paths = [...new Set(error.problems.map(problem => problem.path))]
  assert.deepEqual(paths.sort(), ['history.maxExchanges', 'model.maxTokens'])
})

test('raiz null, array ou string é rejeitada', () => {
  for (const value of [null, [], 'config', 42]) {
    const error = bad(value)
    assert.ok(error.problems.some(problem => problem.path === 'config'))
  }
})

test('__proto__ injetado por JSON é rejeitado e não polui Object.prototype', () => {
  const payload = JSON.parse('{"__proto__":{"enabled":false}}')
  const error = bad(payload)
  assert.ok(error.problems.some(problem => problem.path === '__proto__'))
  assert.equal(({} as { enabled?: boolean }).enabled, undefined)
})

test('pricingOverride válido é clonado, congelado e preservado', () => {
  const override = {
    'deepseek-official/deepseek-flash': {
      offPeak: { hit: 0.003, miss: 0.15, out: 0.6 },
      peak: { hit: 0.006, miss: 0.3, out: 1.2 },
    },
  }
  const config = resolveConfig({ cost: { show: false, pricingOverride: override } })
  assert.deepEqual(config.cost.pricingOverride, override)
  assert.notEqual(config.cost.pricingOverride, override)
  assert.ok(Object.isFrozen(config.cost.pricingOverride))
  assert.ok(Object.isFrozen(config.cost.pricingOverride?.['deepseek-official/deepseek-flash']))
  assert.equal(Object.isFrozen(override), false)
  assert.throws(() => {
    ;(config.cost.pricingOverride as Record<string, unknown>)['x'] = {}
  }, TypeError)
})

test('{ enabled: undefined } mantém o padrão', () => {
  const config = resolveConfig({ enabled: undefined })
  assert.equal(config.enabled, true)
})

test('providerPolicy válido é clonado, congelado e o resto do bloco fica no padrão', () => {
  const config = resolveConfig({
    providerPolicy: {
      toolChoiceNone: true,
      piAiSessionId: 'pass',
      families: { 'acme-gateway': 'pi-ai' },
      maxTokensByFamily: { deepseek: 2048 },
    },
  })
  assert.equal(config.providerPolicy.toolChoiceNone, true)
  assert.equal(config.providerPolicy.piAiSessionId, 'pass')
  assert.deepEqual(config.providerPolicy.families, { 'acme-gateway': 'pi-ai' })
  assert.deepEqual(config.providerPolicy.maxTokensByFamily, { deepseek: 2048 })
  assert.ok(Object.isFrozen(config.providerPolicy))
  assert.ok(Object.isFrozen(config.providerPolicy.families))
  assert.ok(Object.isFrozen(config.providerPolicy.maxTokensByFamily))
  assert.throws(() => {
    ;(config.providerPolicy.families as Record<string, string>)['x'] = 'deepseek'
  }, TypeError)
  // Omitir o bloco preserva os padrões (tudo desligado).
  assert.deepEqual(resolveConfig().providerPolicy, {
    toolChoiceNone: false,
    piAiSessionId: 'inherit',
    families: {},
    maxTokensByFamily: {},
  })
})

test('cada chamada devolve objetos distintos', () => {
  const first = resolveConfig()
  const second = resolveConfig()
  assert.notEqual(first, second)
  assert.notEqual(first.limits, second.limits)
  assert.notEqual(first.history, second.history)
})

test('cost sem pricingOverride não ganha a chave', () => {
  const config = resolveConfig()
  assert.deepEqual(config.cost, { show: true })
})

test('resilience: firstChunkTimeoutMs 0 desliga e o teto é limits.watchdogMs', () => {
  assert.equal(resolveConfig({ resilience: { firstChunkTimeoutMs: 0 } }).resilience.firstChunkTimeoutMs, 0)
  assert.equal(resolveConfig({ resilience: { firstChunkTimeoutMs: 5000 } }).resilience.firstChunkTimeoutMs, 5000)
  assert.equal(
    resolveConfig({ limits: { watchdogMs: 600000 }, resilience: { firstChunkTimeoutMs: 600000 } })
      .resilience.firstChunkTimeoutMs,
    600000,
  )
  const error = bad({ limits: { watchdogMs: 10000 }, resilience: { firstChunkTimeoutMs: 20000 } })
  assert.equal(error.problems[0]?.path, 'resilience.firstChunkTimeoutMs')
})
