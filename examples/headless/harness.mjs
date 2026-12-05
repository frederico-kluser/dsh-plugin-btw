/**
 * examples/headless/harness.mjs — utilitários do harness headless da F4-05.
 *
 * Compartilhado por `examples/headless/run.mjs` (driver didático),
 * `scripts/e2e.mjs` (runner) e `test/e2e/headless-ctx-btw.test.ts` para não
 * duplicar: overlay `--patch`, home/workspace isolados, spawn do `dsh`
 * headless keyless, leitura do JSONL de sessão persistido (zstd) e o parser do
 * relatório do probe.
 *
 * Regras (G1/G2/G3/G8):
 * - nada aqui lê/imprime chave de API: o `env` do filho é construído a partir do
 *   ambiente do chamador REMOVENDO todo `*_API_KEY`/`*TOKEN*`/`*SECRET*`;
 * - o home do runtime é SEMPRE descartável (`<case>/home`), nunca `~/.dsh`;
 * - não usa `crypto.randomUUID` (RC-38/N6); ids de sessão vêm do próprio DSH;
 * - o checkout do DSH é somente leitura.
 */

import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { zstdDecompressSync } from 'node:zlib'

/** Diretório deste módulo (`examples/headless/`). */
export const HEADLESS_DIR = dirname(fileURLToPath(import.meta.url))

/** Raiz do repositório do plugin (`examples/headless/` → `../..`). */
export const REPO_ROOT = resolve(HEADLESS_DIR, '..', '..')

/** Prefixo de linha devolvido pela ferramenta do probe. */
export const REPORT_PREFIX = 'E2E_BTW_REPORT '

/** Overlay padrão: provider falso + mock + plugin + probe (via `--patch`). */
export const DEFAULT_OVERLAY = Object.freeze({
  provider: 'e2e-mock',
  model: 'e2e-mock',
})

/**
 * Erro de ambiente com o formato obrigatório do projeto.
 * @param {string} what - o que falhou.
 * @param {string} solution - o que fazer.
 * @returns {never}
 */
export function die(what, solution) {
  const error = new Error(`Erro: ${what} — Solução: ${solution}`)
  error.name = 'HarnessEnvironmentError'
  throw error
}

/**
 * Resolve a raiz do checkout do DSH: flag → `DSH_CHECKOUT` → `~/Projects/…` →
 * `/Volumes/Ext2TB/Projects/…`.
 * @param {string | undefined} explicit - valor da flag `--dsh-root`.
 * @returns {string | undefined} caminho existente (sem validar o build).
 */
export function resolveDshRoot(explicit) {
  const candidates = [
    explicit,
    process.env.DSH_CHECKOUT,
    join(homedir(), 'Projects', 'deepseek-harness'),
    '/Volumes/Ext2TB/Projects/deepseek-harness',
  ]
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate !== '' && existsSync(join(candidate, 'package.json'))) return candidate
  }
  return undefined
}

/**
 * Valida o checkout buildado e a ligação de desenvolvimento do repo com o
 * MESMO checkout (uma 2.ª cópia dos singletons derrubaria o plugin).
 * @param {string | undefined} dshRoot - raiz candidata.
 * @returns {string} a raiz validada.
 */
export function validateDshRoot(dshRoot) {
  const root = resolveDshRoot(dshRoot)
  if (root === undefined) {
    die(
      'checkout do DSH não encontrado',
      'passe --dsh-root <checkout buildado> ou exporte DSH_CHECKOUT=/Volumes/Ext2TB/Projects/deepseek-harness',
    )
  }
  const bin = join(root, 'apps', 'cli', 'lib', 'bin.js')
  if (!existsSync(bin)) {
    die(
      `checkout do DSH sem apps/cli/lib/bin.js: ${root}`,
      'aponte para um checkout BUILDADO do DSH (pnpm install && pnpm run build)',
    )
  }
  const plugin = join(REPO_ROOT, 'lib', 'index.js')
  if (!existsSync(plugin)) {
    die(
      `plugin sem lib/index.js: ${plugin}`,
      'rode pnpm run build no repo do plugin antes do harness headless',
    )
  }
  return root
}

/**
 * Confirma que os symlinks `node_modules/@deepseek-ai/*` do repo apontam para o
 * MESMO checkout (ADR-11). Sem isso, o DSH carrega duas cópias dos singletons.
 * @param {string} dshRoot - checkout buildado.
 * @returns {{ alias: string, target: string }} o primeiro link verificado.
 */
export function assertDevSymlinks(dshRoot) {
  const alias = join(REPO_ROOT, 'node_modules', '@deepseek-ai', 'cordis')
  if (!existsSync(alias)) {
    die(
      'node_modules/@deepseek-ai/cordis ausente no repo',
      `rode DSH_CHECKOUT=${dshRoot} node scripts/setup-dev-env.mjs (e pnpm install)`,
    )
  }
  const target = realpathSync(alias)
  const expected = realpathSync(dshRoot)
  const prefix = expected.endsWith('/') ? expected : `${expected}/`
  if (target !== expected && !target.startsWith(prefix)) {
    die(
      `node_modules/@deepseek-ai/cordis aponta para ${target}, fora do checkout ${expected}`,
      `rode DSH_CHECKOUT=${expected} node scripts/setup-dev-env.mjs (uma 2.ª cópia dos singletons quebraria o plugin)`,
    )
  }
  return { alias, target }
}

/**
 * Remove do ambiente tudo que pareça segredo (chave de API/token/senha).
 * O teste E também afirma que o env do filho não tem nenhuma chave.
 * @param {NodeJS.ProcessEnv} source - ambiente de origem.
 * @returns {Record<string, string>} cópia filtrada.
 */
export function cleanEnv(source = process.env) {
  /** @type {Record<string, string>} */
  const env = {}
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined) continue
    if (/API_KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL/i.test(key)) continue
    env[key] = value
  }
  return env
}

/** Cita uma string para YAML de aspas simples (apóstrofo dobrado). */
function yamlQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`
}

/**
 * Escreve o overlay `--patch` do harness: modelo falso, mock e (opcionalmente)
 * o plugin por caminho absoluto; sempre insere o probe.
 * @param {object} options - caminhos e modo.
 * @param {string} options.dir - diretório onde gravar `overlay.yml`.
 * @param {string} options.dshRoot - checkout do DSH (só documentação/diagnóstico).
 * @param {boolean} [options.withSidecar] - incluir a linha manual do plugin
 *   (`false` no modo bundle do E7, em que a camada `dsh.bundle.patch` o monta).
 * @param {string} [options.sidecarEntry] - entry alternativo do plugin.
 * @param {string[]} [options.extraInserts] - linhas `- insert:` adicionais (YAML já formatado).
 * @param {string[]} [options.extraLines] - patches de topo adicionais (YAML já formatado).
 * @returns {string} caminho absoluto do overlay.
 */
export function writeOverlay({ dir, dshRoot, withSidecar = true, sidecarEntry, extraInserts = [], extraLines = [] }) {
  mkdirSync(dir, { recursive: true })
  const path = join(dir, 'overlay.yml')
  const mock = join(HEADLESS_DIR, 'mock-llm.mjs')
  const probe = join(HEADLESS_DIR, 'btw-probe.mjs')
  const sidecar = sidecarEntry ?? join(REPO_ROOT, 'lib', 'index.js')
  const lines = [
    '# Overlay --patch do harness headless da F4-05 (home descartável; sem rede, sem chave).',
    `# DSH_CHECKOUT=${dshRoot}`,
    '- id: agent-default-model',
    '  config:',
    `    provider: ${DEFAULT_OVERLAY.provider}`,
    `    model: ${DEFAULT_OVERLAY.model}`,
    '- insert:',
    '    - id: dsh-btw-e2e-mock-llm',
    `      name: ${yamlQuote(mock)}`,
  ]
  if (withSidecar) lines.push('    - id: dsh-btw-sidecar', `      name: ${yamlQuote(sidecar)}`)
  lines.push('    - id: dsh-btw-headless-probe', `      name: ${yamlQuote(probe)}`)
  lines.push(...extraInserts, ...extraLines)
  writeFileSync(path, `${lines.join('\n')}\n`)
  return path
}

/**
 * Prepara um caso E2E: `<case>/home` (DSH_HOME isolado), `<case>/ws` (repo git
 * de brinquedo, cwd das duas invocações — a adoção por `--session-id` exige o
 * MESMO cwd) e `<case>/out`.
 * @param {string} caseDir - diretório do caso.
 * @returns {{ home: string, ws: string, out: string }} caminhos absolutos.
 */
export function prepareCase(caseDir) {
  const home = join(caseDir, 'home')
  const ws = join(caseDir, 'ws')
  const out = join(caseDir, 'out')
  for (const dir of [home, ws, out]) mkdirSync(dir, { recursive: true })
  if (!existsSync(join(ws, '.git'))) {
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: ws, stdio: 'ignore' })
    execFileSync('git', ['config', 'user.email', 'e2e@example.invalid'], { cwd: ws, stdio: 'ignore' })
    execFileSync('git', ['config', 'user.name', 'dsh-btw e2e'], { cwd: ws, stdio: 'ignore' })
    writeFileSync(join(ws, 'README.md'), '# workspace de brinquedo do e2e headless\n')
    execFileSync('git', ['add', 'README.md'], { cwd: ws, stdio: 'ignore' })
    execFileSync('git', ['commit', '-q', '-m', 'chore: workspace de brinquedo'], { cwd: ws, stdio: 'ignore' })
  }
  return { home, ws, out }
}

/**
 * Ambiente do filho `dsh`: sem chaves, home isolado e permissão total SÓ no
 * processo descartável (headless não tem canal de aprovação).
 * @param {object} options - home e checkout.
 * @param {string} options.home - DSH_HOME descartável.
 * @param {string} options.dshRoot - checkout buildado.
 * @param {NodeJS.ProcessEnv} [options.base] - ambiente de origem.
 * @returns {Record<string, string>} env do filho.
 */
export function childEnv({ home, dshRoot, base = process.env }) {
  const env = cleanEnv(base)
  env.DSH_HOME = home
  env.DSH_CHECKOUT = dshRoot
  env.DSH_PERMISSION_MODE = 'danger-full-access'
  env.DSH_TELEMETRY_DISABLED = '1'
  env.NO_COLOR = '1'
  return env
}

/** Comando-base do runner headless no checkout buildado. */
function binPath(dshRoot) {
  return join(dshRoot, 'apps', 'cli', 'lib', 'bin.js')
}

/**
 * Executa UMA invocação `dsh --profile headless --json` e devolve o parse do
 * NDJSON. `--patch` vem ANTES de `--json` (o launcher só reconhece flags
 * próprias até o primeiro token que não conhece).
 * @param {object} options - parâmetros da invocação.
 * @param {string} options.dshRoot - checkout buildado.
 * @param {string} options.home - DSH_HOME isolado.
 * @param {string} options.cwd - cwd (mesmo nas duas invocações).
 * @param {string} options.patch - overlay `--patch`.
 * @param {string} options.task - task posicional.
 * @param {string} [options.sessionId] - adota uma sessão persistida.
 * @param {number} [options.timeoutMs=180000] - timeout por invocação.
 * @param {NodeJS.ProcessEnv} [options.baseEnv] - ambiente de origem.
 * @returns {{ status: number, signal: string | null, stdout: string, stderr: string, timedOut: boolean,
 *   events: object[], sessionId: string | undefined, final: object | undefined,
 *   errors: object[], text: string, finalText: string }} resultado.
 */
export function runDsh({ dshRoot, home, cwd, patch, task, sessionId, timeoutMs = 180000, baseEnv = process.env }) {
  const args = ['--profile', 'headless', '--patch', patch, '--json']
  if (sessionId !== undefined) args.push('--session-id', sessionId)
  args.push(task)
  let result
  try {
    result = execFileSync(process.execPath, [binPath(dshRoot), ...args], {
      cwd,
      env: childEnv({ home, dshRoot, base: baseEnv }),
      encoding: 'utf8',
      timeout: timeoutMs,
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    result = { status: 0, stdout: result, stderr: '', timedOut: false }
  } catch (error) {
    result = {
      status: typeof error.status === 'number' ? error.status : 1,
      stdout: typeof error.stdout === 'string' ? error.stdout : '',
      stderr: typeof error.stderr === 'string' ? error.stderr : String(error.message),
      timedOut: error.signal === 'SIGTERM' && /ETIMEDOUT|timed? ?out/i.test(String(error.message)),
    }
  }
  /** @type {object[]} */
  const events = []
  for (const line of String(result.stdout).split('\n')) {
    if (line.trim() === '') continue
    try {
      events.push(JSON.parse(line))
    } catch {
      /* linha não-JSON (diagnóstico fora do contrato) é preservada no stdout cru */
    }
  }
  const sessionEvent = events.find((event) => event.type === 'session')
  const finals = events.filter((event) => event.type === 'final')
  const final = finals.length === 0 ? undefined : finals[finals.length - 1]
  const finalText = typeof final?.text === 'string' ? final.text : ''
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
    timedOut: result.timedOut,
    events,
    sessionId: typeof sessionEvent?.sessionId === 'string' ? sessionEvent.sessionId : undefined,
    final,
    errors: events.filter((event) => event.type === 'error'),
    text: events.filter((event) => event.type === 'text').map((event) => event.text).join(''),
    finalText,
  }
}

/**
 * Executa `--dump-config` do perfil headless com o overlay (boot-free).
 * @param {object} options - parâmetros.
 * @param {string} options.dshRoot - checkout buildado.
 * @param {string} options.home - DSH_HOME isolado.
 * @param {string} options.cwd - cwd da invocação.
 * @param {string} options.patch - overlay `--patch`.
 * @param {NodeJS.ProcessEnv} [options.baseEnv] - ambiente de origem.
 * @returns {{ status: number, stdout: string, stderr: string }} saída.
 */
export function dumpConfig({ dshRoot, home, cwd, patch, baseEnv = process.env }) {
  try {
    const stdout = execFileSync(
      process.execPath,
      [binPath(dshRoot), '--profile', 'headless', '--patch', patch, '--dump-config'],
      { cwd, env: childEnv({ home, dshRoot, base: baseEnv }), encoding: 'utf8', timeout: 120000, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] },
    )
    return { status: 0, stdout, stderr: '' }
  } catch (error) {
    return {
      status: typeof error.status === 'number' ? error.status : 1,
      stdout: typeof error.stdout === 'string' ? error.stdout : '',
      stderr: typeof error.stderr === 'string' ? error.stderr : String(error.message),
    }
  }
}

/**
 * Extrai o relatório `E2E_BTW_REPORT {…}` do texto do evento `final`.
 * @param {string} text - texto final do headless.
 * @returns {Record<string, any> | undefined} relatório parseado.
 */
export function parseReport(text) {
  const index = String(text).indexOf(REPORT_PREFIX)
  if (index < 0) return undefined
  const payload = String(text).slice(index + REPORT_PREFIX.length).trim()
  const start = payload.indexOf('{')
  const end = payload.lastIndexOf('}')
  if (start < 0 || end <= start) return undefined
  try {
    return JSON.parse(payload.slice(start, end + 1))
  } catch {
    return undefined
  }
}

// --- leitura do JSONL de sessão persistido (zstd) ---------------------------

/** Assinatura de frame Zstandard (little-endian). */
const ZSTD_MAGIC = 0xfd2fb528

/**
 * Localiza os limites ESTRUTURAIS dos frames Zstandard concatenados do
 * arquivo de sessão. Copia mínima do scanner do próprio DSH
 * (`session-persistence-jsonl/src/zstd.ts`, `scanZstdFrames`): a API pública do
 * Node não expõe bytes consumidos, então a chamada única de
 * `zstdDecompressSync` pararia no 1.º frame.
 * @param {Buffer} buffer - bytes do artefato.
 * @returns {{ start: number, end: number }[]} intervalos de frames completos.
 */
export function scanZstdFrames(buffer) {
  /** @type {{ start: number, end: number }[]} */
  const frames = []
  let offset = 0
  for (;;) {
    if (offset >= buffer.length) break
    const start = offset
    if (buffer.length - offset < 4) die('log de sessão truncado no magic do frame', 'regenere o caso E2E (--keep para investigar)')
    if (buffer.readUInt32LE(offset) !== ZSTD_MAGIC) {
      die(
        `log de sessão corrompido: magic Zstandard inválido no byte ${offset}`,
        'apague o caso e rode de novo (o DSH grava zstd por padrão)',
      )
    }
    offset += 4
    if (offset >= buffer.length) die('log de sessão truncado no header do frame', 'regenere o caso E2E')
    const descriptor = buffer.readUInt8(offset)
    offset += 1
    const contentSizeFlag = descriptor >>> 6
    const singleSegment = (descriptor & 0x20) !== 0
    const checksum = (descriptor & 0x04) !== 0
    const dictionaryFlag = descriptor & 0x03
    const dictionaryBytes = dictionaryFlag === 3 ? 4 : dictionaryFlag
    const contentSizeBytes = contentSizeFlag === 0 ? (singleSegment ? 1 : 0) : 1 << contentSizeFlag
    offset += (singleSegment ? 0 : 1) + dictionaryBytes + contentSizeBytes
    for (;;) {
      if (buffer.length - offset < 3) die('log de sessão truncado no bloco do frame', 'regenere o caso E2E')
      const blockHeader = buffer.readUIntLE(offset, 3)
      offset += 3
      const lastBlock = (blockHeader & 1) !== 0
      const blockType = (blockHeader >>> 1) & 0x03
      const blockSize = blockHeader >>> 3
      offset += blockType === 0x01 ? 1 : blockSize
      if (lastBlock) break
    }
    if (checksum) offset += 4
    if (offset > buffer.length) die('log de sessão truncado no fim do frame', 'regenere o caso E2E')
    frames.push({ start, end: offset })
  }
  return frames
}

/**
 * Descomprime um artefato JSONL concatenado em frames Zstandard.
 * @param {Buffer} buffer - bytes do artefato.
 * @returns {string} o JSONL em texto.
 */
export function decodeSessionArtifact(buffer) {
  const frames = scanZstdFrames(buffer)
  const chunks = []
  for (const frame of frames) chunks.push(zstdDecompressSync(buffer.subarray(frame.start, frame.end)))
  return Buffer.concat(chunks).toString('utf8')
}

/** Lista recursivamente os artefatos de sessão (`*.jsonl`/`*.jsonl.zstd`). */
function listSessionArtifacts(dir) {
  /** @type {string[]} */
  const out = []
  const walk = (current) => {
    let entries
    try {
      entries = readdirSync(current, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const absolute = join(current, entry.name)
      if (entry.isDirectory()) walk(absolute)
      else if (entry.isFile() && (entry.name.endsWith('.jsonl.zstd') || entry.name.endsWith('.jsonl'))) out.push(absolute)
    }
  }
  walk(dir)
  return out.sort()
}

/**
 * Lê as sessões persistidas do home descartável: o cabeçalho (`type:'session'`)
 * e a SEQUÊNCIA de tipos de evento do log (o oráculo do E4).
 * @param {string} home - DSH_HOME do caso.
 * @returns {{ files: object[], sessions: { path: string, sessionId: string | undefined, types: string[], records: object[] }[] }} leitura.
 */
export function readSessionLogs(home) {
  const root = join(home, 'sessions')
  const files = listSessionArtifacts(root)
  const sessions = files.map((path) => {
    const raw = readFileSync(path)
    const text = path.endsWith('.zstd') ? decodeSessionArtifact(raw) : raw.toString('utf8')
    /** @type {object[]} */
    const records = []
    for (const line of text.split('\n')) {
      if (line.trim() === '') continue
      try {
        records.push(JSON.parse(line))
      } catch {
        die(`log de sessão com linha não-JSON em ${relative(root, path)}`, 'regenere o caso E2E')
      }
    }
    const header = records.find((record) => record.type === 'session')
    const events = records.filter((record) => record.type !== 'session')
    return {
      path,
      relativePath: relative(root, path),
      sessionId: typeof header?.id === 'string' ? header.id : undefined,
      types: events.map((record) => String(record.type)),
      records: events,
    }
  })
  return { files, sessions }
}

/**
 * Instala os symlinks de resolução do pacote empacotado (E7): o Node resolve
 * `@deepseek-ai/*`/`zod` a partir do *realpath* do `lib/index.js`, e um `link:`
 * para diretório sem `node_modules` falharia com `ERR_MODULE_NOT_FOUND`.
 * Mesma identidade de módulo do host (os alvos são o próprio checkout).
 * @param {string} packageDir - diretório extraído de `pnpm pack`.
 * @param {string} dshRoot - checkout do DSH.
 * @returns {string[]} nomes ligados.
 */
export function linkBundleDependencies(packageDir, dshRoot) {
  const modules = join(packageDir, 'node_modules')
  mkdirSync(modules, { recursive: true })
  /** @type {Record<string, string>} */
  const targets = {
    '@deepseek-ai/dsh-typert-protocol': join(dshRoot, 'packages', 'typert', 'protocol'),
    '@deepseek-ai/cordis': join(dshRoot, 'vendor', 'cordis'),
  }
  const linked = []
  for (const [name, target] of Object.entries(targets)) {
    if (!existsSync(target)) continue
    const linkPath = join(modules, name)
    mkdirSync(dirname(linkPath), { recursive: true })
    if (existsSync(linkPath) || isSymlink(linkPath)) continue
    symlinkSync(realpathSync(target), linkPath, 'dir')
    linked.push(name)
  }
  const zod = findZod(dshRoot)
  if (zod !== undefined) {
    const linkPath = join(modules, 'zod')
    if (!existsSync(linkPath) && !isSymlink(linkPath)) {
      symlinkSync(zod, linkPath, 'dir')
      linked.push('zod')
    }
  }
  return linked
}

/** `true` quando o caminho é um symlink (mesmo quebrado). */
function isSymlink(path) {
  try {
    return lstatSync(path).isSymbolicLink()
  } catch {
    return false
  }
}

/**
 * Localiza o `zod` do checkout (hoisted ou no store do pnpm).
 * @param {string} dshRoot - checkout do DSH.
 * @returns {string | undefined} realpath do pacote.
 */
export function findZod(dshRoot) {
  const direct = join(dshRoot, 'node_modules', 'zod')
  if (existsSync(direct)) return realpathSync(direct)
  const store = join(dshRoot, 'node_modules', '.pnpm')
  try {
    for (const entry of readdirSync(store)) {
      if (!entry.startsWith('zod@')) continue
      const candidate = join(store, entry, 'node_modules', 'zod')
      if (existsSync(candidate)) return realpathSync(candidate)
    }
  } catch {
    /* sem store: o pacote pode não usar zod em runtime */
  }
  return undefined
}

/**
 * Remove uma árvore de caso de teste (idempotente; nunca fora de `root`).
 * @param {string} target - caminho a remover.
 * @param {string} root - raiz permitida.
 */
export function removeCase(target, root) {
  const absolute = resolve(target)
  const base = resolve(root)
  if (absolute !== base && !absolute.startsWith(`${base}/`)) {
    die(`recusa remover fora da raiz do E2E: ${absolute}`, 'reporte o caminho; nada foi apagado')
  }
  rmSync(absolute, { recursive: true, force: true })
}

/**
 * Cria um diretório de trabalho descartável fora do repo (padrão: HD externo
 * do Mac; fallback `os.tmpdir()`), para o runner e o driver didático.
 * @param {string} prefix - prefixo do nome.
 * @returns {string} diretório criado.
 */
export function makeWorkDir(prefix) {
  if (existsSync('/Volumes/Ext2TB')) {
    const base = join('/Volumes/Ext2TB', 'State', 'dsh-plugin-btw', 'runs')
    mkdirSync(base, { recursive: true })
    return mkdtempSync(join(base, `${prefix}-`))
  }
  return mkdtempSync(join(tmpdir(), `${prefix}-`))
}
