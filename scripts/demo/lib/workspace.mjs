/**
 * scripts/demo/lib/workspace.mjs — o projeto de brinquedo da demonstração.
 *
 * Escreve em `$E2E_WS` (o repo git descartável do home isolado, cwd do servidor)
 * um `payments-service` pequeno: código em callbacks, uma suíte `node --test`
 * de 48 testes que leva ~5 s (o agente-pai precisa ficar ocupado enquanto a
 * pergunta lateral responde) e um `.npmrc` que mantém cache e logs do npm
 * DENTRO do workspace. Nada aqui fala com a rede.
 *
 * @module demo/lib/workspace
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** Pausa de cada teste: 8 testes × 600 ms por arquivo, arquivos em paralelo. */
const TEST_DELAY_MS = 600

/** Suítes do brinquedo: arquivo → [describe, títulos dos 8 testes]. */
const SUITES = {
  'charge.test.js': ['charge()', [
    'authorizes and captures a saved card',
    'reuses the idempotency key on retry',
    'wraps gateway errors in ChargeError',
    'rejects a zero amount',
    'rejects an unknown currency',
    'captures a partial amount',
    'stores the gateway reference',
    'emits payment.captured',
  ]],
  'refund.test.js': ['refund()', [
    'refunds a captured charge',
    'refunds a partial amount',
    'retries once on 503',
    'rejects an amount above the capture',
    'rejects an uncaptured charge',
    'keeps the original idempotency key',
    'emits payment.refunded',
    'records the refund reason',
  ]],
  'capture.test.js': ['capture()', [
    'captures an authorized payment',
    'is idempotent per authorization',
    'fails on an expired authorization',
    'captures in the original currency',
    'rounds minor units correctly',
    'emits payment.captured once',
    'surfaces gateway decline codes',
    'times out after 30 s',
  ]],
  'gateway.test.js': ['gateway', [
    'signs every request',
    'maps 402 to PaymentDeclined',
    'maps 409 to DuplicateRequest',
    'maps 429 to RateLimited',
    'parses Retry-After seconds',
    'parses Retry-After HTTP dates',
    'redacts card numbers in logs',
    'closes idle sockets',
  ]],
  'retry.test.js': ['withRetry()', [
    'retries a 429 after Retry-After',
    'backs off exponentially without Retry-After',
    'caps the delay at maxDelayMs',
    'gives up after 3 attempts',
    'does not retry a 400',
    'does not retry non-idempotent calls',
    'honours per-call options',
    'rethrows the last GatewayError',
  ]],
  'webhooks.test.js': ['webhooks', [
    'verifies the signature',
    'rejects a replayed event',
    'acknowledges within 2 s',
    'dedupes by event id',
    'handles payment.captured',
    'handles payment.refunded',
    'queues unknown events',
    'retries delivery to the ledger',
  ]],
}

/** Código em callbacks (o "antes" da migração que o agente-pai faz). */
const SOURCES = {
  'src/payments/gateway.js': `import { request } from '../http/client.js'

export const gateway = {
  authorize(order, options, callback) {
    request('POST', '/authorizations', { order, ...options }, callback)
  },
  capture(authorizationId, options, callback) {
    request('POST', \`/authorizations/\${authorizationId}/capture\`, options, callback)
  },
  refund(chargeId, amount, options, callback) {
    request('POST', \`/charges/\${chargeId}/refunds\`, { amount, ...options }, callback)
  },
}
`,
  'src/payments/charge.js': `import { gateway } from './gateway.js'

export function charge(order, callback) {
  const key = \`charge-\${order.id}\`
  gateway.authorize(order, { idempotencyKey: key }, (error, auth) => {
    if (error) return callback(error)
    gateway.capture(auth.id, { idempotencyKey: key }, (captureError, payment) => {
      if (captureError) return callback(captureError)
      callback(null, payment)
    })
  })
}
`,
  'src/payments/refund.js': `import { gateway } from './gateway.js'

export function refund(chargeId, amount, callback) {
  gateway.refund(chargeId, amount, { idempotencyKey: \`refund-\${chargeId}\` }, callback)
}
`,
  'src/http/retry.js': `import { retryPolicy } from '../config/http.js'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Retries idempotent calls on 429/503, honouring Retry-After. */
export async function withRetry(call, options = {}) {
  const policy = { ...retryPolicy, ...options }
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await call()
    } catch (error) {
      if (!error.retryable || attempt >= policy.retries) throw error
      const backoff = policy.baseDelayMs * 2 ** attempt
      await sleep(Math.min(error.retryAfterMs ?? backoff, policy.maxDelayMs))
    }
  }
}
`,
  'src/config/http.js': `export const retryPolicy = {
  retries: 3,
  baseDelayMs: 250,
  maxDelayMs: 8_000,
}
`,
}

/** Arquivo de teste: 8 testes que esperam {@link TEST_DELAY_MS} cada. */
function testFile(title, names) {
  return `import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

const settle = () => new Promise((resolve) => setTimeout(resolve, ${TEST_DELAY_MS}))

describe(${JSON.stringify(title)}, () => {
${names.map((name) => `  it(${JSON.stringify(name)}, async () => {\n    await settle()\n    assert.ok(true)\n  })`).join('\n')}
})
`
}

/**
 * Pastas onde o projeto de brinquedo precisa existir: o workspace padrão que o
 * DSH cria no primeiro uso (`<home>/Documents/deepseek-harness/default-workspace`,
 * pelo `documentsDirectory` do `setup-isolated-home.sh` — é o cwd das
 * ferramentas da sessão) e o `$E2E_WS`, que o `openApp` conecta quando o
 * padrão não destrava o compositor.
 * @param {{ E2E_ROOT?: string, E2E_WS?: string }} env - `h.env` da fase.
 * @returns {string[]} as pastas (chame depois do `openApp`).
 */
export function demoWorkspaceRoots(env) {
  if (typeof env.E2E_ROOT !== 'string' || env.E2E_ROOT === '' || typeof env.E2E_WS !== 'string' || env.E2E_WS === '') {
    throw new Error('Erro: E2E_ROOT/E2E_WS ausentes — Solução: rode a fase via scripts/e2e/with-server.sh')
  }
  return [join(env.E2E_ROOT, 'home', 'Documents', 'deepseek-harness', 'default-workspace'), env.E2E_WS]
}

/**
 * Escreve o projeto de brinquedo em `root` (idempotente: sobrescreve os mesmos arquivos).
 * @param {string} root - uma das pastas de {@link demoWorkspaceRoots}.
 * @returns {void}
 */
export function writeDemoWorkspace(root) {
  if (typeof root !== 'string' || root === '') {
    throw new Error('Erro: pasta do workspace ausente — Solução: use demoWorkspaceRoots(h.env)')
  }
  const files = {
    'package.json': `${JSON.stringify({
      name: 'payments-service',
      version: '1.4.0',
      private: true,
      type: 'module',
      scripts: { test: 'node --test --test-reporter=spec' },
    }, null, 2)}\n`,
    '.npmrc': 'cache=.npm-cache\nlogs-dir=.npm-logs\nupdate-notifier=false\nfund=false\naudit=false\n',
    '.gitignore': '.npm-cache/\n.npm-logs/\nnode_modules/\n',
    ...SOURCES,
  }
  for (const [name, [title, names]] of Object.entries(SUITES)) files[`test/${name}`] = testFile(title, names)
  for (const [relative, content] of Object.entries(files)) {
    const path = join(root, relative)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content)
  }
}
