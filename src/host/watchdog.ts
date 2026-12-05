/**
 * Watchdog de duração total e *scheduler* injetável do `/btw` (ROADMAP F1-08,
 * PASSO 1; requisito N8; ADR-14): um `AbortSignal` que aborta quando o teto
 * `limits.watchdogMs` decorre (padrão 10 min) OU quando o sinal-pai (ciclo de
 * vida do plugin) aborta, e que é limpo de forma **idempotente**.
 *
 * O {@link Scheduler} é o ÚNICO relógio/timer da retentativa e do watchdog: em
 * produção é {@link realScheduler} (timers globais, com `.unref()` para não
 * segurar o processo); nos testes é o `FakeClock` da F1-06, que dirige o tempo
 * com `advance()` — nenhum teste dorme de verdade (§7.4.5).
 *
 * Nada aqui toca o DSH, a sessão ou a rede: timers e `AbortSignal` apenas. O
 * sinal do watchdog entra no `AbortSignal.any` do núcleo (`service.ts`), por
 * isso um abort do chamador também interrompe o *backoff* (R8).
 */

/** Timer/relógio mínimo compartilhado pela produção e pelos testes. */
export interface Scheduler {
  /** Instante atual em ms (o `FakeClock` começa em 0). */
  now(): number
  /** Agenda `fn` depois de `ms`; devolve um handle opaco. */
  setTimeout(fn: () => void, ms: number): unknown
  /** Cancela um handle devolvido por {@link Scheduler.setTimeout}. */
  clearTimeout(handle: unknown): void
  /** Espera `ms`: `true` quando decorreu, `false` quando o `signal` abortou antes. */
  sleep(ms: number, signal?: AbortSignal): Promise<boolean>
}

/** Agenda um timer global sem segurar o processo (`.unref()` quando existir). */
function unrefTimer(timer: ReturnType<typeof globalThis.setTimeout>): void {
  const candidate = timer as unknown as { unref?: () => void }
  if (typeof candidate.unref === 'function') candidate.unref()
}

/**
 * Scheduler de produção: `Date.now`, `setTimeout`/`clearTimeout` globais com
 * `.unref()`, e `sleep` que limpa TIMER **e** listener ao abortar.
 */
export const realScheduler: Scheduler = Object.freeze({
  now(): number {
    return Date.now()
  },
  setTimeout(fn: () => void, ms: number): unknown {
    const timer = globalThis.setTimeout(fn, ms)
    unrefTimer(timer)
    return timer
  },
  clearTimeout(handle: unknown): void {
    globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>)
  },
  sleep(ms: number, signal?: AbortSignal): Promise<boolean> {
    if (signal?.aborted === true) return Promise.resolve(false)
    return new Promise<boolean>((resolve) => {
      let settled = false
      let timer: ReturnType<typeof globalThis.setTimeout> | undefined
      const settle = (elapsed: boolean): void => {
        if (settled) return
        settled = true
        if (timer !== undefined) globalThis.clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        resolve(elapsed)
      }
      const onAbort = (): void => { settle(false) }
      timer = globalThis.setTimeout(() => { settle(true) }, ms)
      unrefTimer(timer)
      signal?.addEventListener('abort', onAbort, { once: true })
    })
  },
})

/** Handle do watchdog: sinal combinável, expiração observável e desarme idempotente. */
export interface Watchdog {
  /** Aborta quando o teto decorre OU quando o sinal-pai aborta. */
  readonly signal: AbortSignal
  /** `true` somente quando o abort veio do TETO (não do sinal-pai). */
  readonly expired: boolean
  /** Limpa timer e listener; idempotente. */
  disarm(): void
}

/**
 * Arma um watchdog de `ms` no `scheduler`.
 *
 * - o timer decorre ⇒ `signal` aborta com `expired === true`;
 * - `parent` aborta ⇒ `signal` aborta com `expired === false`;
 * - `parent` já abortado ⇒ nasce abortado (sem timer);
 * - `disarm()` é idempotente e chamado no `release()` do serviço.
 * @param scheduler - relógio/timer injetado (produção ou `FakeClock`).
 * @param ms - teto total em ms (`limits.watchdogMs`).
 * @param parent - sinal de ciclo de vida do plugin (opcional).
 * @returns o handle do watchdog.
 */
export function armWatchdog(scheduler: Scheduler, ms: number, parent?: AbortSignal): Watchdog {
  const controller = new AbortController()
  let expired = false
  let armed = true
  let timer: unknown

  const disarm = (): void => {
    if (!armed) return
    armed = false
    scheduler.clearTimeout(timer)
    parent?.removeEventListener('abort', onParentAbort)
  }
  const onParentAbort = (): void => {
    disarm()
    controller.abort()
  }

  if (parent?.aborted === true) {
    armed = false
    controller.abort()
  } else {
    timer = scheduler.setTimeout(() => {
      if (!armed) return
      armed = false
      expired = true
      scheduler.clearTimeout(timer)
      parent?.removeEventListener('abort', onParentAbort)
      controller.abort()
    }, ms)
    parent?.addEventListener('abort', onParentAbort, { once: true })
  }

  return Object.freeze({
    signal: controller.signal,
    get expired(): boolean {
      return expired
    },
    disarm,
  })
}
