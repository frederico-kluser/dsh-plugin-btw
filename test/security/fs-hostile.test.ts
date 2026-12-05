/**
 * S4 — FS `private-jsonl` hostil (F5-04/T6; R6/N5; ADR-09/14).
 *
 * `mkdtemp` + porta real + FS real: modos 0700/0600 sob *umask* 000/022/077
 * (cada uma num SUBPROCESSO, porque `process.umask` é global), *symlinks* em
 * TOCTOU determinístico (isca plantada ANTES da escrita), *traversal* no
 * `sessionId`, FIFO que travaria um leitor ingênuo, falha injetada no meio da
 * escrita, diretório somente-leitura degradando para `memory` (a `ask` segue), e
 * `memory`/`none` com ZERO escritas no *tripwire*.
 *
 * O caso 1 (*probe* POSIX) falha ruidosamente em volume que não honra modos:
 * privacidade sem 0700/0600 seria um falso senso de segurança (nunca pular).
 */

import assert from 'node:assert/strict'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import {
  DAY,
  HOSTILE_SESSION_IDS,
  T0,
  drainMicrotasks,
  entriesOf,
  exchange,
  freshHome,
  hardenedSidecar,
  holdFifoOpen,
  iso,
  makeFifo,
  makeScratch,
  makeWorld,
  modeOf,
  probeUmask,
  readText,
  removeTree,
  sessionPath,
  sidecar,
} from './_support/hostile-fs.ts'
import { createPrivateJsonlPort, hashSessionId, serializeRecord } from '../../src/host/persistence.ts'
import { createThreadStore } from '../../src/host/store.ts'
import { DSH_SECURITY_FS_MODES } from './_support/constants.ts'
import { installTripwires } from './_support/tripwires.ts'
import { resolveConfig } from '../../src/shared/config.ts'

/** Scratch de TODA a suíte (TMPDIR; removido no `after`). */
const SCRATCH = makeScratch()
after(() => { removeTree(SCRATCH) })

/** Modos POSIX esperados (constantes documentadas no relatório). */
const MODES = DSH_SECURITY_FS_MODES

test('S4-0 probe: o volume honra 0700/0600 (falha ruidosa, nunca skip)', () => {
  const home = freshHome(SCRATCH)
  const probeDir = join(home, 'probe-dir')
  mkdirSync(probeDir, { mode: 0o700 })
  writeFileSync(join(home, 'probe-file'), 'x', { mode: 0o600 })
  const dirMode = modeOf(probeDir)
  const fileMode = modeOf(join(home, 'probe-file'))
  if (dirMode !== MODES.dir || fileMode !== MODES.file) {
    assert.fail(
      `Erro: o volume ${SCRATCH} não honra modos POSIX (dir ${dirMode.toString(8)}, file ${fileMode.toString(8)}) `
      + '— Solução: rode com TMPDIR num volume POSIX',
    )
  }
  assert.equal(dirMode, 0o700)
  assert.equal(fileMode, 0o600)
})

test('S4-1..3 umask 000/022/077 em SUBPROCESSO: dir 0700, arquivo e temporário 0600', async (t) => {
  for (const umask of [0o000, 0o022, 0o077]) {
    await t.test(`umask ${umask.toString(8).padStart(3, '0')}`, async (sub) => {
      const home = freshHome(SCRATCH)
      const result = await probeUmask(umask, home)
      assert.equal(result.status, 0, `subprocesso saiu 0: ${result.stderr.slice(-200)}`)
      assert.equal(result.degraded, false, 'porta não degradou')
      assert.equal(result.dirMode, 0o700, `diretório 0700 sob umask ${umask.toString(8)} (obtido ${result.dirMode.toString(8)})`)
      assert.equal(result.fileMode, 0o600, `arquivo 0600 sob umask ${umask.toString(8)} (obtido ${result.fileMode.toString(8)})`)
      assert.equal(result.tempOpenMode, 0o600, `open("wx") do temporário 0600 (obtido ${String(result.tempOpenMode)}`)
      assert.equal(result.tempFchmodMode, 0o600, 'fchmod força 0600 (umask tira bits só na criação)')
      assert.equal(result.tempLeft, 0, 'nenhum .tmp remanescente')
      sub.diagnostic(
        `S4 umask=${umask.toString(8)} dir=${result.dirMode.toString(8)} file=${result.fileMode.toString(8)} `
        + `tmpOpen=${result.tempOpenMode?.toString(8) ?? '?'} tmpFchmod=${result.tempFchmodMode?.toString(8) ?? '?'}`,
      )
    })
  }
})

test('S4-4 diretório pré-existente 0755 é endurecido para 0700', async () => {
  const home = freshHome(SCRATCH)
  const dir = sidecar(home)
  mkdirSync(dir, { recursive: true })
  const world = makeWorld({ home })
  await world.port.loadAll()
  assert.equal(modeOf(dir), 0o700, 'diretório apertado para 0700')
  await world.port.dispose()
})

test('S4-5 symlink no diretório btw-sidecar ⇒ degrada e a isca fica INTACTA', async () => {
  const home = freshHome(SCRATCH)
  const victim = join(SCRATCH, 'victim-dir')
  mkdirSync(victim, { mode: 0o700 })
  writeFileSync(join(victim, 'keep.txt'), 'KEEP')
  symlinkSync(victim, sidecar(home), 'dir')
  const world = makeWorld({ home })
  await world.port.save('s1', [exchange('e1')])
  assert.equal(world.port.degraded, true, 'porta degradada')
  assert.equal(world.warnings.length, 1, 'exatamente 1 aviso')
  assert.deepEqual(entriesOf(victim), ['keep.txt'], 'nada criado na pasta da vítima')
  assert.equal(readText(join(victim, 'keep.txt')), 'KEEP')
  assert.equal(lstatSync(sidecar(home)).isSymbolicLink(), true, 'o link não foi seguido/removido')
  await world.port.dispose()
})

test('S4-6 symlink no ARQUIVO-alvo ⇒ a isca fica intacta e o link vira arquivo regular 0600', async () => {
  const home = freshHome(SCRATCH)
  hardenedSidecar(home)
  const victim = join(SCRATCH, 'victim-file')
  writeFileSync(victim, 'PRECIOUS\n', { mode: 0o644 })
  symlinkSync(victim, sessionPath(home, 's1'))
  const world = makeWorld({ home })
  const loaded = await world.port.loadAll()
  assert.equal(loaded.size, 0, 'leitura recusa o link (O_NOFOLLOW)')
  await world.port.save('s1', [exchange('e1')])
  const file = sessionPath(home, 's1')
  assert.equal(lstatSync(file).isFile(), true, 'rename substitui o link por arquivo regular')
  assert.equal(modeOf(file), 0o600, 'arquivo regular 0600')
  assert.equal(readText(victim), 'PRECIOUS\n', 'a isca nunca é atravessada')
  await world.port.dispose()
})

test('S4-7 symlink plantado no NOME DO TEMPORÁRIO (tmpSuffix fixo) ⇒ wx falha, isca intacta, 1 aviso', async () => {
  const home = freshHome(SCRATCH)
  const suffix = 'deadbeef0000'
  const world = makeWorld({ home, extras: { tmpSuffix: () => suffix } })
  await world.port.loadAll() // inicializa ANTES de plantar o link (TOCTOU determinístico)
  const target = sessionPath(home, 's1')
  const tmp = `${target}.${suffix}.tmp`
  const victim = join(SCRATCH, 'victim-temp')
  writeFileSync(victim, 'PRECIOUS\n', { mode: 0o644 })
  symlinkSync(victim, tmp)
  await world.port.save('s1', [exchange('e1')])
  assert.equal(world.port.degraded, true, 'open("wx") sobre o link falha e degrada')
  assert.equal(world.warnings.length, 1, '1 aviso (sem conteúdo de troca)')
  assert.equal(readText(victim), 'PRECIOUS\n', 'a isca do temporário fica intacta')
  assert.equal(existsSync(tmp), false, 'o link plantado não permanece como arquivo de dados')
  assert.equal(existsSync(target), false, 'nenhum arquivo de dados é criado a partir do link')
  await world.port.dispose()
})

test('S4-8 traversal/unicode no sessionId: nome é hash, nada escapa do btw-sidecar', async () => {
  const home = freshHome(SCRATCH)
  const world = makeWorld({ home })
  const outside = join(SCRATCH, 'outside-canary.txt')
  writeFileSync(outside, 'FORA\n')
  for (const sessionId of HOSTILE_SESSION_IDS) {
    // `save` nunca lança; o nome do arquivo é SEMPRE hash e o diretório nunca cresce fora.
    await assert.doesNotReject(async () => {
      await world.port.save(sessionId, [exchange('e1')])
      await world.port.remove(sessionId)
    }, `sessionId hostil não pode lançar: ${JSON.stringify(sessionId.slice(0, 24))}`)
  }
  const dir = sidecar(home)
  assert.equal(readText(outside), 'FORA\n', 'nenhuma escrita fora do diretório')
  for (const name of entriesOf(dir)) {
    assert.match(name, /^[0-9a-f]{32}\.jsonl$/u, `nome é hash (${name})`)
  }
  // Nome = hash: dois ids que diferem só em caixa NÃO colidem.
  const upper = hashSessionId('ID')
  const lower = hashSessionId('id')
  assert.notEqual(upper, lower, 'hash de ID ≠ hash de id')
  assert.match(upper, /^[0-9a-f]{32}$/u)
  await world.port.dispose()
})

test('S4-9 purge não segue symlink nem apaga fora do diretório', async () => {
  const home = freshHome(SCRATCH)
  const world = makeWorld({ home })
  await world.port.loadAll()
  const dir = sidecar(home)
  // Link com NOME de arquivo válido apontando para fora: nunca deve ser lido/apagado.
  const outside = join(SCRATCH, 'outside-target.jsonl')
  writeFileSync(outside, 'FORA\n', { mode: 0o644 })
  symlinkSync(outside, join(dir, `${'a'.repeat(32)}.jsonl`))
  // Arquivos fora do padrão e um arquivo expirado de verdade.
  writeFileSync(join(dir, 'notas.txt'), 'NOTAS')
  const expired = 'sessao-expirada'
  writeFileSync(sessionPath(home, expired), `${serializeRecord(expired, exchange('old', { at: iso(-10 * DAY) }))}\n`)
  const result = await world.port.purge()
  assert.equal(result.removedFiles, 1, 'só o arquivo expirado é removido')
  assert.equal(existsSync(sessionPath(home, expired)), false)
  assert.equal(existsSync(outside), true, 'alvo do symlink preservado')
  assert.equal(readText(outside), 'FORA\n')
  assert.equal(readText(join(dir, 'notas.txt')), 'NOTAS', 'arquivo fora do padrão preservado')
  assert.equal(lstatSync(join(dir, `${'a'.repeat(32)}.jsonl`)).isSymbolicLink(), true)
  await world.port.dispose()
})

test('S4-10 FIFO no diretório não trava a leitura (O_NONBLOCK) e a isca sobrevive', async (t) => {
  const home = freshHome(SCRATCH)
  hardenedSidecar(home)
  const fifo = sessionPath(home, 'fifo-session')
  if (!makeFifo(fifo)) {
    t.skip('mkfifo não disponível neste ambiente')
    return
  }
  const holder = await holdFifoOpen(fifo)
  try {
    const world = makeWorld({ home })
    const started = Date.now()
    const loaded = await world.port.loadAll()
    const elapsed = Date.now() - started
    assert.equal(loaded.size, 0, 'FIFO recusado como não-regular')
    assert.ok(elapsed < 2_000, `leitura hostil não travou (${elapsed} ms)`)
    assert.equal(world.port.degraded, false, 'FIFO recusado não degrada a porta')
    await world.port.dispose()
  } finally {
    holder.kill()
  }
})

test('S4-11 falha no meio da escrita NÃO deixa arquivo parcial (alvo é diretório)', async () => {
  const home = freshHome(SCRATCH)
  hardenedSidecar(home)
  const target = sessionPath(home, 's1')
  mkdirSync(target, { recursive: true }) // rename(tmp → diretório) falha (EISDIR)
  const world = makeWorld({ home })
  await world.port.save('s1', [exchange('e1')])
  assert.equal(world.port.degraded, true, 'falha de rename degrade a porta')
  assert.equal(lstatSync(target).isDirectory(), true, 'diretório-alvo intacto')
  assert.deepEqual(entriesOf(home).includes('s1'), false)
  const leftovers = readdirSync(sidecar(home)).filter(name => name.endsWith('.tmp'))
  assert.deepEqual(leftovers, [], 'temporário removido no caminho de erro (sem parcial)')
  await world.port.dispose()
})

test('S4-12 diretório somente-leitura: degrada para memory (1 aviso) e o fio continua na memória', async (t) => {
  const isRoot = typeof process.getuid === 'function' && process.getuid() === 0
  if (isRoot) {
    t.skip('root ignora permissões de diretório; rode como usuário comum')
    return
  }
  const home = freshHome(SCRATCH)
  const port = createPrivateJsonlPort({
    homeDir: home,
    getConfig: () => resolveConfig({ persistence: 'private-jsonl' }),
    warn: () => {},
    info: () => {},
  })
  const { chmodSync } = await import('node:fs')
  chmodSync(home, 0o500)
  try {
    const store = createThreadStore({ getConfig: () => resolveConfig({ persistence: 'private-jsonl' }), persistence: port })
    await store.ready
    assert.equal(port.degraded, true, 'porta degradada')
    assert.equal(store.effectiveMode(), 'memory', 'store volta a operar em memory')
    store.begin('sessao-ro', 'ex-1')
    assert.equal(store.commit('sessao-ro', exchange('ex-1')), true, 'commit segue na memória')
    assert.deepEqual(store.list('sessao-ro').map(item => item.id), ['ex-1'])
    await store.dispose()
    await port.dispose()
  } finally {
    chmodSync(home, 0o700)
    await port.dispose()
  }
})

test('S4-13 memory/none ⇒ 0 escritas no tripwire durante um ciclo completo do fio', async () => {
  for (const mode of ['memory', 'none'] as const) {
    const config = () => resolveConfig({ persistence: mode })
    const store = createThreadStore({ getConfig: config })
    const tripwires = installTripwires()
    try {
      await store.ready
      store.begin('sessao-mem', 'ex-1')
      const committed = store.commit('sessao-mem', exchange('ex-1'))
      assert.equal(committed, mode === 'memory', `${mode}: commit ${mode === 'memory' ? 'entra no anel' : 'é no-op'}`)
      assert.deepEqual(store.list('sessao-mem').map(item => item.id), mode === 'memory' ? ['ex-1'] : [])
      store.clear('sessao-mem')
      assert.deepEqual(store.list('sessao-mem'), [])
    } finally {
      tripwires.restore()
    }
    assert.equal(tripwires.counts.fsWrites, 0, `${mode}: 0 escritas em disco`)
    assert.equal(tripwires.networkCalls(), 0, `${mode}: 0 chamadas de rede`)
    await store.dispose()
  }
})

test('S4-14 arquivo maior que maxFileBytes é recusado sem travar (leitura parcial tolerante)', async () => {
  const home = freshHome(SCRATCH)
  hardenedSidecar(home)
  writeFileSync(sessionPath(home, 'grande'), 'x'.repeat(4096))
  const world = makeWorld({ home, extras: { maxFileBytes: 64 } })
  const started = Date.now()
  const loaded = await world.port.loadAll()
  const elapsed = Date.now() - started
  assert.equal(loaded.has('grande'), false, 'arquivo acima do teto ignorado')
  assert.ok(elapsed < 2_000, `sem travar (${elapsed} ms)`)
  assert.equal(world.port.degraded, false)
  await world.port.dispose()
})

test('S4-15 nome do arquivo não expõe o sessionId cru (hash de 32 hex)', async () => {
  const home = freshHome(SCRATCH)
  const world = makeWorld({ home })
  const sessionId = 'sessao-secreta-do-usuario'
  await world.port.save(sessionId, [exchange('e1')])
  const name = `${hashSessionId(sessionId)}.jsonl`
  assert.equal(existsSync(join(sidecar(home), name)), true)
  assert.equal(name.includes(sessionId), false)
  assert.equal(name.includes('sessao'), false)
  const lines = readText(sessionPath(home, sessionId)).trim().split('\n')
  const parsed = JSON.parse(lines[0] ?? '{}') as { sessionId?: string }
  assert.equal(parsed.sessionId, sessionId, 'o id vai DENTRO da linha (0600), não no nome')
  await world.port.dispose()
})

test('S4-16 restart preserva 0700/0600 e o round-trip', async () => {
  const home = freshHome(SCRATCH)
  const first = makeWorld({ home })
  await first.port.save('s1', [exchange('e1', { reasoning: 'nao-persistir' })])
  await first.port.dispose()
  assert.equal(modeOf(sidecar(home)), 0o700)
  assert.equal(modeOf(sessionPath(home, 's1')), 0o600)
  const second = makeWorld({ home })
  const loaded = await second.port.loadAll()
  assert.deepEqual(loaded.get('s1')?.map(item => item.id), ['e1'])
  assert.equal(readText(sessionPath(home, 's1')).includes('nao-persistir'), false)
  await second.port.dispose()
})

test('S4-17 componente PAI symlink do home é aceito (ADR D1) mas o último não', async () => {
  const real = join(SCRATCH, 'real-parent')
  mkdirSync(real, { recursive: true })
  const linkParent = join(SCRATCH, 'link-parent')
  symlinkSync(real, linkParent, 'dir')
  const home = join(linkParent, 'home')
  mkdirSync(home, { recursive: true })
  const world = makeWorld({ home })
  await world.port.save('s1', [exchange('e1')])
  assert.equal(existsSync(join(real, 'home', 'btw-sidecar', `${hashSessionId('s1')}.jsonl`)), true)
  assert.equal(modeOf(join(real, 'home', 'btw-sidecar')), 0o700)
  await world.port.dispose()
})

test('S4-18 avisos nunca contêm texto de troca nem segredo (canário por valor)', async () => {
  const home = freshHome(SCRATCH)
  const suffix = 'abcdefabcdef'
  const world = makeWorld({ home, extras: { tmpSuffix: () => suffix } })
  await world.port.loadAll()
  const target = sessionPath(home, 's1')
  const victim = join(SCRATCH, 'victim-canary')
  writeFileSync(victim, 'PRECIOUS\n')
  symlinkSync(victim, `${target}.${suffix}.tmp`)
  const canary = 'CANARY-TEXTO-DE-TROCA-XYZZY'
  const secret = `sk-btw-canário-${'b'.repeat(24)}`
  await world.port.save('s1', [exchange('e1', { question: `pergunta ${canary}`, answer: `resposta ${secret}` })])
  assert.equal(world.port.degraded, true)
  for (const line of [...world.warnings, ...world.infos]) {
    assert.equal(line.includes(canary), false, 'aviso sem texto de troca')
    assert.equal(line.includes(secret), false, 'aviso sem segredo')
    assert.match(line, /^\[dsh-btw\]/u, 'linha de diagnóstico com prefixo do plugin')
    assert.ok(line.length <= 300, `linha ≤ 300 chars (${line.length})`)
  }
  await world.port.dispose()
})

test('S4-19 drenagem determinística: purge agendada por máximo roda sem timers reais', async () => {
  const home = freshHome(SCRATCH)
  const world = makeWorld({ home, config: { privateJsonl: { ttlDays: 365, maxRecords: 2 } } })
  await world.port.save('s1', [exchange('a', { at: iso(-3_000) }), exchange('b', { at: iso(-2_000) })])
  await world.port.save('s2', [exchange('c', { at: iso(-1_000) })])
  await drainMicrotasks()
  const loaded = await world.port.loadAll()
  const total = [...loaded.values()].reduce((sum, rows) => sum + rows.length, 0)
  assert.ok(total <= 2, `máximo global de 2 registros respeitado (tem ${total})`)
  assert.equal(total, 2)
  await world.port.dispose()
})

test('S4-20 escrita é atômica sob concorrência (50 saves ⇒ 1 arquivo válido, 0 tmp)', async () => {
  const home = freshHome(SCRATCH)
  const world = makeWorld({ home })
  const saves: Promise<void>[] = []
  for (let index = 1; index <= 50; index += 1) {
    saves.push(world.port.save('s1', [exchange(`e${index}`, { at: iso(index * 1_000) })]))
  }
  await Promise.all(saves)
  const entries = entriesOf(sidecar(home))
  assert.equal(entries.length, 1, 'um único arquivo de dados')
  assert.equal(entries.filter(name => name.endsWith('.tmp')).length, 0)
  assert.equal(modeOf(sessionPath(home, 's1')), 0o600)
  const loaded = await world.port.loadAll()
  assert.deepEqual(loaded.get('s1')?.map(item => item.id), ['e50'])
  await world.port.dispose()
})

test('S4-21 relógio injetado: TTL exatamente no limite FICA (default 7 dias)', async () => {
  const home = freshHome(SCRATCH)
  const world = makeWorld({ home })
  const atLimit = exchange('limite', { at: iso(-7 * DAY) })
  const expired = exchange('expirado', { at: iso(-7 * DAY - 1) })
  await world.port.save('s1', [atLimit])
  await world.port.save('s2', [expired])
  assert.equal(T0, Date.parse('2026-12-04T00:00:00.000Z'))
  await world.port.purge()
  const loaded = await world.port.loadAll()
  assert.deepEqual(loaded.get('s1')?.map(item => item.id), ['limite'], 'no limite exato fica')
  assert.equal(loaded.has('s2'), false, '1 ms além do TTL sai')
  await world.port.dispose()
})
