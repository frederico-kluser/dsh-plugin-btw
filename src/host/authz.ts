/**
 * Autorização por sessão do Remote `btw` (F2-07, N5/ADR-14) — helpers PUROS,
 * sem I/O e sem dependência do DSH, usados pelo Remote, pelos testes e pelos
 * autores de política do operador.
 *
 * ## O que o DSH já garante (não duplicar — F2-01/S6, gateway-access.host.spec.ts)
 *
 * - **Todo** método `@Remote` do namespace `btw` tem `sessionId: string` como
 *   1º parâmetro de topo. É esse nome literal que faz o Gateway derivar o
 *   recurso `session` da ACL (`api/session-controller/src/session-resource.ts`)
 *   e chamar `ctx.remoteAccess.decide({ principal, action, resources, args })`
 *   **antes** de resolver lookups/ativar sessão. Um peer não-owner sem política
 *   recebe `remote-access/denied` com `details.reason === 'no-allow'`: a falha
 *   é FECHADA (o pior default é negar).
 * - O **owner nunca é checado** (`decide` devolve `allow` sem consultar
 *   política); `allows(resource)` também é `true` para o owner e fora de uma
 *   chamada Remote.
 * - `bindings()`/condição que lança vira `policy-failed` (também negado);
 *   `registerPolicy(kind, policy)` é uma por `kind` (a 2ª lança) e mora na fibra
 *   do operador (liveshare), não no plugin.
 * - **Isolamento por sessão**: cada método recebe UM `sessionId`; nenhum método
 *   devolve itens de VÁRIAS sessões, então não há filtro por item (YAGNI). Se
 *   F3/F4 acrescentar um (ex.: busca global no fio), filtre cada item com
 *   `this.ctx.remoteAccess.allows({ kind: 'session', id })`.
 *
 * ## O que o operador precisa fazer para liberar `/btw` a um peer não-owner
 *
 * Listar {@link BTW_REMOTE_ACTIONS} no recurso `session`. Sem binding nenhum a
 * política nega tudo (`no-allow`), inclusive as leituras (`list`/`status`).
 * {@link btwSessionRole} devolve o papel pronto com o `name`/`resource`/`actions`
 * canônicos; o binding é `{ role, resource: { kind: 'session', id: <sessionId> } }`.
 *
 * **Custo**: `btw/start` (a pergunta lateral) **gasta tokens do titular** (e o
 * `btw/ask` do README/SECURITY é o endpoint `btw/start` do transporte `(b)` do
 * ADR-02). Libere por sessão, não globalmente, e prefira um peer de liveshare
 * restrito.
 *
 * ## Recusas do DOMÍNIO (o Gateway já barrou o que não é permitido)
 *
 * - sessão desconhecida/inativa ⇒ `btw/invalid-request` (sem *cold-resume*: o
 *   método NUNCA usa o *lookup* `agent`, que retomaria a sessão ou recusaria
 *   subagente com `session/agent-busy`);
 * - sessão com `header.origin === 'subagent'` ⇒ `btw/subagent-unsupported` (é a
 *   recusa de conversa *embedded* de subagente, espelhada no cliente por
 *   `btw.error.subagent`); sessão `origin: 'side'` (`/side`) NÃO é subagente e é
 *   aceita;
 * - `exchangeId` que não pertence à lista DESTA sessão ⇒ `btw/invalid-request`
 *   (o predicado puro é {@link ownsExchange}); nenhum dado de outra sessão é
 *   devolvido. É o único método que recebe um id de RECURSO além do `sessionId`.
 *
 * @module
 */

/**
 * Ações Remote do namespace `btw` que um peer não-owner precisa ter no recurso
 * `session` para usar o `/btw` (insumo de `SECURITY.md`/README, F5-04/F5-06).
 *
 * É a superfície REAL do transporte `(b)` do ADR-02: `start` (ACK unário),
 * `watch` (stream), `cancel`, `list`, `clear`, `status`, `promote`. O
 * `btw/ask` citado na documentação do ROADMAP é o `/btw/start` + `btw/watch`:
 * liberar só um dos dois deixa a pergunta pela metade (start sem watch).
 */
export const BTW_REMOTE_ACTIONS: readonly string[] = Object.freeze([
  'btw/start',
  'btw/watch',
  'btw/cancel',
  'btw/list',
  'btw/clear',
  'btw/status',
  'btw/promote',
])

/** Papel canônico do `/btw` sobre UMA sessão (assignável a `RemoteAccessRole<'session'>`). */
export interface BtwSessionRole {
  /** Nome do papel para diagnóstico (as decisões leem só `resource`/`actions`). */
  readonly name: 'btw:session'
  /** Kind do recurso que o papel cobre (`session`). */
  readonly resource: 'session'
  /** Ações permitidas ({@link BTW_REMOTE_ACTIONS}). */
  readonly actions: readonly string[]
}

/**
 * Papel pronto para o operador registrar na política de um `kind` não-owner:
 * `bindings: p => [{ role: btwSessionRole(), resource: { kind: 'session', id } }]`.
 * @returns um objeto novo com `name`, `resource` e `actions` (congelados no
 *   nível das ações).
 */
export function btwSessionRole(): BtwSessionRole {
  return { name: 'btw:session', resource: 'session', actions: BTW_REMOTE_ACTIONS }
}

/**
 * `true` quando `exchangeId` pertence à lista de trocas DESTA sessão.
 *
 * Predicado puro (nenhum acesso ao Host): o `promote` o usa para recusar um id
 * de outra sessão com `btw/invalid-request` antes de delegar à porta de
 * promoção; a comparação é por identidade de string (os ids vêm do próprio
 * Host), então nunca ecoa conteúdo de sessão/pergunta.
 * @param known - trocas conhecidas da sessão (`thread.list(sessionId)`).
 * @param exchangeId - id recebido do chamador.
 * @returns `true` só quando o id é de uma troca da lista.
 */
export function ownsExchange(known: readonly { readonly id: string }[], exchangeId: string): boolean {
  return known.some((exchange) => exchange.id === exchangeId)
}
