/**
 * Auditoria de dependências (REDE; opt-in) — F5-04/T6.
 *
 * Roda SÓ por `pnpm run test:security:audit`, que exporta
 * `DSH_SECURITY_AUDIT=1` (fora do glob de `test:security`). O portão é
 * `pnpm audit --prod --audit-level high`: **0 alto/crítico** no runtime
 * publicado. A auditoria COMPLETA (com devDependencies) é apenas RELATADA.
 *
 * Sem `DSH_SECURITY_AUDIT=1` ou sem rede/registry, o teste FALHA DURO (nunca
 * "passa" em silêncio): um portão de segurança que não rodou não é verde.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

/** Raiz do repositório. */
const ROOT = fileURLToPath(new URL('../../..', import.meta.url))

/** Forma do JSON do `pnpm audit`. */
interface AuditJson {
  readonly advisories?: Readonly<Record<string, unknown>>
  readonly metadata?: {
    readonly vulnerabilities?: Readonly<Record<'info' | 'low' | 'moderate' | 'high' | 'critical', number>>
  }
}

/** Roda `pnpm audit` e devolve o JSON (falha duro sem rede/registry). */
function audit(args: readonly string[], label: string): AuditJson {
  const result = spawnSync('pnpm', ['audit', ...args, '--json'], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 180_000,
    env: { ...process.env },
  })
  const stdout = (result.stdout ?? '').trim()
  if (result.error !== undefined || stdout === '') {
    assert.fail(
      `Erro: auditoria (${label}) não produziu JSON — Solução: verifique a rede/registry e rode `
      + `pnpm run test:security:audit de novo (stderr: ${(result.stderr ?? '').slice(-300)})`,
    )
  }
  let parsed: AuditJson
  try {
    parsed = JSON.parse(stdout) as AuditJson
  } catch {
    // `pnpm audit` pode emitir aviso antes do JSON; tenta a última linha JSON.
    const lines = stdout.split('\n').filter(line => line.trim().startsWith('{'))
    const last = lines.at(-1)
    assert.ok(last !== undefined, `Erro: saída da auditoria (${label}) não é JSON — Solução: rode de novo com rede`)
    parsed = JSON.parse(last) as AuditJson
  }
  assert.ok(parsed.metadata?.vulnerabilities !== undefined, `Erro: auditoria (${label}) sem metadata.vulnerabilities — Solução: rede/registry`)
  return parsed
}

test('audit: DSH_SECURITY_AUDIT=1 é obrigatório (portão não roda por acidente)', () => {
  assert.equal(
    process.env['DSH_SECURITY_AUDIT'],
    '1',
    'Erro: DSH_SECURITY_AUDIT ausente — Solução: rode `DSH_SECURITY_AUDIT=1 pnpm run test:security:audit`',
  )
})

test('audit: `pnpm audit --prod` ⇒ 0 alto/crítico no runtime publicado', (t) => {
  assert.equal(process.env['DSH_SECURITY_AUDIT'], '1', 'opt-in explícito')
  const prod = audit(['--prod', '--audit-level', 'high'], 'prod')
  const vulnerabilities = prod.metadata?.vulnerabilities
  assert.ok(vulnerabilities !== undefined)
  assert.equal(vulnerabilities.high, 0, `vulnerabilidades HIGH no runtime: ${vulnerabilities.high}`)
  assert.equal(vulnerabilities.critical, 0, `vulnerabilidades CRITICAL no runtime: ${vulnerabilities.critical}`)
  t.diagnostic(
    `audit --prod: high=${vulnerabilities.high} critical=${vulnerabilities.critical} `
    + `moderate=${vulnerabilities.moderate} low=${vulnerabilities.low} info=${vulnerabilities.info}`,
  )
})

test('audit: auditoria COMPLETA (com devDependencies) é apenas relatada', (t) => {
  assert.equal(process.env['DSH_SECURITY_AUDIT'], '1', 'opt-in explícito')
  const full = audit([], 'full')
  const vulnerabilities = full.metadata?.vulnerabilities
  assert.ok(vulnerabilities !== undefined)
  // Informativa: devDependencies não são publicadas; nenhum portão aqui.
  t.diagnostic(
    `audit completo: high=${vulnerabilities.high} critical=${vulnerabilities.critical} `
    + `moderate=${vulnerabilities.moderate} low=${vulnerabilities.low} info=${vulnerabilities.info}`,
  )
  assert.ok(vulnerabilities.critical <= 1_000, 'sanidade do relatório completo')
})
