/**
 * METADE CLIENT do `dsh-btw-sidecar` (esqueleto da F0-04).
 *
 * O cliente do DSH carrega este artefato (`lib/client.cjs`) como fábrica CJS e
 * chama `apply(ctx)`. Nada de produto aqui ainda: a F2-02 troca o log por
 * montagem real (fonte `/btw`, cartão no dock).
 */
import type { Context } from '@deepseek-ai/cordis'

/** Serviços Cordis requeridos (vazio no esqueleto). */
export const inject: string[] = []

/** Aplicação do cliente (inerte até a F2-02). */
export function apply(_ctx: Context): void {
  console.info('[dsh-btw] ativo (esqueleto do cliente)')
}
