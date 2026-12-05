/**
 * F3-02 — persistência `private-jsonl` em **FS REAL** (macOS/APFS no Mac): os
 * **18** casos nomeados no PASSO 6 do ROADMAP. Sem rede e sem `sleep`; relógio
 * e scheduler injetados; TODA a suíte vive dentro de
 * `mkdtemp($TMPDIR/btw-persist-)` — nunca o `~/.dsh` de produção. Na execução
 * oficial: `TMPDIR=/Volumes/Ext2TB/tmp` (HD externo, APFS) para o *probe* de
 * modos POSIX.
 *
 * O caso 1 (*probe*) **falha ruidosamente** (não pula) se o volume não honrar
 * 0700/0600: privacidade de fio lateral em volume exFAT/NTFS seria um falso
 * senso de segurança (R6/N5; ADR-09/14).
 */

import assert from 'node:assert/strict'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'

import {
  createPrivateJsonlPort,
  hashSessionId,
  serializeRecord,
  type PrivateJsonlOptions,
} from '../../src/host/persistence.ts'
import type { ThreadPersistencePort } from '../../src/host/store.ts'
import { resolveConfig } from '../../src/shared/config.ts'
import type { BtwExchange } from '../../src/shared/wire.ts'

/** Instante-base congelado (o relógio da porta é sempre injetado). */
const T0 = Date.parse('2026-12-04T00:00:00.000Z')

/** Um dia em ms (TTL padrão = 7 dias). */
const DAY = 86_400_000

/** Raiz de TODA a suíte — `mkdtemp` no volume do `TMPDIR` (externo no Mac). */
const SCRATCH = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'btw-persist-'))

after(() => { rmSync(SCRATCH, { recursive: true, force: true }) })

/** Home descartável por caso (`never ~/.dsh`). */
let sequence = 0
function freshHome(): string {
  sequence += 1
  const home = join(SCRATCH, `home-${sequence}`)
  mkdirSync(home, { recursive: true, mode: 0o700 })
  return home
}

/** Diretório da persistência dentro de um home. */
function sidecar(home: string): string {
  return join(home, 'btw-sidecar')
}

/** Caminho do arquivo de uma sessão (`<sha256-32>.jsonl`). */
function sessionPath(home: string, sessionId: string): string {
  return join(sidecar(home), `${hashSessionId(sessionId)}.jsonl`)
}

/** Cria o `btw-sidecar` já endurecido para um caso que precisa plantá-lo antes. */
function hardenedSidecar(home: string): string {
  const dir = sidecar(home)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  chmodSync(dir, 0o700)
  return dir
}

/** ISO-8601 deslocado de `offsetMs` em relação a `T0`. */
function iso(offsetMs = 0): string {
  return new Date(T0 + offsetMs).toISOString()
}

/** Troca de fábrica (JSON puro; sobrescrita por caso). */
function exchange(id: string, overrides: Partial<BtwExchange> = {}): BtwExchange {
  return {
    id,
    question: `q-${id}`,
    answer: `a-${id}`,
    at: iso(0),
    openTurn: false,
    ...overrides,
  }
}

/** Ids das trocas realmente gravadas no arquivo da sessão. */
function idsOnDisk(home: string, sessionId: string): string[] {
  const text = readFileSync(sessionPath(home, sessionId), 'utf8')
  const ids: string[] = []
  for (const line of text.split('\n')) {
    if (line === '') continue
    const parsed = JSON.parse(line) as { readonly exchange?: { readonly id?: unknown } }
    if (typeof parsed.exchange?.id === 'string') ids.push(parsed.exchange.id)
  }
  return ids
}

/** Mundo de teste: porta, relógio controlado, avisadores e scheduler falso. */
interface World {
  readonly home: string
  readonly port: ThreadPersistencePort
  readonly clock: { now(): number; advance(ms: number): void }
  readonly warnings: string[]
  readonly infos: string[]
  readonly scheduled: { readonly fn: () => void; readonly ms: number }[]
  readonly stopped: { count: number }
  setConfig(partial: Parameters<typeof resolveConfig>[0]): void
}

/** Opções extras aceitas por um mundo (nunca homeDir/getConfig/clock). */
type WorldExtras = Pick<PrivateJsonlOptions, 'maxFileBytes' | 'purgeIntervalMs' | 'platform'> & {
  readonly tmpSuffix?: () => string
}

/**
 * Cria uma porta nova (equivale a um restart do processo).
 * @param options - home existente (restart) e config parcial.
 */
function makeWorld(options: {
  readonly home?: string
  readonly config?: Parameters<typeof resolveConfig>[0]
  readonly extras?: WorldExtras
} = {}): World {
  const home = options.home ?? freshHome()
  let now = T0
  let config = resolveConfig({ persistence: 'private-jsonl', ...options.config })
  const warnings: string[] = []
  const infos: string[] = []
  const scheduled: { fn: () => void; ms: number }[] = []
  const stopped = { count: 0 }
  const port = createPrivateJsonlPort({
    homeDir: home,
    getConfig: () => config,
    clock: { now: () => now },
    scheduler: {
      every(fn: () => void, ms: number) {
        scheduled.push({ fn, ms })
        return () => { stopped.count += 1 }
      },
    },
    warn: (message) => { warnings.push(message) },
    info: (message) => { infos.push(message) },
    ...options.extras,
  })
  return {
    home,
    port,
    warnings,
    infos,
    scheduled,
    stopped,
    clock: {
      now: () => now,
      advance(ms: number) { now += ms },
    },
    setConfig(partial) { config = resolveConfig({ persistence: 'private-jsonl', ...partial }) },
  }
}

/** Drena a pilha de microtarefas (a poda agendada roda sem `sleep`). */
async function drainMicrotasks(rounds = 64): Promise<void> {
  for (let index = 0; index < rounds; index += 1) await Promise.resolve()
}

/** Cria um FIFO (named pipe) como um diretório hostil poderia ter. */
function makeFifo(path: string): boolean {
  const made = spawnSync('mkfifo', [path], { stdio: 'ignore' })
  return made.status === 0
}

/** Mantém o FIFO aberto por alguns segundos (uma regressão falha, não trava). */
function holdFifoOpen(path: string): Promise<ChildProcess> {
  return new Promise((resolve, reject) => {
    const holder = spawn('sh', ['-c', 'exec 3<>"$1"; echo open; sleep 4', 'sh', path], { stdio: ['ignore', 'pipe', 'ignore'] })
    holder.once('error', reject)
    holder.stdout?.once('data', () => { resolve(holder) })
  })
}

describe('private-jsonl: FS real (F3-02)', () => {
  test('filesystem honours posix modes (probe)', () => {
    const home = freshHome()
    const probeDir = join(home, 'probe-dir')
    mkdirSync(probeDir, { mode: 0o700 })
    chmodSync(probeDir, 0o700)
    const probeFile = join(home, 'probe-file')
    writeFileSync(probeFile, 'probe\n', { mode: 0o600 })
    chmodSync(probeFile, 0o600)
    const dirMode = statSync(probeDir).mode & 0o777
    const fileMode = statSync(probeFile).mode & 0o777
    if (dirMode !== 0o700 || fileMode !== 0o600) {
      assert.fail('Erro: o volume não honra modos POSIX — Solução: rode com TMPDIR num volume APFS')
    }
  })

  test('creates the directory 0700 and files 0600 even with umask 000', async () => {
    const world = makeWorld()
    const previous = process.umask(0)
    try {
      await world.port.save('s1', [exchange('e1')])
    } finally {
      process.umask(previous)
    }
    assert.equal(statSync(sidecar(world.home)).mode & 0o777, 0o700)
    const file = sessionPath(world.home, 's1')
    assert.equal(statSync(file).mode & 0o777, 0o600)
    assert.equal(world.infos.length, 1, 'uma linha info na criação da porta')
    assert.match(world.infos[0] ?? '', /persistence=private-jsonl/u)
    assert.match(world.infos[0] ?? '', /ttl=7d max=500 records/u)
    assert.equal(world.port.degraded, false)
    await world.port.dispose()
  })

  test('hardens a pre-existing 0755 directory and replaces a 0644 file with a 0600 one', async () => {
    const world = makeWorld()
    const dir = sidecar(world.home)
    mkdirSync(dir, { recursive: true })
    chmodSync(dir, 0o755)
    assert.equal(statSync(dir).mode & 0o777, 0o755)
    const file = sessionPath(world.home, 's1')
    writeFileSync(file, 'lixo que não é JSON\n', { mode: 0o644 })
    chmodSync(file, 0o644)
    assert.equal(statSync(file).mode & 0o777, 0o644)
    await world.port.save('s1', [exchange('e1')])
    assert.equal(statSync(dir).mode & 0o777, 0o700)
    assert.equal(statSync(file).mode & 0o777, 0o600)
    assert.deepEqual(idsOnDisk(world.home, 's1'), ['e1'])
    await world.port.dispose()
  })

  test('save then loadAll round-trips across a restart and reasoning is absent', async () => {
    const home = freshHome()
    const first = makeWorld({ home })
    await first.port.save('s1', [
      exchange('e1', { question: 'pergunta-1', answer: 'resposta-1', reasoning: 'RACIOCINIO-NAO-PERSISTIR' }),
      exchange('e2', { at: iso(1000) }),
    ])
    await first.port.dispose()
    const disk = readFileSync(sessionPath(home, 's1'), 'utf8')
    assert.equal(disk.includes('RACIOCINIO-NAO-PERSISTIR'), false, 'reasoning nunca vai ao disco')
    assert.equal(disk.includes('reasoning'), false)

    const second = makeWorld({ home })
    const loaded = await second.port.loadAll()
    const rows = loaded.get('s1') ?? []
    assert.deepEqual(rows.map(row => row.id), ['e1', 'e2'])
    assert.equal(rows[0]?.question, 'pergunta-1')
    assert.equal(rows[0]?.answer, 'resposta-1')
    assert.equal(rows[0]?.reasoning, undefined)
    assert.equal(second.port.degraded, false)
    await second.port.dispose()
  })

  test('ttl purge at startup removes expired records and deletes emptied files', async () => {
    const home = freshHome()
    const old = makeWorld({ home })
    old.clock.advance(-10 * DAY)
    await old.port.save('expired', [exchange('e-expired', { at: iso(-10 * DAY) })])
    await old.port.dispose()
    assert.equal(existsSync(sessionPath(home, 'expired')), true)

    const freshWorld = makeWorld({ home }) // relógio em T0: o registro tem 10 dias
    const loaded = await freshWorld.port.loadAll()
    assert.equal(loaded.has('expired'), false)
    assert.equal(existsSync(sessionPath(home, 'expired')), false, 'arquivo esvaziado pela poda é apagado')
    await freshWorld.port.dispose()
  })

  test('global maximum keeps the newest N records across sessions', async () => {
    const world = makeWorld({ config: { privateJsonl: { ttlDays: 365, maxRecords: 3 } } })
    await world.port.save('s1', [exchange('old1', { at: iso(-6 * 3_600_000) }), exchange('old2', { at: iso(-5 * 3_600_000) })])
    await world.port.save('s2', [exchange('mid1', { at: iso(-4 * 3_600_000) }), exchange('mid2', { at: iso(-3 * 3_600_000) })])
    await world.port.save('s3', [exchange('new1', { at: iso(-2 * 3_600_000) }), exchange('new2', { at: iso(-1 * 3_600_000) })])
    await drainMicrotasks()
    const purged = await world.port.purge()
    assert.ok(purged.removedRecords >= 0)
    assert.ok(purged.removedFiles >= 0)
    const loaded = await world.port.loadAll()
    assert.deepEqual((loaded.get('s2') ?? []).map(row => row.id), ['mid2'])
    assert.deepEqual((loaded.get('s3') ?? []).map(row => row.id), ['new1', 'new2'])
    assert.equal(loaded.has('s1'), false)
    assert.equal(existsSync(sessionPath(world.home, 's1')), false)
    assert.equal([...loaded.values()].reduce((total, rows) => total + rows.length, 0), 3)
    await world.port.dispose()
  })

  test('corrupt, truncated and foreign lines are skipped and the next save writes a clean file', async () => {
    const home = freshHome()
    const dir = hardenedSidecar(home)
    const sessionId = 'sess-1'
    const valid = serializeRecord(sessionId, exchange('keep'))
    const foreign = serializeRecord('outra-sessao', exchange('foreign'))
    const record = JSON.parse(valid) as Record<string, unknown>
    const version2 = JSON.stringify({ ...record, v: 2 })
    writeFileSync(sessionPath(home, sessionId), [
      valid,
      '{corrompido',
      valid.slice(0, 25),
      foreign,
      version2,
      '',
    ].join('\n') + '\n')
    assert.ok(readdirSync(dir).length > 0)
    const world = makeWorld({ home })
    const loaded = await world.port.loadAll()
    assert.deepEqual((loaded.get(sessionId) ?? []).map(row => row.id), ['keep'])
    assert.equal(loaded.has('outra-sessao'), false)
    assert.equal(world.port.degraded, false)

    await world.port.save(sessionId, [exchange('keep'), exchange('fresh', { at: iso(1000) })])
    assert.deepEqual(idsOnDisk(home, sessionId), ['keep', 'fresh'])
    const text = readFileSync(sessionPath(home, sessionId), 'utf8')
    for (const line of text.split('\n')) {
      if (line === '') continue
      assert.doesNotThrow(() => { JSON.parse(line) }, 'o save reescreve o arquivo limpo')
    }
    await world.port.dispose()
  })

  test('refuses btw-sidecar when it is a symlink and never writes through it', async () => {
    const home = freshHome()
    const victim = join(SCRATCH, 'victim-sidecar-dir')
    mkdirSync(victim, { mode: 0o700 })
    writeFileSync(join(victim, 'keep.txt'), 'KEEP')
    symlinkSync(victim, sidecar(home), 'dir')
    const world = makeWorld({ home })
    assert.equal(world.port.degraded, false)
    const loaded = await world.port.loadAll()
    assert.equal(loaded.size, 0)
    assert.equal(world.port.degraded, true)
    assert.equal(world.warnings.length, 1)
    await world.port.save('s1', [exchange('e1')])
    assert.deepEqual(readdirSync(victim), ['keep.txt'], 'nada pode ser criado na pasta da vítima')
    assert.equal(readFileSync(join(victim, 'keep.txt'), 'utf8'), 'KEEP')
    assert.equal(lstatSync(sidecar(home)).isSymbolicLink(), true)
    await world.port.dispose()
  })

  test('refuses a session file that is a symlink; save replaces the link and leaves the victim untouched', async () => {
    const home = freshHome()
    hardenedSidecar(home)
    const victim = join(SCRATCH, 'victim-session-file')
    writeFileSync(victim, 'PRECIOUS\n', { mode: 0o644 })
    chmodSync(victim, 0o644)
    symlinkSync(victim, sessionPath(home, 's1'))
    const world = makeWorld({ home })
    const loaded = await world.port.loadAll()
    assert.equal(loaded.size, 0, 'o link não é seguido na leitura')
    assert.equal(world.port.degraded, false, 'link recusado não degrada a porta')
    await world.port.save('s1', [exchange('e1')])
    const file = sessionPath(home, 's1')
    assert.equal(lstatSync(file).isFile(), true, 'o rename substitui o link por um arquivo regular')
    assert.equal(readFileSync(victim, 'utf8'), 'PRECIOUS\n')
    assert.equal(statSync(victim).mode & 0o777, 0o644)
    assert.deepEqual((await world.port.loadAll()).get('s1')?.map(row => row.id), ['e1'])
    await world.port.dispose()
  })

  test('does not follow a symlink planted at the temp name', async () => {
    const home = freshHome()
    const suffix = 'deadbeef0000'
    const world = makeWorld({ home, extras: { tmpSuffix: () => suffix } })
    await world.port.loadAll() // inicializa o diretório ANTES de plantar o link
    const target = sessionPath(home, 's1')
    const tmp = `${target}.${suffix}.tmp`
    const victim = join(SCRATCH, 'victim-temp-file')
    writeFileSync(victim, 'PRECIOUS\n', { mode: 0o644 })
    chmodSync(victim, 0o644)
    symlinkSync(victim, tmp)
    await world.port.save('s1', [exchange('e1')])
    assert.equal(world.port.degraded, true)
    assert.equal(world.warnings.length, 1)
    assert.equal(readFileSync(victim, 'utf8'), 'PRECIOUS\n')
    assert.equal(statSync(victim).mode & 0o777, 0o644)
    assert.equal(existsSync(tmp), false, 'o link plantado no temporário não é seguido')
    assert.equal(existsSync(target), false, 'nenhum arquivo é criado na pasta da vítima')
    await world.port.dispose()
  })

  test('a FIFO, a directory or an oversized file at a session path is refused without hanging', async (t) => {
    const home = freshHome()
    hardenedSidecar(home)
    const fifoPath = sessionPath(home, 'fifo-session')
    if (!makeFifo(fifoPath)) {
      t.skip('mkfifo is not available here')
      return
    }
    const holder = await holdFifoOpen(fifoPath)
    try {
      mkdirSync(sessionPath(home, 'dir-session'), { recursive: true })
      writeFileSync(sessionPath(home, 'big-session'), 'x'.repeat(65))
      const world = makeWorld({ home, extras: { maxFileBytes: 64 } })
      const started = Date.now()
      const loaded = await world.port.loadAll()
      const elapsed = Date.now() - started
      assert.equal(loaded.size, 0)
      assert.ok(elapsed < 2000, `a leitura hostil não pode travar (levou ${elapsed} ms)`)
      assert.equal(world.port.degraded, false)
      await world.port.dispose()
    } finally {
      holder.kill()
    }
  })

  test('symlinked parent components of homeDir are accepted', async () => {
    const real = join(SCRATCH, 'real-parent')
    mkdirSync(real, { recursive: true })
    const link = join(SCRATCH, 'link-parent')
    symlinkSync(real, link, 'dir')
    const home = join(link, 'home')
    mkdirSync(home, { recursive: true })
    const world = makeWorld({ home })
    await world.port.save('s1', [exchange('e1')])
    assert.equal(existsSync(join(real, 'home', 'btw-sidecar', `${hashSessionId('s1')}.jsonl`)), true)
    assert.equal(statSync(join(real, 'home', 'btw-sidecar')).mode & 0o777, 0o700)
    assert.deepEqual((await world.port.loadAll()).get('s1')?.map(row => row.id), ['e1'])
    await world.port.dispose()
  })

  test('purge never touches unrelated files or malformed names', async () => {
    const home = freshHome()
    const world = makeWorld({ home })
    await world.port.loadAll() // inicializa o diretório (poda vazia)
    const dir = sidecar(home)
    writeFileSync(join(dir, 'notes.txt'), 'NOTES')
    writeFileSync(join(dir, 'deadbeef.jsonl'), 'nome curto')
    writeFileSync(join(dir, `${'A'.repeat(32)}.jsonl`), 'nome em maiúsculas')
    const expiredSession = 'expired-session'
    writeFileSync(
      sessionPath(home, expiredSession),
      `${serializeRecord(expiredSession, exchange('expired', { at: iso(-10 * DAY) }))}\n`,
    )
    const staleTmp = join(dir, `${hashSessionId('s1')}.jsonl.${'a'.repeat(12)}.tmp`)
    writeFileSync(staleTmp, 'abandonado')
    utimesSync(staleTmp, new Date(T0 - 11 * 60_000), new Date(T0 - 11 * 60_000))
    const recentTmp = join(dir, `${hashSessionId('s2')}.jsonl.${'b'.repeat(12)}.tmp`)
    writeFileSync(recentTmp, 'em uso')
    utimesSync(recentTmp, new Date(T0), new Date(T0))

    const purged = await world.port.purge()
    assert.equal(purged.removedRecords, 1)
    assert.equal(purged.removedFiles, 1)
    assert.equal(existsSync(sessionPath(home, expiredSession)), false)
    assert.equal(existsSync(staleTmp), false, 'temporário com mtime > 10 min é limpo')
    assert.equal(existsSync(recentTmp), true, 'temporário recente é preservado')
    assert.equal(readFileSync(join(dir, 'notes.txt'), 'utf8'), 'NOTES')
    assert.equal(readFileSync(join(dir, 'deadbeef.jsonl'), 'utf8'), 'nome curto')
    assert.equal(readFileSync(join(dir, `${'A'.repeat(32)}.jsonl`), 'utf8'), 'nome em maiúsculas')
    await world.port.dispose()
  })

  test('50 concurrent saves leave one valid 0600 file and no temp files', async () => {
    const world = makeWorld()
    const saves: Promise<void>[] = []
    for (let index = 1; index <= 50; index += 1) {
      saves.push(world.port.save('s1', [exchange(`e${index}`, { at: iso(index * 1000) })]))
    }
    await Promise.all(saves)
    const dir = sidecar(world.home)
    const entries = readdirSync(dir)
    const temps = entries.filter(name => name.endsWith('.tmp'))
    assert.deepEqual(temps, [], 'nenhum *.tmp remanescente')
    assert.equal(entries.length, 1)
    const file = sessionPath(world.home, 's1')
    assert.equal(statSync(file).mode & 0o777, 0o600)
    assert.deepEqual(idsOnDisk(world.home, 's1'), ['e50'], 'o último save enfileirado vence')
    const loaded = await world.port.loadAll()
    assert.deepEqual((loaded.get('s1') ?? []).map(row => row.id), ['e50'])
    assert.equal(world.port.degraded, false)
    await world.port.dispose()
  })

  test('a read-only directory degrades the port: no throw, one warning, later calls are no-ops', async (t) => {
    const isRoot = typeof process.getuid === 'function' && process.getuid() === 0
    if (isRoot) {
      t.skip('root ignora permissões de diretório; rode como usuário comum')
      return
    }
    const home = freshHome()
    chmodSync(home, 0o500)
    const world = makeWorld({ home })
    try {
      const loaded = await world.port.loadAll()
      assert.equal(loaded.size, 0)
      assert.equal(world.port.degraded, true)
      assert.equal(world.warnings.length, 1, 'exatamente 1 aviso por código de erro')
      await assert.doesNotReject(async () => {
        await world.port.save('s1', [exchange('e1')])
        await world.port.remove('s1')
        await world.port.purge()
      })
      assert.equal(world.warnings.length, 1, 'chamadas posteriores são no-op (sem novos avisos)')
      assert.equal(existsSync(sidecar(home)), false)
    } finally {
      await world.port.dispose()
      chmodSync(home, 0o700)
    }
  })

  test('warnings never contain exchange text (canary)', async () => {
    const home = freshHome()
    const suffix = 'abcdefabcdef'
    const world = makeWorld({ home, extras: { tmpSuffix: () => suffix } })
    await world.port.loadAll() // inicializa o diretório ANTES de plantar o link
    const dir = sidecar(home)
    const target = sessionPath(home, 's1')
    const victim = join(SCRATCH, 'victim-canary')
    writeFileSync(victim, 'PRECIOUS\n')
    symlinkSync(victim, `${target}.${suffix}.tmp`)
    const canary = 'CANARY-TEXTO-DE-TROCA-XYZZY'
    const secret = `sk-${'b'.repeat(24)}`
    await world.port.save('s1', [exchange('e1', { question: `pergunta ${canary}`, answer: `resposta ${secret}` })])
    assert.equal(world.port.degraded, true)
    assert.ok(world.warnings.length >= 1)
    for (const line of [...world.warnings, ...world.infos]) {
      assert.equal(line.includes(canary), false, 'aviso/info não pode conter texto de troca')
      assert.equal(line.includes(secret), false, 'aviso/info não pode conter segredo')
    }
    for (const entry of readdirSync(dir)) {
      const content = readFileSync(join(dir, entry), 'utf8')
      assert.equal(content.includes(canary), false)
      assert.equal(content.includes(secret), false)
    }
    await world.port.dispose()
  })

  test('remove deletes the file and dispose stops the periodic purge', async () => {
    const world = makeWorld()
    await world.port.save('s1', [exchange('e1')])
    const file = sessionPath(world.home, 's1')
    assert.equal(existsSync(file), true)
    assert.equal(world.scheduled.length, 1, 'a poda periódica é registrada na criação')
    await world.port.remove('s1')
    assert.equal(existsSync(file), false)
    await world.port.dispose()
    assert.equal(world.stopped.count, 1, 'dispose desfaz o scheduler')
    await world.port.save('s2', [exchange('e2', { at: iso(1000) })])
    assert.equal(existsSync(sessionPath(world.home, 's2')), false, 'porta descartada é no-op')
  })

  test('periodic purge runs on the injected scheduler', async () => {
    const world = makeWorld()
    const file = sessionPath(world.home, 's1')
    await world.port.save('s1', [exchange('e1')])
    assert.equal(existsSync(file), true)
    assert.equal(world.scheduled.length, 1)
    assert.equal(world.scheduled[0]?.ms, 3_600_000, 'intervalo padrão de 1 h')
    world.clock.advance(8 * DAY)
    world.scheduled[0]?.fn()
    await drainMicrotasks()
    assert.equal(existsSync(file), false, 'o tick do scheduler poda o registro expirado')
    await world.port.dispose()
  })
})
