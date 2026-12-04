/**
 * World snapshot + structural diff: the ORACLE of the zero-write matrix.
 *
 * F0-08 spike deliverable (`spikes/zero-write/harness/`), promoted by F1-06 to
 * `test/helpers/diff-session.ts` with the same names and signatures.
 *
 * `Session.snapshotEvents()` is deprecated for product code; this harness uses
 * it as a test oracle and ONLY here (the whole spike calls it only through
 * `snapshotWorld`). `WorldSnapshot` hashes the full event log plus every
 * persisted `*.jsonl` file under the composition's sessions root, so an
 * accepted upload watermark or a durability flush is visible even when the
 * model-visible surface is unchanged.
 *
 * API:
 *   snapshotWorld(world, session, { flush?: boolean }) => Promise<WorldSnapshot>
 *   diffWorld(a, b) => { identical: boolean, reasons: string[] }
 *   assertWorldUnchanged(a, b) => void   (throws with the reasons)
 *   hashText(text) => hex sha256
 * WorldSnapshot: { seq, eventsSha256, typeCounts, sessionIds,
 *                  files: { path, bytes, sha256 }[], eventCount }
 */

import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

/** Hex sha256 of a UTF-8 string. */
export function hashText(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

/** Recursively list `*.jsonl` files under a sessions root (relative, sorted). */
function listJsonlFiles(root) {
  if (!existsSync(root)) return []
  const out = []
  const walk = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const absolute = join(directory, entry.name)
      if (entry.isDirectory()) walk(absolute)
      else if (entry.isFile() && entry.name.endsWith('.jsonl')) out.push(relative(root, absolute))
    }
  }
  walk(root)
  return out.sort()
}

/** Type histogram of a session event log. */
function typeCountsOf(events) {
  const counts = {}
  for (const event of events) counts[event.type] = (counts[event.type] ?? 0) + 1
  return counts
}

/**
 * Snapshot the world of one parent session.
 * @param world - `{ ctx, sessionsRoot }` (a composition satisfies this shape)
 * @param session - live parent session
 * @param options - `flush: false` skips the durability checkpoint (default: flush)
 * @returns the structural snapshot
 */
export async function snapshotWorld(world, session, options = {}) {
  if (options.flush !== false) await world.ctx.sessions.flush(session)
  const events = session.snapshotEvents()
  const files = listJsonlFiles(world.sessionsRoot).map((path) => {
    const absolute = join(world.sessionsRoot, path)
    const stat = statSync(absolute)
    return { path, bytes: stat.size, sha256: hashText(readFileSync(absolute, 'utf8')) }
  })
  return {
    seq: Number(session.seq),
    eventCount: events.length,
    eventsSha256: hashText(JSON.stringify(events)),
    typeCounts: typeCountsOf(events),
    sessionIds: world.ctx.sessions.list().map(entry => String(entry.id)).sort(),
    files,
  }
}

/** Compare two type histograms into human-readable positive/negative deltas. */
function describeTypeDeltas(before, after) {
  const reasons = []
  const added = []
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
 * @param a - before snapshot
 * @param b - after snapshot
 * @returns `{ identical, reasons }`; reasons look like "seq 12→13",
 *   "novos eventos: session-log-deepseek/delivery-accepted×1", "arquivo novo: …"
 */
export function diffWorld(a, b) {
  const reasons = []
  if (a.seq !== b.seq) reasons.push(`seq ${a.seq}→${b.seq}`)
  if (a.eventsSha256 !== b.eventsSha256) reasons.push(`eventos sha256 ${a.eventsSha256.slice(0, 12)}→${b.eventsSha256.slice(0, 12)}`)
  reasons.push(...describeTypeDeltas(a.typeCounts, b.typeCounts))
  if (JSON.stringify(a.sessionIds) !== JSON.stringify(b.sessionIds)) {
    reasons.push(`sessões ${a.sessionIds.join(',')}→${b.sessionIds.join(',')}`)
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
 * Throw unless two snapshots are identical (used by the zero-write assertions).
 * @param a - before snapshot
 * @param b - after snapshot
 */
export function assertWorldUnchanged(a, b) {
  const { identical, reasons } = diffWorld(a, b)
  if (!identical) throw new Error(`zero-write: o mundo mudou — ${reasons.join('; ')}`)
}
