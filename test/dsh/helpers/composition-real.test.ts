/**
 * Self-tests of `test/helpers/composition.ts` — REAL composition (F1-06).
 *
 * A real `AgentLoop` + the real DeepSeek adapter against `llm-mock-server` +
 * real `session-log-deepseek`, `session-checkpoint-policy` and
 * `session-persistence-jsonl`: request headers, `dsh_session_log` upload, tool
 * execution, a SEEDED parent followed by a real turn, the parent router, and
 * the environment/temporary-state hygiene rules. It also generates (and, with
 * `BTW_UPDATE_FIXTURES=1`, regrava) the real-loop event-type fixture and proves
 * the `session-builder` sequence is an ordered subsequence of it (format-drift
 * detector that never pins the DSH version).
 */

import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { Message } from '@deepseek-ai/dsh-llm'
import { dshSkip, loadDsh } from '../../helpers/dsh-loader.ts'
import {
  composeReal, MOCK_API_KEY, type CompositionAgent, type RealComposition, type ToolFixtureOptions,
} from '../../helpers/composition.ts'
import { eventsOf, normalizedTypes } from '../../helpers/diff-session.ts'
import { idleConversation, seedMessages, sessionBuilder } from '../../helpers/session-builder.ts'
import { wireBody, type WireBody } from '../../helpers/wire-diff.ts'

const ROOT = dirname(dirname(dirname(dirname(fileURLToPath(import.meta.url)))))
const FIXTURE_PATH = join(ROOT, 'test', 'fixtures', 'sessions', 'real-loop-event-types.json')
const skip = dshSkip()

/** Deterministic tool the model can call. */
function lookupTool(): ToolFixtureOptions {
  return {
    name: 'lookup',
    description: 'Look up one stored value by key.',
    parameters: { key: { type: 'string', description: 'The key to look up.' } },
    async execute(args) {
      return [{ type: 'text', text: `value(${String(args['key'])}) = azul` }]
    },
  }
}

/** Joined text blocks of one durable message. */
function messageText(message: Message | undefined): string {
  return (message?.content ?? [])
    .filter(block => block.type === 'text')
    .map(block => (block as { text: string }).text)
    .join('')
}

/** Joined text blocks of one wire message. */
function wireText(message: { content?: readonly unknown[] }): string {
  return (message.content ?? [])
    .map(block => (block as { type?: string; text?: string }).type === 'text' ? (block as { text: string }).text : '')
    .join('')
}

/** Durable messages of one real turn that a payload builder can turn into an `assistant/message` event. */
function assistantMessage(dsh: Awaited<ReturnType<typeof loadDsh>>, text: string): Message {
  return dsh.llm.createMessage({
    role: 'assistant',
    content: [{ type: 'text', text }],
    source: { kind: 'model', provider: 'deepseek-official', model: 'mock-model' },
  } as never) as unknown as Message
}

/** `true` when `needle` appears in `haystack` order (classic ordered subsequence). */
function isOrderedSubsequence(needle: readonly string[], haystack: readonly string[]): boolean {
  let index = 0
  for (const type of haystack) {
    if (type === needle[index]) index += 1
    if (index === needle.length) return true
  }
  return needle.length === 0
}

/**
 * Capture the normalized event types of the three real-loop scenarios the
 * fixture stores: simple text, one tool call, two turns.
 */
async function captureRealScenarios(): Promise<Record<string, string[]>> {
  const capture = async (run: (composition: RealComposition) => Promise<CompositionAgent>, options: Parameters<typeof composeReal>[0]): Promise<string[]> => {
    const composition = await composeReal(options)
    try {
      const agent = await run(composition)
      return normalizedTypes(agent.session)
    } finally {
      await composition.close()
    }
  }
  const simple = await capture(
    async (composition) => {
      const parent = await composition.createParent('fixture-text')
      await composition.send(parent, 'diga olá ao modelo falso')
      return parent
    },
    { mock: { sequence: ['success'], repeatLast: true } },
  )
  const singleTool = await capture(
    async (composition) => {
      const parent = await composition.createParent('fixture-tool')
      await composition.send(parent, 'use a ferramenta lookup para a chave deploy')
      return parent
    },
    {
      mock: { sequence: ['tool_call_success', 'success'], repeatLast: true, toolName: 'lookup', toolArguments: '{"key":"deploy"}' },
      model: 'deepseek-flash',
      tools: [lookupTool()],
    },
  )
  const twoTurns = await capture(
    async (composition) => {
      const parent = await composition.createParent('fixture-two-turns')
      await composition.send(parent, 'primeira pergunta')
      await composition.send(parent, 'segunda pergunta')
      return parent
    },
    { mock: { sequence: ['success'], repeatLast: true } },
  )
  return { 'text-simple': simple, 'single-tool': singleTool, 'two-turns': twoTurns }
}

describe('composition-real: pai real contra o mock', { skip }, () => {
  it('um turno do pai: headers do adaptador, dsh_session_log e delivery-accepted', async () => {
    const composition = await composeReal({ mock: { sequence: ['success'], repeatLast: true } })
    try {
      const parent = await composition.createParent('real-parent')
      await composition.send(parent, 'diga olá')
      assert.equal(composition.server.requests.length, 1)
      const record = composition.server.requests[0]
      assert.notEqual(record, undefined)
      assert.equal(String(record?.headers['x-api-key']), MOCK_API_KEY)
      assert.equal(String(record?.headers['x-deepseek-harness-session-id']), 'real-parent')
      assert.equal(typeof record?.headers['x-deepseek-harness-user-id'], 'string')
      const body = wireBody(composition.server, 0)
      assert.notEqual(body['dsh_session_log'], undefined)
      const types = eventsOf(parent.session).map(event => String(event.type))
      assert.ok(types.includes('session-log-deepseek/delivery-accepted'), types.join(','))
      const lastEvent = eventsOf(parent.session).at(-1) as { type: string; data: { reason: { kind: string } } }
      assert.equal(lastEvent.type, 'turn/end')
      assert.equal(lastEvent.data.reason.kind, 'completed')
      assert.match(messageText(parent.session.deriveMessages().at(-1)), /mock response recovered/)
      assert.ok(composition.observed.statuses.some(status => status === 'real-parent:running'))
      assert.ok(composition.observed.statuses.some(status => status === 'real-parent:idle'))
      assert.ok(composition.observed.flushes > 0)
    } finally {
      await composition.close()
    }
  })

  it('uma chave canário em DEEPSEEK_API_KEY não vaza: o mock recebe a chave falsa', async () => {
    const previous = process.env.DEEPSEEK_API_KEY
    process.env.DEEPSEEK_API_KEY = 'canary-sk-should-never-reach-the-mock-000000'
    try {
      const composition = await composeReal({ mock: { sequence: ['success'], repeatLast: true } })
      try {
        const parent = await composition.createParent('canary-parent')
        await composition.send(parent, 'olá')
        const record = composition.server.requests[0]
        assert.equal(String(record?.headers['x-api-key']), MOCK_API_KEY)
        assert.notEqual(String(record?.headers['x-api-key']), 'canary-sk-should-never-reach-the-mock-000000')
      } finally {
        await composition.close()
      }
      assert.equal(process.env.DEEPSEEK_API_KEY, 'canary-sk-should-never-reach-the-mock-000000')
    } finally {
      if (previous === undefined) delete process.env.DEEPSEEK_API_KEY
      else process.env.DEEPSEEK_API_KEY = previous
    }
  })

  it('tool_call_success + ferramenta registrada ⇒ uma execução observada', async () => {
    const composition = await composeReal({
      mock: { sequence: ['tool_call_success', 'success'], repeatLast: true, toolName: 'lookup', toolArguments: '{"key":"deploy"}' },
      model: 'deepseek-flash',
      tools: [lookupTool()],
    })
    try {
      const parent = await composition.createParent('real-tool')
      await composition.send(parent, 'use a ferramenta lookup para a chave deploy')
      assert.deepEqual(composition.observed.toolExecutions, ['lookup'])
      assert.ok(composition.server.requests.length >= 2, 'o turno com ferramenta faz mais de um pedido')
      assert.match(messageText(parent.session.deriveMessages().at(-1)), /mock response recovered/)
    } finally {
      await composition.close()
    }
  })

  it('pai semeado: seedMessages de 2 turnos + send real ⇒ prefixo semeado no corpo', async () => {
    const dsh = await loadDsh()
    const composition = await composeReal({ mock: { sequence: ['success'], repeatLast: true } })
    try {
      const parent = await composition.createParent('seeded-parent')
      const seeded: Message[] = [
        dsh.llm.createUserMessage({ content: [{ type: 'text', text: 'pergunta semeada 1' }], source: { kind: 'user' } }),
        assistantMessage(dsh, 'resposta semeada 1'),
        dsh.llm.createUserMessage({ content: [{ type: 'text', text: 'pergunta semeada 2' }], source: { kind: 'user' } }),
        assistantMessage(dsh, 'resposta semeada 2'),
      ]
      seedMessages(dsh, parent.session, seeded)
      const seededSeq = Number((parent.session as unknown as { seq: unknown }).seq)
      assert.ok(seededSeq > 0)
      await composition.send(parent, 'nova pergunta real')
      assert.equal(composition.server.requests.length, 1)
      const body: WireBody = wireBody(composition.server, 0)
      const texts = (body.messages ?? []).map(message => wireText(message as { content?: readonly unknown[] }))
      const positions = ['pergunta semeada 1', 'resposta semeada 1', 'pergunta semeada 2', 'resposta semeada 2']
        .map(text => texts.indexOf(text))
      assert.deepEqual(positions, [...positions].sort((a, b) => a - b), `prefixo semeado fora de ordem: ${JSON.stringify(texts)}`)
      assert.ok(positions.every(position => position >= 0), `prefixo semeado ausente: ${JSON.stringify(texts)}`)
      assert.ok(texts.length > 4, 'a pergunta real deveria seguir o prefixo semeado')
      const seq = Number((parent.session as unknown as { seq: unknown }).seq)
      assert.ok(seq > seededSeq, 'session.seq deveria crescer com os eventos do loop')
      const lastEvent = eventsOf(parent.session).at(-1) as { type: string; data: { reason: { kind: string } } }
      assert.equal(lastEvent.type, 'turn/end')
      assert.equal(lastEvent.data.reason.kind, 'completed')
    } finally {
      await composition.close()
    }
  })

  it('parentRouter serve o pai por script e o mock não recebe pedido', async () => {
    const composition = await composeReal({
      mock: { sequence: ['success'], repeatLast: true },
      parentRouter: [{ blocks: [{ type: 'text', text: 'resposta roteirizada' }] }],
    })
    try {
      const parent = await composition.createParent('routed-parent')
      await composition.send(parent, 'olá')
      assert.equal(composition.server.requests.length, 0, 'o pai roteirizado não deveria tocar o mock')
      assert.match(messageText(parent.session.deriveMessages().at(-1)), /resposta roteirizada/)
      const lastEvent = eventsOf(parent.session).at(-1) as { type: string }
      assert.equal(lastEvent.type, 'turn/end')
    } finally {
      await composition.close()
    }
  })

  it('close restaura DSH_HOME chave, preserva o mtime do ~/.dsh/.anonymous-user-id e remove temporários', async () => {
    const homeFile = join(homedir(), '.dsh', '.anonymous-user-id')
    const hadHomeFile = existsSync(homeFile)
    const mtimeBefore = hadHomeFile ? statSync(homeFile).mtimeMs : undefined
    const previousHome = process.env.DSH_HOME
    const previousKey = process.env.DEEPSEEK_API_KEY
    process.env.DSH_HOME = '/tmp/btw-canary-dsh-home'
    process.env.DEEPSEEK_API_KEY = 'canary-real-key-btw-test'
    try {
      const composition = await composeReal({ mock: { sequence: ['success'], repeatLast: true } })
      const temporaryHome = composition.home
      assert.notEqual(process.env.DSH_HOME, '/tmp/btw-canary-dsh-home')
      assert.equal(process.env.DEEPSEEK_API_KEY, MOCK_API_KEY)
      const parent = await composition.createParent('hygiene-parent')
      await composition.send(parent, 'olá')
      await composition.close()
      assert.equal(process.env.DSH_HOME, '/tmp/btw-canary-dsh-home')
      assert.equal(process.env.DEEPSEEK_API_KEY, 'canary-real-key-btw-test')
      assert.equal(existsSync(temporaryHome), false, 'o DSH_HOME temporário deveria ser removido')
      if (hadHomeFile) assert.equal(statSync(homeFile).mtimeMs, mtimeBefore, '~/.dsh/.anonymous-user-id não pode ser tocado')
    } finally {
      if (previousHome === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previousHome
      if (previousKey === undefined) delete process.env.DEEPSEEK_API_KEY
      else process.env.DEEPSEEK_API_KEY = previousKey
    }
  })
})

describe('composition-real: fixture real-loop-event-types', { skip }, () => {
  it('session-builder é subsequência ordenada dos tipos do loop real (sem pinar versão)', async (t) => {
    const dsh = await loadDsh()
    const update = process.env.BTW_UPDATE_FIXTURES === '1'
    if (update) {
      const scenarios = await captureRealScenarios()
      mkdirSync(dirname(FIXTURE_PATH), { recursive: true })
      writeFileSync(FIXTURE_PATH, `${JSON.stringify({
        note: 'Event-type sequences (normalizedTypes) of three REAL AgentLoop scenarios, generated by test/dsh/helpers/composition-real.test.ts with BTW_UPDATE_FIXTURES=1. The builder sequence must be an ordered subsequence; no DSH version is pinned.',
        scenarios,
      }, null, 2)}\n`, 'utf8')
    }
    if (!existsSync(FIXTURE_PATH)) {
      t.skip('fixture test/fixtures/sessions/real-loop-event-types.json ausente; rode no Mac com BTW_UPDATE_FIXTURES=1')
      return
    }
    const fixture = JSON.parse(readFileSync(FIXTURE_PATH, 'utf8')) as { scenarios: Record<string, string[]> }
    const builderSequences: Record<string, string[]> = {
      'text-simple': normalizedTypes(sessionBuilder(dsh).user('pergunta').assistantText('resposta').session),
      'single-tool': normalizedTypes(
        sessionBuilder(dsh)
          .user('pergunta')
          .assistantCalls([{ id: 'call-a', name: 'lookup', arguments: '{"key":"a"}' }])
          .toolResult('call-a', 'resultado')
          .endStep().endTurn()
          .session,
      ),
      'two-turns': normalizedTypes(idleConversation(dsh)),
    }
    for (const [name, builderTypes] of Object.entries(builderSequences)) {
      const recorded = fixture.scenarios[name]
      assert.ok(Array.isArray(recorded) && recorded.length > 0, `fixture sem o cenário "${name}" (regrave com BTW_UPDATE_FIXTURES=1)`)
      assert.ok(
        isOrderedSubsequence(builderTypes, recorded as string[]),
        `session-builder não é subsequência ordenada de "${name}":\nbuilder: ${builderTypes.join(',')}\nfixture: ${(recorded as string[]).join(',')}`,
      )
    }
  })
})
