/**
 * Camada E do desempenho (ROADMAP F5-05, PASSO 5) — instrumentação específica
 * da medição de transporte.
 *
 * O driver de página NÃO é reimplementado aqui: o `scripts/e2e/lib/btw-page.mjs`
 * da F2-08 (já mesclado no `main`) fornece `openApp`, `typeDraft`, `sendBtw`,
 * `waitBtwState`, `parentIdle` e `sessionIdOf`, e o `btw-mock.mjs` lê o log do
 * provider falso. Este módulo mantém só o que é exclusivo da F5-05:
 *
 * - {@link installInstrumentation}: o relógio de `performance.now()` da página
 *   (t0 no keydown Enter, `tCleared` por MutationObserver = ACK do cliente,
 *   `tStreaming`/`tDone` em `data-btw-state`, `tFirstText` na resposta);
 * - {@link waitSampleDone}/{@link readSample}: barreira da amostra;
 * - {@link clearBtw}: limpa o fio com o atalho `x` (F3-03) e espera o cartão
 *   desmontar/voltar a idle;
 * - {@link sendParentPaste}: mensagem do pai com `insertText` (os ~6 KB de cada
 *   prompt do histórico mid em UMA colagem; o `sendParent` da F2-08 digita
 *   caractere a caractere e levaria minutos com 30 × 6 KB);
 * - {@link readRssKib}: RSS do processo do DSH.
 *
 * Nenhuma aleatoriedade global e nenhuma espera fixa: toda espera é por CONDIÇÃO.
 *
 * @module browser
 */

import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { parentIdle, typeDraft } from '../../../scripts/e2e/lib/btw-page.mjs'
import { parentRequests, readMockLog } from '../../../scripts/e2e/lib/btw-mock.mjs'

/** `token=<valor>` → `token=REDACTED` (relatórios/saída sem segredo). */
export function sanitize(value) {
  return String(value ?? '').replace(/(token=)[^\s&"']+/gu, '$1REDACTED')
}

/**
 * Instala o instrumento de medição ANTES do primeiro `goto`.
 *
 * `window.__btwPerf.samples[]` recebe uma amostra por Enter no compositor:
 * `t0` (keydown Enter em capture), `tCleared` (rascunho vazio e editável = ACK,
 * observado por MutationObserver), `tStreaming`/`tDone` (`data-btw-state`) e
 * `tFirstText` (1.º texto não vazio da resposta). Tudo em `performance.now()`
 * da página.
 * @param {import('playwright-core').Page} page - página ainda em `about:blank`.
 */
export async function installInstrumentation(page) {
  await page.addInitScript(() => {
    const perf = { seq: 0, current: null, samples: [] }
    Object.defineProperty(window, '__btwPerf', { configurable: true, get: () => perf })
    const now = () => performance.now()
    const card = () => document.querySelector('[data-btw-card]')
    const composer = () => document.querySelector('[data-composer-input]')
    const draftCleared = () => {
      const input = composer()
      if (input === null || input.getAttribute('contenteditable') !== 'true') return false
      if (document.querySelector('[data-composer-command]') !== null) return false
      return (input.innerText ?? '').trim() === ''
    }
    const answerText = () => {
      const root = card()
      const answer = root === null ? null : root.querySelector('.dsh-btw-answer')
      return answer === null ? '' : (answer.textContent ?? '').trim()
    }
    const record = () => {
      const sample = perf.current
      // Continua observando depois do `done`: o texto da resposta pode ser
      // renderizado num frame posterior ao `data-btw-state="done"` (achado da
      // rodada oficial de 2026-12-05 no cliente com o F4-03 mesclado).
      if (sample === null) return
      if (sample.tDone !== null && sample.tCleared !== null && sample.tFirstText !== null) return
      const root = card()
      const state = root === null ? null : root.getAttribute('data-btw-state')
      if (state !== null && sample.states[sample.states.length - 1] !== state) {
        sample.states.push(state)
        const at = now()
        if (sample.tStreaming === null && state === 'streaming') sample.tStreaming = at
        if (sample.tDone === null && (state === 'done' || state === 'error' || state === 'degraded')) sample.tDone = at
      }
      if (sample.tCleared === null && draftCleared()) sample.tCleared = now()
      if (sample.tFirstText === null && answerText() !== '') sample.tFirstText = now()
    }
    const observer = new MutationObserver(record)
    observer.observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['data-btw-state', 'contenteditable'],
    })
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.defaultPrevented === true) return
      const target = event.target
      if (!(target instanceof Element) || target.closest('[data-composer-input]') === null) return
      perf.seq += 1
      perf.current = {
        n: perf.seq,
        t0: now(),
        tCleared: null,
        tStreaming: null,
        tFirstText: null,
        tDone: null,
        states: [],
      }
      perf.samples.push(perf.current)
      // Uma limpeza síncrona do rascunho pode acontecer antes do próximo MO.
      queueMicrotask(record)
    }, true)
  })
}

/**
 * Espera a amostra corrente fechar (`tDone` e `tCleared` preenchidos), sem
 * `sleep` fixo: a espera é por `requestAnimationFrame` no contexto da página.
 * @param {import('playwright-core').Page} page - página do teste.
 * @param {number} timeout - teto em ms.
 */
export async function waitSampleDone(page, timeout = 30_000) {
  await page.waitForFunction(() => {
    const sample = window.__btwPerf?.current
    return sample !== null && sample !== undefined
      && sample.tDone !== null && sample.tCleared !== null && sample.tFirstText !== null
  }, undefined, { timeout, polling: 'raf' })
}

/**
 * Lê a amostra corrente instrumentada.
 * @param {import('playwright-core').Page} page - página do teste.
 * @returns {Promise<object | null>} a amostra, ou `null` se não houver.
 */
export async function readSample(page) {
  return page.evaluate(() => window.__btwPerf?.current ?? null)
}

/**
 * Limpa o fio lateral com o atalho `x` (F3-03) e espera o cartão desmontar/ficar
 * `idle` sem resposta. Um 2.º `x` confirma quando o fio tem mais de uma troca.
 * @param {import('playwright-core').Page} page - página do teste.
 */
export async function clearBtw(page) {
  const card = page.locator('[data-btw-card]').first()
  if ((await card.count()) === 0) {
    // Já limpo (o cartão desmontou depois do `done`): nada a fazer.
    return
  }
  await card.focus()
  await page.keyboard.press('x')
  try {
    await waitCleared(page, 3_000)
  } catch {
    await page.keyboard.press('x')
    try {
      await waitCleared(page, 10_000)
    } catch {
      const shape = await page.evaluate(() => {
        const root = document.querySelector('[data-btw-card]')
        return {
          card: root !== null,
          state: root === null ? null : root.getAttribute('data-btw-state'),
          counter: root?.querySelector('[data-testid="btw-counter"]')?.textContent ?? null,
          answer: (root?.querySelector('.dsh-btw-answer')?.textContent ?? '').slice(0, 120),
          dialogs: document.querySelectorAll('[role="dialog"]').length,
        }
      })
      throw new Error(`Erro: o cartão não voltou a idle depois do clear (${JSON.stringify(shape)}) — Solução: veja o estado do cartão; o \`clear\` da store deveria desmontar o cartão ou voltar a idle`)
    }
  }
}

/** Espera o fio limpar (cartão ausente ou `idle` + resposta vazia). */
async function waitCleared(page, timeout) {
  await page.waitForFunction(() => {
    const card = document.querySelector('[data-btw-card]')
    if (card === null) return true
    const state = card.getAttribute('data-btw-state')
    const answer = card.querySelector('.dsh-btw-answer')?.textContent ?? ''
    return state === 'idle' && answer.trim() === ''
  }, undefined, { timeout, polling: 'raf' })
}

/**
 * Envia UMA mensagem ao agente-pai COM COLAGEM (`insertText`), para os ~6 KB de
 * cada prompt do histórico mid entrarem de uma vez (o `sendParent` da F2-08
 * digita caractere a caractere). Espera o pedido novo no log do mock — a mesma
 * prova de entrega do driver da F2-08.
 * @param {import('playwright-core').Page} page - página do teste.
 * @param {string} text - mensagem do pai.
 * @returns {Promise<number>} nº de pedidos do pai no log do mock depois da entrega.
 */
export async function sendParentPaste(page, text) {
  const deadline = Date.now() + 20_000
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await parentIdle(page, 60_000)
    const before = parentRequests(readMockLog()).length
    await typeDraft(page, text, { paste: true })
    await page.keyboard.press('Enter')
    for (;;) {
      const count = parentRequests(readMockLog()).length
      if (count > before) return count
      if (Date.now() > deadline) break
      await new Promise((resolve) => { setImmediate(resolve) })
    }
  }
  throw new Error(`Erro: prompt do pai não chegou ao mock em 20 s — Solução: veja o log do servidor (sem token) e o provider e2e-mock do home isolado`)
}

/**
 * RSS do processo do servidor em KiB (`/proc/<pid>/status`; `ps` como fallback).
 * @param {number} pid - pid do servidor DSH.
 * @returns {number} RSS em KiB.
 */
export function readRssKib(pid) {
  try {
    const status = readFileSync(`/proc/${pid}/status`, 'utf8')
    const match = /^VmRSS:\s+(\d+)\s+kB$/mu.exec(status)
    if (match !== null) return Number(match[1])
  } catch {
    /* macOS/sem procfs: cai no ps abaixo */
  }
  const out = execFileSync('ps', ['-o', 'rss=', '-p', String(pid)], { encoding: 'utf8' }).trim()
  const value = Number(out)
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`Erro: não foi possível ler o RSS do pid ${pid} — Solução: confira E2E_SERVER_PID e as permissões de /proc ou ps`)
  }
  return value
}
