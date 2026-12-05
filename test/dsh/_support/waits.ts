/**
 * Barreiras determinísticas da matriz F5-01 (ROADMAP F5-01, PASSO 1).
 *
 * Este é o **único** arquivo da matriz que arma um timer de espera: os testes
 * usam `waitFor` para aguardar um estado OBSERVÁVEL (um evento no log, um
 * `readyFile` do replay, um portão aberto) em vez de dormir um tempo fixo. O
 * token `setTimeout(` é proibido nos demais arquivos por
 * `matrix-meta-replay-discipline.test.ts`; aqui ele é o mecanismo do polling
 * curto (5 ms) com prazo nomeado.
 *
 * Regras:
 * - sem `sleep` fixo: `waitFor` sai no primeiro instante em que o predicado é
 *   verdadeiro e FALHA nomeando o predicado quando estoura o `deadlineMs`;
 * - nenhum estado global: cada chamada recebe o predicado e o rótulo;
 * - `Gate`/`Signal` são barreiras manuais (o teste libera no momento exato).
 */

import assert from 'node:assert/strict'

/** Opções de {@link waitFor}. */
export interface WaitForOptions {
  /** Teto em ms (padrão 15 s: o `--test-timeout` da suíte é maior). */
  readonly deadlineMs?: number
  /** Intervalo do polling em ms (padrão 5). */
  readonly intervalMs?: number
  /** Diagnóstico adicional impresso na mensagem de falha. */
  readonly diagnose?: () => string
}

/**
 * Espera (com polling curto e prazo) até o predicado ficar verdadeiro.
 *
 * O predicado DEVE ser sincrono e observável (evento já registrado, arquivo
 * existente, portão aberto). Falha nomeando o rótulo e o prazo — nunca dorme
 * um tempo fixo para "dar tempo".
 * @param predicate - condição observável.
 * @param label - descrição do que se espera (vai na mensagem de falha).
 * @param options - teto, intervalo e diagnóstico.
 * @returns quando o predicado fica verdadeiro.
 */
export async function waitFor(
  predicate: () => boolean,
  label: string,
  options: WaitForOptions = {},
): Promise<void> {
  const deadlineMs = options.deadlineMs ?? 15_000
  const intervalMs = options.intervalMs ?? 5
  const startedAt = Date.now()
  for (;;) {
    if (predicate()) return
    const elapsed = Date.now() - startedAt
    if (elapsed >= deadlineMs) {
      const detail = options.diagnose?.() ?? ''
      assert.fail(
        `timed out waiting for ${label} (${deadlineMs} ms)`
        + `${detail === '' ? '' : ` | ${detail}`}`,
      )
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, Math.min(intervalMs, Math.max(1, deadlineMs - elapsed)))
    })
  }
}

/** Portão manual resolvido quando o teste libera (substitui sleep). */
export interface Gate {
  /** Promessa travada até `release()`. */
  readonly until: Promise<void>
  /** Promessa resolvida quando o produtor ENTRA no portão (`enter()`). */
  readonly entered: Promise<void>
  /** `true` depois do primeiro `release()`. */
  readonly released: boolean
  /** `true` depois do primeiro `enter()`. */
  readonly isEntered: boolean
  /** Marca "entrei e estou bloqueado" (idempotente). */
  enter(): void
  /** Idempotente. */
  release(): void
}

/**
 * Cria um portão fechado (com sinal de entrada para as ferramentas bloqueadas).
 * @returns o portão.
 */
export function gate(): Gate {
  let release: () => void = () => {}
  const until = new Promise<void>((resolve) => { release = resolve })
  let enterFn: () => void = () => {}
  const entered = new Promise<void>((resolve) => { enterFn = resolve })
  let released = false
  let isEntered = false
  return {
    until,
    entered,
    get released() { return released },
    get isEntered() { return isEntered },
    enter(): void {
      if (isEntered) return
      isEntered = true
      enterFn()
    },
    release(): void {
      if (released) return
      released = true
      release()
    },
  }
}

/** Sinal de arranque (um fato aconteceu; não libera nada). */
export interface Signal {
  /** Promessa resolvida no primeiro `signal()`. */
  readonly until: Promise<void>
  /** `true` depois do primeiro `signal()`. */
  readonly fired: boolean
  /** Idempotente. */
  signal(): void
}

/**
 * Cria um sinal de barreira (ex.: a ferramenta começou a executar).
 * @returns o sinal.
 */
export function signal(): Signal {
  let fire: () => void = () => {}
  const until = new Promise<void>((resolve) => { fire = resolve })
  let fired = false
  return {
    until,
    get fired() { return fired },
    signal(): void {
      if (fired) return
      fired = true
      fire()
    },
  }
}
