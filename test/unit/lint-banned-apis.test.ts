import { after, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { RULES, applyWaivers, scanText, stripComments } from '../../scripts/lint-banned-apis.mjs'

/** Raiz do repositório (dois níveis acima de `test/unit/`). */
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url)).replace(/[\\/]+$/, '')
/** CLI do lint (executada como subprocesso nos testes de CLI). */
const CLI = join(REPO_ROOT, 'scripts', 'lint-banned-apis.mjs')
/** Caminho Host "comum" — fora de todas as allowlists. */
const HOST_PATH = 'src/host/ask.ts'
/** Caminho que não é Host (escopo `src`). */
const SRC_PATH = 'src/shared/wire.ts'

type Case = {
  ruleId: string
  name: string
  text: string
  expected: boolean
  path?: string
}

/**
 * Tabela de casos do lint: >= 2 amostras por regra (uma dispara, uma limpa),
 * cobrindo comentários, waiver, allowlist, escopo e formatos de import.
 */
const CASES: Case[] = [
  // R01 — leituras depreciadas da sessão
  { ruleId: 'R01', name: 'snapshotEvents dispara', text: 'const events = session.snapshotEvents()', expected: true },
  { ruleId: 'R01', name: 'eventAt dispara', text: 'const event = session.eventAt(0)', expected: true },
  { ruleId: 'R01', name: 'requestHeader limpo', text: 'const header = session.requestHeader()', expected: false },
  // R02 — helpers privados
  { ruleId: 'R02', name: 'appendLifecycle dispara', text: 'this.appendLifecycle(agent.session, event)', expected: true },
  { ruleId: 'R02', name: 'completedTurnPrefix dispara', text: 'const prefix = completedTurnPrefix(log)', expected: true },
  { ruleId: 'R02', name: 'deriveMessages limpo', text: 'const messages = session.deriveMessages()', expected: false },
  // R03 — APIs removidas
  { ruleId: 'R03', name: 'agents.roots dispara', text: 'const roots = ctx.agents.roots()', expected: true },
  { ruleId: 'R03', name: 'isOwnedBy dispara', text: 'const owned = agent.isOwnedBy(other)', expected: true },
  { ruleId: 'R03', name: 'tools.resolve dispara', text: 'const tool = ctx.tools.resolve(name)', expected: true },
  { ruleId: 'R03', name: 'subagents.rootOf limpo', text: 'const root = ctx.subagents.rootOf(agent)', expected: false },
  // R04 — plugin records
  { ruleId: 'R04', name: 'appendPluginRecord dispara', text: 'appendPluginRecord(session, ...rest)', expected: true },
  { ruleId: 'R04', name: 'appendPlugin limpo', text: 'appendPluginState(session)', expected: false },
  // R05 — purpose compaction
  { ruleId: 'R05', name: "purpose: 'compaction' dispara", text: "const options = { purpose: 'compaction' }", expected: true },
  { ruleId: 'R05', name: "purpose: 'btw' limpo", text: "const options = { purpose: 'btw' }", expected: false },
  // R06 — randomUUID
  { ruleId: 'R06', name: 'randomUUID dispara', text: 'const id = randomUUID()', expected: true },
  { ruleId: 'R06', name: 'getRandomValues limpo', text: 'const bytes = crypto.getRandomValues(new Uint8Array(16))', expected: false },
  // R07 — escritas na sessão-pai (escopo host)
  { ruleId: 'R07', name: 'session.append dispara', text: 'session.append(event)', expected: true },
  { ruleId: 'R07', name: 'parentSession.append dispara', text: 'parentSession.append(event)', expected: true },
  { ruleId: 'R07', name: 'agent.session.append dispara', text: 'agent.session.append(event)', expected: true },
  { ruleId: 'R07', name: 'agent.followup dispara', text: 'agent.followup(message)', expected: true },
  { ruleId: 'R07', name: 'agent.steer dispara', text: 'agent.steer(message)', expected: true },
  { ruleId: 'R07', name: 'parent.inject dispara', text: 'parent.inject(message)', expected: true },
  { ruleId: 'R07', name: 'list.append limpo', text: 'list.append(item)', expected: false },
  { ruleId: 'R07', name: 'headers.append limpo', text: 'headers.append(header)', expected: false },
  // R08 — sessions.create/fork
  { ruleId: 'R08', name: 'sessions.create dispara', text: 'const session = ctx.sessions.create(id)', expected: true },
  { ruleId: 'R08', name: 'sessions.fork dispara', text: 'const child = ctx.sessions.fork(parent)', expected: true },
  { ruleId: 'R08', name: 'allowlist promote.ts limpo', path: 'src/host/promote.ts', text: 'const child = ctx.sessions.create(id)', expected: false },
  { ruleId: 'R08', name: 'deriveMessages limpo', text: 'const messages = session.deriveMessages()', expected: false },
  // R09 — closers de fork seed
  { ruleId: 'R09', name: 'buildForkSeed dispara', text: 'const seed = buildForkSeed(events, boundary)', expected: true },
  { ruleId: 'R09', name: 'ToolCallRecovery dispara', text: 'const recovery = new ToolCallRecovery()', expected: true },
  { ruleId: 'R09', name: 'toolHistory limpo', text: 'const history = session.toolHistory()', expected: false },
  // R10 — commands.execute
  { ruleId: 'R10', name: 'commands.execute dispara', text: 'const result = ctx.commands.execute(command, agent)', expected: true },
  { ruleId: 'R10', name: 'command/run limpo', text: "const lifecycleEvent = 'command/run'", expected: false },
  // R11 — commands.register
  { ruleId: 'R11', name: 'commands.register dispara', text: 'ctx.commands.register(definition)', expected: true },
  { ruleId: 'R11', name: 'allowlist fallback-command.ts limpo', path: 'src/host/fallback-command.ts', text: 'ctx.commands.register(definition)', expected: false },
  // R12 — HTTP próprio à API DeepSeek (escopo host)
  { ruleId: 'R12', name: 'fetch dispara', text: "const response = fetch('https://api.deepseek.com/v1')", expected: true },
  { ruleId: 'R12', name: 'api.deepseek.com dispara', text: "const baseURL = 'api.deepseek.com'", expected: true },
  { ruleId: 'R12', name: 'adapter.stream limpo', text: 'const chunks = adapter.stream(options)', expected: false },
  // R13 — tool_choice
  { ruleId: 'R13', name: 'tool_choice dispara', text: "const body = { tool_choice: 'none' }", expected: true },
  { ruleId: 'R13', name: 'toolChoice dispara', text: "const body = { toolChoice: 'auto' }", expected: true },
  { ruleId: 'R13', name: 'tools limpo', text: 'const body = { tools: [schema] }', expected: false },
  { ruleId: 'R13', name: 'allowlist provider-policy.ts limpo', path: 'src/host/provider-policy.ts', text: "const body = { tool_choice: 'none' }", expected: false },
  // R14 — código dinâmico
  { ruleId: 'R14', name: 'eval dispara', text: 'const result = eval(code)', expected: true },
  { ruleId: 'R14', name: 'new Function dispara', text: 'const fn = new Function(body)', expected: true },
  { ruleId: 'R14', name: 'evaluate limpo', text: 'const result = evaluate(code)', expected: false },
  // R15 — serviços do DSH fora do compat (escopo host)
  { ruleId: 'R15', name: 'ctx.llm dispara', text: 'const prepared = await ctx.llm.prepareCall(config)', expected: true },
  { ruleId: 'R15', name: 'ctx.sessions dispara', text: 'const session = ctx.sessions.create(id)', expected: true },
  { ruleId: 'R15', name: "ctx.get('llm') dispara", text: "const llm = ctx.get('llm')", expected: true },
  { ruleId: 'R15', name: 'ctx.btw limpo', text: 'const service = ctx.btw', expected: false },
  { ruleId: 'R15', name: 'allowlist dsh-compat.ts limpo', path: 'src/host/dsh-compat.ts', text: 'const llm = ctx.llm', expected: false },
  // R16 — imports de VALOR de @deepseek-ai/* fora do compat (escopo host)
  { ruleId: 'R16', name: 'import de valor dispara', text: "import { LlmError } from '@deepseek-ai/dsh-llm'", expected: true },
  { ruleId: 'R16', name: 'import multilinha dispara', text: "import {\n  LlmError,\n  LlmRuntime,\n} from '@deepseek-ai/dsh-llm'", expected: true },
  { ruleId: 'R16', name: 'import { type A } conta', text: "import { type LlmError } from '@deepseek-ai/dsh-llm'", expected: true },
  { ruleId: 'R16', name: 'import type limpo', text: "import type { LlmError } from '@deepseek-ai/dsh-llm'", expected: false },
  { ruleId: 'R16', name: 'export type limpo', text: "export type { LlmError } from '@deepseek-ai/dsh-llm'", expected: false },
  { ruleId: 'R16', name: 'export * dispara', text: "export * from '@deepseek-ai/dsh-llm'", expected: true },
  { ruleId: 'R16', name: 'export { A } dispara', text: "export { LlmError } from '@deepseek-ai/dsh-llm'", expected: true },
  { ruleId: 'R16', name: 'import() dispara', text: "const module = await import('@deepseek-ai/dsh-llm')", expected: true },
  { ruleId: 'R16', name: 'require() dispara', text: "const module = require('@deepseek-ai/dsh-llm')", expected: true },
  { ruleId: 'R16', name: 'cordis limpo', text: "import { Context } from '@deepseek-ai/cordis'", expected: false },
  { ruleId: 'R16', name: 'typert-protocol/x limpo', text: "import { Remote } from '@deepseek-ai/dsh-typert-protocol/client'", expected: false },
  { ruleId: 'R16', name: 'import local limpo', text: "import { local } from './local.ts'", expected: false },
  { ruleId: 'R16', name: 'allowlist dsh-compat.ts limpo', path: 'src/host/dsh-compat.ts', text: "import { LlmError } from '@deepseek-ai/dsh-llm'", expected: false },
  // R17 — switch sem default
  { ruleId: 'R17', name: 'switch (chunk.type) sem default dispara', text: "switch (chunk.type) { case 'text': break }", expected: true },
  { ruleId: 'R17', name: 'switch (chunk.kind) com default limpo', text: "switch (chunk.kind) { case 'x': break; default: break }", expected: false },
  { ruleId: 'R17', name: 'switch de valor não-alvo limpo', text: 'switch (value) { case 1: break }', expected: false },
  // Escopo: regra host não pega src/client
  { ruleId: 'R07', name: 'regra host não pega src/client', path: 'src/client/index.ts', text: 'session.append(event)', expected: false },
]

describe('lint-banned-apis: tabela de casos (>= 50)', () => {
  for (const [index, testCase] of CASES.entries()) {
    it(`caso ${index + 1}: ${testCase.ruleId} ${testCase.name}`, () => {
      const rule = RULES.find((candidate) => candidate.id === testCase.ruleId)
      assert.ok(rule, `regra ${testCase.ruleId} ausente de RULES`)
      const path = testCase.path ?? (rule.scope === 'host' ? HOST_PATH : SRC_PATH)
      const findings = scanText(path, testCase.text).filter((finding) => finding.ruleId === testCase.ruleId)
      assert.equal(
        findings.length > 0,
        testCase.expected,
        `${testCase.ruleId} ${testCase.expected ? 'deveria' : 'não deveria'} disparar em «${testCase.text}» (${path})`,
      )
    })
  }
})

describe('lint-banned-apis: catálogo RULES', () => {
  it('tem 17 regras R01..R17 na ordem', () => {
    assert.equal(RULES.length, 17)
    assert.deepEqual(
      RULES.map((rule) => rule.id),
      Array.from({ length: 17 }, (_, index) => `R${String(index + 1).padStart(2, '0')}`),
    )
  })

  it('cada regra tem nome, regex ou check, escopo, allowlist, fix e rc', () => {
    for (const rule of RULES) {
      assert.equal(typeof rule.name, 'string')
      assert.ok(rule.name.length > 0, `${rule.id} sem nome`)
      assert.ok(rule.regex !== undefined || rule.check !== undefined, `${rule.id} sem regex/check`)
      assert.ok(rule.scope === 'src' || rule.scope === 'host', `${rule.id} com escopo inválido`)
      assert.ok(Array.isArray(rule.allow), `${rule.id} sem allowlist`)
      assert.ok(rule.fix.length > 0, `${rule.id} sem fix`)
      assert.ok(rule.rc.length > 0, `${rule.id} sem rc`)
    }
  })

  it('allowlists apontam só para caminhos host plausíveis', () => {
    for (const rule of RULES) {
      for (const path of rule.allow) assert.match(path, /^src\/(?:host|shared)\/|^src\/index\.ts$/)
    }
  })
})

describe('lint-banned-apis: stripComments', () => {
  it('preserva comprimento e quebras de linha', () => {
    const text = 'const a = 1 // comentário\n/* bloco\n de comentário */ session.append(x)\n'
    const stripped = stripComments(text)
    assert.equal(stripped.length, text.length)
    assert.equal((stripped.match(/\n/g) ?? []).length, (text.match(/\n/g) ?? []).length)
    assert.ok(!stripped.includes('comentário'))
    assert.ok(stripped.includes('session.append(x)'))
  })

  it('não confunde // dentro de string (https://x)', () => {
    const stripped = stripComments("const url = 'https://x' // nota\nsession.append(event)")
    assert.ok(stripped.includes("'https://x'"))
    assert.ok(stripped.includes('session.append(event)'))
  })

  it('não confunde // dentro de template literal', () => {
    const stripped = stripComments('const url = `https://x` // nota\nsession.append(event)')
    assert.ok(stripped.includes('`https://x`'))
    assert.ok(stripped.includes('session.append(event)'))
  })

  it('comentário em linha inteira vira espaço', () => {
    const stripped = stripComments('// session.append(event)\nconst ok = 1')
    assert.ok(!stripped.includes('session.append'))
    assert.ok(stripped.includes('const ok = 1'))
  })
})

describe('lint-banned-apis: scanText detalhado', () => {
  it('reporta arquivo, linha, coluna, trecho e nome da regra', () => {
    const findings = scanText(HOST_PATH, 'const a = 1\n  session.append(event)\n')
    assert.equal(findings.length, 1)
    const finding = findings[0]
    assert.ok(finding)
    assert.equal(finding.path, HOST_PATH)
    assert.equal(finding.line, 2)
    assert.equal(finding.column, 3)
    assert.equal(finding.ruleId, 'R07')
    assert.equal(finding.name, 'parent-writes')
    assert.match(finding.snippet, /^session\.append\($/)
  })

  it('texto dentro de // não dispara', () => {
    assert.deepEqual(scanText(HOST_PATH, '// session.append(event)\nconst ok = 1'), [])
  })

  it("texto dentro de /* */ não dispara", () => {
    assert.deepEqual(scanText(HOST_PATH, '/*\n session.append(event)\n*/\nconst ok = 1'), [])
  })

  it("escopo 'host' inclui src/index.ts", () => {
    const findings = scanText('src/index.ts', 'session.append(event)')
    assert.equal(findings.filter((finding) => finding.ruleId === 'R07').length, 1)
  })

  it("escopo 'host' inclui src/shared/**", () => {
    const findings = scanText('src/shared/wire.ts', "const llm = ctx.get('llm')")
    assert.equal(findings.filter((finding) => finding.ruleId === 'R15').length, 1)
  })

  it('achado em linha 1 nunca consulta linha 0 (waiver)', () => {
    const findings = scanText(HOST_PATH, 'session.append(event)')
    const result = applyWaivers(HOST_PATH, 'session.append(event)', findings)
    assert.equal(result.findings.length, 1)
    assert.deepEqual(result.waivers, [])
  })
})

describe('lint-banned-apis: waiver', () => {
  it('waiver na mesma linha com motivo >= 10 suprime e é listado', () => {
    const text = 'session.append(event) // lint-banned-ok(R07): store proprio do plugin'
    const findings = scanText(HOST_PATH, text)
    const result = applyWaivers(HOST_PATH, text, findings)
    assert.equal(result.findings.length, 0)
    assert.equal(result.waivers.length, 1)
    assert.equal(result.waivers[0]?.ruleId, 'R07')
    assert.match(result.waivers[0]?.reason ?? '', /store proprio do plugin/)
  })

  it('waiver na linha anterior suprime', () => {
    const text = '// lint-banned-ok(R07): store proprio do plugin\nsession.append(event)'
    const findings = scanText(HOST_PATH, text)
    const result = applyWaivers(HOST_PATH, text, findings)
    assert.equal(result.findings.length, 0)
    assert.equal(result.waivers.length, 1)
    assert.equal(result.waivers[0]?.line, 1)
  })

  it('waiver sem motivo (curto) não vale', () => {
    const text = 'session.append(event) // lint-banned-ok(R07): curto'
    const findings = scanText(HOST_PATH, text)
    const result = applyWaivers(HOST_PATH, text, findings)
    assert.equal(result.findings.length, 1)
    assert.deepEqual(result.waivers, [])
  })

  it('waiver de OUTRA regra não suprime', () => {
    const text = 'session.append(event) // lint-banned-ok(R01): motivo suficientemente longo'
    const findings = scanText(HOST_PATH, text)
    const result = applyWaivers(HOST_PATH, text, findings)
    assert.equal(result.findings.length, 1)
  })

  it('motivo com exatamente 10 caracteres vale', () => {
    const text = 'session.append(event) // lint-banned-ok(R07): 0123456789'
    const findings = scanText(HOST_PATH, text)
    const result = applyWaivers(HOST_PATH, text, findings)
    assert.equal(result.findings.length, 0)
    assert.equal(result.waivers.length, 1)
  })
})

/** Executa a CLI e devolve status/stdout/stderr sem lançar em exit != 0. */
function runCli(args: string[], cwd = REPO_ROOT): { status: number; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync(process.execPath, [CLI, ...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    return { status: 0, stdout, stderr: '' }
  } catch (error) {
    const failure = error as { status?: number; stdout?: string; stderr?: string }
    return { status: failure.status ?? -1, stdout: failure.stdout ?? '', stderr: failure.stderr ?? '' }
  }
}

/** Diretórios temporários criados pelos testes de CLI (removidos no `after`). */
const TEMP_DIRS: string[] = []
after(() => {
  for (const dir of TEMP_DIRS) rmSync(dir, { recursive: true, force: true })
})

/** Cria um projeto mínimo em `.artifacts/` (gitignored) para a CLI. */
function makeProject(srcFiles: Record<string, string>): string {
  mkdirSync(join(REPO_ROOT, '.artifacts'), { recursive: true })
  const dir = mkdtempSync(join(REPO_ROOT, '.artifacts', 'lint-'))
  TEMP_DIRS.push(dir)
  for (const [relative, content] of Object.entries(srcFiles)) {
    const absolute = join(dir, relative)
    mkdirSync(join(absolute, '..'), { recursive: true })
    writeFileSync(absolute, content, 'utf8')
  }
  return dir
}

describe('lint-banned-apis: CLI', () => {
  it('o src/ real do repositório passa com exit 0', () => {
    const result = runCli([])
    assert.equal(result.status, 0, `esperado exit 0, veio ${result.status}: ${result.stdout}${result.stderr}`)
    // A partir da F4-02 o repositório tem UM waiver auditado (R13: o enum do
    // opt-in `toolChoice` no fio). O lint LISTA waivers aplicados; nenhum
    // achado pode sobrar. Cada linha restante tem de ser um waiver no formato
    // `waiver <arquivo>:<linha> Rxx — <motivo>`.
    const lines = result.stdout.split('\n').filter(line => line !== '')
    for (const line of lines) {
      assert.match(line, /^waiver src\/(?:host|shared)\/[^:]+:\d+ R\d{2} — .+$/, `linha inesperada do lint: ${line}`)
    }
    // O ÚNICO waiver conhecido deste marco é o enum do `status` no fio (R13).
    const r13 = lines.filter(line => line.includes('R13'))
    assert.equal(r13.length, 1, `waivers R13: ${lines.join(' | ')}`)
    assert.match(r13[0] as string, /^waiver src\/shared\/wire\.ts:\d+ R13 — /)
  })

  it('--list imprime as 17 regras', () => {
    const result = runCli(['--list'])
    assert.equal(result.status, 0)
    for (const rule of RULES) {
      assert.ok(result.stdout.includes(`${rule.id} ${rule.name}`), `--list sem ${rule.id}`)
    }
    assert.ok(result.stdout.includes('escopo='))
  })

  it('--root com arquivo ruim sai 1 e nomeia arquivo:linha:col, R01 e Solução:', () => {
    const dir = makeProject({ 'src/host/_lint-demo.ts': 'session.snapshotEvents()\n' })
    const result = runCli(['--root', dir])
    assert.equal(result.status, 1)
    assert.match(result.stdout, /src\/host\/_lint-demo\.ts:1:\d+ R01 deprecated-session-reads/)
    assert.ok(result.stdout.includes('Solução:'))
    assert.ok(result.stdout.includes('«snapshotEvents»'))
    assert.ok(result.stdout.includes('ROADMAP §4.5 / RC-01'))
  })

  it('--root respeita waiver (mesma linha) e lista o waiver no fim', () => {
    const dir = makeProject({
      'src/host/_waiver.ts': 'session.snapshotEvents() // lint-banned-ok(R01): demo de waiver valido\n',
    })
    const result = runCli(['--root', dir])
    assert.equal(result.status, 0)
    assert.match(result.stdout, /waiver src\/host\/_waiver\.ts:1 R01 — demo de waiver valido/)
  })

  it('--root invalidado por arquivo limpo sai 0', () => {
    const dir = makeProject({ 'src/host/_clean.ts': 'export const ok = 1\n' })
    assert.equal(runCli(['--root', dir]).status, 0)
  })

  it('--root inexistente sai 2 com Solução:', () => {
    const result = runCli(['--root', '/nao/existe/f0-05'])
    assert.equal(result.status, 2)
    assert.match(result.stderr, /Solução:/)
  })

  it('--root sem src/ sai 2 com Solução:', () => {
    const dir = makeProject({ 'README.md': '# vazio\n' })
    const result = runCli(['--root', dir])
    assert.equal(result.status, 2)
    assert.match(result.stderr, /src\/ não encontrado/)
  })

  it('argumento inesperado sai 2', () => {
    const result = runCli(['--inventado'])
    assert.equal(result.status, 2)
    assert.match(result.stderr, /argumento inesperado/)
  })
})
