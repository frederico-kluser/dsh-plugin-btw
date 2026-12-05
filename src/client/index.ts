/**
 * METADE CLIENT do `dsh-btw-sidecar` (F2-02).
 *
 * O cliente do DSH carrega este artefato (`lib/client.cjs`) como fábrica CJS e
 * chama `apply(ctx)`. A montagem de duas camadas (ADR-11 / molde
 * `mountModsBand`): o `inject` de módulo exige só os serviços-base
 * (`remote`, `slots`, `locale`); dentro dele um segundo `ctx.inject` espera os
 * serviços tardios (`remote.btw`, `sessions`, `inputTriggers`) e registra a UI,
 * sem bloquear o boot quando eles ainda não existem.
 *
 * A contribuição Remote vem do artefato gerado (`dsh-btw-sidecar/remote`) e é
 * EMBUTIDA no bundle pelo tsdown (Plano A): o shell só responde os
 * `PLATFORM_MODULES`, nunca `@deepseek-ai/*` avulsos.
 */

import remote from 'dsh-btw-sidecar/remote'
import { mountBtw } from './mount.ts'

/** Serviços-base do molde `mountModsBand` (`remote` não é catalogado, mas sempre existe). */
export const inject = ['remote', 'slots', 'locale']

/**
 * Aplicação do cliente: monta o Remote `btw` e registra a UI.
 * @param ctx - contexto do cliente (o DSH chama `apply(ctx)` no boot).
 * @returns o disposer idempotente da montagem.
 */
export async function apply(ctx: unknown): Promise<() => Promise<void>> {
  return await mountBtw(ctx, remote)
}
