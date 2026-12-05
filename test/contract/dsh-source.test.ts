import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { extractSeam } from '../../scripts/gen-contract-lock.mjs'

/** Raiz do repositório do plugin. */
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url)).replace(/[\\/]+$/, '')
/** Checkout padrão do Mac mini (usado quando nenhuma variável foi definida). */
const MAC_DEFAULT = '/Volumes/Ext2TB/Projects/deepseek-harness'
/** `DSH_CONTRACT_REQUIRED=1` transforma checkout ausente em FALHA (nunca "skip"). */
const REQUIRED = process.env.DSH_CONTRACT_REQUIRED === '1'
/** `DSH_CONTRACT_SKIP_RANGE=1` desliga SÓ a checagem de `engines.dsh`. */
const SKIP_RANGE = process.env.DSH_CONTRACT_SKIP_RANGE === '1'

type SeamKind = 'lit' | 'iface' | 'type' | 'regex'

type LockedSeam = {
  id: string
  group: string
  file: string
  kind: SeamKind
  anchor: string
  forbid?: string
  why: string
  line: number
  text: string
}

type ContractLock = {
  schema: number
  generator: string
  dsh: { version: string, describe: string | null, commit: string | null }
  seams: LockedSeam[]
}

/** Lock commitado (gerado no Mac a partir do alpha.3). */
const lock = JSON.parse(readFileSync(new URL('../../contracts/dsh-contract.lock.json', import.meta.url), 'utf8')) as ContractLock

/**
 * Variantes CONHECIDAS do TEXTO de um seam entre tags do DSH (F4-04).
 *
 * O lock é gerado no baseline `alpha.3`; nas tags anteriores dois seams mudam de
 * forma sem efeito no plugin (nenhum deles é importado por `src/`):
 * - `session.SessionHeader`: `origin?: SessionOrigin` virou o literal
 *   `origin?: 'subagent'` no alpha.3 (mudança de TIPO; os valores são os mesmos);
 * - `llm.retry-defaults`: o alpha.3 acrescentou `'INVALID_TOOL_ARGUMENTS'` à
 *   lista de códigos retryable (o plugin delega o retry ao DSH).
 *
 * Contra uma tag não-baseline (`BTW_COMPAT_TAG` definido pela matriz), uma
 * diferença nesses dois seams é registrada como SKIP EXPLÍCITO com o motivo —
 * nunca silencioso e nunca quando se roda o contrato do baseline (sem
 * `BTW_COMPAT_TAG`, as asserções são exatamente as do lock). O comportamento é
 * coberto pelo T4 (`test/contract/dsh-runtime.test.ts`) e pela suíte `test:dsh`.
 */
const KNOWN_SEAM_VARIANTS: Record<string, { versions: readonly string[], why: string }> = {
  'session.SessionHeader': {
    versions: ['0.2.2-rc.5', '0.2.3-alpha.1', '0.2.3-alpha.2'],
    why: 'origin?: "subagent" nas tags até alpha.2; alpha.3 generalizou para o alias SessionOrigin (tipo, sem efeito de runtime)',
  },
  'llm.retry-defaults': {
    versions: ['0.2.2-rc.5', '0.2.3-alpha.1', '0.2.3-alpha.2'],
    why: 'alpha.3 acrescentou INVALID_TOOL_ARGUMENTS aos DEFAULT_RETRYABLE_CODES; o plugin delega o retry ao DSH',
  },
}

/** Versão do DSH DO CHECKOUT (não a do lock) para casar variantes. */
function checkoutVersion(dir: string): string | undefined {
  try {
    return (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { version?: string }).version
  } catch {
    return undefined
  }
}

/** Mensagem padrão de falha do T3: nomeia o seam, o esperado e o achado. */
function standardFailure(seam: LockedSeam, found: string): string {
  return `Erro: seam '${seam.id}' (${seam.file}) mudou no DSH — esperado «${seam.text}» achado «${found}» — Solução: releia o contrato no checkout, ajuste src/host/dsh-compat.ts (e as tarefas que o usam) e regenere com pnpm run gen:contract-lock revisando o diff`
}

/** Um diretório só é checkout se tem `package.json`. */
function isCheckout(dir: string | undefined): dir is string {
  return dir !== undefined && dir.length > 0 && existsSync(join(dir, 'package.json'))
}

/** Resolução: `DSH_CONTRACT_CHECKOUT` > `DSH_CHECKOUT` > checkout padrão do Mac. */
function resolveCheckout(): string | undefined {
  const explicit = process.env.DSH_CONTRACT_CHECKOUT
  if (explicit !== undefined) return isCheckout(explicit) ? explicit : undefined
  const fromEnvironment = process.env.DSH_CHECKOUT
  if (fromEnvironment !== undefined) return isCheckout(fromEnvironment) ? fromEnvironment : undefined
  return isCheckout(MAC_DEFAULT) ? MAC_DEFAULT : undefined
}

const checkout = resolveCheckout()

const MISSING_CHECKOUT = 'Erro: checkout do DSH ausente ou inválido (sem package.json) — Solução: exporte DSH_CHECKOUT=<checkout buildado>'

/**
 * Carrega o `semver` do PRÓPRIO checkout (como `plugin-compatibility.ts` do
 * DSH), nunca uma cópia do npm do plugin — sem pino de versão local.
 */
function loadCheckoutSemver(dir: string): { satisfies: (version: string, range: string, options?: { includePrerelease?: boolean }) => boolean } {
  const requireFromBoot = createRequire(join(dir, 'packages', 'boot', 'app-boot', 'package.json'))
  try {
    return requireFromBoot('semver') as { satisfies: (version: string, range: string, options?: { includePrerelease?: boolean }) => boolean }
  } catch {
    assert.fail('Erro: semver do checkout não encontrado — Solução: rode pnpm install no checkout ou use DSH_CONTRACT_SKIP_RANGE=1')
  }
}

/** Extrai a lista de especificadores de um array literal (ex.: PLATFORM_MODULES). */
function listedModules(source: string, pattern: RegExp): string[] {
  const match = pattern.exec(source)
  const body = match?.[1]
  assert.ok(body !== undefined, 'lista de módulos não encontrada')
  return [...body.matchAll(/['"]([^'"]+)['"]/g)].map((item) => item[1] as string)
}

/** Sem checkout e sem `DSH_CONTRACT_REQUIRED`, o arquivo inteiro pula com mensagem. */
const describeT3 = checkout === undefined && !REQUIRED ? describe.skip : describe

describeT3('T3 — contrato do FONTE do DSH (seams travados)', () => {
  it('o checkout do DSH está presente e satisfaz engines.dsh', (t) => {
    if (checkout === undefined) {
      assert.fail(MISSING_CHECKOUT)
      return
    }
    if (SKIP_RANGE) {
      t.skip('DSH_CONTRACT_SKIP_RANGE=1 — faixa de engines.dsh não checada')
      return
    }
    const ourManifest = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as { engines?: { dsh?: string } }
    const range = ourManifest.engines?.dsh
    if (typeof range !== 'string') assert.fail('Erro: engines.dsh ausente no package.json — Solução: declare a faixa do DSH')
    const dshManifest = JSON.parse(readFileSync(join(checkout, 'package.json'), 'utf8')) as { version: string }
    const semver = loadCheckoutSemver(checkout)
    assert.equal(
      semver.satisfies(dshManifest.version, range, { includePrerelease: true }),
      true,
      `DSH ${dshManifest.version} não satisfaz engines.dsh «${range}»`,
    )
  })

  const describeSeams = checkout === undefined ? describe.skip : describe
  describeSeams('um caso por seam do lock', () => {
    for (const seam of lock.seams) {
      it(`seam ${seam.id} (${seam.file})`, (t) => {
        const checkoutDir = checkout
        if (checkoutDir === undefined) assert.fail(MISSING_CHECKOUT)
        const fileText = readFileSync(join(checkoutDir, seam.file), 'utf8')
        const variant = KNOWN_SEAM_VARIANTS[seam.id]
        const knownVariant = variant !== undefined
          && process.env.BTW_COMPAT_TAG !== undefined
          && variant.versions.includes(checkoutVersion(checkoutDir) ?? '')
        let current: { text: string, line: number }
        try {
          current = extractSeam(fileText, seam)
        } catch (error) {
          if (knownVariant) {
            t.skip(`variante conhecida na tag ${process.env.BTW_COMPAT_TAG}: ${variant.why}`)
            return
          }
          const reason = error instanceof Error ? error.message : String(error)
          throw new Error(standardFailure(seam, `erro na extração: ${reason}`))
        }
        if (knownVariant && current.text !== seam.text) {
          t.skip(`variante conhecida na tag ${process.env.BTW_COMPAT_TAG}: ${variant.why}`)
          return
        }
        assert.equal(current.text, seam.text, standardFailure(seam, current.text))
      })
    }
  })

  it('PLATFORM_MODULES de tsdown.config.ts == client.platform-modules do lock (mesmo conjunto)', () => {
    const tsdown = readFileSync(join(REPO_ROOT, 'tsdown.config.ts'), 'utf8')
    const local = listedModules(tsdown, /PLATFORM_MODULES[^=]*=\s*\[([\s\S]*?)\]\s*as const/)
    const seam = lock.seams.find((candidate) => candidate.id === 'client.platform-modules')
    if (seam === undefined) assert.fail('seam client.platform-modules ausente do lock — Solução: pnpm run gen:contract-lock')
    const locked = listedModules(seam.text, /\[([\s\S]*?)\]/)
    assert.deepEqual([...new Set(local)].sort(), [...new Set(locked)].sort())
  })

  describe('extrator (texto sintético, sem checkout)', () => {
    const base = { id: 'test.synthetic', file: 'synthetic.ts', kind: 'lit' as const, anchor: 'nada' }

    it('âncora ausente ⇒ erro', () => {
      assert.throws(() => extractSeam('const a = 1', { ...base, anchor: 'naoExiste' }), /âncora literal não encontrada/)
    })

    it('âncora duplicada ⇒ erro', () => {
      assert.throws(() => extractSeam('x = 1\nx = 2', { ...base, anchor: 'x =' }), /ambígua/)
    })

    it('iface com comentários e extends ⇒ corpo sem comentários', () => {
      const source = 'export interface Foo extends Bar {\n  // comentário\n  a: string\n}\n'
      const result = extractSeam(source, { ...base, kind: 'iface', anchor: 'Foo' })
      assert.equal(result.text, 'export interface Foo extends Bar { a: string }')
      assert.equal(result.line, 1)
    })

    it('forbid casando ⇒ erro', () => {
      const seam = { id: 'test.forbid', file: 'synthetic.ts', kind: 'iface' as const, anchor: 'Foo', forbid: String.raw`tool_?[cC]hoice` }
      assert.throws(() => extractSeam('export interface Foo { toolChoice: string }', seam), /forbid/)
    })
  })
})
