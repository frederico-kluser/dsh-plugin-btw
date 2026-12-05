# ADR-0010 — Promoção `f`

- **Status:** ✅ Aceito (Q13/Q15 resolvidas por F3-04/05)
- **Fonte:** ROADMAP.md §5.1 (`ADR-10`)
- **Status no ROADMAP:** ✅ (+Q13/Q15)
- **Tarefas afetadas:** F3-04/05
- **Implementação:** F3-04 (`feat/f3-04-promote`) — `src/host/promote.ts`, `src/host/remote.ts`, `src/index.ts`, `src/host/service.ts`, `src/shared/errors.ts`

## Contexto

RC-12, RC-13. A promoção `f` transforma uma troca lateral do `/btw` em um
**subagente fork** com ferramentas, ancorado na sessão-pai. `ctx.sessions.fork()`
é primitiva de baixo nível (devolve `Session` sem `Agent`, sem `origin`/
`parentSession`); o caminho real é
`ctx.subagents.startActivation({ provider: 'fork', … })`, com precedentes
**não-tool** (`creation-recommendations`, `workflow-ptc`) e a própria tool de
subagente. A semente do fork (`subagent-fork-in-process`) vai até o **último
`turn/end`** — o turno em curso fica de fora —, então a troca lateral (e o
passo em curso, quando o pai está `running`) precisa ir no `prompt`.

## Decisão

**Promoção `f`.** `ctx.subagents.startActivation({ provider: 'fork', parent, prompt, label, delivery, signal, maxDepth })` a partir do serviço Host; **sem** `agentPreset`/`agentOptions`; **`AbortController` próprio** (não o `signal` da chamada Remote — Q13); `delivery` padrão **`'parent'`** (resultado volta ao fio principal e acorda o pai ocioso — como o `f` do Claude Code; configurável `'caller'`; **Q15 é do titular**); a troca lateral e (se `running`) um *snapshot* textual do passo em curso vão no `prompt` (a semente exclui o turno em curso); UX avisa que o filho **não pode pedir aprovações** (`approval: 'never'`). Substitui o aviso do #10753 por **teste de paridade de header**.

### Decisões aplicadas na F3-04 (Q15/D-06)

Decisão do titular (autorização HITL do roadmap, registrada em 2026-12-05):

- **(a) `delivery` padrão = `'parent'`** — o resultado do filho volta ao fio
  principal e **acorda o pai ocioso** (uma requisição de modelo extra no pai);
  `'caller'` fica disponível em `config.promotion.delivery` como saída
  silenciosa (o resultado só aparece na conversa do subagente e no catálogo).
- **(b) pai `running` é ACEITO** — a semente do fork já exclui o turno em curso
  e o passo vira um bloco `<main-turn-snapshot>` textual no `prompt`. A recusa
  `btw/busy` + `reason: 'parent-running'` existe no vocabulário
  (`BTW_PROMOTE_REASONS`) para a alternativa "exigir pai ocioso", **não
  usada** por esta decisão.

### Q13 aplicada

A porta `BtwPromotePort` continua **sem `signal`**. O `BtwPromoter` tem um
`AbortController` de ciclo de vida próprio (`this.#lifecycle.signal`), abortado
só em `dispose()` — nunca pelo abort de uma chamada Remote. `dispose()` aborta
starts ainda **não publicados** e **não** descarta um filho já publicado (ele
pertence à árvore de subagentes do usuário).

### Efeitos no log do pai (exatos)

O `/btw` (**`ask`**) não escreve nada (R2). A promoção escreve, por ação
explícita do usuário (R8), **apenas**:

| Efeito | Quando | Evento |
|---|---|---|
| catalogação do filho | `startActivation` publica o filho | `subagent/catalog` (1 evento, só no log do pai) |
| aviso de conclusão | `delivery: 'parent'` **e** pai ocioso ao assentar | `user/message` com `source.kind === 'subagent-settled'` — **acorda** o pai (nova requisição de modelo) |
| aviso de conclusão | `delivery: 'parent'` **e** pai `running` ao assentar | `steer` (entra no turno em curso, sem novo evento de catalogação) |

`subagent/start`/`subagent/end` são eventos Cordis **não duráveis** (não entram
no log). Nenhum `session.append`, `agent.inject`, `agent.followup`/
`agent.steer` é chamado pelo plugin; `src/host/promote.ts` é o único arquivo na
*allowlist* do `lint:banned` R08 (`sessions.create|fork`) e chama
`startActivation` uma única vez.

### Paridade de permissões (R8, critério de saída da Fase 3)

O filho herda `cwd`, modelo, override de sandbox e a composição do pai, mas a
política de aprovação é fixada em **`never`** pelo DSH
(`child-agent.ts:247-277`, evento `approval/policy {policy:'never',
source:'delegation'}`), o que é **mais restrito** que o pai. O plugin não passa
`agentOptions`/`agentPreset`, então não amplia nada. Observação registrada
(risco do roadmap): num perfil **sem o serviço `approval` composto**, o filho
não recebe o pino `approval/policy: never` — mas nesse perfil também não existe
fluxo de aprovação; `availability` não bloqueia por isso.

### Falha do filho

`activation.result` recebe `.then(ok, fail)` com **os dois** argumentos (um
`.then(ok)` sozinho criaria promessa derivada rejeitada sem tratamento). Neste
DSH (`0.2.3-alpha.3`), a falha do **turno** do filho é capturada como
`stopReason: 'error'` e o `result` **resolve** — o promoter loga **1 linha
info** com o `stopReason` (sem conteúdo). O rejeito de `result` (falha de
captura/teardown) é o caminho do **warn** e está provado no teste unitário com
uma ativação que rejeita (`a rejected activation result is handled and never
unhandled`).

## Alternativas

- `delivery` padrão **`'parent'`** (resultado volta ao fio principal e acorda o pai ocioso — como o `f` do Claude Code); configurável **`'caller'`**.
- Sem `agentPreset`/`agentOptions`; `AbortController` próprio.
- `ctx.sessions.fork()` — descartado (sem `Agent`, sem `origin`/`parentSession`; RC-13).
- Exigir pai ocioso (`btw/busy`/`parent-running`) — descartado pela decisão D-06(b).

## Consequências

Decisão firme (✅): as tarefas abaixo já a assumem; qualquer mudança exige atualizar este ADR e reabrir as tarefas afetadas (ROADMAP §5, preâmbulo).

Riscos residuais e mitigação (F3-04): prompt-injection pela troca lateral →
escape das tags (`escapeFramingTags`), truncamento (8.000 chars em `<q>`/`<a>`,
400 no `argsPreview`, 1.200 no texto parcial) e `redactSecrets`; filho sem
aprovações → o prompt E.3 manda parar e dizer qual operação; `delivery:
'parent'` acordando o pai → configurável + os dois números medidos.

## Regra de troca

Não aplicável — decisão aceita (✅); Q15 é decisão do titular e F3-04/05 registram o resultado.

## Evidência de implementação (F3-04)

### Superfície e fiação

- `src/host/promote.ts`: `renderPromotedTask` (modelo E.3 literal), `promotedLabel`
  (`btw: ` + 40 chars), `toPromotedSnapshot`, `mapSubagentError` (tabela
  `SubagentError.code` → `btw/*`/`reason`/`retryable`), `BtwPromoter`
  (`promote` idempotente por `sessionId+exchangeId` — LRU 200, `availability`,
  `dispose`).
- `src/host/remote.ts`: `BtwPromotePort.availability?` (opcional), `status().promotion`
  = `promote.availability?(sessionId) ?? (promote ? 'available' : 'unavailable')`,
  e `promote` traduz o `BtwError` da porta para `RemoteError` **preservando
  `code`/`retryable`/`details.reason`** (falha crua continua `btw/internal`).
- `src/host/service.ts`: `BtwCore.inflightSummary(sessionId)` — a MESMA leitura
  síncrona do passo (iii) do `ask()` (F1-07).
- `src/index.ts`: composição real (`getSubagents`/`getAgent` do `dsh-compat`,
  `store.list` como fio lateral, `toPromotedSnapshot(core.inflightSummary(id))`,
  ponto único de config e `ctx.logger`); `dispose` do promoter na fibra.
- `src/shared/errors.ts`: `BtwPromoteReason` (`BTW_PROMOTE_REASONS`) e
  `BtwError.reason` (aditivo; `details.reason` do fio).

### Testes (Mac mini, `DSH_CHECKOUT=/Volumes/Ext2TB/Projects/deepseek-harness`)

| Arquivo | Casos | Resultado |
|---|---|---|
| `test/unit/promote-prompt.test.ts` | 16 (12 nomes do ROADMAP + 4 de fiação) | `pass 16 · fail 0` |
| `test/dsh/promote-permissions.test.ts` | (a) header e política delegada; (b1) escrita recusada; (b2) escalonamento negado | `pass 3 · fail 0` |
| `test/dsh/promote-header-parity.test.ts` | (c) `headerEquals(pai, filho)`, 1.º header `resume`, sem `change`/`tool-registry` | `pass 1 · fail 0` |
| `test/dsh/promote-running-parent.test.ts` | (d) semente sem o turno em curso + `<main-turn-snapshot>`; sem turno concluído ⇒ `isSeeded:false` | `pass 2 · fail 0` |
| `test/dsh/promote-delivery.test.ts` | (f) `'parent'` × `'caller'` — números abaixo | `pass 2 · fail 0` |
| `test/dsh/promote-log-effects.test.ts` | (g) `['subagent/catalog']`; (i) duplo promote ⇒ 1 filho | `pass 2 · fail 0` |
| `test/dsh/promote-errors.test.ts` | (e) no-delegation/depth-exceeded/capacity-reached/persistence-unavailable; (h) subagent-session/exchange-not-found/status; (j) filho falhando sem unhandled | `pass 4 · fail 0` |

**Números do caso (f) (D-06):** com `delivery: 'parent'` o pai ocioso recebe
**1 requisição extra** e um `user/message` `source.kind === 'subagent-settled'`;
com `delivery: 'caller'` o pai recebe **0 requisições extras** e nenhum aviso de
conclusão. A contagem é por `assistant/message` no log do pai (1 pedido de texto
puro = 1 `assistant/message`): contar chamadas do adaptador misturaria os pedidos
do FILHO, e o `request/header` só é gravado quando o cabeçalho muda ou a série
recomeça (o turno despertado reusa o mesmo cabeçalho).

## Tarefas

F3-04/05
