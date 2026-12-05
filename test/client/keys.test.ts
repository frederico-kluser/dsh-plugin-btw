/**
 * Suíte dos atalhos/cópia/inserção do `/btw` — **F3-03, PASSO 5** (13 casos).
 *
 * Puro: `keys.ts` não importa DSH/React; a cópia e a inserção usam o jsdom da
 * suíte de cliente. Nenhum `sleep`: a máquina do `x` usa timers injetados e a
 * Clipboard API é substituída por spies.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { installDom } from './helpers/dom.ts'
import {
  CLEAR_CONFIRM_MS,
  copyText,
  createClearConfirm,
  insertIntoDraft,
  resolveKey,
} from '../../src/client/keys.ts'
import type {
  ClearConfirmOptions,
  InputActionsLike,
  KeyContext,
  KeyLike,
} from '../../src/client/keys.ts'

/** Tecla de teste (só o que o caso precisa; o resto fica indefinido). */
function key(name: string, overrides: Partial<KeyLike> = {}): KeyLike {
  return { key: name, ...overrides }
}

/** Contexto de teste (padrão: foco fora de campo editável, cartão ocioso com fio). */
function context(overrides: Partial<KeyContext> = {}): KeyContext {
  return {
    inEditable: false,
    streaming: false,
    canPromote: false,
    hasRows: true,
    ...overrides,
  }
}

/** Instala a Clipboard API falsa no `navigator` do jsdom. */
function installClipboard(writeText: (text: string) => Promise<void>): void {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
}

/** Remove a Clipboard API (contexto inseguro de LAN: HTTP simples). */
function removeClipboard(): void {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })
}

/** Handle dos timers manuais da máquina do `x`. */
interface ManualClearTimers {
  readonly options: ClearConfirmOptions
  advance(ms: number): void
  size(): number
}

/**
 * Timers manuais (nenhum `setTimeout` real sobrevive ao teste).
 * @returns o handle com o relógio, o `advance` e o número de timers pendentes.
 */
function manualClearTimers(): ManualClearTimers {
  let nowMs = 0
  let nextId = 0
  const pending = new Map<number, { readonly fn: () => void; readonly at: number }>()
  return {
    options: {
      now: (): number => nowMs,
      setTimeout: (fn: () => void, ms: number): unknown => {
        nextId += 1
        pending.set(nextId, { fn, at: nowMs + ms })
        return nextId
      },
      clearTimeout: (handle: unknown): void => {
        pending.delete(handle as number)
      },
    },
    advance(ms: number): void {
      nowMs += ms
      for (const [id, timer] of [...pending]) {
        if (timer.at > nowMs) continue
        pending.delete(id)
        timer.fn()
      }
    },
    size(): number {
      return pending.size
    },
  }
}

test('resolveKey maps c, x, f, Escape, [ and ] to actions', () => {
  assert.equal(resolveKey(key('c'), context()), 'copy')
  assert.equal(resolveKey(key('x'), context()), 'clear')
  assert.equal(resolveKey(key('f'), context({ canPromote: true })), 'promote')
  assert.equal(resolveKey(key('Escape'), context({ streaming: true })), 'cancel')
  assert.equal(resolveKey(key('Escape'), context()), 'hide')
  assert.equal(resolveKey(key('['), context()), 'prev')
  assert.equal(resolveKey(key(']'), context()), 'next')
  // Sem fio não há `c`/`x`/`f`.
  assert.equal(resolveKey(key('c'), context({ hasRows: false })), undefined)
  assert.equal(resolveKey(key('x'), context({ hasRows: false })), undefined)
  assert.equal(resolveKey(key('f'), context({ hasRows: false, canPromote: true })), undefined)
})

test('resolveKey ignores modified keys (except [ and ] with AltGr) and repeated c/x/f', () => {
  for (const modified of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }, { shiftKey: true }]) {
    assert.equal(resolveKey(key('c', modified), context()), undefined, `c com ${JSON.stringify(modified)}`)
    assert.equal(resolveKey(key('x', modified), context()), undefined, `x com ${JSON.stringify(modified)}`)
    assert.equal(resolveKey(key('f', modified), context({ canPromote: true })), undefined)
  }
  // AltGr (ABNT2) = Ctrl+Alt: `[`/`]` continuam valendo.
  assert.equal(resolveKey(key('[', { ctrlKey: true, altKey: true }), context()), 'prev')
  assert.equal(resolveKey(key(']', { ctrlKey: true, altKey: true }), context()), 'next')
  // Só `metaKey` invalida; Ctrl sozinho/Shift invalida.
  assert.equal(resolveKey(key('[', { metaKey: true }), context()), undefined)
  assert.equal(resolveKey(key('[', { ctrlKey: true }), context()), undefined)
  assert.equal(resolveKey(key(']', { shiftKey: true }), context()), undefined)
  // `repeat` não dispara c/x/f; Escape e navegação podem repetir.
  assert.equal(resolveKey(key('c', { repeat: true }), context()), undefined)
  assert.equal(resolveKey(key('x', { repeat: true }), context()), undefined)
  assert.equal(resolveKey(key('f', { repeat: true }), context({ canPromote: true })), undefined)
  assert.equal(resolveKey(key('Escape', { repeat: true }), context({ streaming: true })), 'cancel')
  assert.equal(resolveKey(key('[', { repeat: true }), context()), 'prev')
  // Shift+setas navegam.
  assert.equal(resolveKey(key('ArrowLeft', { shiftKey: true }), context()), 'prev')
  assert.equal(resolveKey(key('ArrowRight', { shiftKey: true }), context()), 'next')
  assert.equal(resolveKey(key('ArrowLeft'), context()), undefined)
  // defaultPrevented nunca é consumido de novo.
  assert.equal(resolveKey(key('c', { defaultPrevented: true }), context()), undefined)
})

test('resolveKey handles only Escape when the target is editable', () => {
  const editable = context({ inEditable: true })
  for (const name of ['c', 'x', 'f', '[', ']', 'ArrowLeft', 'ArrowRight']) {
    assert.equal(resolveKey(key(name), editable), undefined, `${name} com alvo editável`)
  }
  assert.equal(resolveKey(key('c'), context({ inEditable: true, canPromote: true })), undefined)
  // Escape é o único tratado no campo de follow-up.
  assert.equal(resolveKey(key('Escape'), context({ inEditable: true, streaming: true })), 'cancel')
  assert.equal(resolveKey(key('Escape'), context({ inEditable: true })), 'hide')
  // Composição IME nunca é consumida (nem Escape).
  assert.equal(resolveKey(key('Escape', { isComposing: true }), context({ streaming: true })), undefined)
  assert.equal(resolveKey(key('Escape', { keyCode: 229 }), context({ streaming: true })), undefined)
  assert.equal(resolveKey(key('Enter', { isComposing: true }), context()), undefined)
})

test('Escape resolves to cancel while streaming and hide otherwise', () => {
  for (const streaming of [true, false]) {
    assert.equal(resolveKey(key('Escape'), context({ streaming })), streaming ? 'cancel' : 'hide')
  }
  // A view ativa (`accepting|streaming`) é o que o cartão entrega em `streaming`.
  assert.equal(resolveKey(key('Escape'), context({ streaming: true })), 'cancel')
})

test('f resolves only when promotion is available', () => {
  assert.equal(resolveKey(key('f'), context({ canPromote: false })), undefined)
  assert.equal(resolveKey(key('f'), context({ canPromote: true })), 'promote')
  // `f` com o alvo editável é texto, não atalho.
  assert.equal(resolveKey(key('f'), context({ canPromote: true, inEditable: true })), undefined)
})

test('copyText uses navigator.clipboard when present', async (t) => {
  const dom = installDom()
  t.after(() => { dom.uninstall() })
  const written: string[] = []
  installClipboard(async (text: string): Promise<void> => { written.push(text) })
  assert.equal(await copyText('**markdown** bruto'), true)
  assert.deepEqual(written, ['**markdown** bruto'])
})

test('copyText falls back to execCommand without the Clipboard API (insecure LAN context)', async (t) => {
  const dom = installDom()
  t.after(() => { dom.uninstall() })
  removeClipboard()
  let seen: string | undefined
  let focusedDuringCopy = false
  const doc = dom.document as Document & { execCommand?: (command: string) => boolean }
  doc.execCommand = (command: string): boolean => {
    const area = doc.querySelector('textarea')
    seen = area?.value
    focusedDuringCopy = doc.activeElement === area
    return command === 'copy'
  }
  assert.equal(await copyText('linha do fio'), true)
  assert.equal(seen, 'linha do fio', 'o fallback copia o texto do <textarea>')
  assert.equal(focusedDuringCopy, true, 'o fallback precisa do foco/seleção no <textarea>')
  assert.equal(doc.querySelectorAll('textarea').length, 0, 'o <textarea> temporário é removido')
})

test('copyText falls back when writeText rejects', async (t) => {
  const dom = installDom()
  t.after(() => { dom.uninstall() })
  installClipboard(async (): Promise<void> => { throw new Error('NotAllowedError') })
  let calls = 0
  const doc = dom.document as Document & { execCommand?: (command: string) => boolean }
  doc.execCommand = (command: string): boolean => {
    calls += 1
    return command === 'copy'
  }
  assert.equal(await copyText('resposta'), true)
  assert.equal(calls, 1, 'a rejeição da Clipboard API cai no execCommand')
})

test('copyText returns false when both paths fail and restores focus', async (t) => {
  const dom = installDom()
  t.after(() => { dom.uninstall() })
  removeClipboard()
  const doc = dom.document as Document & { execCommand?: (command: string) => boolean }
  doc.execCommand = (): boolean => false
  const button = dom.document.createElement('button')
  button.textContent = 'foco anterior'
  dom.document.body.append(button)
  button.focus()
  assert.equal(dom.document.activeElement, button)
  assert.equal(await copyText('não copia'), false)
  assert.equal(dom.document.activeElement, button, 'o foco anterior é restaurado mesmo na falha')
  assert.equal(doc.querySelectorAll('textarea').length, 0)
})

test('clear confirm: one exchange clears at once, several need a second x within 3s, expiry and other keys disarm', () => {
  const clock = manualClearTimers()
  const confirm = createClearConfirm(clock.options)
  let notifications = 0
  const unsubscribe = confirm.subscribe(() => { notifications += 1 })
  try {
    // ≤ 1 troca: limpa na hora.
    assert.equal(confirm.press(0), 'cleared')
    assert.equal(confirm.press(1), 'cleared')
    assert.equal(confirm.isArmed(), false)
    // > 1 troca: o 1.º x arma...
    assert.equal(confirm.press(3), 'armed')
    assert.equal(confirm.isArmed(), true)
    assert.equal(clock.size(), 1, 'arma com um timer de 3 s')
    // ...o 2.º x dentro do prazo limpa.
    assert.equal(confirm.press(3), 'cleared')
    assert.equal(confirm.isArmed(), false)
    assert.equal(clock.size(), 0, 'o timer é cancelado ao limpar')
    // Expiração desarma sozinho.
    assert.equal(confirm.press(2), 'armed')
    clock.advance(CLEAR_CONFIRM_MS + 1)
    assert.equal(confirm.isArmed(), false, 'o prazo de 3 s desarma')
    // Outra tecla/ação desarma; o próximo x volta a armar (não limpa).
    assert.equal(confirm.press(4), 'armed')
    confirm.disarm()
    assert.equal(confirm.isArmed(), false)
    assert.equal(clock.size(), 0)
    assert.equal(confirm.press(4), 'armed', 'depois de desarmado o x arma de novo')
    assert.ok(notifications > 0, 'os assinantes são notificados')
  } finally {
    unsubscribe()
    confirm.disarm()
  }
})

test('insertIntoDraft inserts at the captured span without submitting', async () => {
  const span = { from: 2, to: 5 }
  const inserts: { readonly text: string; readonly span: unknown }[] = []
  let captures = 0
  let submits = 0
  const actions = {
    captureInsertion: (): unknown => {
      captures += 1
      return span
    },
    insertText: (text: string, insertedSpan: unknown): boolean => {
      inserts.push({ text, span: insertedSpan })
      return true
    },
    submit: (): Promise<void> => {
      submits += 1
      return Promise.resolve()
    },
  }
  const outcome = await insertIntoDraft('**resposta**', actions, { phase: 'plain' })
  assert.equal(outcome, 'inserted')
  assert.equal(captures, 1)
  assert.equal(inserts.length, 1, 'insertText é chamado UMA vez')
  assert.equal(inserts[0]?.text, '**resposta**')
  assert.equal(inserts[0]?.span, span, 'o span capturado é o mesmo entregue ao insertText')
  assert.equal(submits, 0, 'inserir no rascunho NUNCA envia a mensagem')
})

test('insertIntoDraft falls back to the clipboard when the input actions are missing', async (t) => {
  const dom = installDom()
  t.after(() => { dom.uninstall() })
  const written: string[] = []
  installClipboard(async (text: string): Promise<void> => { written.push(text) })
  assert.equal(await insertIntoDraft('texto da resposta', undefined, undefined), 'fallback')
  assert.deepEqual(written, ['texto da resposta'])
  // Ações presentes mas sem `captureInsertion`/`insertText` ⇒ mesmo fallback.
  const partial: InputActionsLike = {}
  assert.equal(await insertIntoDraft('outro texto', partial, { phase: 'plain' }), 'fallback')
  assert.deepEqual(written, ['texto da resposta', 'outro texto'])
})

test('insertIntoDraft reports busy when a submission locks the editor or insertText refuses', async () => {
  let touched = 0
  const actions = {
    captureInsertion: (): unknown => {
      touched += 1
      return { from: 0, to: 0 }
    },
    insertText: (): boolean => {
      touched += 1
      return true
    },
  }
  for (const phase of ['adjudicating', 'submitting', 'sending']) {
    assert.equal(await insertIntoDraft('x', actions, { phase }), 'busy', `fase ${phase}`)
  }
  assert.equal(touched, 0, 'com o editor travado o cartão NÃO toca no compositor')
  const refusing = {
    captureInsertion: (): unknown => ({ from: 0, to: 0 }),
    insertText: (): boolean => false,
  }
  assert.equal(await insertIntoDraft('x', refusing, { phase: 'plain' }), 'busy', 'insertText false = rascunho mudou')
})
