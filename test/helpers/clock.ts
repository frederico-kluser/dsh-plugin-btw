/**
 * Injectable scheduler + deterministic fake clock for the test kit.
 *
 * `Scheduler` is the EXACT shape `src/host/watchdog.ts` (F1-08) declares; the
 * production module provides `realScheduler`, the test kit provides
 * {@link FakeClock}. Consumers take a `Scheduler` instead of touching the global
 * timers, so a test never sleeps: it `advance()`s.
 *
 * API (fixed by ROADMAP F1-06):
 *   Scheduler  { now() · setTimeout(fn, ms) · clearTimeout(h) · sleep(ms, signal?) }
 *   FakeClock  implements Scheduler
 *     advance(ms)        fire due timers in order, draining microtasks
 *     pending()          live timer count (leak detector)
 *     untilPending(n?)   resolves once >= n timers are live (no timed polling)
 *     timers()           [{ at, ms }] sorted by deadline
 */

/** Timer seam shared by production (real timers) and tests (this fake clock). */
export interface Scheduler {
  /** Current time in milliseconds (fake clocks start at 0). */
  now(): number
  /** Schedule `fn` after `ms`; returns an opaque handle. */
  setTimeout(fn: () => void, ms: number): unknown
  /** Cancel one handle returned by {@link Scheduler.setTimeout}. */
  clearTimeout(handle: unknown): void
  /** Wait `ms`: `true` when the delay elapsed, `false` when `signal` aborted first. */
  sleep(ms: number, signal?: AbortSignal): Promise<boolean>
}

/** One live fake timer. */
interface FakeTimer {
  readonly id: number
  readonly at: number
  readonly ms: number
  readonly fn: () => void
}

/**
 * Deterministic `Scheduler`:
 * - `advance(ms)` fires every timer due within the window, earliest first, and
 *   drains microtasks between callbacks so async chains settle before the
 *   assertion;
 * - `untilPending(n)` is how a test waits for code to REGISTER a timer/sleep
 *   without polling;
 * - `pending()` is a leak detector (a watchdog that never clears its timer).
 */
export class FakeClock implements Scheduler {
  private current = 0
  private nextId = 1
  private readonly live = new Map<number, FakeTimer>()
  private readonly waiters: { readonly n: number; readonly resolve: () => void }[] = []

  /** Current fake time (milliseconds since construction). */
  now(): number {
    return this.current
  }

  /** Register a timer; negative delays are treated as zero. */
  setTimeout(fn: () => void, ms: number): unknown {
    if (typeof fn !== 'function') throw new Error('clock: setTimeout() needs a callback')
    if (!Number.isFinite(ms) || ms < 0) throw new Error(`clock: setTimeout() needs a non-negative finite delay (got ${String(ms)})`)
    const id = this.nextId
    this.nextId += 1
    this.live.set(id, { id, at: this.current + ms, ms, fn })
    this.releaseWaiters()
    return id
  }

  /** Cancel a timer handle; unknown handles are ignored (idempotent). */
  clearTimeout(handle: unknown): void {
    if (typeof handle === 'number') this.live.delete(handle)
  }

  /**
   * Wait `ms` on the fake clock.
   * @param ms - delay in milliseconds.
   * @param signal - cancellation; aborting resolves `false`.
   * @returns `true` when the delay elapsed, `false` when aborted first.
   */
  sleep(ms: number, signal?: AbortSignal): Promise<boolean> {
    if (signal?.aborted === true) return Promise.resolve(false)
    return new Promise<boolean>((resolve) => {
      let settled = false
      const onAbort = (): void => {
        if (settled) return
        settled = true
        this.clearTimeout(handle)
        signal?.removeEventListener('abort', onAbort)
        resolve(false)
      }
      const handle = this.setTimeout(() => {
        if (settled) return
        settled = true
        signal?.removeEventListener('abort', onAbort)
        resolve(true)
      }, ms)
      signal?.addEventListener('abort', onAbort, { once: true })
    })
  }

  /**
   * Fire every timer due up to `now + ms`, earliest deadline first, draining
   * microtasks after each callback; then move the clock to the exact target.
   * @param ms - window to advance (non-negative).
   */
  async advance(ms: number): Promise<void> {
    if (!Number.isFinite(ms) || ms < 0) throw new Error(`clock: advance() needs a non-negative finite duration (got ${String(ms)})`)
    const target = this.current + ms
    await drainMicrotasks()
    for (;;) {
      const next = this.earliest(target)
      if (next === undefined) break
      this.live.delete(next.id)
      if (next.at > this.current) this.current = next.at
      next.fn()
      await drainMicrotasks()
    }
    if (target > this.current) this.current = target
    await drainMicrotasks()
  }

  /** Number of live timers (leak detector). */
  pending(): number {
    return this.live.size
  }

  /**
   * Resolve as soon as at least `n` timers are live. Use this instead of a
   * timed sleep to wait for the code under test to register its timer.
   * @param n - required live timers (default 1).
   */
  async untilPending(n = 1): Promise<void> {
    if (!Number.isSafeInteger(n) || n <= 0) throw new Error(`clock: untilPending() needs a positive integer (got ${String(n)})`)
    if (this.live.size >= n) return
    await new Promise<void>((resolve) => {
      this.waiters.push({ n, resolve })
    })
  }

  /** Live timers `{ at, ms }`, sorted by deadline then registration order. */
  timers(): { at: number; ms: number }[] {
    return [...this.live.values()]
      .sort((a, b) => (a.at === b.at ? a.id - b.id : a.at - b.at))
      .map(timer => ({ at: timer.at, ms: timer.ms }))
  }

  /** Earliest live timer due at or before `target`. */
  private earliest(target: number): FakeTimer | undefined {
    let found: FakeTimer | undefined
    for (const timer of this.live.values()) {
      if (timer.at > target) continue
      if (found === undefined || timer.at < found.at || (timer.at === found.at && timer.id < found.id)) found = timer
    }
    return found
  }

  /** Resolve every satisfied `untilPending` waiter. */
  private releaseWaiters(): void {
    for (let index = this.waiters.length - 1; index >= 0; index -= 1) {
      const waiter = this.waiters[index]
      if (waiter === undefined || this.live.size < waiter.n) continue
      this.waiters.splice(index, 1)
      waiter.resolve()
    }
  }
}

/** Let promised continuations run so `advance()` settles async chains. */
async function drainMicrotasks(): Promise<void> {
  for (let round = 0; round < 8; round += 1) await Promise.resolve()
}
