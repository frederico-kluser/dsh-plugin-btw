#!/usr/bin/env node
/**
 * check-tarball — guarda do pacote publicável (F5-07, ADR-13).
 *
 * Prova, antes de qualquer `npm publish`, que o tarball do `npm pack` contém
 * EXATAMENTE o allowlist de `package.json#files` e que carrega tudo o que o
 * DSH lê em runtime (entrypoints, camada de bundle, locale, detalhe, licenças),
 * nada de fonte/teste/spikes/lockfile, nenhum script de ciclo de vida e nenhum
 * segredo ou caminho de máquina. Zero dependências: só `node:` e o `npm`/`tar`
 * do sistema.
 *
 *   node scripts/check-tarball.mjs                 # npm pack --dry-run (árvore git)
 *   node scripts/check-tarball.mjs --tarball x.tgz # valida um .tgz já empacotado
 *   node scripts/check-tarball.mjs --json          # saída JSON (CI/automação)
 *   node scripts/check-tarball.mjs --self-test     # casos de tabela sobre validate()
 *
 * `--self-test` roda primeiro no script `check:tarball`; qualquer caso que não
 * se comporte como esperado derruba o comando (exit 1). O núcleo é a função
 * PURA {@link validate}, exportada — os casos de tabela não leem disco.
 *
 * Exit: 0 ok · 1 problemas encontrados · 2 uso inválido.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(fileURLToPath(new URL('../package.json', import.meta.url)))

/**
 * Orçamento do artefato (PASSO 4/C6): 1,5× a medição de 2026-12-05 no Acer
 * (packed 225.644 B · unpacked 891.795 B), arredondado para cima a 10 KiB.
 * Reavalie e registre no relatório ao mudar o conteúdo do pacote.
 */
const BUDGET_PACKED_BYTES = 348160
const BUDGET_UNPACKED_BYTES = 1341440

/** Arquivos que o npm sempre inclui, mesmo fora de `files` (package.json). */
const ALWAYS_INCLUDED = new Set(['package.json'])

/** Arquivos que o pacote publicável PRECISA conter (C3). */
const REQUIRED_FILES = [
  'README.md',
  'README.pt-BR.md',
  'LICENSE',
  'CHANGELOG.md',
  'THIRD_PARTY_NOTICES.md',
  'cordis.patch.yml',
  'icon.svg',
  'docs/DETAIL.md',
  'docs/preview.svg',
  'lib/index.js',
  'lib/client.cjs',
]

/** Scripts de ciclo de vida proibidos (ADR-13: nada roda no pack/install). */
const LIFECYCLE_SCRIPTS = [
  'preinstall',
  'install',
  'postinstall',
  'prepublish',
  'prepublishOnly',
  'prepare',
  'prepack',
  'postpack',
  'publish',
  'postpublish',
]

/** Especificadores de dependência exóticos (o pacote publicado não os aceita). */
const EXOTIC_SPECIFIER = /^(?:git\+|git:|github:|gitlab:|bitbucket:|file:|link:|https?:|workspace:|portal:|patch:)/u

/** Extensões cujo conteúdo é texto (varredura de segredos/caminhos — C7). */
const TEXT_EXTENSION = /\.(?:md|json|ya?ml|m?[cj]s|ts|svg|txt|xml|html|sh)$/u

/** Regras de segredo: { nome, padrão } — NUNCA o valor é impresso (C7). */
const SECRET_RULES = [
  { name: 'npm token', pattern: /npm_[A-Za-z0-9]{36,}/u },
  { name: 'GitHub token (ghp_)', pattern: /ghp_[A-Za-z0-9]{36,}/u },
  { name: 'GitHub token (github_pat_)', pattern: /github_pat_[A-Za-z0-9_]{22,}/u },
  { name: 'AWS access key', pattern: /AKIA[0-9A-Z]{16}/u },
  { name: 'PEM private key', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/u },
  { name: 'Slack token', pattern: /xox[baprs]-[A-Za-z0-9-]{10,}/u },
  { name: 'API key (sk-)', pattern: /sk-[A-Za-z0-9_-]{20,}/u },
  { name: 'JSON Web Token', pattern: /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/u },
  { name: 'token na URL', pattern: /\?token=[A-Za-z0-9_-]{6,}/u },
  { name: 'DEEPSEEK_API_KEY com valor', pattern: /DEEPSEEK_API_KEY\s*=\s*[^\s'"`]{8,}/u },
]

/** Caminhos absolutos de máquina que não podem ir ao pacote (C7). */
const MACHINE_PATH = /\/(?:Volumes|Users|home)\//u

/**
 * Normaliza um URL de remote git para comparação (C5): remove um `git+` inicial,
 * as barras finais e o sufixo `.git`. O checkout do CI (actions/checkout) deixa o
 * `origin` SEM `.git` (`https://github.com/owner/repo`), enquanto o `remote` do
 * mantenedor costuma terminar em `.git` — o `repository.url` do manifesto é o
 * MESMO repositório nos dois formatos. O resto do URL (owner/repo, maiúsculas e
 * minúsculas) continua sendo comparado caractere a caractere.
 * @param {string} value - URL do `origin` ou `repository.url`.
 * @returns {string} a forma canônica para comparação.
 */
export function normalizeGitUrl(value) {
  return String(value)
    .trim()
    .replace(/^git\+/u, '')
    .replace(/\/+$/u, '')
    .replace(/\.git$/u, '')
}

/**
 * Converte uma entrada de `files` em RegExp (`*` não cruza `/`, `**` cruza).
 * @param {string} entry entrada do allowlist.
 * @returns {RegExp} regex ancorada.
 */
function fileEntryToRegex(entry) {
  let pattern = ''
  for (let index = 0; index < entry.length; index += 1) {
    const char = entry[index]
    if (char === '*') {
      if (entry[index + 1] === '*') {
        pattern += '.*'
        index += 1
      } else {
        pattern += '[^/]*'
      }
    } else if ('\\^$.|?+()[]{}'.includes(char)) {
      pattern += `\\${char}`
    } else {
      pattern += char
    }
  }
  return new RegExp(`^${pattern}$`, 'u')
}

/**
 * Remove o prefixo `./` de um caminho do manifesto.
 * @param {string} path caminho.
 * @returns {string} caminho normalizado.
 */
function normalize(path) {
  return path.replace(/^\.\//u, '')
}

/**
 * Achata os alvos de `exports` num conjunto de caminhos literais e padrões.
 * @param {unknown} value valor de uma chave de `exports` (string, objeto ou array).
 * @param {string[]} out acumulador de alvos string.
 * @returns {string[]} alvos encontrados.
 */
function exportTargets(value, out = []) {
  if (typeof value === 'string') out.push(value)
  else if (Array.isArray(value)) for (const item of value) exportTargets(item, out)
  else if (value !== null && typeof value === 'object') {
    for (const item of Object.values(value)) exportTargets(item, out)
  }
  return out
}

/**
 * Classifica a entrada (problema/sucesso) num formato de erro acionável.
 * @param {string} message o que aconteceu.
 * @param {string} solution o que fazer.
 * @returns {string} mensagem no contrato `Erro: … — Solução: …`.
 */
function problem(message, solution) {
  return `Erro: ${message} — Solução: ${solution}`
}

/**
 * Núcleo PURO: valida um pacote empacotado.
 * @param {{
 *   pkg: Record<string, any>,
 *   files: Array<{ path: string, sizeBytes: number }>,
 *   tracked?: { tracked: string[], dirty: string[] } | null,
 *   packedBytes?: number | null,
 *   contents?: Record<string, string>,
 *   repository?: string | null,
 * }} input - manifesto EMPACOTADO, lista de arquivos (sem `package/`), estado do git,
 *   tamanho comprimido, conteúdos de texto (para locale/segredos) e a URL
 *   normalizada do `origin` (`git+https://…`).
 * @returns {string[]} problemas encontrados (vazio = válido).
 */
export function validate({
  pkg,
  files,
  tracked = null,
  packedBytes = null,
  contents = {},
  repository = null,
}) {
  const problems = []
  const paths = files.map(file => file.path)
  const pathSet = new Set(paths)
  const allowlist = (pkg.files ?? []).map(entry => normalize(entry))
  const allowMatchers = allowlist.map(entry => fileEntryToRegex(entry))
  const isAllowlisted = path =>
    ALWAYS_INCLUDED.has(path) || allowMatchers.some(regex => regex.test(path))

  // C1 — entrypoints declarados presentes no tarball.
  const entrypoints = new Set()
  if (typeof pkg.main === 'string') entrypoints.add(normalize(pkg.main))
  if (typeof pkg.types === 'string') entrypoints.add(normalize(pkg.types))
  if (pkg.dsh?.bundle?.patch) entrypoints.add(normalize(pkg.dsh.bundle.patch))
  for (const key of Object.keys(pkg.exports ?? {})) {
    for (const target of exportTargets(pkg.exports[key])) {
      if (target.includes('*')) {
        const regex = fileEntryToRegex(normalize(target))
        if (!paths.some(path => regex.test(path))) {
          problems.push(problem(`exports["${key}"]: nenhum arquivo casa "${target}"`, 'gerar o artefato ou corrigir package.json#exports'))
        }
        continue
      }
      entrypoints.add(normalize(target))
    }
  }
  for (const entrypoint of entrypoints) {
    if (!pathSet.has(entrypoint)) {
      problems.push(problem(`entrypoint "${entrypoint}" ausente do tarball`, 'rodar "pnpm run build" e conferir package.json#files'))
    }
  }
  for (const locale of ['en', 'pt', 'zh']) {
    const localePath = `locale/${locale}.json`
    if (!pathSet.has(localePath)) {
      problems.push(problem(`locale obrigatório "${localePath}" ausente`, 'acrescentar locale/*.json ao pacote'))
      continue
    }
    const raw = contents[localePath]
    if (raw === undefined) continue
    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch {
      problems.push(problem(`"${localePath}" não é JSON válido`, 'corrigir o arquivo de locale'))
      continue
    }
    const detail = parsed?.meta?.detail
    if (typeof detail !== 'string' || detail === '') {
      problems.push(problem(`"${localePath}" sem meta.detail (o Plugin Manager lê esse caminho)`, 'declarar meta.detail apontando para docs/DETAIL*.md'))
    } else if (!pathSet.has(normalize(detail))) {
      problems.push(problem(`"${localePath}": meta.detail "${detail}" não está no tarball`, 'incluir o documento de detalhe em package.json#files'))
    }
  }

  // C2 — nada fora do allowlist e nada de fonte/teste/spikes/lockfile.
  const forbidden = [
    { test: path => /^(?:src|test|spikes|scripts|node_modules)\//u.test(path), kind: 'diretório proibido' },
    { test: path => ['ROADMAP.md', 'AGENTS.md', 'CLAUDE.md', '.npmrc', 'pnpm-lock.yaml'].includes(path), kind: 'arquivo proibido' },
    { test: path => /^\.env/u.test(path), kind: 'arquivo de ambiente' },
  ]
  for (const { path } of files) {
    const explicit = forbidden.find(rule => rule.test(path))
    if (explicit) {
      problems.push(problem(`"${path}" (${explicit.kind}) não pode ir ao pacote`, 'remover do allowlist/da árvore de publicação'))
      continue
    }
    if (ALWAYS_INCLUDED.has(path)) continue
    if (!isAllowlisted(path)) {
      problems.push(problem(`"${path}" fora do allowlist de package.json#files`, 'acrescentar a "files" (se é runtime) ou remover do tarball'))
    }
  }

  // C3 — arquivos obrigatórios (licenças, camada, detalhe, artefatos).
  for (const required of REQUIRED_FILES) {
    if (!pathSet.has(required)) {
      problems.push(problem(`arquivo obrigatório "${required}" ausente do tarball`, 'incluir em package.json#files'))
    }
  }

  // C4 — sem scripts de ciclo de vida, dependências exóticas ou bundledDependencies.
  for (const name of LIFECYCLE_SCRIPTS) {
    if (pkg.scripts?.[name] !== undefined) {
      problems.push(problem(`script de ciclo de vida "${name}" presente no manifesto`, 'remover scripts de ciclo de vida (ADR-13); o lib/ já é pré-compilado'))
    }
  }
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
    for (const [name, spec] of Object.entries(pkg[field] ?? {})) {
      if (typeof spec === 'string' && EXOTIC_SPECIFIER.test(spec)) {
        problems.push(problem(`${field}["${name}"] usa especificador exótico "${spec}"`, 'usar versão SemVer publicada no npm'))
      }
    }
  }
  if (pkg.bundledDependencies !== undefined || pkg.bundleDependencies !== undefined) {
    problems.push(problem('manifesto declara bundledDependencies', 'remover bundledDependencies (o tarball não empacota node_modules)'))
  }

  // C5 — campos do manifesto.
  if (pkg.name !== 'dsh-btw-sidecar') problems.push(problem(`name "${String(pkg.name)}" != "dsh-btw-sidecar"`, 'corrigir package.json#name'))
  if (pkg.type !== 'module') problems.push(problem('type != "module"', 'declarar "type": "module"'))
  if (pkg.license !== 'MIT') problems.push(problem(`license "${String(pkg.license)}" != "MIT"`, 'corrigir package.json#license'))
  for (const engine of ['node', 'dsh']) {
    if (typeof pkg.engines?.[engine] !== 'string' || pkg.engines[engine] === '') {
      problems.push(problem(`engines.${engine} ausente`, 'declarar engines.node e engines.dsh em package.json'))
    }
  }
  if (repository !== null) {
    if (normalizeGitUrl(pkg.repository?.url) !== normalizeGitUrl(repository)) {
      problems.push(problem(`repository.url "${String(pkg.repository?.url)}" != origin "${repository}"`, 'igualar repository.url ao git remote (inclusive maiúsculas/minúsculas)'))
    }
  }
  for (const keyword of ['dsh-plugin', 'deepseek-harness', 'btw', 'side-question', 'cordis']) {
    if (!Array.isArray(pkg.keywords) || !pkg.keywords.includes(keyword)) {
      problems.push(problem(`keywords sem "${keyword}"`, 'corrigir package.json#keywords'))
    }
  }
  if (pkg.dsh?.bundle?.patch !== './cordis.patch.yml') {
    problems.push(problem('dsh.bundle.patch != "./cordis.patch.yml"', 'declarar a camada de bundle em package.json#dsh'))
  }
  if (pkg.dsh?.client?.platform !== 'web') {
    problems.push(problem('dsh.client.platform != "web"', 'declarar o cliente Web em package.json#dsh'))
  }
  if (pkg.publishConfig?.access !== 'public') {
    problems.push(problem('publishConfig.access != "public"', 'declarar publishConfig.access = "public"'))
  }
  if (pkg.private === true) problems.push(problem('manifesto com "private": true', 'remover "private" (o pacote é publicável)'))
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u.test(String(pkg.version))) {
    problems.push(problem(`version "${String(pkg.version)}" não é SemVer`, 'corrigir package.json#version'))
  }

  // C6 — orçamento de tamanho (packed/unpacked).
  const unpackedBytes = files.reduce((total, file) => total + (file.sizeBytes ?? 0), 0)
  if (unpackedBytes > BUDGET_UNPACKED_BYTES) {
    problems.push(problem(`tarball desempacotado ${unpackedBytes} B > orçamento ${BUDGET_UNPACKED_BYTES} B`, 'reduzir o conteúdo publicado ou justificar/atualizar o orçamento no relatório'))
  }
  if (packedBytes !== null && packedBytes > BUDGET_PACKED_BYTES) {
    problems.push(problem(`tarball empacotado ${packedBytes} B > orçamento ${BUDGET_PACKED_BYTES} B`, 'reduzir o conteúdo publicado ou justificar/atualizar o orçamento no relatório'))
  }

  // C7 — segredos e caminhos de máquina (imprime arquivo + regra, NUNCA o valor).
  for (const { path, sizeBytes } of files) {
    if (!TEXT_EXTENSION.test(path)) continue
    const text = contents[path]
    if (typeof text !== 'string') continue
    for (const { name, pattern } of SECRET_RULES) {
      if (pattern.test(text)) {
        problems.push(problem(`"${path}" casa a regra de segredo: ${name}`, 'remover o segredo do arquivo (nunca commitar chaves)'))
      }
    }
    if (MACHINE_PATH.test(text)) {
      problems.push(problem(`"${path}" contém caminho de máquina (/Volumes/, /Users/ ou /home/)`, 'usar caminhos relativos/portáveis no texto publicado'))
    }
  }

  // C8 — lib/ do tarball rastreado e inalterado (modo árvore git).
  if (tracked !== null) {
    const trackedSet = new Set(tracked.tracked)
    const dirtySet = new Set(tracked.dirty)
    for (const { path } of files) {
      if (!path.startsWith('lib/')) continue
      if (!trackedSet.has(path)) {
        problems.push(problem(`"${path}" não está rastreado no git`, 'commitar o artefato de lib/ (ADR-13)'))
      } else if (dirtySet.has(path)) {
        problems.push(problem(`"${path}" está alterado em relação ao commit`, 'commitar o lib/ regenerado'))
      }
    }
  }

  // C9 — resolução de exports simulada (cada chave → arquivo existente).
  for (const key of Object.keys(pkg.exports ?? {})) {
    const targets = exportTargets(pkg.exports[key])
    if (targets.length === 0) {
      problems.push(problem(`exports["${key}"] sem alvo string`, 'corrigir o mapa de exports'))
      continue
    }
    for (const target of targets) {
      if (target.includes('*')) {
        const regex = fileEntryToRegex(normalize(target))
        if (!paths.some(path => regex.test(path))) {
          problems.push(problem(`exports["${key}"] não resolve (${target}): nenhum arquivo no tarball`, 'gerar o arquivo ou corrigir o alvo'))
        }
      } else if (!pathSet.has(normalize(target))) {
        problems.push(problem(`exports["${key}"] resolve para "${target}", ausente do tarball`, 'gerar o arquivo ou corrigir o alvo'))
      }
    }
  }

  return [...new Set(problems)]
}

/** Lê o `package.json` empacotado e monta o contexto do modo padrão. */
function contextFromTree() {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  const output = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  const report = JSON.parse(output)
  const entry = report[0]
  const files = entry.files.map(file => ({ path: file.path, sizeBytes: file.size }))
  const contents = {}
  for (const file of files) {
    if (!TEXT_EXTENSION.test(file.path)) continue
    const absolute = join(ROOT, file.path)
    if (existsSync(absolute)) contents[file.path] = readFileSync(absolute, 'utf8')
  }
  const origin = execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: ROOT, encoding: 'utf8' }).trim()
  const trackedFiles = execFileSync('git', ['ls-files', '--', 'lib'], { cwd: ROOT, encoding: 'utf8' })
    .split('\n').map(line => line.trim()).filter(Boolean)
  const dirty = execFileSync('git', ['status', '--porcelain', '--', 'lib'], { cwd: ROOT, encoding: 'utf8' })
    .split('\n').map(line => line.trim().slice(3).trim()).filter(Boolean)
  return {
    pkg,
    files,
    packedBytes: entry.size,
    contents,
    repository: `git+${origin.replace(/^git\+/u, '')}`,
    tracked: { tracked: trackedFiles, dirty },
  }
}

/** Lê um `.tgz` já empacotado (extrai em `os.tmpdir()` para ler conteúdo/tamanhos). */
function contextFromTarball(tarball) {
  const tgz = tarball.startsWith('/') ? tarball : join(process.cwd(), tarball)
  if (!existsSync(tgz)) {
    console.error(problem(`tarball não existe: ${tgz}`, 'gerar com "pnpm pack --pack-destination <dir>" e repetir'))
    process.exit(2)
  }
  const pkg = JSON.parse(execFileSync('tar', ['-xzOf', tgz, 'package/package.json'], { encoding: 'utf8' }))
  const listing = execFileSync('tar', ['-tzf', tgz], { encoding: 'utf8' })
    .split('\n').map(line => line.trim()).filter(Boolean)
  const dir = mkdtempSync(join(tmpdir(), 'btw-check-tarball-'))
  try {
    execFileSync('tar', ['-xzf', tgz, '-C', dir], { encoding: 'utf8' })
    const files = []
    const contents = {}
    for (const path of listing) {
      if (!path.startsWith('package/') || path.endsWith('/')) continue
      const relative = path.slice('package/'.length)
      const absolute = join(dir, path)
      const sizeBytes = statSync(absolute).size
      files.push({ path: relative, sizeBytes })
      if (TEXT_EXTENSION.test(relative)) contents[relative] = readFileSync(absolute, 'utf8')
    }
    const origin = execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: ROOT, encoding: 'utf8' }).trim()
    return {
      pkg,
      files,
      packedBytes: statSync(tgz).size,
      contents,
      repository: `git+${origin.replace(/^git\+/u, '')}`,
      tracked: null,
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** Imprime o resumo legível de uma validação. */
function printSummary(input, problems) {
  const unpacked = input.files.reduce((total, file) => total + (file.sizeBytes ?? 0), 0)
  const packed = input.packedBytes ?? 0
  const distinct = new Set(problems.map(entry => entry.split(' — Solução:')[0]))
  const outside = [...distinct].filter(entry => entry.includes('fora do allowlist') || entry.includes('diretório proibido') || entry.includes('arquivo proibido') || entry.includes('arquivo de ambiente')).length
  const lifecycle = input.pkg.scripts === undefined ? 0 : LIFECYCLE_SCRIPTS.filter(name => input.pkg.scripts[name] !== undefined).length
  console.log(
    `check-tarball: ${problems.length === 0 ? 'ok' : 'FALHOU'} — arquivos=${input.files.length} ` +
      `empacotado=${packed}B (${(packed / 1024).toFixed(1)} KiB) desempacotado=${unpacked}B (${(unpacked / 1024).toFixed(1)} KiB) ` +
      `fora do allowlist: ${problems.length === 0 ? 0 : outside} scripts de ciclo de vida: ${lifecycle}`,
  )
}

/** Casos de tabela do `--self-test` (≥ 12, sobre a função pura). */
const CASES = []
{
  const pkg = {
    name: 'dsh-btw-sidecar',
    version: '0.0.0',
    type: 'module',
    license: 'MIT',
    main: './lib/index.js',
    engines: { node: '>=24', dsh: '>=0.2.3-alpha.2 <0.3.0-0' },
    exports: {
      '.': { default: './lib/index.js' },
      './types': { types: './lib/types.d.ts' },
      './typert': { types: './lib/typert.host.d.ts', default: './lib/typert.host.js' },
      './remote': { types: './lib/typert.remote-client.d.ts', default: './lib/typert.remote-client.js' },
      './client': { default: './lib/client.cjs' },
      './cordis.patch.yml': './cordis.patch.yml',
      './locale/*.json': './locale/*.json',
      './icon': './icon.svg',
      './package.json': './package.json',
    },
    files: [
      'lib/index.js', 'lib/client.cjs', 'lib/types.d.ts', 'lib/typert.host.js', 'lib/typert.host.d.ts',
      'lib/typert.remote-client.js', 'lib/typert.remote-client.d.ts', 'lib/typert.remote-client.d.ts.map',
      'lib/typert.remote-info.js', 'cordis.patch.yml', 'locale/*.json', 'icon.svg',
      'docs/DETAIL.md', 'docs/DETAIL.pt.md', 'docs/DETAIL.zh.md', 'docs/preview.svg',
      'README.md', 'README.pt-BR.md', 'LICENSE', 'CHANGELOG.md', 'THIRD_PARTY_NOTICES.md',
    ],
    dsh: { bundle: { patch: './cordis.patch.yml' }, client: { platform: 'web' } },
    keywords: ['dsh-plugin', 'deepseek-harness', 'btw', 'side-question', 'cordis'],
    publishConfig: { access: 'public', provenance: true },
    repository: { type: 'git', url: 'git+https://github.com/frederico-kluser/dsh-plugin-btw.git' },
    scripts: {},
  }
  const locale = detail => JSON.stringify({ meta: { title: 'Btw', description: 'Side question (/btw)', detail } })
  const baseFiles = () => [
    { path: 'package.json', sizeBytes: 5000 },
    { path: 'README.md', sizeBytes: 40000 }, { path: 'README.pt-BR.md', sizeBytes: 40000 },
    { path: 'THIRD_PARTY_NOTICES.md', sizeBytes: 7000 }, { path: 'CHANGELOG.md', sizeBytes: 800 },
    { path: 'LICENSE', sizeBytes: 1000 }, { path: 'cordis.patch.yml', sizeBytes: 400 }, { path: 'icon.svg', sizeBytes: 400 },
    { path: 'docs/DETAIL.md', sizeBytes: 100 }, { path: 'docs/DETAIL.pt.md', sizeBytes: 100 },
    { path: 'docs/DETAIL.zh.md', sizeBytes: 100 }, { path: 'docs/preview.svg', sizeBytes: 1300 },
    { path: 'locale/en.json', sizeBytes: 700 }, { path: 'locale/pt.json', sizeBytes: 700 }, { path: 'locale/zh.json', sizeBytes: 700 },
    { path: 'lib/index.js', sizeBytes: 350000 }, { path: 'lib/client.cjs', sizeBytes: 359000 },
    { path: 'lib/types.d.ts', sizeBytes: 9000 }, { path: 'lib/typert.host.js', sizeBytes: 30000 },
    { path: 'lib/typert.host.d.ts', sizeBytes: 120 }, { path: 'lib/typert.remote-client.js', sizeBytes: 30000 },
    { path: 'lib/typert.remote-client.d.ts', sizeBytes: 2700 }, { path: 'lib/typert.remote-client.d.ts.map', sizeBytes: 335 },
    { path: 'lib/typert.remote-info.js', sizeBytes: 6400 },
  ]
  const baseContents = () => ({
    'README.md': '# dsh-btw-sidecar\nAsk a side question with /btw.\n',
    'README.pt-BR.md': '# dsh-btw-sidecar\nPergunta lateral (/btw).\n',
    'locale/en.json': locale('docs/DETAIL.md'),
    'locale/pt.json': locale('docs/DETAIL.pt.md'),
    'locale/zh.json': locale('docs/DETAIL.zh.md'),
    'package.json': JSON.stringify(pkg),
    'cordis.patch.yml': '- insert:\n    - id: dsh-btw-sidecar\n',
    'LICENSE': 'MIT License\nCopyright (c) 2026 Frederico Kluser\n',
  })
  const base = () => ({
    pkg: structuredClone(pkg),
    files: baseFiles(),
    contents: baseContents(),
    packedBytes: 226000,
    repository: 'git+https://github.com/frederico-kluser/dsh-plugin-btw.git',
    tracked: null,
  })
  CASES.push({ name: 'válido ⇒ ok', mutate: () => base(), expect: [] })
  CASES.push({
    name: 'entrypoint ausente',
    mutate: () => {
      const input = base()
      input.files = input.files.filter(file => file.path !== 'lib/index.js')
      return input
    },
    expect: [/entrypoint "lib\/index\.js" ausente/],
  })
  CASES.push({
    name: 'src/ sobrando',
    mutate: () => {
      const input = base()
      input.files.push({ path: 'src/x.ts', sizeBytes: 10 })
      return input
    },
    expect: [/diretório proibido/],
  })
  CASES.push({
    name: 'postinstall',
    mutate: () => {
      const input = base()
      input.pkg.scripts.postinstall = 'node x.js'
      return input
    },
    expect: [/script de ciclo de vida "postinstall"/],
  })
  CASES.push({
    name: 'prepare',
    mutate: () => {
      const input = base()
      input.pkg.scripts.prepare = 'tsdown'
      return input
    },
    expect: [/script de ciclo de vida "prepare"/],
  })
  CASES.push({
    name: '.map sobrando',
    mutate: () => {
      const input = base()
      input.files.push({ path: 'lib/extra.js.map', sizeBytes: 10 })
      return input
    },
    expect: [/fora do allowlist/],
  })
  CASES.push({
    name: 'segredo sintético',
    mutate: () => {
      const input = base()
      input.contents['README.md'] += '\nnpm_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJ\n'
      return input
    },
    expect: [/regra de segredo: npm token/],
  })
  CASES.push({
    name: 'caminho de máquina',
    mutate: () => {
      const input = base()
      input.contents['README.md'] += '\n/Volumes/Ext2TB/projeto\n'
      return input
    },
    expect: [/caminho de máquina/],
  })
  CASES.push({
    name: 'repository.url divergente',
    mutate: () => {
      const input = base()
      input.pkg.repository.url = 'git+https://github.com/outra-pessoa/outro-repo.git'
      return input
    },
    expect: [/repository\.url/],
  })
  CASES.push({
    name: 'origin sem sufixo .git é o mesmo repositório (checkout do CI)',
    mutate: () => {
      const input = base()
      input.repository = 'git+https://github.com/frederico-kluser/dsh-plugin-btw'
      return input
    },
    expect: [],
  })
  CASES.push({
    name: 'origin com barra final e sem .git continua equivalente',
    mutate: () => {
      const input = base()
      input.repository = 'https://github.com/frederico-kluser/dsh-plugin-btw/'
      return input
    },
    expect: [],
  })
  CASES.push({
    name: 'dependência github:',
    mutate: () => {
      const input = base()
      input.pkg.dependencies = { 'algum-pacote': 'github:dono/repo#sha' }
      return input
    },
    expect: [/especificador exótico/],
  })
  CASES.push({
    name: 'private: true',
    mutate: () => {
      const input = base()
      input.pkg.private = true
      return input
    },
    expect: [/private/],
  })
  CASES.push({
    name: 'tamanho estourado',
    mutate: () => {
      const input = base()
      input.pkg.files.push('lib/grande.bin')
      input.files.push({ path: 'lib/grande.bin', sizeBytes: 1341440 + 1 })
      return input
    },
    expect: [/orçamento/],
  })
  CASES.push({
    name: 'LICENSE ausente',
    mutate: () => {
      const input = base()
      input.files = input.files.filter(file => file.path !== 'LICENSE')
      return input
    },
    expect: [/arquivo obrigatório "LICENSE"/],
  })
  CASES.push({
    name: 'meta.detail ausente',
    mutate: () => {
      const input = base()
      input.contents['locale/pt.json'] = JSON.stringify({ meta: { title: 'Btw', description: 'x', detail: 'docs/nao-existe.md' } })
      return input
    },
    expect: [/meta\.detail "docs\/nao-existe\.md"/],
  })
  CASES.push({
    name: 'lib/ alterado no git',
    mutate: () => {
      const input = base()
      input.tracked = { tracked: input.files.filter(file => file.path.startsWith('lib/')).map(file => file.path), dirty: ['lib/index.js'] }
      return input
    },
    expect: [/lib\/index\.js" está alterado/],
  })
  CASES.push({
    name: 'locale zh ausente',
    mutate: () => {
      const input = base()
      input.files = input.files.filter(file => file.path !== 'locale/zh.json')
      input.contents['locale/zh.json'] = undefined
      return input
    },
    expect: [/locale obrigatório "locale\/zh\.json"/],
  })
}

/** Executa a tabela do `--self-test`; exit 0 só com N/N casos ok. */
function selfTest() {
  let passed = 0
  for (const testCase of CASES) {
    const input = testCase.mutate()
    const problems = validate(input)
    const ok = testCase.expect.length === 0
      ? problems.length === 0
      : testCase.expect.every(regex => problems.some(entry => regex.test(entry)))
    if (ok) passed += 1
    else {
      console.error(`FAIL self-test "${testCase.name}": esperado ${testCase.expect.map(String).join(' | ') || 'nenhum problema'}`)
      for (const entry of problems) console.error(`  obtido: ${entry}`)
    }
  }
  const total = CASES.length
  console.log(`check-tarball: self-test ${passed}/${total} casos ok ${passed === total ? '(PASS)' : '(FAIL)'}`)
  return passed === total
}

/** Ponto de entrada do script. */
function main() {
  const argv = process.argv.slice(2)
  const json = argv.includes('--json')
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log('uso: node scripts/check-tarball.mjs [--tarball <arquivo.tgz>] [--json] [--self-test]')
    return 0
  }
  if (argv.includes('--self-test')) return selfTest() ? 0 : 1
  const index = argv.indexOf('--tarball')
  let input
  try {
    input = index >= 0 ? contextFromTarball(argv[index + 1] ?? '') : contextFromTree()
  } catch (error) {
    console.error(problem(`não foi possível ler o pacote (${error instanceof Error ? error.message : String(error)})`, 'rodar na raiz do repositório, com npm e git disponíveis'))
    return 2
  }
  const problems = validate(input)
  if (json) {
    console.log(JSON.stringify({ ok: problems.length === 0, files: input.files.length, packedBytes: input.packedBytes, unpackedBytes: input.files.reduce((total, file) => total + file.sizeBytes, 0), problems }, null, 2))
  } else {
    for (const entry of problems) console.error(entry)
    printSummary(input, problems)
  }
  return problems.length === 0 ? 0 : 1
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = main()
}
