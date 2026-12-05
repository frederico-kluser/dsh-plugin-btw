# F2-08 — E2E de browser (lane B): infraestrutura, LLM falso e fases básicas

> Relatório da **F2-08**. Prova a infraestrutura E2E de browser do `/btw` e as
> **6 fases básicas** com o cliente REAL no DSH **0.2.3-alpha.3** e o LLM falso
> `e2e-mock` (keyless, G8) — R1, R2, R4 (de passagem), N2, N6, A1/A2 e o R3 no
> fio do mock. As fases avançadas, as 3 execuções de estabilidade e o relatório
> final de fumaça são da **F2-09** (a F2-09 completa este documento, sem apagar
> as seções abaixo).

## Ambiente

| Item | Valor medido |
|---|---|
| Data (America/Sao_Paulo) | 2026-12-05 (execuções no Mac mini 02:06–02:09; revalidação no Acer a partir de 02:11) |
| DSH (Mac mini) | `0.2.3-alpha.3`, checkout `dsh-v0.2.3-alpha.3` (commit `841f76d3c5`), build fresco — `/Volumes/Ext2TB/Projects/deepseek-harness` |
| DSH (Acer, revalidação pós-merge) | `0.2.3-alpha.3` (`describe`: `dsh-v0.2.3-alpha.3-1-gb6fb083065`), build em `/home/ondokai/Projects/deepseek-harness` |
| Node / pnpm | `v24.19.0` / `11.23.0` (nas duas máquinas) |
| `playwright-core` | **1.62.1** (pinado pela F0-04) |
| Browser (Mac mini) | o Chromium empacotado do Playwright da revisão esperada **não** está em `PLAYWRIGHT_BROWSERS_PATH` (1228/1248/1255) ⇒ fallback `channel: 'chrome'` (Chrome do sistema, headless), como na F0-10 |
| Browser (Acer) | Chromium **1234** do Playwright em `~/.cache/ms-playwright` ⇒ `chromium.launch({ headless: true })` |
| Viewport / locale / tema | 1440×900 · `en-US` · `dark` (contexto padrão) |
| `zlib.zstdDecompressSync` | `function` (Node 24) nas duas máquinas |
| Home/estado | descartável: `pkill`/cleanup do `with-server.sh`; nada em `:3080` e nada no `~/.dsh` do operador |
| Instância de produção `:3080` | intocada |

**Mudança de ambiente durante a tarefa.** As duas execuções de aceite de
`pnpm run test:e2e:ui` (abaixo) rodaram **no Mac mini** e terminaram com
`EXIT=0` antes da troca de ambiente ordenada pelo titular (a partir daí, nenhuma
outra execução no Mac mini). Todo o restante — `pnpm test`,
`pnpm run test:e2e:selftest`, `pnpm run check:all`, a revalidação do E2E de
browser e esta documentação — foi executado **no Acer**, com o mesmo contrato
(`DSH_CHECKOUT`/`E2E_ROOT` locais, `E2E_ALLOW_ANY_ROOT=1`).

## Infraestrutura

Comandos (todos a partir da raiz do repo):

```bash
# 1 fase, servidor efêmero por fase (contrato da F0-06; o mock é copiado para
# $E2E_ROOT/tools/ e o workspace padrão nasce em $E2E_ROOT/home/Documents)
E2E_ROOT=$RUN/<fase> PHASE=<fase> scripts/e2e/with-server.sh node scripts/e2e/ui-e2e.mjs

# suíte inteira (ordem de phases.txt), uma instância limpa por fase, summary.json
bash scripts/e2e/run-ui-suite.sh                 # subset: PHASES="basic cancel"
PHASE=smoke    scripts/e2e/with-server.sh node scripts/e2e/ui-e2e.mjs   # F0-06
PHASE=discover scripts/e2e/with-server.sh node scripts/e2e/ui-e2e.mjs   # F0-06

# scripts npm (test:e2e:ui é CONTRATO com F4-05/F5-02: não renomear)
pnpm run test:e2e:selftest   # node --test "test/e2e/**/*.test.ts" (offline)
pnpm run test:e2e:ui         # check:lib + selftest + run-ui-suite.sh
```

- **`scripts/e2e/lib/`:**
  - `btw-log.mjs` — oráculos de MUNDO sobre o JSONL persistido do pai:
    `listSessionLogs`, `readEvents`, `readLogText`, `stableLog` (3 leituras
    iguais, `quietMs` 500 ms, teto 15 s), `waitLog`, `countSessions`,
    `resolveSessionLog`.
  - `btw-mock.mjs` — leitura/consulta do log do LLM falso: `readMockLog`,
    `parentRequests`/`sideRequests`/`auxRequests`, `abortedOf`, `prefixOk`
    (prova byte-a-byte do R3), `settled`, `lastParentRequest`,
    `lastUserText`/`lastUserTextHas` (head + cauda do último user message).
  - `btw-sel.mjs` — fonte única de seletores (`SEL`) e `PLUGIN_TESTIDS` (26
    `data-testid` = `BTW_TEST_IDS` ∪ `BTW_EXPANDED_TEST_IDS`, travado pelo
    `selectors.test.ts`).
  - `btw-page.mjs` — driver da página: `newBtwPage` (1440×900, `en-US`,
    `dsh.sessionPanel.pinned=false`), `installBtwTripwire` (pageerror,
    `console.error` e `/\[dsh-btw\]|slot entry crashed|web boot: warning|
    connection lost|gap repair|discontinuous/i`; `acknowledgeReload()`),
    `installStateTrail` (`window.__btwTrail` por MutationObserver em
    `data-btw-state`), `openApp` (goto + dispensa do **Preview Notice** + espera
    do workspace padrão, com o seletor `browse` como reserva), `typeDraft`
    (`focus()` nunca `click()`; `ControlOrMeta+A` + `Backspace`;
    `keyboard.type` ou `insertText` com `paste`), `sendParent` (confere a
    sentinela no log do mock e reenvia quando a 1.ª submissão da sessão engole
    o `<system-reminder>`), `sendBtw`, `parentIdle`, `sessionIdOf`,
    `waitBtwState`, `clickWhenStable` (foco + caixa estável + clique real;
    ver "Achados"), `newSession`.
- **Fases em arquivo** (`scripts/e2e/phases/<nome>.mjs`): cada uma exporta
  `meta = { name, budgetMs }` (watchdog padrão 90 000 ms, aplicado pelo runner)
  e `run(h)`; `h = { browser, context, page, env, check, shot, trace,
  readMockLog, waitForMock, track, newPage }` e `env = { DSH_URL, E2E_ROOT,
  E2E_WS, E2E_SESSIONS_DIR, E2E_MOCK_LOG, OUT_DIR, DSH_CHECKOUT }` (`DSH_URL`
  com token nunca é impressa). O `ui-e2e.mjs` carrega a fase por **import
  dinâmico** (o `PHASES` exportado continua mutável — os spikes F0-07/F0-10
  registram chaves nele) e `finish()` grava `<OUT_DIR>/<fase>.report.json`
  (`checks`, `pageErrors`, `bootWarnings`, `consoleErrors`, `failedResponses`).
- **Lista ordenada:** `scripts/e2e/phases.txt` (`basic`, `reopen`, `cancel`,
  `parent-running`, `hero`, `approval`); `phases-contract.test.ts` exige
  `phases/` ⇔ `phases.txt` e proíbe timer fixo em `lib/**`.
- **Runner:** `scripts/e2e/run-ui-suite.sh` (bash 3.2) — `setup-isolated-home.sh`
  + `with-server.sh` por fase, `summary.json` (ARRAY `{ phase, ok, checks,
  durationMs, pageErrors, bootWarnings }`), tabela, `summary: <ok>/<total>` e
  `total: <n> s` (exit 1 se alguma fase falhar).
- **Tempo real do relógio só em espera de condição** (`node:timers/promises`
  `delay` dentro de laço com timeout); nenhum `setTimeout(`/`waitForTimeout`/
  `sleep` fixo em `lib/**` (travado pelo `phases-contract.test.ts`).
- **Correções de infraestrutura (divergências em relação à F0-06, todas
  aditivas):**
  1. **Mock copiado para FORA do repo** (`$E2E_ROOT/tools/mock-llm.mjs`):
     um caminho dentro do repo faz o `client-modules` do DSH resolver a linha
     pelo `package.json` mais próximo e o shell ganha uma linha cliente
     `dsh-btw-sidecar` indevida (F0-10/risco #10). Roots reaproveitados têm o
     overlay regravado (idempotente).
  2. **`workspace-controller.documentsDirectory`** no overlay do perfil web ⇒ o
     workspace padrão do primeiro uso nasce em
     `$E2E_ROOT/home/Documents/…`, nunca em `~/Documents` (G2/G9; risco #11).
     O overlay do headless só recebe o mock (o id `workspace-controller` não é
     composto lá — o patch desse id emitia "entry not found").
  3. **`readEvents` multi-frame:** o JSONL do DSH é um container de frames
     Zstandard **concatenados**; medido no Mac que
     `zlib.zstdDecompressSync(buffer)` devolve SÓ o 1.º frame (238 B de
     113 243 B num log real de vários lotes) — sem erro. A lib escaneia a
     estrutura de frames (mesmo scanner do DSH, reimplementado: o checkout é
     somente leitura), descomprime cada frame completo e IGNORA um frame final
     truncado (leitura concorrente com a escrita); `zstd -dc` fica de último
     recurso. Coberto por `sessions.test.ts` (frames concatenados + truncado).
  4. **`lastUserTextTail` (campo ADITIVO no log do mock):** o sufixo do `/btw`
     começa pelo framing fixo `<side-question-context>` (≈1 KB, Apêndice E.1);
     a pergunta do teste fica FORA dos primeiros 200 chars de `lastUserText`.
     O mock passa a gravar também a cauda (≤200 chars) e o oráculo do fio
     confere o token nas duas pontas. Os campos do contrato F0-06
     (`lastUserText` incluso) estão intactos.
  5. **`STUB-ONLY` removido do `smoke`** (cliente real da F2-02 não loga
     `[dsh-btw] ativo`): no lugar, o check "nenhum aviso `[dsh-btw]` no console
     depois que a shell renderiza". `PHASE=smoke`/`PHASE=discover` seguem
     verdes (5/5 e 1/1).
  6. **`turn/end.reason.kind`** é lido em `event.data.reason.kind` (forma
     medida no JSONL do DSH), não em `event.reason.kind` como o texto do
     ROADMAP sugeria.

## Fases básicas (F2-08)

Convenções: "turno do pai" = `sendParent` sem sentinela + `PARENT-OK` +
`parentIdle`; `S0` = `stableLog` (3 leituras iguais) **depois** de
`settled(mock)`; `Q` = token único `E2E_Q_<fase><n>` que nunca pode aparecer no
log do pai; o tripwire de console reprova a fase com `pageerror` ou aviso
`[dsh-btw]`/`web boot: warning`/`connection lost`/`gap repair`. Todas as fases
exigem uma instância limpa (uma por fase; a F5-02 agrupa fases por servidor).

### Mac mini — 2 execuções de `pnpm run test:e2e:ui` (evidência de aceite, antes da mudança de ambiente)

Comando: `DSH_CHECKOUT=/Volumes/Ext2TB/Projects/deepseek-harness pnpm run test:e2e:ui`
(sequenciais, via `scripts/remote/mac-bg.sh`; `EXIT=0` nas duas).

| Fase | Execução A | checks A | Execução B | checks B |
|---|---|---|---|---|
| `basic` | PASS | 8/8 | PASS | 8/8 |
| `reopen` | PASS | 8/8 | PASS | 8/8 |
| `cancel` | PASS | 11/11 | PASS | 11/11 |
| `parent-running` | PASS | 11/11 | PASS | 11/11 |
| `hero` | PASS | 9/9 | PASS | 9/9 |
| `approval` | PASS | 9/9 | PASS | 9/9 |
| **resumo** | **6/6** | pageErrors=0, bootWarnings=0 | **6/6** | pageErrors=0, bootWarnings=0 |
| **total** | **122 s** | | **122 s** | |

Matriz idêntica (status e nº de checks por fase; as durações medidas pelo runner
foram basic 16/16 s, reopen 16/16 s, cancel 19/19 s, parent-running 40/40 s,
hero 16/16 s, approval 14/15 s). `PHASE=smoke` (5/5) e `PHASE=discover` (1/1)
também verdes. `pnpm run test:e2e:selftest`: `tests 31 · pass 31 · fail 0`.

### Acer — revalidação após o merge de `origin/main` (F3-03/F3-05 já integradas)

`origin/main` avançou durante a tarefa (`6c1eb1d feat(client): add promotion ui
with f shortcut and sub-agent action (#40)`, incluindo o fio lateral da F3-03);
o merge foi feito e o E2E foi reexecutado **no Acer** com o cliente novo
(`E2E_ALLOW_ANY_ROOT=1`, `DSH_CHECKOUT=/home/ondokai/Projects/deepseek-harness`,
Chromium 1234 do Playwright). Foi o que pegou o achado do clique do Stop (ver
"Achados") — a infraestrutura e as fases estão ajustadas para ele.

Comando: `E2E_ALLOW_ANY_ROOT=1 E2E_STATE_DIR=<local> pnpm run test:e2e:ui`
(sequenciais; `RUN1_RC=0` e `RUN2_RC=0`).

| Fase | Exec. local 1 | checks | dur. 1 | Exec. local 2 | checks | dur. 2 |
|---|---|---|---|---|---|---|
| `basic` | PASS | 8/8 | 15 s | PASS | 8/8 | 15 s |
| `reopen` | PASS | 8/8 | 16 s | PASS | 8/8 | 15 s |
| `cancel` | PASS | 11/11 | 19 s | PASS | 11/11 | 19 s |
| `parent-running` | PASS | 11/11 | 40 s | PASS | 11/11 | 39 s |
| `hero` | PASS | 9/9 | 15 s | PASS | 9/9 | 15 s |
| `approval` | PASS | 9/9 | 15 s | PASS | 9/9 | 14 s |
| **resumo** | **6/6** | 0 pageErrors/0 bootWarnings | **120 s** | **6/6** | 0 pageErrors/0 bootWarnings | **117 s** |

Matriz idêntica em status e nº de checks (durações variam ≤ 2 s).

`PHASE=smoke` 5/5 e `PHASE=discover` 1/1 no Acer também verdes.

### O que cada fase prova

| Fase | Oráculos |
|---|---|
| `basic` | b1 ACK libera o compositor em ≤ 3 s (medido 28–35 ms); b2 trilha de `data-btw-state` `accepting→streaming→done`; b3 `btw-answer` com `BTW-ANSWER-`, raciocínio recolhido por padrão e `btw-usage` com cache 96%; b4 **R2** — `sha256` do JSONL do pai idêntico ao `S0`, 0 `Q`, 0 `command/*`, mesma contagem de sessões; b5 **R3 no fio** — 1 lateral, `toolsSha` do pai, `prefixOk` byte-a-byte, mesma rota, `hasSessionId=false` (ADR-04/D1) e pergunta no último user message; b6 **N2** — nenhuma requisição própria fora de `/api/` (só GET de assets); b7 tripwire limpo |
| `reopen` | clique em `btw-answer` + `Esc` esconde o cartão com 0 pedidos novos; `/btw` vazio (chip) e `/btw` + espaços reabrem a MESMA troca (`done`, mesmo texto, compositor limpo, 0 pedidos); linha COLADA (`paste` ⇒ `adjudicate`/`matchEnter`) vira `/btw` com +1 lateral e nenhum pedido do pai; **R2** final idêntico |
| `cancel` | (A) `E2E_SLOW`: compositor livre ≤ 3 s em `streaming`, texto cresce em ≥ 3 leituras, `btw-stop` ⇒ `aborted` no mock medido em **57–211 ms** (limite 1000 ms), `idle`+`cancelled` com parcial preservado/estável 1 s, `btw-stop` ausente, **R2**; (B) clique dentro do cartão + `Esc` ⇒ mesmos oráculos (5–11 ms), 2.º `Esc` esconde e os `Esc` do cartão chegam ao `window` com `defaultPrevented=true`; (D) "New session" ⇒ `aborted` em **189–216 ms** (limite 3000 ms, política de saída de tela da F2-06) |
| `parent-running` | controle `E2E_PARENT_SLEEP` (os `n` do mock separam os pedidos) e experimento em sessão nova; p1 `/btw` termina em `done` em ~0,3 s com "Stop generating" visível, `turn/end` igual ao `turnEnds0` e `[data-queue-dock]` ausente (R1: nada entra no inbox); p2 **R2** no passo aberto; p3 **R3/R5** — `toolsSha`, `prefixOk` e `messageCount === pai+1` (corte antes do assistant pendente); p4 o pai termina sozinho, o log COMEÇA por `S0` (`startsWith`), um `turn/end` novo com `reason.kind=completed` e os tipos dos eventos novos idênticos aos do controle; p5 mesmo nº de pedidos do pai que o controle |
| `hero` | h1 `/btw` sem histórico ⇒ recusa localizada em toast `[role="alert"]` ("There is no history to consult yet…"), rascunho RETIDO, cartão não abre, 0 pedidos ao modelo, fase de conteúdo continua `hero`, mesma contagem de sessões; h2 turno do pai ⇒ `PARENT-OK`; h3 `/btw` depois do turno ⇒ `done` + **R2**/**R3** no fio |
| `approval` | a1 `/btw` `done` e nó marcado; a2 `E2E_PARENT_ASK` ⇒ pergunta pendente e cartão **montado-invisível** (`count=1`, `isVisible=false`, ancestral `[data-chain-overlay-fallback]` com `display:none`), mesmo estado `done`, mesmo nó, texto inalterado, foco fora; a3 **Skip** ⇒ pergunta some, pai `PARENT-ASK-DONE`, cartão VISÍVEL com o mesmo nó/texto e compositor operável; a4 log do pai com `tool/call` de `ask_user_question` + `tool/result`, 0 `Q`, 0 laterais extras |

## Suíte de cliente

`pnpm test` (Acer, offline, `DSH_CHECKOUT` local) — unit + integration + client:
**`ℹ tests 1067 · pass 1067 · fail 0 · skipped 0`** (o merge da F3 acrescentou
`test/client/{thread,promote,keys}.test.ts` e o merge da F4 o
`test/unit/provider-policy.test.ts`; a suíte principal continua sem E2E).

Cobertura informativa do cliente (`node --test --experimental-test-coverage
'test/client/**/*.test.ts'`): **237 testes pass**, `all files` 94,86 % de
statements, 77,40 % de branches e 87,34 % de funções (sem limiar — a cobertura é
relatada, não é portão).

`pnpm run test:e2e:selftest` (offline, inclui `selectors.test.ts`,
`client-audit.test.ts`, `phases-contract.test.ts`, `sessions.test.ts` e
`mock-log.test.ts`): **`ℹ tests 31 · pass 31 · fail 0`** no Mac (antes da troca
de ambiente, saída do `test:e2e:ui` das duas execuções) e **31 pass · 0 fail**
no Acer após o merge. `pnpm run test:e2e:ui` já passa por `pnpm run check:lib`
antes do selftest, nas duas máquinas. O `selectors.test.ts` prova
`PLUGIN_TESTIDS` = `BTW_TEST_IDS` ∪ `BTW_EXPANDED_TEST_IDS` (26 ids, já com os
do fio/promoção da F3), renderiza cada `data-testid` e cada `data-btw-*` de
`SEL`; o `client-audit.test.ts` prova que todo módulo de `src/client` tem teste
(allowlist explícita: `index.ts` e `remote.d.ts`) e que `test/client/**` não usa
`Math.random(`, `waitForTimeout(`, porta literal em `listen` nem
`new Promise(… setTimeout …)`; o `phases-contract.test.ts` prova
`phases/` ⇔ `phases.txt`.

`pnpm run check:all` (Acer, `DSH_CHECKOUT` local): **rc=0** — build
(typecheck + tsdown) + `check:client-bundle` + `pnpm test` + `check:lib` +
`check:typert` + `test:compat:range` + `lint:banned` + `test:contract` +
`test:dsh` (`ℹ tests 195 · pass 195 · fail 0 · skipped 0`). O E2E de browser
NÃO faz parte de `pnpm test`/`check:all` (roda por `test:e2e:ui`).

## Achados, divergências e limites

- **Clique do Stop pode ser perdido (cliente F3 mergeado, achado do E2E no
  Acer).** Com o cartão mais alto (fio/follow-up), o `mousedown` foca o botão e
  o scroll do foco move o cartão **entre** `mousedown` e `mouseup`; o navegador
  resolve o `click` para o ancestral comum (a seção) e o handler não roda
  (medido: `mousedown` target `btw-stop` y=608, `mouseup` target `SECTION`
  y=586). Cura NO TESTE: `clickWhenStable` (foca via `focus()` — o scroll
  acontece antes —, espera a `boundingBox` repetir e clica). Fica registrado
  como **risco de UX do produto** (primeiro clique numa sessão em streaming
  pode ser perdido; recomendação à F3/F4: pré-focar/estabilizar o dock ou
  tratar `pointerdown` no botão).
- **`b5` e o `+1`:** na fase `basic` o pedido lateral tem `+2` mensagens em
  relação ao pai (o pai da F0-06 já carrega mensagens de contexto); o `+1`
  exato é o oráculo do `parent-running` p3 (passo aberto). O critério "prefixo +
  sufixo" é o `prefixOk` byte-a-byte nas duas fases.
- **Chromium no Mac:** a revisão esperada pelo `playwright-core@1.62.1` não
  está no `PLAYWRIGHT_BROWSERS_PATH` do Mac ⇒ fallback `channel:'chrome'`
  (F0-GATE risco #9); no Acer o Chromium 1234 está presente. Nada foi instalado.
- **`zstdDecompressSync` só lê o 1.º frame** do container do DSH (medido);
  ver a correção no `readEvents` acima. O `sessions.test.ts` fixa a regressão.
- **Tema claro/escuro e reload** são fases da **F2-09** (`light`, `reload`);
  esta tarefa entrega só as 6 básicas, como manda a spec.

## Artefatos

- Mac mini (antes da troca de ambiente):
  `/Volumes/Ext2TB/State/dsh-plugin-btw/runs/20261205-020633-ui/` (execução A)
  e `/Volumes/Ext2TB/State/dsh-plugin-btw/runs/20261205-020848-ui/` (execução B)
  — `<fase>/out/<fase>.report.json`, PNGs e `summary.json`;
  `PHASE=smoke|discover` em roots próprios.
- Acer (revalidação pós-merge): `/home/ondokai/Projects/dsh-plugin-btw.e2e/state/runs/`
  (`*-ui/<fase>/out/…` + `summary.json`; smoke/discover em roots próprios).
- Logs longos (`mac-bg`): `/Volumes/Ext2TB/tmp/f2-e2e-a-*.log` e
  `f2-e2e-b-*.log` (Mac; contêm só saída do runner, sem `DSH_URL`).
- Nenhum `token=` nos `out/`/`summary.json` (grep local: 0 arquivos); o
  `server.log` 0600 fica fora da checagem e nunca é lido.
