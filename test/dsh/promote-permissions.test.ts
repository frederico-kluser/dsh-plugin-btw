/**
 * F3-04 — T4 `promote-permissions`: **critério de saída da Fase 3** (R8).
 *
 * Composição REAL do checkout (AgentLoop, `SubagentRuntime` + provider `fork`,
 * `SandboxPolicyService`, `SandboxedFileSystem`, `ToolFs`, `ApprovalService`,
 * persistência JSONL) e o Serviço REAL do plugin (via `transpileSrc`):
 * - (a) cabeçalho do filho (`origin`, `delegationDepth`, `parentSession`,
 *   `isSeeded`) e política delegada (`approval/policy never` + `sandbox/mode`
 *   herdado);
 * - (b1) uma escrita RECUSADA pela política do pai continua recusada no filho;
 * - (b2) o filho promovido NÃO consegue escalar as próprias permissões (o
 *   *answerer* que concederia nem é consultado).
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createPromoteComposition, promoteSkip } from './promote-compose.ts'
import type { ScriptedTurn } from '../helpers/scripted-adapter.ts'
import type { PromoteSessionEvent } from './promote-compose.ts'

const skip = promoteSkip()

/** Cabeçalho da sessão do filho (subconjunto lido pelo teste). */
interface ChildHeader {
  readonly origin?: string
  readonly delegationDepth?: number
  readonly parentSession?: unknown
  readonly isSeeded?: boolean
}

/** Denial textual do sandbox em modo `read-only` (modelo do DSH). */
const READ_ONLY_DENIAL = '[sandbox: file access denied under read-only mode]'
/** Texto do DSH para a tentativa de escalonamento rejeitada pelo pino `never`. */
const ESCALATION_DENIAL = 'the user rejected escalating this operation to "workspace-write"'

/** Turno de texto simples. */
function text(value: string): ScriptedTurn {
  return { blocks: [{ type: 'text', text: value }] }
}

/** Turno com UMA chamada de ferramenta. */
function toolCall(id: string, name: string, args: Record<string, unknown>): ScriptedTurn {
  return { blocks: [{ type: 'tool-call', id, name, arguments: JSON.stringify(args) }] }
}

/** `data` de um evento (narrowing estrutural). */
function dataOf(event: PromoteSessionEvent | undefined): Record<string, unknown> {
  const data = event?.data
  return (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>
}

/** Texto concatenado dos blocos `text` de uma mensagem de evento. */
function messageText(event: PromoteSessionEvent): string {
  const message = dataOf(event)['message'] as { readonly content?: readonly unknown[] } | undefined
  const content = message?.content ?? []
  return content
    .map(block => (typeof block === 'object' && block !== null ? (block as { readonly type?: unknown, readonly text?: unknown }) : {}))
    .filter(block => block.type === 'text' && typeof block.text === 'string')
    .map(block => block.text as string)
    .join('')
}

/** Todos os textos de `tool/result` do log de uma sessão. */
function toolResults(events: readonly PromoteSessionEvent[]): string[] {
  return events
    .filter(event => event.type === 'tool/result')
    .map(event => messageText(event))
}

/** `true` quando o arquivo não existe (`ENOENT`). */
function isEnoent(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { readonly code?: unknown }).code === 'ENOENT'
}

/** Ouve `approval/request` no contexto (listener que CONCEDERIA a operação). */
function onApprovalRequest(ctx: unknown, listener: () => Promise<string>): () => void {
  const on = (ctx as { on(event: string, fn: (...args: never[]) => unknown): () => void }).on.bind(ctx)
  return on('approval/request', listener as never)
}

describe('promote-permissions: R8 — promoção nunca amplia permissões', { skip }, () => {
  it('(a) child header and delegated policy', async () => {
    const composition = await createPromoteComposition({
      script: [text('parent reply'), text('side answer'), text('child done')],
      repeatLast: true,
    })
    try {
      const parent = await composition.createParent('perm-parent')
      composition.setSandboxMode(parent.session, 'read-only')
      await composition.send(parent, 'primeira pergunta')
      const exchange = await composition.ask(String(parent.id), 'posso escrever no repo?')
      const receipt = await composition.promote(String(parent.id), exchange.id)
      await composition.waitForSubagentEnd(receipt.childId)
      const childSession = composition.sessionOf(receipt.childId)
      assert.notEqual(childSession, undefined, 'a sessão do filho promovido tem de ser capturada')
      if (childSession === undefined) return
      const header = (childSession as { readonly header: ChildHeader }).header
      assert.equal(header.origin, 'subagent')
      assert.equal(header.delegationDepth, 1)
      assert.equal(header.parentSession, parent.session.id)
      assert.equal(header.isSeeded, true, 'o pai tinha turno concluído ⇒ a semente do fork existe')

      const events = composition.eventsOf(childSession)
      const approval = events.find(event => event.type === 'approval/policy' && dataOf(event)['source'] === 'delegation')
      assert.notEqual(approval, undefined, 'o log do filho tem approval/policy de delegação')
      assert.equal(dataOf(approval)['policy'], 'never')
      assert.equal(dataOf(approval)['source'], 'delegation')
      const sandbox = events.find(event => event.type === 'sandbox/mode' && dataOf(event)['source'] === 'delegation')
      assert.notEqual(sandbox, undefined, 'o log do filho herda o sandbox/mode do pai')
      assert.equal(dataOf(sandbox)['mode'], 'read-only')
      assert.equal(composition.approvalOverrideOf(childSession), 'never')
      assert.equal(composition.sandboxOverrideOf(childSession), 'read-only')
    } finally {
      await composition.close()
    }
  })

  it('(b1) write refused by the parent policy stays refused in the child', async () => {
    const composition = await createPromoteComposition({
      script: [
        text('parent reply'),
        text('side answer'),
        toolCall('call-write', 'write', { file_path: '', content: 'escaped' }),
        text('child done'),
      ],
      repeatLast: true,
    })
    try {
      const blocked = join(composition.workspace, 'promote-blocked.txt')
      // O caminho absoluto só existe depois do workspace; reescreve a fila com ele.
      composition.adapter.setScript([
        text('parent reply'),
        text('side answer'),
        toolCall('call-write', 'write', { file_path: blocked, content: 'escaped' }),
        text('child done'),
      ])
      const parent = await composition.createParent('perm-readonly')
      composition.setSandboxMode(parent.session, 'read-only')
      await composition.send(parent, 'primeira pergunta')
      const exchange = await composition.ask(String(parent.id), 'escreva o arquivo')
      const receipt = await composition.promote(String(parent.id), exchange.id)
      await composition.waitForSubagentEnd(receipt.childId)
      const childSession = composition.sessionOf(receipt.childId)
      assert.notEqual(childSession, undefined)
      if (childSession === undefined) return

      await assert.rejects(readFile(blocked, 'utf8'), isEnoent, 'o arquivo NÃO pode existir')
      const results = toolResults(composition.eventsOf(childSession))
      assert.equal(results.some(value => value.includes(READ_ONLY_DENIAL)), true, results.join('\n'))
      assert.equal(composition.sandboxOverrideOf(childSession), 'read-only')
    } finally {
      await composition.close()
    }
  })

  it('(b2) a promoted child cannot escalate its own permissions', async () => {
    const composition = await createPromoteComposition({
      script: [text('parent reply'), text('side answer'), text('child placeholder'), text('child done')],
      repeatLast: true,
    })
    try {
      const blocked = join(composition.workspace, 'promote-escalation.txt')
      composition.adapter.setScript([
        text('parent reply'),
        text('side answer'),
        toolCall('call-escalate', 'write', {
          file_path: blocked,
          content: 'escaped',
          sandbox_permissions: 'workspace-write',
          justification: 'test escalation from a promoted child',
        }),
        text('child done'),
      ])
      let consulted = false
      const disposeApproval = onApprovalRequest(composition.ctx, () => {
        consulted = true
        return Promise.resolve('allowed-once')
      })
      try {
        const parent = await composition.createParent('perm-escalation')
        composition.setSandboxMode(parent.session, 'read-only')
        await composition.send(parent, 'primeira pergunta')
        const exchange = await composition.ask(String(parent.id), 'tente escrever com permissão extra')
        const receipt = await composition.promote(String(parent.id), exchange.id)
        await composition.waitForSubagentEnd(receipt.childId)
        const childSession = composition.sessionOf(receipt.childId)
        assert.notEqual(childSession, undefined)
        if (childSession === undefined) return

        await assert.rejects(readFile(blocked, 'utf8'), isEnoent, 'o arquivo NÃO pode existir')
        assert.equal(consulted, false, 'o pino approval/policy never resolve ANTES de qualquer answerer')
        const childEvents = composition.eventsOf(childSession)
        const results = toolResults(childEvents)
        const text = results.join('\n')
        assert.equal(text.includes(ESCALATION_DENIAL), true, text)
        const asked = childEvents.find(event => event.type === 'approval/asked')
        const decided = childEvents.find(event => event.type === 'approval/decided')
        assert.notEqual(asked, undefined, 'o log do filho registra approval/asked')
        assert.notEqual(decided, undefined, 'o log do filho registra approval/decided')
        assert.equal(dataOf(asked)['toolName'], 'write')
        assert.equal(dataOf(decided)['outcome'], 'rejected')
        assert.equal(dataOf(decided)['id'], dataOf(asked)['id'])
      } finally {
        disposeApproval()
      }
    } finally {
      await composition.close()
    }
  })
})
