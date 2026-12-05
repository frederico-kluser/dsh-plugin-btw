/**
 * Declaração AMBIENTE do artefato Remote gerado (`lib/typert.remote-client.js`,
 * Plano A do ADR-02 / F2-01).
 *
 * O programa cliente não importa tipos do DSH (ADR-11): esta declaração tem
 * precedência na resolução do módulo e mantém `src/client/**` livre do `.d.ts`
 * gerado, que referencia `@deepseek-ai/dsh-typert-protocol`.
 */
declare module 'dsh-btw-sidecar/remote' {
  /** Contribuição Typert Remote montada por `ctx.remote.$mount`. */
  const remote: unknown
  export default remote
}
