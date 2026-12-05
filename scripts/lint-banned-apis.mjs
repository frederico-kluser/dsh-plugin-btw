#!/usr/bin/env node
/**
 * Lint de APIs proibidas do DSH em `src/` (ROADMAP §4.5; F0-05).
 *
 * Varre `src/**\/*.{ts,tsx,js,mjs}` (exceto `*.d.ts`) no texto SEM comentários e
 * reporta cada achado no formato:
 *
 *   <arquivo>:<linha>:<col> Rxx <nome> «<trecho>» — Solução: <fix> (ROADMAP §4.5 / <rc>)
 *
 * Escopos: `src` = todo `src/`; `host` = `src/index.ts`, `src/host/**` e
 * `src/shared/**`. Cada regra tem uma allowlist de caminhos exatos.
 *
 * Waiver: `// lint-banned-ok(Rxx): <motivo com >= 10 caracteres>` na MESMA linha
 * do achado ou na anterior (sem motivo válido o waiver não vale). Waivers
 * aplicados são listados no fim da saída.
 *
 * Limitações documentadas em `docs/CONTRACTS.md`: análise por regex sobre texto
 * sem comentários (não é análise semântica; `//` dentro de regex literal pode
 * confundir o removedor e aliases de variável escapam). Não trate este lint como
 * garantia — a prova de invariantes de verdade é o T4/F1-09.
 *
 * Exporta `RULES`, `stripComments`, `scanText` e `applyWaivers` (os testes importam).
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/** Raiz do repositório (o diretório que contém este `scripts/`). */
const ROOT = dirname(fileURLToPath(new URL('../package.json', import.meta.url)))

/** Caminhos (relativos, POSIX) que contam como a metade Host do plugin. */
const HOST_PATHS = Object.freeze(['src/index.ts'])
const HOST_PREFIXES = Object.freeze(['src/host/', 'src/shared/'])

/**
 * @typedef {'src' | 'host'} RuleScope
 * @typedef {{ index: number, length: number }} MatchSpan
 * @typedef {{
 *   id: string,
 *   name: string,
 *   regex?: string,
 *   check?: (text: string) => MatchSpan[],
 *   description?: string,
 *   scope: RuleScope,
 *   allow: readonly string[],
 *   fix: string,
 *   rc: string,
 * }} Rule
 * @typedef {{
 *   ruleId: string,
 *   name: string,
 *   path: string,
 *   line: number,
 *   column: number,
 *   offset: number,
 *   length: number,
 *   snippet: string,
 * }} Finding
 * @typedef {{ path: string, line: number, ruleId: string, reason: string }} Waiver
 */

/**
 * Substitui comentários `//` e `/* *\/` por espaços SEM mudar o comprimento do
 * texto (quebras de linha preservadas), respeitando strings e template
 * literals. Limitação: `/` de uma regex literal é tratado como código normal —
 * um `//` dentro de regex pode virar "comentário" e mascarar o resto da linha.
 * @param {string} text - fonte original.
 * @returns {string} o mesmo texto com comentários trocados por espaços.
 */
export function stripComments(text) {
  const chars = Array.from(text)
  let index = 0
  while (index < text.length) {
    const char = text[index]
    if (char === '"' || char === "'" || char === '`') {
      index = skipQuoted(text, index)
      continue
    }
    if (char === '/' && text[index + 1] === '/') {
      while (index < text.length && text[index] !== '\n') {
        chars[index] = ' '
        index += 1
      }
      continue
    }
    if (char === '/' && text[index + 1] === '*') {
      chars[index] = ' '
      chars[index + 1] = ' '
      index += 2
      while (index < text.length && !(text[index] === '*' && text[index + 1] === '/')) {
        if (text[index] !== '\n') chars[index] = ' '
        index += 1
      }
      if (index < text.length) {
        chars[index] = ' '
        if (index + 1 < text.length) chars[index + 1] = ' '
        index += 2
      }
      continue
    }
    index += 1
  }
  return chars.join('')
}

/**
 * Avança do início de uma string/template até depois do fechamento.
 * @param {string} text - fonte.
 * @param {number} start - índice da aspa/backtick de abertura.
 * @returns {number} índice logo após o fechamento (ou o fim do texto).
 */
function skipQuoted(text, start) {
  const quote = text[start]
  let index = start + 1
  while (index < text.length) {
    if (text[index] === '\\') {
      index += 2
      continue
    }
    if (text[index] === quote) return index + 1
    index += 1
  }
  return text.length
}

/**
 * Caminho relativo (POSIX) pertence à metade Host?
 * @param {string} path - caminho relativo com `/`.
 * @returns {boolean} `true` para `src/index.ts`, `src/host/**` e `src/shared/**`.
 */
function isHostPath(path) {
  return HOST_PATHS.includes(path) || HOST_PREFIXES.some((prefix) => path.startsWith(prefix))
}

/**
 * Caminho de uma dependência DSH é dispensado em R16?
 * `@deepseek-ai/cordis` e `@deepseek-ai/dsh-typert-protocol[/...]` podem ser
 * importados como valor em qualquer lugar (ADR-02/ADR-11).
 * @param {string} specifier - especificador do import.
 * @returns {boolean} `true` quando `import type` não é obrigatório.
 */
function isExemptDshSpecifier(specifier) {
  return specifier === '@deepseek-ai/cordis'
    || specifier === '@deepseek-ai/dsh-typert-protocol'
    || specifier.startsWith('@deepseek-ai/dsh-typert-protocol/')
}

/**
 * Converte um especificador em amostra se for um import de VALOR de outro
 * pacote `@deepseek-ai/*`; `undefined` caso contrário.
 * @param {string} specifier - especificador do import/export.
 * @returns {string | undefined} o especificador proibido, quando houver.
 */
function forbiddenDshValueSpecifier(specifier) {
  if (!specifier.startsWith('@deepseek-ai/')) return undefined
  return isExemptDshSpecifier(specifier) ? undefined : specifier
}

/**
 * R16 — import/export/import()/require() de VALOR de `@deepseek-ai/*` fora do
 * compat. `import type`/`export type` são limpos; `import { type A } from`
 * CONTA (com `verbatimModuleSyntax` vira import vazio em runtime).
 * @param {string} text - texto sem comentários.
 * @returns {MatchSpan[]} intervalos dos statements proibidos.
 */
function findDshValueImports(text) {
  /** @type {MatchSpan[]} */
  const spans = []
  /** @type {Array<[RegExp, string]>} */
  const patterns = [
    // import { ... } from 'x'   /   import x, { ... } from 'x'  (multilinha)
    [/\bimport\s+(?!type\b)[^'";]*?\bfrom\s*['"]([^'"]+)['"]/gs, 'import'],
    // import 'x' (side-effect: import de runtime)
    [/\bimport\s+(?!type\b)['"]([^'"]+)['"]/gs, 'side-effect'],
    // export { ... } from 'x'   /   export * from 'x'   /   export * as ns from 'x'
    [/\bexport\s+(?!type\b)(?:\{[^}]*\}|\*[^'";]*?)\s*from\s*['"]([^'"]+)['"]/gs, 'export'],
    // import('x')
    [/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/gs, 'dynamic-import'],
    // require('x')
    [/\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/gs, 'require'],
  ]
  for (const [pattern, kind] of patterns) {
    pattern.lastIndex = 0
    for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
      const specifier = match[1]
      if (specifier === undefined) continue
      if (forbiddenDshValueSpecifier(specifier) === undefined) continue
      // `import(...)`/`require(...)` são o statement inteiro; os demais param na specifier.
      spans.push({ index: match.index, length: match[0].length, kind })
    }
  }
  return spans
}

/**
 * Avança do abre-chaves até o fecha-chaves correspondente, ignorando strings.
 * @param {string} text - texto sem comentários.
 * @param {number} openIndex - índice do `{`.
 * @returns {number | undefined} índice do `}` correspondente, ou `undefined`.
 */
function matchingBrace(text, openIndex) {
  let depth = 0
  for (let index = openIndex; index < text.length; index += 1) {
    const char = text[index]
    if (char === '"' || char === "'" || char === '`') {
      index = skipQuoted(text, index) - 1
      continue
    }
    if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) return index
    }
  }
  return undefined
}

/**
 * R17 — `switch (<expr>.type|.kind|.role)` cujo corpo não tem `default`.
 * V4 é extensível (blocos `plugin:*`): o desconhecido precisa de tratamento
 * explícito, nunca de um switch exaustivo silencioso.
 * @param {string} text - texto sem comentários.
 * @returns {MatchSpan[]} intervalos dos `switch` sem `default`.
 */
function findSwitchesWithoutDefault(text) {
  /** @type {MatchSpan[]} */
  const spans = []
  const head = /\bswitch\s*\(\s*[^()]*\.\s*(?:type|kind|role)\s*\)\s*\{/gs
  for (let match = head.exec(text); match !== null; match = head.exec(text)) {
    const openIndex = match.index + match[0].length - 1
    const closeIndex = matchingBrace(text, openIndex)
    if (closeIndex === undefined) continue
    const body = text.slice(openIndex + 1, closeIndex)
    if (!/\bdefault\s*:/.test(body)) spans.push({ index: match.index, length: match[0].length })
  }
  return spans
}

/**
 * Catálogo de proibições (ROADMAP §4.5). A tabela é a fonte de
 * `docs/CONTRACTS.md`; regra nova entra aqui e no PR que a usa.
 * @type {readonly Rule[]}
 */
export const RULES = Object.freeze([
  Object.freeze({
    id: 'R01',
    name: 'deprecated-session-reads',
    regex: String.raw`\b(?:snapshotEvents|eventAt|ownEvents)\b`,
    scope: 'src',
    allow: Object.freeze([]),
    fix: 'use requestHeader()/deriveMessages()/toolHistory()',
    rc: 'RC-01',
  }),
  Object.freeze({
    id: 'R02',
    name: 'private-session-helpers',
    regex: String.raw`\b(?:appendLifecycle|completedTurnPrefix|latestCompletedPrefixBoundary)\b`,
    scope: 'src',
    allow: Object.freeze([]),
    fix: 'helpers privados do DSH',
    rc: '§4.5 item 2',
  }),
  Object.freeze({
    id: 'R03',
    name: 'removed-apis',
    regex: String.raw`\bagents\s*\.\s*roots\b|\bisOwnedBy\b|\btools\s*\.\s*resolve\s*\(|\btools\s*\.\s*register\s*\([^;]*?\{\s*when\b`,
    scope: 'src',
    allow: Object.freeze([]),
    fix: 'removidos (v0.2.1-rc.3): ctx.subagents.rootOf / header.origin',
    rc: 'RC-11',
  }),
  Object.freeze({
    id: 'R04',
    name: 'plugin-records',
    regex: String.raw`\bappendPluginRecord\b`,
    scope: 'src',
    allow: Object.freeze([]),
    fix: 'reservado a packages/experimental; estado fora do log',
    rc: 'RC-24',
  }),
  Object.freeze({
    id: 'R05',
    name: 'compaction-purpose',
    regex: String.raw`\bpurpose\s*:\s*['"]compaction['"]`,
    scope: 'src',
    allow: Object.freeze([]),
    fix: 'liga x-deepseek-harness-compact',
    rc: 'RC-08',
  }),
  Object.freeze({
    id: 'R06',
    name: 'random-uuid',
    regex: String.raw`\brandomUUID\b`,
    scope: 'src',
    allow: Object.freeze([]),
    fix: 'indefinido em HTTP de LAN; use crypto.getRandomValues',
    rc: 'RC-38, N6',
  }),
  Object.freeze({
    id: 'R07',
    name: 'parent-writes',
    regex: String.raw`\b\w*[sS]ession\w*\s*\.\s*append\s*\(|\.\s*(?:followup|steer)\s*\(|\b(?:agent|parent)\w*\s*\.\s*inject\s*\(`,
    scope: 'host',
    allow: Object.freeze([]),
    fix: 'R2: zero escrita na sessão-pai, qualquer que seja o nome da variável (`session`, `parentSession`, `agent.session`); um store próprio com `sessionLog.append(` usa waiver',
    rc: 'R2 · §4.5 item 1',
  }),
  Object.freeze({
    id: 'R08',
    name: 'sessions-create-fork',
    regex: String.raw`\bsessions\s*\.\s*(?:create|fork)\s*\(`,
    scope: 'src',
    allow: Object.freeze(['src/host/promote.ts']),
    fix: 'só a promoção (F3-04), preferindo subagents.startActivation',
    rc: 'RC-13',
  }),
  Object.freeze({
    id: 'R09',
    name: 'fork-seed-closers',
    regex: String.raw`\b(?:buildForkSeed|interruptedTurnClosers|ToolCallRecovery)\b`,
    scope: 'src',
    allow: Object.freeze([]),
    fix: 'injetam resultados sintéticos no turno aberto',
    rc: 'ADR-08',
  }),
  Object.freeze({
    id: 'R10',
    name: 'commands-execute',
    regex: String.raw`\bcommands\s*\.\s*execute\s*\(`,
    scope: 'src',
    allow: Object.freeze([]),
    fix: 'grava command/run e command/done',
    rc: 'RC-14',
  }),
  Object.freeze({
    id: 'R11',
    name: 'commands-register',
    regex: String.raw`\bcommands\s*\.\s*register\s*\(`,
    scope: 'src',
    allow: Object.freeze(['src/host/fallback-command.ts']),
    fix: 'viola R2; só o fallback opt-in',
    rc: 'ADR-09',
  }),
  Object.freeze({
    id: 'R12',
    name: 'own-llm-http',
    regex: String.raw`\bapi\.deepseek\.com\b|\bfetch\s*\(`,
    scope: 'host',
    allow: Object.freeze([]),
    fix: 'perde x-deepseek-harness-user-id, retry e credenciais do adaptador',
    rc: '§4.5 item 4',
  }),
  Object.freeze({
    id: 'R13',
    name: 'tool-choice',
    regex: String.raw`\btool_?[cC]hoice\b`,
    scope: 'src',
    allow: Object.freeze(['src/host/provider-policy.ts']),
    fix: 'o DSH nunca envia tool_choice; opt-in auditado só na F4-02',
    rc: 'ADR-05, N7',
  }),
  Object.freeze({
    id: 'R14',
    name: 'dynamic-code',
    regex: String.raw`\beval\s*\(|\bnew\s+Function\s*\(`,
    scope: 'src',
    allow: Object.freeze([]),
    fix: 'sem código dinâmico',
    rc: 'N5',
  }),
  Object.freeze({
    id: 'R15',
    name: 'dsh-services-outside-compat',
    regex: String.raw`\bctx\s*\.\s*(?:llm|sessions|agents|subagents|commands|tools|sessionLogDeepSeek|deepseekLlmApiExtensions|typertGateway|remoteAccess)\b|\.get\(\s*['"](?:llm|sessions|agents|subagents|commands|tools|sessionLogDeepSeek|deepseekLlmApiExtensions|typertGateway|remoteAccess)['"]\s*\)`,
    scope: 'host',
    allow: Object.freeze(['src/host/dsh-compat.ts']),
    fix: 'só o dsh-compat toca serviços do DSH',
    rc: 'N3, ADR-11',
  }),
  Object.freeze({
    id: 'R16',
    name: 'dsh-value-imports-outside-compat',
    check: findDshValueImports,
    description: "import/export/import()/require() de VALOR de @deepseek-ai/* (exceto @deepseek-ai/cordis e @deepseek-ai/dsh-typert-protocol[/...]); `import type`/`export type` são limpos, `import { type A } from` conta",
    scope: 'host',
    // `config.ts` é a exceção DECLARADA do schema Cordis (F3-06): o valor de
    // `@deepseek-ai/schemastery` é EMPACOTADO no Host (nunca resolvido do DSH em
    // runtime), como manda o ADR-11 para dependências vendorizadas.
    allow: Object.freeze(['src/host/config.ts', 'src/host/dsh-compat.ts']),
    fix: 'tipos por import type; valores só pelo compat (ou o schema empacotado)',
    rc: 'N3, ADR-11',
  }),
  Object.freeze({
    id: 'R17',
    name: 'switch-without-default',
    check: findSwitchesWithoutDefault,
    description: 'switch (<expr>.type|.kind|.role) cujo corpo (casamento de chaves) não tem `default`',
    scope: 'src',
    allow: Object.freeze([]),
    fix: 'V4 é extensível (blocos plugin:*): trate o desconhecido',
    rc: '§4.5 item 5, RC-02',
  }),
])

/**
 * Aplica uma regra a um texto, devolvendo os intervalos encontrados.
 * @param {Rule} rule - regra do catálogo.
 * @param {string} text - texto sem comentários.
 * @returns {MatchSpan[]} intervalos casados.
 */
function findMatches(rule, text) {
  if (rule.check !== undefined) return rule.check(text)
  if (rule.regex === undefined) return []
  const pattern = new RegExp(rule.regex, 'gs')
  /** @type {MatchSpan[]} */
  const spans = []
  for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
    spans.push({ index: match.index, length: match[0].length })
  }
  return spans
}

/**
 * Calcula linha (1-based) e coluna (1-based) de um offset.
 * @param {string} text - texto original (offsets alinhados com o sem comentários).
 * @param {number} offset - deslocamento do achado.
 * @returns {{ line: number, column: number }} posição.
 */
function lineAndColumn(text, offset) {
  let line = 1
  let lineStart = 0
  const limit = Math.min(offset, text.length)
  for (let index = 0; index < limit; index += 1) {
    if (text[index] === '\n') {
      line += 1
      lineStart = index + 1
    }
  }
  return { line, column: offset - lineStart + 1 }
}

/**
 * Varre um arquivo (texto) e devolve os achados de TODAS as regras aplicáveis.
 * O texto é limpo de comentários antes do casamento; linha/coluna/trecho usam o
 * texto ORIGINAL (os offsets são preservados pelo removedor).
 * @param {string} path - caminho relativo POSIX (ex.: `src/host/ask.ts`).
 * @param {string} text - conteúdo do arquivo.
 * @returns {Finding[]} achados encontrados (sem waiver).
 */
export function scanText(path, text) {
  const normalized = path.split(sep).join('/')
  const cleaned = stripComments(text)
  /** @type {Finding[]} */
  const findings = []
  for (const rule of RULES) {
    if (rule.scope === 'host' && !isHostPath(normalized)) continue
    if (rule.allow.includes(normalized)) continue
    for (const span of findMatches(rule, cleaned)) {
      const { line, column } = lineAndColumn(text, span.index)
      const snippet = text.slice(span.index, span.index + span.length).replace(/\s+/g, ' ').trim()
      findings.push({
        ruleId: rule.id,
        name: rule.name,
        path: normalized,
        line,
        column,
        offset: span.index,
        length: span.length,
        snippet,
      })
    }
  }
  return findings
}

/**
 * Waiver válido para um achado? Procura `// lint-banned-ok(Rxx): <motivo>` na
 * linha do achado ou na anterior, exigindo motivo com >= 10 caracteres.
 * @param {string[]} lines - linhas do texto original.
 * @param {number} line - linha 1-based do achado.
 * @param {string} ruleId - id da regra (ex.: `R07`).
 * @returns {{ line: number, reason: string } | undefined} waiver aplicável.
 */
function waiverFor(lines, line, ruleId) {
  const candidates = [line, line - 1]
  for (const candidate of candidates) {
    if (candidate < 1) continue
    const text = lines[candidate - 1] ?? ''
    const pattern = new RegExp(String.raw`\/\/\s*lint-banned-ok\(${ruleId}\)\s*:\s*(.*)$`)
    const match = pattern.exec(text)
    if (match === null) continue
    const reason = (match[1] ?? '').trim()
    if (reason.length < 10) continue
    return { line: candidate, reason }
  }
  return undefined
}

/**
 * Separa achados suprimidos por waiver dos que continuam valendo.
 * @param {string} path - caminho relativo POSIX.
 * @param {string} text - conteúdo do arquivo.
 * @param {readonly Finding[]} findings - achados de {@link scanText}.
 * @returns {{ findings: Finding[], waivers: Waiver[] }} achados restantes e waivers aplicados.
 */
export function applyWaivers(path, text, findings) {
  const lines = text.split('\n')
  /** @type {Finding[]} */
  const kept = []
  /** @type {Waiver[]} */
  const waivers = []
  for (const finding of findings) {
    const waiver = waiverFor(lines, finding.line, finding.ruleId)
    if (waiver === undefined) kept.push(finding)
    else waivers.push({ path, line: waiver.line, ruleId: finding.ruleId, reason: waiver.reason })
  }
  return { findings: kept, waivers }
}

/**
 * Formata um achado na mensagem canônica do lint.
 * @param {Finding} finding - achado.
 * @returns {string} linha de diagnóstico.
 */
export function formatFinding(finding) {
  const rule = RULES.find((candidate) => candidate.id === finding.ruleId)
  if (rule === undefined) throw new Error(`Erro: regra ${finding.ruleId} ausente de RULES — Solução: corrija scripts/lint-banned-apis.mjs`)
  return `${finding.path}:${finding.line}:${finding.column} ${rule.id} ${rule.name} «${finding.snippet}» — Solução: ${rule.fix} (ROADMAP §4.5 / ${rule.rc})`
}

/**
 * Descreve a regra para `--list`.
 * @param {Rule} rule - regra.
 * @returns {string} linha legível.
 */
function describeRule(rule) {
  const matcher = rule.regex === undefined
    ? `check: ${rule.description ?? '(sem descrição)'}`
    : `regex: ${rule.regex}`
  const allow = rule.allow.length === 0 ? '—' : rule.allow.join(', ')
  return `${rule.id} ${rule.name} :: ${matcher} :: escopo=${rule.scope} :: allow=${allow} :: Solução: ${rule.fix} (ROADMAP §4.5 / ${rule.rc})`
}

/**
 * Lista recursivamente os caminhos sob `dir` (arquivos).
 * @param {string} dir - diretório raiz.
 * @returns {string[]} caminhos absolutos.
 */
function walk(dir) {
  /** @type {string[]} */
  const files = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) files.push(...walk(full))
    else if (entry.isFile()) files.push(full)
  }
  return files
}

/**
 * O arquivo entra na varredura? `src/**\/*.{ts,tsx,js,mjs}`, exceto `*.d.ts`.
 * @param {string} path - caminho absoluto.
 * @returns {boolean} `true` se deve ser analisado.
 */
function isScanned(path) {
  return /\.(?:ts|tsx|js|mjs)$/.test(path) && !path.endsWith('.d.ts')
}

/** Mensagem de uso. */
const USAGE = `Uso: node scripts/lint-banned-apis.mjs [--root DIR] [--list]

  --root DIR  raiz do projeto a varrer (padrão: a raiz deste repositório)
  --list      imprime as 17 regras (R01..R17) e sai

Exit: 0 sem achados · 1 com achados · 2 uso/ambiente inválido`

/**
 * Ponto de entrada da CLI.
 * @param {string[]} argv - argumentos após o nome do script.
 * @returns {number} exit code.
 */
function main(argv) {
  let root = ROOT
  let list = false
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--root') {
      const value = argv[index + 1]
      if (value === undefined || value.startsWith('--')) {
        console.error('Erro: --root exige um diretório — Solução: use --root <raiz do projeto>')
        return 2
      }
      root = value
      index += 1
    } else if (arg === '--list') {
      list = true
    } else if (arg === '-h' || arg === '--help') {
      console.log(USAGE)
      return 0
    } else {
      console.error(`Erro: argumento inesperado: ${arg} — Solução: use --root DIR ou --list (veja --help)`)
      return 2
    }
  }

  if (list) {
    for (const rule of RULES) console.log(describeRule(rule))
    return 0
  }

  if (!existsSync(root)) {
    console.error(`Erro: diretório não encontrado: ${root} — Solução: use --root <raiz do projeto>`)
    return 2
  }
  const srcRoot = join(root, 'src')
  if (!existsSync(srcRoot)) {
    console.error(`Erro: src/ não encontrado em ${root} — Solução: use --root <raiz do projeto>`)
    return 2
  }

  /** @type {Finding[]} */
  const findings = []
  /** @type {Waiver[]} */
  const waivers = []
  const files = walk(srcRoot).filter(isScanned).sort()
  for (const file of files) {
    const relative = file.slice(root.length + 1).split(sep).join('/')
    const text = readFileSync(file, 'utf8')
    const scanned = scanText(relative, text)
    const result = applyWaivers(relative, text, scanned)
    findings.push(...result.findings)
    waivers.push(...result.waivers)
  }

  findings.sort((a, b) => (a.path === b.path ? a.offset - b.offset : a.path.localeCompare(b.path)))
  for (const finding of findings) console.log(formatFinding(finding))
  if (findings.length > 0) {
    console.log(`${findings.length} achado(s) de API proibida do DSH (${files.length} arquivo(s) varrido(s)) — corrija a causa; waiver só com motivo`)
  }
  for (const waiver of waivers) {
    console.log(`waiver ${waiver.path}:${waiver.line} ${waiver.ruleId} — ${waiver.reason}`)
  }
  return findings.length === 0 ? 0 : 1
}

const isCli = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href
if (isCli) process.exitCode = main(process.argv.slice(2))
