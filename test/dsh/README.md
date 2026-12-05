# `test/dsh` — matriz determinística do `/btw` (T4 + T5)

> Dono: **F5-01** (`/btw` = pergunta lateral efêmera do DeepSeek Harness). Esta
> pasta reúne as invariantes T4 herdadas da F1-09 (`invariants-*.test.ts`,
> `promote-*.test.ts`, `provider-*.test.ts`, `helpers/*`) e a **matriz
> determinística C1–C8** desta tarefa (`matrix-c*.test.ts`), com o fio principal
> do agente sob **replay** (`@deepseek-ai/dsh-llm-replay`, modo *override-only*)
> e a chamada lateral `/btw` servida por um listener `llm/stream` com
> `{ prepend: true }`.

## Como rodar

```bash
# checkout do DSH BUILDADO (somente leitura) — os módulos vêm todos dele
export DSH_CHECKOUT=/home/ondokai/Projects/deepseek-harness   # (Acer) / /Volumes/Ext2TB/… (Mac)
pnpm install --frozen-lockfile

DSH_CHECKOUT=$DSH_CHECKOUT pnpm run test:dsh                  # pasta inteira (T4 + matriz)
DSH_CHECKOUT=$DSH_CHECKOUT node --test --test-timeout=120000 "test/dsh/matrix-c*.test.ts"
DSH_CHECKOUT=$DSH_CHECKOUT node test/dsh/_support/run-stability.mjs --runs 3
node --test --test-name-pattern="controle negativo" test/dsh/matrix-meta-replay-discipline.test.ts
```

Sem `DSH_CHECKOUT` as suítes são **puladas** com a mensagem `set DSH_CHECKOUT
to a built DeepSeek Harness checkout (missing: …)` (contrato da F1-06). Nenhum
teste usa rede, chave de API ou porta fixa: o `llm-mock-server` (fio real) liga
em `127.0.0.1:0` e o resto é replay.

## A matriz C1–C8

| Caso | Arquivo | Prova (oráculo de MUNDO, nunca auto-relato) |
|---|---|---|
| **C1** pai ocioso | `matrix-c1-idle.test.ts` | `fingerprint()` idêntico antes×depois (seq, hash, inbox, sessões, arquivo persistido), 0 ferramentas, 0 `command/*`, gramática accepted→done, `usage` (hit-rate/custo do flash fora do pico) e cursor do replay não deslocado; sem header ⇒ `btw/no-header` e 0 laterais. |
| **C2** prefixo | `matrix-c2-prefix.test.ts` | `tools`/`toolHistory` deep-equal ao último pedido do pai, `messages.slice(0,n_pai)` igual, sufixo = resposta final + pergunta (última, `role:'user'`), sem `system`/`toolChoice`, `sessionId` omitido; follow-up (R7) só no sufixo; **fio real** (`composition.ts`): `system`/`tools`/prefixo byte-idênticos, sem `tool_choice`/`cache_control`/`dsh_session_log`, header por ADR-0004. |
| **C3** turno aberto | `matrix-c3-open-turn.test.ts` | `hang`+`readyFile`: `openTurn`, sufixo com `partial`, prompt só no prefixo, `cancel` fecha `aborted`, inbox `[0,0]`; lote A/B (rápida × bloqueada, cauda `[assistant{A,B},tool(A)]`), B rápida/A bloqueada (cauda `[assistant{A,B}]`) e chamada única: prefixo sem o lote/tool, sufixo cita a ferramenta, `serializerRulesOk` no prefixo e **diferencial** `eventSignature` × mundo idêntico SEM `/btw`. |
| **C4** tool-call da lateral | `matrix-c4-tool-call.test.ts` | degrada `tool-call-attempt`, `toolRuns=0`, 0 `tool/call` novo, `side.tools === parent.tools`, chunks consumidos param no 1.º `tool-call-delta` e `signal.aborted`; variante texto-depois-delta e controle negativo (texto que "afirma" ter rodado). |
| **C5** cancelamento | `matrix-c5-cancel.test.ts` | abortar a lateral: sem `done`, `finally` do script roda, `status().busy=false`, `list` vazia, 0 listeners vazados, nova `ask` funciona; cancelar o PAI não aborta a lateral aceita; abortar a lateral não muda o pai (diferencial); `signal` já abortado ⇒ terminal imediato e 0 laterais. |
| **C6** erros | `matrix-c6-errors.test.ts` | 4 transitórios (`RATE_LIMIT`, `SERVER`, `TIMEOUT`, `TRANSPORT`): 2 chamadas + `status{retrying}` + 0 timers; exaustão `1 + retryAllowance(policy)` (política lida do `prepareCall`); 5 permanentes (AUTH, QUOTA 402, INVALID_REQUEST, CONTEXT_WINDOW_EXCEEDED, HTTP_422); falha pós-conteúdo sem retry; pai `c6-parent-throw` (+ `assertConsumed` 1/1); **7 cenários de fio** do mock com relógio avançado pelo teste. |
| **C7** promoção `f` | `matrix-c7-promote.test.ts` | composição de delegação da F3-04 (subagentes/fork/sandbox/approval reais): filho `origin:'subagent'`, `delegationDepth=1`, `cwd` do pai, `approval/policy {never, delegation}`; delta do pai = `subagent/catalog` + aviso (ADR-0010), 0 `command/*`, 0 `tool/call`; `delivery:'caller'` não avisa; id inexistente ⇒ `btw/invalid-request` e nenhum filho. |
| **C8** persistência | `matrix-c8-persistence.test.ts` | `memory` (list=1, novo serviço=0, nenhum arquivo), `none` (list=0), `private-jsonl` (dir 0700, arquivo 0600, nome hash sem sessionId, 1 linha sem `reasoning`, recarga mantém, TTL +8 dias apaga, `maxRecords:3` com 5 perguntas deixa 3) e K4 (pai idêntico) em todos. |
| **meta** | `matrix-meta-replay-discipline.test.ts` | `install`+`LlmReplay` só em `_support/replay-world.ts`; toda `*.override.json` carrega pelo parser do replay (≥ 1 entrada, sem caminho absoluto/segredo); controle NEGATIVO (`/fixture not fully consumed/`); tokens proibidos (`setTimeout(`, `sleep(`, `Math.random`, `listen(…`, `port: N`, `snapshotEvents`, `eventAt`, `ownEvents`) fora de `_support/waits.ts`. |

Limites assumidos: a matriz usa um `BtwCore`/`BtwThreadStore`/`BtwPromoter`
reais com **seams determinísticos** (relógio falso, PRNG com semente) e a face
pública `ask`/`status`/`list`/`promote` do plugin; o transporte Typert e a
validação de fio do Remote são provados por `test/dsh/promote-*.test.ts` (F3-04)
e `test/integration/remote-*.test.ts`. O fio real do adaptador (C2c e C6-fio)
usa `composeReal` + `mountCore` da F1-09, sem replay.

## O harness (`_support/`)

- **`replay-world.ts`** — a **única** porta do replay. `createWorld({ parent,
  route, tools, side, btw, childResponder, subagents, now, seed })` monta:
  `Context` real → `mountAgentLoopTestDependencies` (testkit do checkout) →
  [pilha de delegação (C7)] → ferramentas de fixture (`isConcurrencySafe: () =>
  true`) → `installLlmReplay` *override-only* (`file` inexistente +
  `overrideFile` materializado; `<READY:nome>` vira `world.readyFile(nome)`) →
  listener `llm/stream` `{prepend:true}` → `mountAgentLoopTestHarness` →
  agente-pai → `BtwCore` + `BtwThreadStore` (+ `BtwPromoter` em C7) com
  `FakeClock`/PRNG/`now = baseEpoch + clock.now()`.
  `close()` cancela o pai, chama `assertConsumed()`, descarta tudo e **falha**
  se o listener registrou violações (lateral sem script, pedido sem `purpose` e
  sem `sessionId`, filho sem `childResponder`).
  `world.ask()` drena a lateral e **dirige o relógio** no backoff
  (`status{retrying}` ⇒ `sleep` registrado ⇒ `advance(delay)`), então nenhum
  teste dorme.
- **`compose-subagents.ts`** — pilha real de delegação da F3-04 (subagentes,
  fork in-process, sandbox, FS, `ToolFs`, aprovação, persistência) copiada para
  o harness; `subagentsSkip()` falha nomeando o módulo do checkout ausente.
- **`oracles.ts`** — `eventSignature` (tipo + nome/texto/`toolCallId`/
  `reason.kind`, sem time/ids gerados), `serializerRulesOk` (as 4 regras de
  `llm-deepseek/src/serialize.ts:131-146` reimplementadas de forma
  INDEPENDENTE), `readdirTree`/`treeSha256`/`sha256`.
- **`waits.ts`** — `waitFor(pred, {deadlineMs, intervalMs})` é o ÚNICO lugar da
  matriz que arma timer de espera (prazo nomeado, nunca sleep fixo) + `gate()`
  (com sinal `entered`) e `signal()`.
- **`run-stability.mjs`** — roda a matriz N vezes (`--runs 3`), compara a lista
  `nome + ok/not ok` entre as execuções e imprime
  `STABILITY runs=N identical=true tests=<N> failed=0` (exit 1 em qualquer
  diferença/falha).

Regras do harness: nenhum teste importa **valor** de `@deepseek-ai/*` (tudo por
`import()` de `file://` do checkout); nenhum arquivo da matriz chama
`installLlmReplay`; nada de `snapshotEvents`/`eventAt`/`ownEvents` (o mundo é
lido por `ctx.on('session/event')`, `session.seq`, `deriveMessages()` e os
arquivos persistidos); `fingerprint()` antes×depois em todo `it` que roda o pai
(exceto C7, onde a promoção escreve de propósito).

## Fixtures de replay (`test/fixtures/replay/*.override.json`)

`ReplayEntry[]` *override-only* (sem JSONL): `c1-idle`, `c1-two-turns`,
`c2-tool-turn`, `c3-hang-stream` (`hang`+`readyFile:'<READY:parent>'`),
`c3-batch-ab`, `c3-single-tool`, `c6-parent-throw`. Formato dos chunks =
`StreamChunk` do DSH (`block-start`/`text-delta`/`tool-call-delta`/`block-end`/
`usage`/`finish`). O token `<READY:nome>` é substituído pelo `World` por um
caminho temporário — as fixtures nunca trazem caminho absoluto nem segredo
(checado pelo meta-teste).

## Como acrescentar um caso

1. **Fixture do pai** (se preciso): crie `test/fixtures/replay/<nome>.override.json`
   com `ReplayEntry[]`; use `<READY:nome>` para `hang`. O meta-teste valida
   automaticamente (parser real, ≥ 1 entrada, portabilidade).
2. **Caso**: em `test/dsh/matrix-c<n>-*.test.ts`, `createWorld({ parent: '<nome>',
   tools, side, btw, subagents })`; escreva as assertivas sobre o MUNDO
   (`world.events`, `world.parentCalls`/`sideCalls`, `world.toolRuns`,
   `world.fingerprint()`, `ctx.sessions`, arquivos) — nunca sobre auto-relato.
3. **Barreira**: espere o estado observável com `waitFor`/`gate`
   (`gates[nome].entered`, `readyFile`, evento no log). Não use `sleep`.
4. **Zero-write**: tire `await world.fingerprint()` antes e depois do trecho
   lateral e compare com `assert.deepStrictEqual` (é o `K4`).
5. **Erro do plugin**: NÃO mascare (`skip`/`todo`/retry/sleep proibidos) e NÃO
   altere `src/`; reporte o repro mínimo e proponha tarefa corretiva (G11).
6. **Rodar** os comandos acima, inclusive `run-stability.mjs --runs 3` e
   `pnpm run test:dsh` (com `DSH_CHECKOUT`).

## Evidência (F5-01)

- `pnpm run test:dsh`: `# pass` ≥ 45 (T4 herdados + matriz), `# fail 0`,
  `# skipped 0`.
- Só a matriz (`node --test "test/dsh/matrix-c*.test.ts"`): `# pass` ≥ 40.
- `run-stability.mjs --runs 3`: `STABILITY runs=3 identical=true tests=… failed=0`.
- `pnpm run check:all` (build + `typecheck` + `test` + `check:lib` +
  `check:typert` + `test:compat:range` + `lint:banned` + `test:contract` +
  `test:dsh`) exit 0.
