/**
 * Composição REAL da delegação (cópia adaptada da composição T4 da F3-04,
 * `test/dsh/promote-compose.ts`, para o dono F5-01): monta os serviços que a
 * promoção `f` exige — `SubagentRuntime`, provider `fork` in-process, política
 * de sandbox, FS confinado, `ToolFs`, aprovação composta e persistência JSONL —
 * no `ctx` do `World` (nada aqui é mock: o subagente é o real do checkout).
 *
 * Regras herdadas:
 * - **nenhum import de VALOR de `@deepseek-ai/*`**: os pacotes extras entram por
 *   `import()` do `lib/index.js` do checkout (ADR-11);
 * - `mountAgentLoopTestDependencies` é chamado pelo `World` (sem
 *   `{ workingDirectory: true }`: a opção monta `FsLocal` e o
 *   `SandboxedFileSystem` também provê `ctx.fs` ⇒ serviço duplicado); o fixture
 *   `workingDirectory` é o mesmo de `promote-compose.ts`;
 * - a persistência é montada AQUI (a promoção `delivery:'parent'` exige o
 *   serviço `sessionPersistence`).
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import { dshCheckout, dshSkip } from '../../helpers/dsh-loader.ts'
import type { Dsh } from '../../helpers/dsh-loader.ts'

/** Pacotes do checkout fora de `DSH_LIBS` que a delegação precisa. */
export const SUBAGENT_MODULES = Object.freeze({
  subagent: 'packages/subagent/subagent/lib/index.js',
  fork: 'packages/subagent/subagent-fork-in-process/lib/index.js',
  sandboxPolicy: 'packages/sandbox/sandbox-policy/lib/index.js',
  approval: 'packages/interaction/user-approval/lib/index.js',
  fsSandbox: 'packages/fs/fs-sandbox/lib/index.js',
  toolFs: 'packages/fs/tool-fs/lib/index.js',
})

/** Modo de sandbox do fixture (string do DSH; sem import type do pacote). */
export type SubagentSandboxMode = 'read-only' | 'workspace-write' | 'danger-full-access'

/**
 * Motivo de skip das suítes de promoção: sem `DSH_CHECKOUT`/build ou sem um dos
 * módulos extras da delegação. Falha NOMEANDO o módulo ausente (nunca mascara).
 * @param env - ambiente (padrão `process.env`).
 * @returns `false` quando dá para rodar; senão a mensagem do skip.
 */
export function subagentsSkip(env: NodeJS.ProcessEnv = process.env): string | false {
  const base = dshSkip([], env)
  if (base !== false) return base
  const checkout = dshCheckout(env)
  if (checkout === undefined) return 'set DSH_CHECKOUT to a built DeepSeek Harness checkout'
  const missing = Object.values(SUBAGENT_MODULES).filter(relative => !existsSync(join(checkout, relative)))
  return missing.length === 0 ? false : `set DSH_CHECKOUT to a built DeepSeek Harness checkout (missing: ${missing.join(', ')})`
}

/** Serviço `workingDirectory` do fixture (mesma forma de `promote-compose.ts`). */
export interface WorkingDirectoryFixture {
  /** Diretório padrão do fixture. */
  readonly defaultDirectory: string
  /** Diretório efetivo de uma sessão. */
  get(session: unknown): string
  /** Garante o diretório de um agente. */
  ensure(agent: unknown, signal?: AbortSignal): Promise<string>
  /** Troca o diretório de um agente. */
  set(agent: unknown, path: string, signal?: AbortSignal): Promise<string>
}

/** Opções de {@link mountSubagentStack}. */
export interface SubagentStackOptions {
  /** Módulos do checkout carregados pelo kit (`World.dsh`). */
  readonly dsh: Dsh
  /** Contexto do `World`. */
  readonly ctx: Context
  /** Workspace de brinquedo (cwd padrão do pai). */
  readonly workspace: string
  /** Raiz da persistência JSONL (`compression:'none'`). */
  readonly sessionsRoot: string
  /** `true` monta o serviço `approval` (default: `true`). */
  readonly approval?: boolean
  /** `true` monta o provider `fork` (default: `true`). */
  readonly fork?: boolean
  /** Modo de sandbox do fixture (default `workspace-write`). */
  readonly sandboxMode?: SubagentSandboxMode
}

/** Handle da pilha de delegação montada. */
export interface SubagentStack {
  /** Serviço `subagents` do checkout. */
  readonly subagents: unknown
}

/** Chama `ctx.plugin` esperando a fase de ativação. */
async function mount(ctx: Context, plugin: unknown, config?: unknown): Promise<void> {
  await (ctx as unknown as { plugin: (value: unknown, cfg?: unknown) => PromiseLike<unknown> }).plugin(plugin, config)
}

/** Registra um serviço no contexto. */
function provide(ctx: Context, name: string, value: unknown): void {
  ;(ctx as unknown as { provide: (key: string, val: unknown) => void }).provide(name, value)
}

/**
 * Monta a pilha de delegação no `ctx` do `World`.
 *
 * Ordem (a mesma do `activation-policy.spec.ts` / `promote-compose.ts`):
 * `workingDirectory` → persistência → `subagent` → `sandboxPolicy` → `fsSandbox`
 * → `toolFs` → `approval` → `fork`; o `AgentLoop` é montado depois pelo
 * `mountAgentLoopTestHarness` do `World`.
 * @param options - workspace, raiz de sessões e interruptores.
 * @returns o handle com o serviço `subagents`.
 */
export async function mountSubagentStack(options: SubagentStackOptions): Promise<SubagentStack> {
  const { dsh, ctx, workspace, sessionsRoot } = options
  const checkout = dsh.checkout
  const extra: Record<string, Record<string, unknown>> = {}
  for (const [key, relative] of Object.entries(SUBAGENT_MODULES)) {
    extra[key] = await import(pathToFileURL(join(checkout, relative)).href) as Record<string, unknown>
  }

  // Fixture de `workingDirectory` (cópia do working-directory-fixture do DSH).
  const directories = new WeakMap<object, string>()
  const workingDirectory: WorkingDirectoryFixture = {
    defaultDirectory: workspace,
    get(session: unknown): string {
      const record = (typeof session === 'object' && session !== null ? session : {}) as {
        readonly header?: { readonly cwd?: string }
      }
      return directories.get(record as object) ?? record.header?.cwd ?? workspace
    },
    async ensure(agent: unknown): Promise<string> {
      return workingDirectory.get((agent as { readonly session?: unknown } | undefined)?.session)
    },
    async set(agent: unknown, path: string): Promise<string> {
      const target = join(workspace, path)
      directories.set((agent as { readonly session?: object } | undefined)?.session ?? {}, target)
      return target
    },
  }
  provide(ctx, 'workingDirectory', workingDirectory)
  await mount(ctx, dsh.sessionPersistenceJsonl, { root: sessionsRoot, compression: 'none' })
  await mount(ctx, (extra['subagent'] as { default: unknown }).default)
  await mount(ctx, (extra['sandboxPolicy'] as { default: unknown }).default, {
    mode: options.sandboxMode ?? 'workspace-write',
    workspaceRoot: workspace,
  })
  await mount(ctx, (extra['fsSandbox'] as { default: unknown }).default, { cwd: workspace })
  await mount(ctx, extra['toolFs'] as unknown)
  if (options.approval ?? true) await mount(ctx, (extra['approval'] as { default: unknown }).default)
  if (options.fork ?? true) {
    await mount(ctx, extra['fork'] as unknown, { providerName: 'fork' })
  }
  const subagents = (ctx as unknown as { get: (name: string) => unknown }).get('subagents')
  if (subagents === undefined) throw new Error('compose-subagents: serviço "subagents" ausente após a montagem')
  return { subagents }
}
