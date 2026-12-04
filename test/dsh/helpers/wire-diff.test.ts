/**
 * Self-tests of `test/helpers/wire-diff.ts` (F1-06): the pure prefix table.
 *
 * The SIX mutations the acceptance criteria demand (tools, system, message
 * order, one byte, message removed, model field) must each fail naming the
 * reason and, where applicable, the message index. Fusion (last message and the
 * "fusion before a trailing system update" case), `through-last-assistant`,
 * `extraKeysInLateral` (e.g. `dsh_session_log`), `wireBody` and
 * `compareOptionsPrefix` are pinned here too.
 */

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  assertPrefixParity, compareOptionsPrefix, comparePrefix, wireBody, type WireBody, type WireMessage,
} from '../../helpers/wire-diff.ts'

/** The parent body: two user turns and one assistant reply. */
function parentBody(): WireBody {
  return {
    model: 'deepseek-flash',
    stream: true,
    max_tokens: 256,
    system: 'you are the parent',
    thinking: { type: 'disabled' },
    temperature: 0.2,
    stop_sequences: ['STOP'],
    tools: [{ name: 'lookup', description: 'look up', input_schema: { type: 'object' } }],
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'primeira pergunta' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'primeira resposta' }] },
      { role: 'user', content: [{ type: 'text', text: 'segunda pergunta' }] },
    ],
  }
}

/** A cache-safe lateral body: parent prefix + one appended user input (fused). */
function lateralBody(parent: WireBody = parentBody()): WireBody {
  const messages = [...(parent.messages ?? [])]
  const last = messages[messages.length - 1] as { role: string; content: unknown[] }
  messages[messages.length - 1] = {
    role: last.role,
    content: [...last.content, { type: 'text', text: 'pergunta lateral' }],
  }
  return { ...parent, messages }
}

describe('wire-diff: prefixo cache-safe', () => {
  it('prefixo limpo (última mensagem fundida) é aceito', () => {
    const report = comparePrefix(parentBody(), lateralBody())
    assert.equal(report.ok, true, report.reasons.join('; '))
    assert.equal(report.fusedLast, true)
    assert.equal(report.sharedMessages, 2)
    assert.equal(report.systemEqual, true)
    assert.equal(report.toolsEqual, true)
    assert.equal(report.modelFieldsEqual, true)
    assert.deepEqual(report.reasons, ['mensagem 2 fundida (fusedLast)'])
  })

  it('última mensagem idêntica (sem input novo) conta como compartilhada', () => {
    const report = comparePrefix(parentBody(), parentBody())
    assert.equal(report.ok, true)
    assert.equal(report.fusedLast, false)
    assert.equal(report.sharedMessages, 3)
  })

  it('fusão antes de uma atualização system final é aceita', () => {
    const parent: WireBody = {
      ...parentBody(),
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'pergunta' }] },
        { role: 'assistant', content: [{ type: 'text', text: 'resposta' }] },
        { role: 'user', content: [{ type: 'text', text: 'segunda pergunta' }] },
        { role: 'system', content: [{ type: 'text', text: 'tool_addition' }] },
      ],
    }
    const lateral: WireBody = {
      ...parent,
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'pergunta' }] },
        { role: 'assistant', content: [{ type: 'text', text: 'resposta' }] },
        { role: 'user', content: [{ type: 'text', text: 'segunda pergunta' }, { type: 'text', text: 'lateral' }] },
        { role: 'system', content: [{ type: 'text', text: 'tool_addition' }] },
      ],
    }
    const report = comparePrefix(parent, lateral)
    assert.equal(report.ok, true, report.reasons.join('; '))
    assert.equal(report.fusedLast, true)
    assert.match(report.reasons.join('; '), /fundida antes do system final/)
  })

  it('through-last-assistant compara só até a última resposta do modelo', () => {
    const parent = parentBody()
    const lateral: WireBody = {
      ...parent,
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'primeira pergunta' }] },
        { role: 'assistant', content: [{ type: 'text', text: 'primeira resposta' }] },
        { role: 'user', content: [{ type: 'text', text: 'outra pergunta' }] },
      ],
    }
    const appendMode = comparePrefix(parent, lateral)
    assert.equal(appendMode.ok, false)
    const throughAssistant = comparePrefix(parent, lateral, { mode: 'through-last-assistant' })
    assert.equal(throughAssistant.ok, true, throughAssistant.reasons.join('; '))
    assert.equal(throughAssistant.sharedMessages, 2)
  })

  it('extraKeysInLateral registra o dsh_session_log', () => {
    const lateral = { ...lateralBody(), dsh_session_log: { events: [], afterSeq: 0, throughSeq: 3 } }
    const report = comparePrefix(parentBody(), lateral)
    assert.deepEqual(report.extraKeysInLateral, ['dsh_session_log'])
    assert.equal(report.ok, true)
  })
})

describe('wire-diff: as seis mutações do critério de aceite', () => {
  it('tools diferente falha nomeando "tools"', () => {
    const lateral = { ...lateralBody(), tools: [{ name: 'outra' }] }
    const report = comparePrefix(parentBody(), lateral)
    assert.equal(report.ok, false)
    assert.ok(report.reasons.some(reason => reason.includes('tools')))
  })

  it('system diferente falha nomeando "system"', () => {
    const lateral = { ...lateralBody(), system: 'outro system' }
    const report = comparePrefix(parentBody(), lateral)
    assert.equal(report.ok, false)
    assert.ok(report.reasons.some(reason => reason.includes('system')))
  })

  it('mensagem reordenada falha nomeando o índice', () => {
    const parent = parentBody()
    const messages = [...(parent.messages ?? [])]
    const swapped: WireMessage[] = [messages[1] as WireMessage, messages[0] as WireMessage, messages[2] as WireMessage]
    const lateral = { ...lateralBody(), messages: swapped }
    const report = comparePrefix(parent, lateral)
    assert.equal(report.ok, false)
    assert.ok(report.reasons.some(reason => /mensagem 0 do prefixo diferente/.test(reason)), report.reasons.join('; '))
  })

  it('1 byte alterado falha nomeando o índice', () => {
    const parent = parentBody()
    const lateral = lateralBody()
    const messages = [...(lateral.messages ?? [])]
    messages[1] = { role: 'assistant', content: [{ type: 'text', text: 'primeira respostA' }] }
    const report = comparePrefix(parent, { ...lateral, messages })
    assert.equal(report.ok, false)
    assert.ok(report.reasons.some(reason => /mensagem 1 do prefixo diferente/.test(reason)), report.reasons.join('; '))
  })

  it('mensagem removida falha nomeando a contagem', () => {
    const parent = parentBody()
    const lateral = lateralBody()
    const messages = [...(lateral.messages ?? [])]
    messages.splice(1, 1)
    const report = comparePrefix(parent, { ...lateral, messages })
    assert.equal(report.ok, false)
    assert.ok(report.reasons.some(reason => /lateral tem 2 mensagens, pai tem 3/.test(reason)), report.reasons.join('; '))
  })

  it('campo model diferente falha nomeando o campo', () => {
    const lateral = { ...lateralBody(), model: 'outro-modelo' }
    const report = comparePrefix(parentBody(), lateral)
    assert.equal(report.ok, false)
    assert.ok(report.reasons.some(reason => /campos do modelo diferentes.*model/.test(reason)), report.reasons.join('; '))
  })
})

describe('wire-diff: utilitários', () => {
  it('assertPrefixParity não lança num prefixo válido e lança nomeando os motivos', () => {
    assert.equal(assertPrefixParity(parentBody(), lateralBody()).ok, true)
    assert.throws(
      () => assertPrefixParity(parentBody(), { ...lateralBody(), system: 'x' }),
      /prefixo não é cache-safe.*system diferente/,
    )
  })

  it('wireBody devolve o corpo capturado e falha fora do índice', () => {
    const server = { requests: [{ body: parentBody() }, { body: { messages: [] } }] }
    assert.deepEqual(wireBody(server, 0), parentBody())
    assert.throws(() => wireBody(server, 2), /no captured request at index 2/)
    assert.throws(() => wireBody({ requests: [{ body: 'não é objeto' }] }, 0), /not a JSON object/)
  })

  it('compareOptionsPrefix compara tools/toolHistory/system/mensagens', () => {
    const parent = {
      provider: 'p',
      model: 'm',
      messages: [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'a' }] }],
      tools: [{ name: 'lookup', description: 'x', parameters: {} }],
      toolHistory: { tools: [], updates: [] },
    }
    const lateral = {
      ...parent,
      messages: [...parent.messages, { role: 'user' as const, content: [{ type: 'text' as const, text: 'b' }] }],
    }
    const report = compareOptionsPrefix(parent, lateral)
    assert.equal(report.toolsEqual, true)
    assert.equal(report.toolHistoryEqual, true)
    assert.equal(report.systemAbsent, true)
    assert.equal(report.sharedMessages, 1)
    assert.equal(report.parentMessages, 1)
  })
})
