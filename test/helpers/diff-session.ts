/**
 * World snapshot and structural diff: the zero-write ORACLE (R2).
 *
 * `Session.snapshotEvents()` is deprecated for product code; this module is the
 * ONLY test-kit place that calls it (`eventsOf`). The snapshot hashes the full
 * event log plus every persisted `*.jsonl` file under the composition's sessions
 * root, so an accepted upload watermark or a durability flush is visible even
 * when the model-visible surface is unchanged.
 *
 * API (fixed by ROADMAP F1-06):
 *   WorldSnapshot
 *   eventsOf(s)                         readonly SessionEvent[]
 *   normalizedTypes(s)                  string[]  (drift-detector canonical order)
 *   snapshotWorld(world, s, o?)         Promise<WorldSnapshot>
 *   diffWorld(a, b)                     { identical, reasons }
 *   assertWorldUnchanged(a, b)          void
 *   hashText(text)                      hex sha256
 */

import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'

/** Structural snapshot of one session's world (event log + persisted files). */
export interface WorldSnapshot {
  /** Last session sequence number. */
  readonly seq: number
  /** sha256 of `JSON.stringify(events)`. */
  readonly eventsSha256: string
  /** Event-type histogram. */
  readonly typeCounts: Record<string, number>
  /** Ids known to the session store, sorted. */
  readonly sessionIds: string[]
  /** Every `*.jsonl` under the sessions root: relative path, size and content hash. */
  readonly files: { readonly path: string; readonly bytes: number; readonly sha256: string }[]
}

/** What {@link snapshotWorld} needs from a composition. */
export interface WorldSource {
  /** Context owning the `sessions` service. */
  readonly ctx: Context
  /** Root the persistence plugin writes JSONL files under (omit for memory-only compositions). */
  readonly sessionsRoot?: string
}

/**
 * Every event of one session, in order. Deprecated API, allowed only in test
 * files — this is the single call site of the whole kit (rule 5 of F1-06).
 * @param session - live session.
 * @returns the event log.
 */
export function eventsOf(session: Session): readonly SessionEvent[] {
  return session.snapshotEvents()
}

/** Hex sha256 of a UTF-8 string. */
export function hashText(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

/** Recursively list `*.jsonl` files under a sessions root (relative, sorted). */
function listJsonlFiles(root: string): string[] {
  if (!existsSync(root)) return []
  const out: string[] = []
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const absolute = join(directory, entry.name)
      if (entry.isDirectory()) walk(absolute)
      else if (entry.isFile() && entry.name.endsWith('.jsonl')) out.push(relative(root, absolute))
    }
  }
  walk(root)
  return out.sort()
}

/** Type histogram of an event log. */
function typeCountsOf(events: readonly SessionEvent[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const event of events) counts[event.type] = (counts[event.type] ?? 0) + 1
  return counts
}

/** The store's session ids, sorted, as plain strings. */
function sessionIdsOf(ctx: Context): string[] {
  type SessionLister = { list(): readonly { readonly id: unknown }[] }
  const store = (ctx as unknown as { sessions: SessionLister }).sessions
  return store.list().map(entry => String(entry.id)).sort()
}

/**
 * Snapshot the world of one parent session.
 * @param world - `{ ctx, sessionsRoot }` (a composition satisfies this shape).
 * @param session - live parent session.
 * @param options - `flush: false` skips the durability checkpoint (default: flush).
 * @returns the structural snapshot.
 */
export async function snapshotWorld(
  world: WorldSource,
  session: Session,
  options: { flush?: boolean } = {},
): Promise<WorldSnapshot> {
  if (options.flush !== false) {
    type Flusher = { flush(session: Session): Promise<void> }
    await (world.ctx as unknown as { sessions: Flusher }).sessions.flush(session)
  }
  const events = eventsOf(session)
  const files = world.sessionsRoot === undefined
    ? []
    : listJsonlFiles(world.sessionsRoot).map((path) => {
      const absolute = join(world.sessionsRoot as string, path)
      const stat = statSync(absolute)
      return { path, bytes: stat.size, sha256: hashText(readFileSync(absolute, 'utf8')) }
    })
  return {
    seq: Number((session as unknown as { seq: unknown }).seq),
    eventsSha256: hashText(JSON.stringify(events)),
    typeCounts: typeCountsOf(events),
    sessionIds: sessionIdsOf(world.ctx),
    files,
  }
}

/** Compare two type histograms into human-readable positive/negative deltas. */
function describeTypeDeltas(before: Record<string, number>, after: Record<string, number>): string[] {
  const reasons: string[] = []
  const added: string[] = []
  for (const [type, count] of Object.entries(after)) {
    const previous = before[type] ?? 0
    if (count > previous) added.push(`${type}×${count - previous}`)
  }
  for (const [type, count] of Object.entries(before)) {
    const next = after[type] ?? 0
    if (next < count) reasons.push(`eventos removidos: ${type}×${count - next}`)
  }
  if (added.length > 0) reasons.unshift(`novos eventos: ${added.join(', ')}`)
  return reasons
}

/**
 * Structural diff of two world snapshots.
 * @param a - before snapshot.
 * @param b - after snapshot.
 * @returns `{ identical, reasons }`; reasons look like "seq 12→13",
 *   "novos eventos: session-log-deepseek/delivery-accepted×1", "arquivo novo: …".
 */
export function diffWorld(a: WorldSnapshot, b: WorldSnapshot): { identical: boolean; reasons: string[] } {
  const reasons: string[] = []
  if (a.seq !== b.seq) reasons.push(`seq ${a.seq}→${b.seq}`)
  if (a.eventsSha256 !== b.eventsSha256) {
    reasons.push(`eventos sha256 ${a.eventsSha256.slice(0, 12)}→${b.eventsSha256.slice(0, 12)}`)
  }
  reasons.push(...describeTypeDeltas(a.typeCounts, b.typeCounts))
  if (JSON.stringify(a.sessionIds) !== JSON.stringify(b.sessionIds)) {
    const newSessions = b.sessionIds.filter(id => !a.sessionIds.includes(id))
    const gone = a.sessionIds.filter(id => !b.sessionIds.includes(id))
    reasons.push(`sessões ${a.sessionIds.join(',')}→${b.sessionIds.join(',')}`)
    if (newSessions.length > 0) reasons.push(`novas sessões: ${newSessions.join(',')}`)
    if (gone.length > 0) reasons.push(`sessões removidas: ${gone.join(',')}`)
  }
  const beforeFiles = new Map(a.files.map(file => [file.path, file]))
  const afterFiles = new Map(b.files.map(file => [file.path, file]))
  for (const [path, file] of afterFiles) {
    const previous = beforeFiles.get(path)
    if (previous === undefined) reasons.push(`arquivo novo: ${path} (${file.bytes} B)`)
    else if (previous.sha256 !== file.sha256) reasons.push(`arquivo alterado: ${path} (${previous.bytes}→${file.bytes} B)`)
  }
  for (const path of beforeFiles.keys()) {
    if (!afterFiles.has(path)) reasons.push(`arquivo removido: ${path}`)
  }
  return { identical: reasons.length === 0, reasons }
}

/**
 * Throw unless two snapshots are identical (the zero-write assertion).
 * @param a - before snapshot.
 * @param b - after snapshot.
 */
export function assertWorldUnchanged(a: WorldSnapshot, b: WorldSnapshot): void {
  const { identical, reasons } = diffWorld(a, b)
  if (!identical) throw new Error(`zero-write: o mundo mudou — ${reasons.join('; ')}`)
}

/**
 * Event types in canonical order for the drift fixture.
 *
 * The loop admits the step preamble (`step/start`, `system/message`,
 * `developer/message`, `user/message`) in one synchronous section whose internal
 * order is an implementation detail; this normalization sorts each maximal run
 * of those types by a fixed rank so the fixture can demand an ORDERED
 * subsequence from the builder without pinning that detail (the builder emits
 * the `compaction-basic` order, the loop emits its own).
 * @param session - live session.
 * @returns the normalized event-type sequence.
 */
export function normalizedTypes(session: Session): string[] {
  const unordered = new Set(['step/start', 'system/message', 'developer/message', 'user/message'])
  const rank: Record<string, number> = { 'step/start': 0, 'system/message': 1, 'developer/message': 2, 'user/message': 3 }
  const output: string[] = []
  let run: string[] = []
  const flush = (): void => {
    if (run.length === 0) return
    const sorted = run.length === 1
      ? run
      : run.map((type, index) => ({ type, index }))
        .sort((left, right) => (rank[left.type] ?? 99) - (rank[right.type] ?? 99) || left.index - right.index)
        .map(entry => entry.type)
    output.push(...sorted)
    run = []
  }
  for (const event of eventsOf(session)) {
    const type = String(event.type)
    if (unordered.has(type)) run.push(type)
    else {
      flush()
      output.push(type)
    }
  }
  flush()
  return output
}
