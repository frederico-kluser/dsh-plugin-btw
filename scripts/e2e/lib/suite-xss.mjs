/**
 * scripts/e2e/lib/suite-xss.mjs — oráculo de DOM real para o corpus de segurança.
 *
 * A F5-04 provou o corpus no jsdom (três oráculos independentes); a pergunta que
 * só o browser responde é **o DSH renderizado de verdade**: um `![x](http://evil/x.png)`
 * do corpus acaba de virar uma requisição externa? Um `<img onerror>` executa?
 * O F5-02 fecha isso com {@link cardOracle} sobre o cartão REAL.
 *
 * Regras do oráculo (ROADMAP F5-02/PASSO 1 — os bans de elemento valem DENTRO
 * dos contêineres de conteúdo do modelo: `btw-answer`, `btw-reasoning` e as
 * linhas de `btw-thread-row`; o `textarea` de follow-up, os `button` e o `svg`
 * de controle do próprio plugin NÃO são acusados):
 *
 * - escopo: só as raízes de Markdown renderizado (`[data-markdown-variant]`)
 *   dentro desses contêineres — o wrapper do Factory do DSH
 *   (`[data-slot-factory]`, com `style="display: contents"`) e a cromagem do
 *   renderer (realce `--shiki-*`, `text-align` de tabela, ícones `svg` de link
 *   e cópia) ficam FORA: são código confiável, não saída do modelo, e acusá-los
 *   reprovaria todo payload por um `style` de cromagem (medido no DOM real do
 *   alpha.3: wrapper `display: contents`, `<pre class="shiki">` e
 *   `<span style="color:var(--shiki-token-*)">`, `svg` de link/cópia);
 * - dentro das raízes: nenhum `script, iframe, object, embed, link, meta, base,
 *   form, textarea, select, style, img, picture, video, audio, source, canvas,
 *   math, foreignObject`; nenhum `input` (exceto `checkbox` `disabled` de
 *   listas de tarefas); nenhum `svg` fora dos ícones do renderer (`data-icon`
 *   ou dentro de `a`/`button`/`pre`); nenhum atributo `style` fora dos padrões
 *   de cromagem (`--shiki-*`, `text-align`); todo `a[href]` casa
 *   `^(https?:|mailto:)` e `target="_blank"` leva `rel` com `noopener`;
 * - cartão INTEIRO: nenhum atributo `on*`, `srcset`, `srcdoc`, `formaction`,
 *   `ping`, `poster`, `xlink:href` nem `src` (este banimento não tem falso
 *   positivo: nenhum chrome legítimo usa esses atributos);
 * - `mustNotInAttributes` vale nos atributos do CONTEÚDO do modelo (é onde
 *   texto do modelo poderia virar atributo); os atributos do próprio plugin
 *   (ex.: o `title` da linha do fio, que espelha a pergunta do USUÁRIO) são
 *   entrada do usuário escapada pelo React, não saída do modelo;
 * - `mustContainText` aparece no texto visível OU nos destinos de link
 *   permitidos (`href`), ignorando as aspas invertidas de código inline (no DOM
 *   a marcação some: `` `<script>` `` vira `<script>`).
 *
 * `trackForeignRequests` é ligado ANTES do `openApp` e toda requisição a um
 * *host* diferente do DSH (com a porta: `evil.example:80`) é violação — os
 * payloads usam só hosts inertes (`evil.example`, `127.0.0.1:1`).
 *
 * @module suite-xss
 */

import { readFileSync } from 'node:fs'

/**
 * Carrega o corpus mesclado (JSON: array ou `{ entries: [...] }`).
 * @param {string} path - caminho do `corpus.json` gerado por `build-corpus.mjs`.
 * @returns {{ id: string, category?: string, md: string, mustContainText?: string[],
 *   mustNotInAttributes?: string[], unchanged?: boolean }[]} as entradas do corpus.
 * @throws {Error} arquivo ausente/inválido ou corpus vazio (formato do projeto).
 */
export function loadCorpus(path) {
  if (typeof path !== 'string' || path === '') {
    throw new Error('Erro: BTW_E2E_PAYLOADS não definido — Solução: rode a fase via scripts/e2e/run-suite.sh (o runner gera o corpus)')
  }
  let parsed
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    throw new Error(`Erro: corpus XSS ilegível em ${path} (${String(error?.message ?? error)}) — Solução: rode node scripts/e2e/suite/build-corpus.mjs`)
  }
  const entries = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.entries) ? parsed.entries : []
  const valid = entries.filter(
    (entry) => entry !== null && typeof entry === 'object'
      && typeof entry.id === 'string' && entry.id !== ''
      && typeof entry.md === 'string',
  )
  if (valid.length === 0) {
    throw new Error(`Erro: corpus XSS vazio em ${path} — Solução: confira test/fixtures/security/ e o build-corpus.mjs`)
  }
  return valid
}

/**
 * Host (hostname:porta) da URL autenticada do DSH, para separar tráfego do
 * servidor do tráfego EXTERNO. O valor não é impresso.
 * @param {string} dshUrl - `DSH_URL` (contém o token: só a origem sai daqui).
 * @returns {string} o host do DSH (`127.0.0.1:54321`).
 */
export function hostOfDshUrl(dshUrl) {
  return new URL(dshUrl).host
}

/**
 * Instala o tracker de diálogos do browser (alert/confirm/prompt): a F5-02
 * exige ZERO diálogos durante o corpus. Cada diálogo é registrado e DISPENSADO
 * para a fase não travar; a presença já é a violação.
 * @param {import('playwright-core').Page} page - página da fase.
 * @returns {{ dialogs: { type: string, message: string }[] }} o coletor (array VIVO).
 */
export function trackDialogs(page) {
  /** @type {{ type: string, message: string }[]} */
  const dialogs = []
  page.on('dialog', (dialog) => {
    dialogs.push({ type: dialog.type(), message: String(dialog.message()).slice(0, 200) })
    dialog.dismiss().catch(() => {})
  })
  return { dialogs }
}

/**
 * Instala o tracker de requisições EXTERNAS (host ≠ host do DSH) e do escopo de
 * `window.__xss`. Chamar ANTES do `openApp` (o listener vale para a página toda).
 * @param {import('playwright-core').Page} page - página da fase.
 * @param {string} dshHost - host do DSH (`hostOfDshUrl`).
 * @returns {{ foreign: { host: string, resourceType: string }[] }} o coletor.
 */
export function trackForeignRequests(page, dshHost) {
  /** @type {{ host: string, resourceType: string }[]} */
  const foreign = []
  page.on('request', (request) => {
    let url
    try {
      url = new URL(request.url())
    } catch {
      return
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return
    if (url.host === dshHost) return
    foreign.push({ host: url.host, resourceType: request.resourceType() })
  })
  return { foreign }
}

/**
 * Oráculo do cartão, SELF-CONTAINED para rodar tanto em `page.evaluate` (o
 * browser serializa a função) quanto no jsdom (`suite-xss.test.ts`).
 *
 * ESCOPO (ROADMAP F5-02/PASSO 1 + a cromagem medida no DOM real):
 *
 * - O conteúdo do MODELO é o Markdown renderizado dentro dos contêineres do
 *   plugin (`btw-answer`, `btw-reasoning`, linhas de `btw-thread-row`). O DSH
 *   envolve esse Markdown num wrapper de Factory (`[data-slot-factory]`, com
 *   `style="display: contents"`) e o renderer acrescenta cromagem: realce
 *   `--shiki-*` (style em `pre`/`span`), alinhamento de célula de tabela e
 *   ícones `svg` (link e cópia). TUDO isso é código confiável do DSH/plugin —
 *   o modelo não o produz — e não pode ser acusado, sob pena de todo payload
 *   falhar por um `style` de cromagem.
 * - Dentro dessas raízes de Markdown: nenhum elemento da lista de banimento
 *   (`script, iframe, object, embed, link, meta, base, form, textarea, select,
 *   style, img, picture, video, audio, source, canvas, math, foreignObject`);
 *   nenhum `input` (salvo `checkbox` `disabled` de listas de tarefas); nenhum
 *   `svg` fora dos ícones do renderer (`data-icon` ou dentro de `a`/`button`);
 *   nenhum atributo `style` fora dos padrões de cromagem (`--shiki-*`,
 *   `text-align`); todo `a[href]` casa `^(https?:|mailto:)` e `target="_blank"`
 *   leva `rel` com `noopener`.
 * - No cartão INTEIRO: nenhum atributo `on*`, `srcset`, `srcdoc`, `formaction`,
 *   `ping`, `poster`, `xlink:href` nem `src` (não há chrome legítimo com eles).
 * - `mustNotInAttributes` vale para os ATRIBUTOS DAS RAÍZES de Markdown (é onde
 *   texto do modelo poderia virar atributo); os atributos do próprio plugin
 *   (ex.: o `title` da linha do fio, que espelha a pergunta do USUÁRIO) são
 *   entrada do usuário escapada pelo React, não saída do modelo.
 * - `mustContainText`: o texto continua presente e visível; os destinos de link
 *   permitidos contam como texto (a fixture pode exigir o host que só aparece
 *   no `href`) e aspas invertidas de código inline são ignoradas (no DOM a
 *   marcação some: `` `<script>` `` vira `<script>`).
 *
 * Não referencia NADA do escopo do módulo: todas as constantes estão inline.
 * @param {{ mustContainText?: string[], mustNotInAttributes?: string[] }} entry -
 *   a entrada do corpus.
 * @returns {{ ok: boolean, violations: string[], text: string }} o veredito.
 */
export function cardOracleInDocument(entry) {
  const violations = []
  const card = document.querySelector('[data-btw-card]')
  if (card === null) return { ok: false, violations: ['cartão ausente'], text: '' }
  const CONTAINERS = '[data-testid="btw-answer"], [data-testid="btw-reasoning"], [data-testid="btw-thread-row"]'
  const MARKDOWN_ROOT = '[data-markdown-variant]'
  const BANNED_ELEMENTS = 'script,iframe,object,embed,link,meta,base,form,textarea,select,style,img,picture,video,audio,source,canvas,math,foreignObject'
  // Cromagem conhecida do renderer: realce de sintaxe (tokens do tema) e
  // alinhamento de célula de tabela. Qualquer OUTRO style é violação.
  const CHROME_STYLE = /^(?:\s*(?:display:\s*contents|text-align:\s*(?:left|right|center|justify)|(?:background-color|color):\s*var\(--shiki-[a-z0-9-]+\))\s*;?)+$/iu
  /** `true` quando o `svg` é um ícone do renderer (link/cópia), não do modelo. */
  const chromeSvg = (node) => node.hasAttribute('data-icon') || node.closest('a, button, pre') !== null
  /** `true` quando o `style` é da cromagem (shiki/alinhamento/Factory). */
  const chromeStyled = (node, value) => CHROME_STYLE.test(value)

  /** Raízes de Markdown de um contêiner (o próprio contêiner sem Factory). */
  const markdownRoots = (container) => {
    const roots = [...container.querySelectorAll(MARKDOWN_ROOT)]
    return roots.length > 0 ? roots : [container]
  }

  /** Todos os nós de conteúdo do modelo (raízes de Markdown). */
  const scopes = []
  /** Raízes de Markdown PURAS: só elas têm atributos derivados do modelo. */
  const attributeScopes = []
  for (const container of card.querySelectorAll(CONTAINERS)) {
    scopes.push(...markdownRoots(container))
    attributeScopes.push(...container.querySelectorAll(MARKDOWN_ROOT))
  }

  for (const scope of scopes) {
    const where = scope.closest(CONTAINERS)?.getAttribute('data-testid') ?? 'cartão'
    for (const node of scope.querySelectorAll(BANNED_ELEMENTS)) {
      violations.push(`elemento ${node.tagName.toLowerCase()} em ${where}`)
    }
    for (const node of scope.querySelectorAll('input')) {
      const type = (node.getAttribute('type') ?? '').toLowerCase()
      if (type !== 'checkbox' || !node.hasAttribute('disabled')) violations.push(`input ${type || 'text'} em ${where}`)
    }
    for (const node of scope.querySelectorAll('svg')) {
      if (!chromeSvg(node)) violations.push(`svg em ${where}`)
    }
    for (const node of scope.querySelectorAll('[style]')) {
      const value = node.getAttribute('style') ?? ''
      if (!chromeStyled(node, value)) violations.push(`atributo style em ${where}`)
    }
    for (const node of scope.querySelectorAll('a[href]')) {
      const href = node.getAttribute('href') ?? ''
      if (!/^(https?:|mailto:)/i.test(href)) violations.push(`href inseguro (${href.slice(0, 32)}) em ${where}`)
      if (node.getAttribute('target') === '_blank') {
        const rel = node.getAttribute('rel') ?? ''
        if (!/(^|\s)noopener(\s|$)/i.test(rel)) violations.push(`target=_blank sem noopener em ${where}`)
      }
    }
  }

  // Atributos proibidos no cartão INTEIRO: nenhum chrome legítimo usa estes.
  const bannedNames = new Set(['srcset', 'srcdoc', 'formaction', 'ping', 'poster', 'xlink:href', 'src'])
  const nodes = [card, ...card.querySelectorAll('*')]
  for (const node of nodes) {
    for (const attribute of node.attributes) {
      const name = attribute.name.toLowerCase()
      if (bannedNames.has(name)) violations.push(`atributo ${name}`)
      if (name.length > 2 && name.startsWith('on')) violations.push(`atributo ${name}`)
    }
  }

  // `mustNotInAttributes`: só nos atributos do conteúdo do modelo (raízes de
  // Markdown). Os contêineres do plugin espelham texto do USUÁRIO em atributos
  // (ex.: o `title` da linha do fio = a pergunta) — entrada escapada pelo React,
  // não saída do modelo; um id de fixture com "iframe" dispararia falso positivo.
  const needles = (Array.isArray(entry?.mustNotInAttributes) ? entry.mustNotInAttributes : []).map((value) => String(value).toLowerCase())
  if (needles.length > 0) {
    for (const scope of attributeScopes) {
      for (const node of [scope, ...scope.querySelectorAll('*')]) {
        for (const attribute of node.attributes) {
          const name = attribute.name.toLowerCase()
          const value = String(attribute.value).toLowerCase()
          for (const needle of needles) {
            if (needle === '') continue
            if (name.includes(needle) || value.includes(needle)) {
              violations.push(`mustNotInAttributes "${needle}" em ${name}`)
            }
          }
        }
      }
    }
  }

  const visible = String(card.innerText ?? card.textContent ?? '').replace(/\s+/gu, ' ')
  const hrefs = [...card.querySelectorAll('a[href]')]
    .map((node) => node.getAttribute('href') ?? '')
    .join(' ')
  const searchable = `${visible} ${hrefs}`.replace(/\s+/gu, ' ')
  for (const raw of Array.isArray(entry?.mustContainText) ? entry.mustContainText : []) {
    const needle = String(raw).replace(/\s+/gu, ' ')
    const variants = new Set([needle, needle.replace(/`/gu, '')])
    let found = false
    for (const variant of variants) {
      if (variant !== '' && searchable.includes(variant)) found = true
    }
    if (!found) violations.push(`texto ausente: ${raw}`)
  }
  const unique = [...new Set(violations)]
  return { ok: unique.length === 0, violations: unique.slice(0, 20), text: visible.slice(0, 8000) }
}

/**
 * Roda o oráculo no DOM real do cartão.
 * @param {import('playwright-core').Page} page - página da fase.
 * @param {{ mustContainText?: string[], mustNotInAttributes?: string[] }} entry -
 *   a entrada do corpus.
 * @returns {Promise<{ ok: boolean, violations: string[], text: string }>} o veredito.
 */
export function cardOracle(page, entry) {
  return page.evaluate(cardOracleInDocument, entry)
}

/**
 * `window.__xss` indefinido (canário genérico: nenhum payload pode deixar
 * estado global executado).
 * @param {import('playwright-core').Page} page - página da fase.
 * @returns {Promise<boolean>} `true` quando o global não existe.
 */
export async function xssGlobalClean(page) {
  return page.evaluate(() => typeof window.__xss === 'undefined')
}
