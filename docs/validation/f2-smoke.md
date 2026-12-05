# F2-09 — E2E de browser (lane B): fases avançadas, estabilidade 3× e relatório de fumaça

> Relatório da **F2-09**, que COMPLETA o da F2-08 (as seções da F2-08 são mantidas
> abaixo). Prova a infraestrutura E2E de browser do `/btw` e as **15 fases** da
> lane B — as 6 básicas da F2-08 e as **9 avançadas** desta tarefa — com o cliente
> REAL no DSH **0.2.3-alpha.3** e o LLM falso `e2e-mock` (keyless, G8), em **3
> execuções seguidas e sequenciais** de `pnpm run test:e2e:ui` com **matriz
> idêntica** (0 *flake*). Cobre R1 (pai em passo aberto), R2 (JSONL do pai
> idêntico), R4 (nenhuma ferramenta executa), N2 (transporte único), N6 (cessão de
> foco, tema), A1/A2 (ids sem `randomUUID`, isolamento entre sessões) e alimenta
> diretamente o **F2-GATE**.
>
> **Contrato vigente = ADR-02 ACEITO (transporte `(b)`)**: `start` unário +
> `watch` em stream + `cancel`. Dois oráculos da spec F2-09 foram escritos para o
> transporte `(a)` e foram ajustados ao contrato aceito — **RL2′** (reload não
> cancela a troca; o `watch` cai e a troca sobrevive/retoma no Host) e **LN3′**
> (`clientRequestId` no corpo HTTP do `start` unário; o WS do mux carrega o
> `watch` por `exchangeId`). A divergência e a evidência medida estão em
> **Decisões e achados**; o literal "aborted ≤ 5 s" da spec fica registrado como
> ❌ por desenho (spec escrita para `(a)`; ver o aviso já existente na F2-01).

## Ambiente

| Item | Valor medido |
|---|---|
| Data (America/Sao_Paulo) | 2026-12-05 (3 execuções de aceite: **02:51–03:xx**, Acer) |
| DSH | `0.2.3-alpha.3` (`describe`: `dsh-v0.2.3-alpha.3-1-gb6fb083065`) em `/home/ondokai/Projects/deepseek-harness` (build do `setup:dev`) |
| Node / pnpm | `v24.19.0` / `11.23.0` |
| `playwright-core` | **1.62.1** (pinado pela F0-04) |
| Browser | Chromium **1234** do Playwright em `~/.cache/ms-playwright` (Acer) — nada instalado nesta tarefa |
| Viewport / locale / tema | 1440×900 · `en-US` · `dark` (contexto padrão); a fase `light` cria contextos `dark`+`light` |
| `zlib.zstdDecompressSync` | `function` (Node 24) |
| Home/estado | descartável: um `E2E_ROOT` novo por fase em `/home/ondokai/Projects/dsh-plugin-btw.e2e/state/f2-09/runs/<carimbo>-ui/`; nada em `:3080` e nada no `~/.dsh` do operador |
| Instância de produção `:3080` | intocada (o servidor de E2E é sempre `node "$DSH_CHECKOUT/apps/cli/lib/bin.js web` com `DSH_HOME` isolado e `--port 0`) |

**Mudança de ambiente (ordem do titular, mantida da F2-08).** As provas da F2-08
rodaram parcialmente no Mac mini; a partir da F2-09 o titular ordenou que **tudo
rode LOCALMENTE no Acer** (sem SSH e sem `scripts/remote/mac.sh`). Todas as
execuções deste relatório — E2E, `test:e2e:selftest` e `check:all` — foram feitas
no **Acer** com `E2E_ALLOW_ANY_ROOT=1`, `E2E_STATE_DIR` local e
`DSH_CHECKOUT=/home/ondokai/Projects/deepseek-harness`; o Chromium 1234 do
Playwright local foi usado do cache existente. Nenhum processo do DSH em execução
foi tocado.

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

- **`scripts/e2e/lib/`** (F2-08 + acréscimos F2-09):
  - `btw-log.mjs` — oráculos de MUNDO sobre o JSONL persistido do pai:
    `listSessionLogs`, `readEvents`, `readLogText`, `stableLog` (3 leituras
    iguais, `quietMs` 500 ms, teto 15 s), `waitLog`, `countSessions`,
    `resolveSessionLog`.
  - `btw-mock.mjs` — leitura/consulta do log do LLM falso: `readMockLog`,
    `parentRequests`/`sideRequests`/`auxRequests`, `abortedOf`, `prefixOk`
    (prova byte-a-byte do R3), `settled`, `terminalOf`, `lastParentRequest`,
    `lastUserText`/`lastUserTextHas` (head + cauda do último user message).
  - `btw-sel.mjs` — fonte única de seletores (`SEL`) e `PLUGIN_TESTIDS` (26
    `data-testid`), travado pelo `selectors.test.ts`.
  - `btw-page.mjs` — driver da página: `newBtwPage` (1440×900, `en-US`,
    `dsh.sessionPanel.pinned=false`), `installBtwTripwire` (pageerror,
    `console.error` e `/\[dsh-btw\]|slot entry crashed|web boot: warning|
    connection lost|gap repair|discontinuous/i`; `acknowledgeReload()`),
    `installStateTrail`, `openApp`, `typeDraft` (`focus()` nunca `click()`),
    `sendParent`, `sendBtw`, `parentIdle`, `sessionIdOf`, `waitBtwState`,
    `clickWhenStable` (foco + caixa estável + clique real; ver "Achados") e, na
    **F2-09**, `collectWsFrames(page)` — registra `page.on('websocket', ws =>
    ws.on('framesent', …))` ANTES do `goto` e devolve `{ frames: string[] }`
    (só frames de TEXTO do mux; prova o `watch` por `exchangeId`).
  - `btw-locale.mjs` (**novo na F2-09**) — `englishText(key)` extrai o texto EN
    de `src/client/locales.ts` para os oráculos (`btw.degraded.tool`,
    `btw.card.empty`), sem herdar o dicionário.
- **Fases em arquivo** (`scripts/e2e/phases/<nome>.mjs`): cada uma exporta
  `meta = { name, budgetMs }` (watchdog padrão 90 000 ms; `errors` usa 150 000;
  `cross-cancel`/`expanded`/`light`/`two-sessions` 120 000) e `run(h)`;
  `h = { browser, context, page, env, check, shot, trace, readMockLog,
  waitForMock, track, newPage }` e `env = { DSH_URL, E2E_ROOT, E2E_WS,
  E2E_SESSIONS_DIR, E2E_MOCK_LOG, OUT_DIR, DSH_CHECKOUT }` (`DSH_URL` com token
  nunca é impressa). O `ui-e2e.mjs` carrega a fase por **import dinâmico** e
  `finish()` grava `<OUT_DIR>/<fase>.report.json` (`checks`, `pageErrors`,
  `bootWarnings`, `consoleErrors`, `failedResponses`).
- **Lista ordenada:** `scripts/e2e/phases.txt` com **15 fases** (6 da F2-08 + 9
  da F2-09, na ordem do ROADMAP); `phases-contract.test.ts` exige `phases/` ⇔
  `phases.txt`, a **lista oficial das 15** na ordem e proíbe timer fixo em
  `lib/**`.
- **Runner:** `scripts/e2e/run-ui-suite.sh` (bash 3.2) — `setup-isolated-home.sh`
  + `with-server.sh` por fase, `summary.json` (ARRAY `{ phase, ok, checks,
  durationMs, pageErrors, bootWarnings }`), tabela, `summary: <ok>/<total>` e
  `total: <n> s` (exit 1 se alguma fase falhar).
- **Tempo real do relógio só em espera de condição** (`node:timers/promises`
  `delay` dentro de laço com timeout); nenhum `setTimeout(`/`waitForTimeout`/
  `sleep` fixo em `lib/**` (travado pelo `phases-contract.test.ts`).
- **Mock `e2e-mock` — acréscimo F2-09:** sentinela **`E2E_PARENT_EDIT`** no
  `BEHAVIORS.parent`: o passo 1 do pai emite `block-start` (tool-call `write`) +
  **30 `tool-call-delta`** com os argumentos
  `{"file_path":"e2e-note.txt","content":"E2E-EDIT-OK\n"}` fragmentados a
  **300 ms** + `block-end` + `finish tool-calls`; depois do `tool/result`
  responde `PARENT-FINISHED`. Janela de passo aberto ≈ **8,7 s** (medida: o
  `/btw` termina em ~320 ms dentro dela).
- **Contrato ADR-02 (b), releia AO VIVO** (`src/host/remote.ts:1-3`): o `start`
  é **unário** (RPC HTTP `POST /api/btw/start`, corpo
  `{type:'client-request',payload:{…clientRequestId…}}`); o `watch` é o
  **stream** do mux no WebSocket (`/api/remote.mux`, frames JSON
  `{"type":"open","endpoint":"btw/watch",…,"exchangeId":"bx_…"}`); e
  **abortar o `watch` NÃO aborta a troca** — o buffer continua no Host para
  retomada após reload/queda da portadora; a parada explícita é o unário
  `cancel` (`src/host/remote.ts:24-31`, regras 1-2 da F2-06). É o que a fase
  `reload` RL2′ e a fase `lan` LN3′ asserem (ver "Decisões e achados").
- **Integração pós-merge (`origin/main` `cc1c26d`, #43/#44):** durante a tarefa
  `origin/main` avançou (suíte de segurança adversarial e a resiliência
  operacional da F4-03: banner `btw-banner` + botão `btw-retry`). O merge trouxe
  `lib/` regenerado por #44; o `test:e2e:selftest` acusou a divergência
  esperada — `PLUGIN_TESTIDS` sem os 2 `data-testid` novos — e a integração foi
  feita NO ESCOPO DESTA TAREFA: `scripts/e2e/lib/btw-sel.mjs` (+`btw-banner`,
  `btw-retry`) e `test/e2e/selectors.test.ts` (renders `renderBanner`/
  `renderErrorRetry`). Depois do merge, as 3 execuções de aceite foram
  REEXECUTADAS do zero (é esta a matriz acima).
- **Segundo avanço de `origin/main` (`e558f00`, #45 — matriz de replay C1–C8,
  só `test/dsh/**` + fixtures):** merge feito antes de finalizar (`git merge
  --no-edit origin/main`, sem conflito, `lib/`/`src/`/`scripts/e2e/` intocados);
  `check:all` reexecutado na árvore final (**rc=0**, `test:dsh` 242/242) e uma
  **4ª execução de confirmação** de `pnpm run test:e2e:ui` feita depois do
  merge: `run: .../runs/20261205-032356-ui`, `summary: 15/15`, `total: 308 s`
  (wall 310 s), selftest 32/32 e mesma matriz (ver Artefatos).
- **`cwd` real do agente:** com o `DSH_HOME` isolado, a sessão nasce no
  workspace padrão `$E2E_ROOT/home/Documents/deepseek-harness/default-workspace`
  (config `workspace-controller.documentsDirectory` do `setup-isolated-home.sh`),
  **não** em `$E2E_WS`. As fases `parent-edit`/`tool-attempt` leem o `cwd` do
  1.º evento `session` do JSONL para o oráculo de MUNDO do arquivo/marcador.
- **Correções de infraestrutura da F2-08 (mantidas):**
  1. **Mock copiado para FORA do repo** (`$E2E_ROOT/tools/mock-llm.mjs`): um
     caminho dentro do repo faz o `client-modules` do DSH resolver a linha pelo
     `package.json` mais próximo e o shell ganha uma linha cliente
     `dsh-btw-sidecar` indevida (F0-10/risco #10). Roots reaproveitados têm o
     overlay regravado (idempotente).
  2. **`workspace-controller.documentsDirectory`** no overlay do perfil web ⇒ o
     workspace padrão do primeiro uso nasce em
     `$E2E_ROOT/home/Documents/…`, nunca em `~/Documents` (G2/G9; risco #11).
  3. **`readEvents` multi-frame:** o JSONL do DSH é um container de frames
     Zstandard **concatenados**; a API pública do Node descomprime só o 1.º
     frame. A lib escaneia a estrutura de frames (mesmo scanner do DSH) e
     IGNORA um frame final truncado; `zstd -dc` fica de último recurso.
  4. **`lastUserTextTail` (campo ADITIVO no log do mock):** o sufixo do `/btw`
     começa pelo framing fixo `<side-question-context>`; a pergunta fica FORA
     dos primeiros 200 chars. O mock grava também a cauda e o oráculo do fio
     confere o token nas duas pontas.
  5. **`STUB-ONLY` removido do `smoke`**; no lugar, "nenhum aviso `[dsh-btw]` no
     console depois que a shell renderiza". `PHASE=smoke`/`PHASE=discover`
     seguem verdes (5/5 e 1/1).
  6. **`turn/end.reason.kind`** é lido em `event.data.reason.kind` (forma medida
     no JSONL do DSH), não em `event.reason.kind`.

## Fases básicas (F2-08)

Convenções: "turno do pai" = `sendParent` sem sentinela + `PARENT-OK` +
`parentIdle`; `S0` = `stableLog` (3 leituras iguais) **depois** de
`settled(mock)`; `Q` = token único `E2E_Q_<fase><n>` que nunca pode aparecer no
log do pai; o tripwire de console reprova a fase com `pageerror` ou aviso
`[dsh-btw]`/`web boot: warning`/`connection lost`/`gap repair`/`discontinuous`.
Todas as fases exigem uma instância limpa (uma por fase; a F5-02 agrupa fases por
servidor).

### Mac mini — 2 execuções de `pnpm run test:e2e:ui` (evidência de aceite da F2-08, antes da mudança de ambiente)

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

`origin/main` avançou durante a tarefa F2-08; o merge foi feito e o E2E foi
reexecutado no Acer com o cliente novo. Foi o que pegou o achado do clique do
Stop. Comando: `E2E_ALLOW_ANY_ROOT=1 E2E_STATE_DIR=<local> pnpm run test:e2e:ui`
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
**`ℹ tests 1 178 · pass 1 178 · fail 0 · skipped 0`** (o merge de `origin/main`
durante a tarefa trouxe a resiliência operacional da F4-03 — `error-ui.ts`,
`resilience-ux.test.ts`, `error-ui.test.ts` etc. — e elevou a suíte de 1 067
para 1 178). Cobertura informativa do cliente (medida na F2-08): 237 testes
pass, `all files` 94,86 % de statements (sem limiar — a cobertura é relatada,
não é portão).

`pnpm run test:e2e:selftest` (offline; inclui `selectors.test.ts`,
`client-audit.test.ts`, `phases-contract.test.ts`, `sessions.test.ts`,
`mock-log.test.ts`): **`ℹ tests 32 · pass 32 · fail 0`** no Acer (31 da F2-08 + o
caso novo "lista oficial das 15 fases"). O `phases-contract.test.ts` prova
`phases/` ⇔ `phases.txt` (15 arquivos ⇔ 15 linhas), a ordem oficial
`basic, reopen, cancel, parent-running, hero, approval, cross-cancel,
parent-edit, expanded, tool-attempt, errors, light, reload, lan, two-sessions` e
o teto de `budgetMs` (1–150 s; `errors` = 150 s).

`pnpm run check:all` (Acer, `DSH_CHECKOUT` local, árvore FINAL pós-merge):
**rc=0** — build (typecheck + tsdown; host 122 ms / client 141 ms) +
`check:client-bundle` (**351,2 KiB**, exige `react`/`react/jsx-runtime`/`zod`) +
`pnpm test` (**1 178/1 178**) + `check:lib` (`lib/ == build fresco`) +
`check:typert` + `test:compat:range` (**22/22**) + `lint:banned` +
`test:contract` (**99/99**) + `test:dsh` (**242/242**, incluindo a matriz de
replay C1–C8 da #45, K4/K5 e o `drift do DSH`). O E2E de browser NÃO faz parte de `pnpm test`/`check:all`
(roda por `test:e2e:ui`).

## Fases avançadas (F2-09)

Resultado das 3 execuções de aceite: **9/9 fases PASS nas 3** (matriz em
"Estabilidade 3×"). Por fase, os oráculos e o que foi medido:

| Fase | Oráculos | Resultado (3×) |
|---|---|---|
| `cross-cancel` | CC1 pai em passo aberto + `/btw E2E_SLOW`: `btw-stop` ⇒ `aborted` do lateral ≤ 1000 ms **e** o pai termina sozinho não-abortado; CC1b `Esc` no cartão cancela o `/btw` e 1 `Esc` no compositor ≤ 300 ms depois NÃO para o pai (Stop segue visível, sem `turn/end` abortado); CC2 "Stop generating" do pai ⇒ `turn/end` aborted e o `/btw` continua (streaming, texto cresce, sem `aborted` do lateral) | PASS (10 checks): abortos **213–220 ms** (CC1), **167–188 ms** (CC2); intervalo do CC1b **32–33 ms** |
| `parent-edit` | PE1 pai em passo aberto (`E2E_PARENT_EDIT`) e `/btw` `done` antes do fim do turno (Stop visível no `done`); PE2 **R2** `sha256` do JSONL do pai idêntico durante o passo aberto e 0 `Q`; PE3 fio `messageCount === pai+1` + `prefixOk`; PE4 MUNDO: `e2e-note.txt` (cwd real da sessão) com `E2E-EDIT-OK` e `turn/end` não-abortado | PASS (8 checks): `/btw` done em **268–317 ms** na janela de ~8,7 s; msgs 7→8; arquivo `"E2E-EDIT-OK\n"` |
| `expanded` | ADR-07 ramo A (sidebar float): EX1 `btw-expand` ⇒ `[data-btw-expanded]` visível, `data-btw-session` = id da conversa, `data-btw-surface="sidebar-float"`, MESMO texto do cartão, 0 `[role=dialog][aria-modal]`; EX2 pergunta pendente ⇒ o expandido cede (invisível) e o foco sai; EX3 Skip ⇒ volta com o mesmo texto e o `activeElement` é o compositor; EX4 `Esc` no expandido ocioso fecha; EX5 com o pai rodando: `Esc` do expandido (preventDefault) + 1 `Esc` no compositor ≤ 300 ms NÃO para o pai | PASS (10 checks): dialogs 0; cessão+retorno ok; `Esc` do expandido com `preventDefault=true`; intervalo **32–38 ms** |
| `tool-attempt` | TA1 `E2E_TOOL` ⇒ `data-btw-state="degraded"` e `btw-degraded` com o texto EN real de `btw.degraded.tool`; TA2 **R4 de MUNDO**: `BTW_TOOL_RAN.marker` ausente (cwd real + `$E2E_WS`), JSONL do pai idêntico, 0 `tool/call` novo, 1 só lateral; TA3 pai segue funcional, sem `btw-stop`, compositor livre | PASS (7 checks): texto `"This question needs tools. Press f to continue in a sub-agent."`; marcador ausente; tool/call 0→0 |
| `errors` | ER1 `E2E_ERR401` ⇒ `error` + `btw-error` com `data-code="btw/provider"`, **1** request (AUTH sem retry), texto sem `Q` e sem stack; ER2 `E2E_ERR503` (1×) ⇒ **2** requests e `done`; ER3 `E2E_ERR429` (1×) ⇒ 2 requests e `done`; ER4 `E2E_ERR503_ALWAYS` ⇒ `error` ≤ 60 s com **4** requests (retries esgotados); ER5 `/btw` normal depois ⇒ `done`, R2 idêntico ao `S0`, 0 `Q`, pai funcional | PASS (11 checks): 1/2/2/4 requests; ER4 em **301 ms**; code `btw/provider` |
| `light` | 2 contextos (`dark`/`light`): em cada um "New session", turno do pai, `/btw`, `done`, screenshot; `body[data-ds-dark-theme]` ALTERNA; contraste WCAG do texto de `btw-answer` contra o fundo efetivo ≥ 4,5 nos dois; cor do texto difere; 0 `slot entry crashed` | PASS (8 checks): **dark 15,03:1** (`rgb(249,250,251)` sobre `rgb(35,35,36)`), **light 18,90:1** (`rgb(15,17,21)` sobre `rgb(255,255,255)`) |
| `reload` | RL1 após `done`, `page.reload()` ⇒ cartão ausente, compositor operante, `/btw` vazio reabre a última troca (F3-01 integrada; hidratação assíncrona do Thread do Host — ramo medido `reopened`) e `/btw` novo ⇒ `done`; RL2′ (contrato ADR-02 (b)): `/btw E2E_SLOW` em `streaming` + reload ⇒ cartão ausente, **a troca NÃO é abortada** e termina sozinha no Host (`finished stop` em ≈ 14,79 s), o resultado é **retomável** por `/btw` vazio (reabre com `SLOW-…`) e o JSONL do pai fica idêntico (R2) | PASS (9 checks): `finished=stop` em **14 736–14 815 ms**; `aborted=false`; retomada ok; sha idêntico |
| `lan` | HTTP de LAN simulado (`delete Crypto.prototype.randomUUID`): LN1 simulação ativa e o app abre; LN2 pai + `/btw` `done`, 0 pageerror; LN3′ (contrato ADR-02 (b)): `clientRequestId` `btw-<uuid v4>` no **corpo HTTP da RPC unária `start`** (`método btw/start`), 2.º `/btw` com id DISTINTO, e `collectWsFrames` prova que o WS do mux carrega o `watch` do `/btw` por `exchangeId` (`btw/watch`, `bx_…`); LN4 R2 | PASS (8 checks): ids `btw-29106f39-…` e `btw-0d049a03-…` (RUN1); `btw/start`; `btw/watch` com 2 `bx_…` distintos; sha idêntico |
| `two-sessions` | 2 páginas do mesmo servidor: TW1 sessões distintas (`sessionIdOf(A) !== sessionIdOf(B)`); TW2 `Promise.all` de 2 `/btw E2E_SLOW`: as duas em `streaming` ao mesmo tempo, mock com 2 laterais SEM `finished` (concorrência real), cada `btw-question` só com o SEU token, `data-btw-session` da própria página e `prefixOk` casa cada lateral com o pai da SUA sessão e não com o da outra; TW3 Stop em A ⇒ `aborted` só do TS1 ≤ 1000 ms, B cresce e termina `done` sem `aborted`; TW4 R2 nas duas sessões | PASS (9 checks): laterais 2 `[null,null]`; Stop A **205–218 ms**; B `done` (13→469 B); shaA/shaB idênticos |

## Estabilidade 3×

**3 execuções SEGUIDAS e SEQUENCIAIS** de `pnpm run test:e2e:ui` no Acer (nunca
em paralelo: portas e estado compartilhados), cada uma com 15 fases em instância
limpa. Critério: exit 0, 15/15 `ok`, ≤ 900 s, `pageErrors`/`bootWarnings` vazios
e matriz fase × execução IDÊNTICA (mesmos checks, mesmos resultados).

| Fase | RUN 1 (`20261205-030616-ui`) | RUN 2 (`20261205-031131-ui`) | RUN 3 (`20261205-031640-ui`) |
|---|---|---|---|
| `basic` | PASS 8/8 · 14 s | PASS 8/8 · 15 s | PASS 8/8 · 16 s |
| `reopen` | PASS 8/8 · 16 s | PASS 8/8 · 16 s | PASS 8/8 · 15 s |
| `cancel` | PASS 11/11 · 19 s | PASS 11/11 · 18 s | PASS 11/11 · 18 s |
| `parent-running` | PASS 11/11 · 39 s | PASS 11/11 · 40 s | PASS 11/11 · 40 s |
| `hero` | PASS 9/9 · 16 s | PASS 9/9 · 15 s | PASS 9/9 · 15 s |
| `approval` | PASS 9/9 · 14 s | PASS 9/9 · 15 s | PASS 9/9 · 14 s |
| `cross-cancel` | PASS 10/10 · 29 s | PASS 10/10 · 28 s | PASS 10/10 · 28 s |
| `parent-edit` | PASS 8/8 · 23 s | PASS 8/8 · 22 s | PASS 8/8 · 22 s |
| `expanded` | PASS 10/10 · 15 s | PASS 10/10 · 15 s | PASS 10/10 · 15 s |
| `tool-attempt` | PASS 7/7 · 14 s | PASS 7/7 · 15 s | PASS 7/7 · 14 s |
| `errors` | PASS 11/11 · 17 s | PASS 11/11 · 16 s | PASS 11/11 · 16 s |
| `light` | PASS 8/8 · 16 s | PASS 8/8 · 14 s | PASS 8/8 · 15 s |
| `reload` | PASS 9/9 · 31 s | PASS 9/9 · 31 s | PASS 9/9 · 31 s |
| `lan` | PASS 8/8 · 16 s | PASS 8/8 · 14 s | PASS 8/8 · 15 s |
| `two-sessions` | PASS 9/9 · 33 s | PASS 9/9 · 33 s | PASS 9/9 · 33 s |
| **resumo** | **15/15** · 312 s | **15/15** · 307 s | **15/15** · 307 s |
| **pageErrors / bootWarnings** | 0 / 0 | 0 / 0 | 0 / 0 |

Execuções de aceite (todas as 3 em sequência, SEM paralelismo; uma instância
limpa por fase): `RUN1` `run: .../runs/20261205-030616-ui` · `RUN2`
`.../runs/20261205-031131-ui` · `RUN3` `.../runs/20261205-031640-ui` —
`summary: 15/15` e `total: 312 s / 307 s / 307 s` (limite 900 s; parede medida
via `pnpm run test:e2e:ui`: 315/310/309 s, incluindo `check:lib` + selftest);
`pnpm run test:e2e:selftest` **32 pass · 0 fail** em cada execução;
`pageErrors=0` e `bootWarnings=0` em todos os 45 relatórios de fase.

Matriz **idêntica** nas 3 execuções: 15/15 fases PASS, mesmos conjuntos de
checks e mesmos totais de checks por fase (basic 8, reopen 8, cancel 11,
parent-running 11, hero 9, approval 9, cross-cancel 10, parent-edit 8, expanded
10, tool-attempt 7, errors 11, light 8, reload 9, lan 8, two-sessions 9 = **136
checks**) e `pageErrors=0`/`bootWarnings=0` em todos os relatórios. **0 flake**
entre as execuções.

## Medições

| Medida | Valor medido (Acer) |
|---|---|
| **Cancelamento do `/btw` (Stop/Esc)** | `cross-cancel` CC1 Stop→`aborted` do mock **213–220 ms**; CC2 **167–188 ms**; `two-sessions` Stop em A **205–218 ms** (limites 1000 ms) |
| **`Esc` do cartão não para o pai** | intervalo cartão→compositor **32–33 ms** (≤ 300 ms), Stop visível depois, 0 `turn/end` abortado |
| **`Esc` do expandido não para o pai** | intervalo **32–38 ms**, `defaultPrevented=true` no `Esc` do expandido, Stop visível depois |
| **`/btw` em passo aberto do pai** | `parent-edit` PE1: `done` em **268–317 ms** com a janela de write de ~8,7 s; `parent-running` p1: ~0,3 s |
| **Aborto após `reload`** | **não aborta por desenho (ADR-02 (b))** — o lateral `E2E_SLOW` termina sozinho no Host: `finished stop` em **14 736–14 815 ms** após o pedido (≈ 250 ms × 60 deltas), `aborted=false`; R2 idêntico e resultado retomável por `/btw` vazio. O literal "`aborted` ≤ 5000 ms" da spec F2-09 é ❌ por desenho (escrita para o transporte (a)) |
| **Retries do `errors`** | `E2E_ERR401` (AUTH) **1** request; `E2E_ERR503` e `E2E_ERR429` (falham 1×) **2** requests cada + `done`; `E2E_ERR503_ALWAYS` **4** requests (1+3 retries do `BtwCore`) e `error` terminal em **282–330 ms** |
| **Contraste (`light`)** | **dark 15,03:1** (`rgb(249,250,251)` sobre `rgb(35,35,36)`); **light 18,90:1** (`rgb(15,17,21)` sobre `rgb(255,255,255)`) — ambos ≥ 4,5 |
| **Clique em Stop no cartão** | `clickWhenStable` usado em todas as fases (foco + caixa estável + clique real); medido: **0 cliques perdidos** nas 3 execuções |
| **Duração por fase** | basic 14–16 s, reopen 14–16 s, cancel 18–19 s, parent-running 38–40 s, hero 15–16 s, approval 14–15 s, cross-cancel ~29–30 s, parent-edit ~22 s, expanded ~15 s, tool-attempt ~15 s, errors ~16 s, light ~15 s, reload ~31–32 s, lan ~14–16 s, two-sessions ~33 s; **total da suíte 307–312 s** |

## Decisões e achados

### Decisão de contrato: RL2′/LN3′ no transporte `(b)` do ADR-02 (impacto no F2-GATE/F5-RC)

A spec da F2-09 (linhas 7104-7111) foi escrita para o transporte **(a)** (`ask`
em stream único). O **ADR-02 ACEITO no F0-GATE** é o **(b)**: `start` unário +
`watch` em stream + `cancel` (`docs/adr/0002-entrega-typert.md`; o prompt da
F2-01 já avisava: *"as F2-01…F2-08 foram escritas para (a)"*). Medido no Acer:

- **RL2 literal ❌ por desenho**: `page.reload()` fecha o WebSocket e o mux do
  DSH aborta o `watch`, mas isso **não** aborta a troca: o `start` unário já
  iniciou o `BtwCore.ask` no Host e o buffer é retomável
  (`src/host/remote.ts:24-31`, regras 1-2: *"abortar o `watch` encerra o
  iterador, libera os listeners e **não** aborta a troca — o buffer continua no
  Host para a retomada após reload/queda da portadora; a parada explícita é o
  unário `cancel`"*). Evidência: run `20261205-025016-ui/reload` (e as 3 de
  aceite) — mock sem `aborted`, `finished stop` em **14 791 ms** e o resultado
  retomado por `/btw` vazio. **RL2′ ✅** assere o contrato vigente: cartão
  ausente após reload, R2 preservado, troca termina sozinha e é retomável.
- **LN3 literal ❌ por desenho**: sob `(b)`, o `clientRequestId` viaja no corpo
  HTTP da RPC unária `start` (`packages/client/connection/src/client/rpc.ts`
  monta `{type:'client-request',rpcId,method,payload}`; método medido:
  `btw/start`), e o WS carrega o `watch` por `exchangeId`. **LN3′ ✅** assere o
  id `btw-<uuid v4>` (F2-07 segue válido) no corpo do `start`, a distinção entre
  2 perguntas e o `watch` (`btw/watch`, `bx_…`) nos frames de texto via
  `collectWsFrames`.

Ressalva para o **F2-GATE/F5-RC**: o texto do ROADMAP F2-09 deve ser emendado
nesses dois oráculos (sem tocar no produto); o valor de segurança que o RL2
original procurava (não prender o slot de concorrência até o watchdog) está
coberto pela asserção de que a troca **termina sozinha** (medido 14 791 ms) e
pela política de saída de tela da F2-06 (`New session` ⇒ `aborted` ≤ 3 s, fase
`cancel` D).

### Decisões observadas nas fases avançadas

- **`hero` — caminho da recusa:** toast `[role="alert"]` do compositor com o
  texto EN de `btw.error.noHeader`; o rascunho é retido e o cartão NÃO abre
  (nenhum caminho de cartão de erro foi usado).
- **`expanded` — ramo do ADR-07:** **sidebar float** (`data-btw-surface=
  "sidebar-float"`, `btw-expand` presente, 0 `role="dialog"`); cede à pergunta
  pendente e VOLTA com o mesmo texto, devolvendo o foco ao compositor (o
  `restoreComposerFocus` da F2-05 é observável no browser).
- **`reload` — reabrir após `reload`:** o Host guarda o fio (F3-01 integrada,
  `persistence=memory`); `/btw` vazio depois do reload REABRE a última troca
  (`ramo=reopened`, mesmo texto `BTW-ANSWER-3`, sem pedido novo ao mock). A
  hidratação é ASSÍNCRONA (não leia o cartão no 1.º frame visível).
- **`lan` — limites da simulação:** remover `Crypto.prototype.randomUUID`
  reproduz o único sintoma que importa ao plugin (HTTP de LAN sem UUID nativo);
  o loopback do Chromium continua contexto seguro para as demais APIs. A LAN
  real (IP não-loopback) fica no checklist manual da **F5-RC**. O DSH abriu
  normalmente sem o UUID nativo (não é defeito do DSH).
- **`hasSessionId` conforme ADR-04:** os pedidos laterais medidos têm
  `hasSessionId=false` (política D1) nas fases básicas/avançadas (R3 no fio).
- **`errors`:** o `data-code` exibido é `btw/provider` para AUTH/`SERVER`/
  `RATE_LIMIT` (F1-08); o texto do erro não ecoa a pergunta nem stack
  (mensagem localizada + `hint` do Host de 1 linha).
- **`write` no passo aberto do pai:** a ferramenta roda no **cwd da sessão**
  (`…/home/Documents/deepseek-harness/default-workspace`), não em `$E2E_WS`; o
  oráculo de MUNDO lê o `cwd` do header do JSONL (as 2 fases usam isso).
- **Clique do Stop pode ser perdido (achado da F2-08, mantido).** Com o cartão
  mais alto, o `mousedown` foca o botão e o scroll do foco move o cartão entre
  `mousedown` e `mouseup`. Cura NO TESTE: `clickWhenStable`. Fica registrado
  como **risco de UX do produto**.

### Achados e limites herdados da F2-08

- **`b5` e o `+1`:** na fase `basic` o pedido lateral tem `+2` mensagens em
  relação ao pai (o pai da F0-06 já carrega mensagens de contexto); o `+1`
  exato é o oráculo do `parent-running` p3 (passo aberto). O critério "prefixo +
  sufixo" é o `prefixOk` byte-a-byte nas duas fases.
- **Chromium no Mac:** a revisão esperada pelo `playwright-core@1.62.1` não
  estava no `PLAYWRIGHT_BROWSERS_PATH` do Mac ⇒ fallback `channel:'chrome'`
  (F0-GATE risco #9); no Acer o Chromium 1234 está presente. Nada foi instalado.
- **`zstdDecompressSync` só lê o 1.º frame** do container do DSH (medido); ver a
  correção no `readEvents` acima. O `sessions.test.ts` fixa a regressão.
- **Tema claro/escuro e reload** eram pendências da F2-08; entregues nesta
  tarefa (`light`, `reload`).

## Flakes corrigidos

Nenhum *flake* sobrou nas 3 execuções de aceite (matriz idêntica). As correções
abaixo foram feitas DURANTE a validação, sempre na causa (barreira de
estado/arquivo ou oráculo), nunca com `retry`/`sleep`/limite relaxado:

| # | Causa observada | Correção |
|---|---|---|
| 1 | `cross-cancel` CC1b: a 1.ª submissão de uma sessão nova leva `<system-reminder>` e o `sendParent` reenvia ⇒ existe um `turn/end` `completed` da tentativa anterior, e o check exigia "zero turn/end" | O oráculo passou a ser **não ABORTAR** (Stop visível + nenhum `reason.kind=aborted`), que é a regra real |
| 2 | `parent-edit` PE4: `e2e-note.txt` não estava em `$E2E_WS` | O agente nasce no workspace padrão do home isolado; a fase lê o `cwd` do header `session` do JSONL (oráculo de MUNDO correto) |
| 3 | `tool-attempt` TA2: o marcador `BTW_TOOL_RAN.marker` poderia existir no cwd REAL e o check olhava só `$E2E_WS` (falso-verde) | Confere o marcador no cwd da sessão **e** em `$E2E_WS` |
| 4 | `two-sessions` TW1: a 2.ª página abria na MESMA sessão mais recente do servidor | "New session" forçado e espera do id DIFERIR (até 2 tentativas); TW2 identifica o pedido do pai por ORDEM (A antes do boot de B) + `prefixOk` (o `lastUserText` do pai é o `<system-reminder>`) |
| 5 | `reload` RL1: o cartão fica visível OCIOSO antes da hidratação assíncrona do fio do Host | Espera o texto da troca anterior chegar; o ramo medido passou a ser `reopened` |
| 6 | `reload` RL2: oráculo literal (a) inalcançável sob o ADR-02 (b) | RL2′ no contrato (b) — troca termina sozinha/retomável + R2 + cartão ausente (divergência documentada) |
| 7 | `lan` LN3: `clientRequestId` não está nos frames WS (é corpo de RPC unária) e outros `*/watch` do shell não têm `exchangeId` | LN3′ coleta corpos POST (método `btw/start`) + filtra `btw/watch` nos frames WS; `collectWsFrames` mantido |
| 8 | `reload` RL2 (intermediário): `terminalOf` usado sem import no módulo da fase — `waitFor` engolia a exceção e esperava o timeout | Import corrigido; relatório voltou a medir o terminal do mock |
| 9 | `light`: "New session" podia não existir na página | Clique só quando o botão existe (hero) |
| 10 | Pós-merge #44: `PLUGIN_TESTIDS`/renders sem `btw-banner`/`btw-retry` ⇒ `test:e2e:selftest` falhava | `PLUGIN_TESTIDS` e `selectors.test.ts` sincronizados com o markup novo (+2 renders); selftest 32/32 |

## Artefatos

- **Acer (execuções de aceite):** `/home/ondokai/Projects/dsh-plugin-btw.e2e/state/f2-09/runs/20261205-030616-ui/`, `.../20261205-031131-ui/` e `.../20261205-031640-ui/` (RUN1–RUN3 da matriz), além das rodadas de depuração `<carimbo>-ui/` — `summary.json`, `<fase>/out/<fase>.report.json` (checks, pageErrors, bootWarnings, consoleErrors, failedResponses), PNGs (`<fase>-*.png`, `light-dark.png`, `light-light.png`) e `server.log` 0600 (contém o token: **fica fora da checagem e nunca é lido**).
- **Logs das execuções de estabilidade:** `/home/ondokai/Projects/dsh-plugin-btw.e2e/state/f2-09-stability/run{1,2,3}.log` (+ `status.txt` com `RUN<n>_RC` e duração de parede), `run-confirm.log` (4.ª execução, pós-merge final), `check-all.log` e `check-all2.log` (check:all na árvore final); logs das rodadas de depuração em `.../f2-09-group{1..4}.log`, `.../f2-09-baseline{,2}.log` e `.../f2-09-postmerge.log`.
- **Gate de segredos:** `grep -rEl "token=" "$RUN"/*/out "$RUN/summary.json"` ⇒ **0 arquivos** (o `E2E_SERVER_LOG` 0600 fica FORA e nunca é lido). Nenhum artefato em disco interno do Acer fora do workspace/estado local; nada no Mac mini.
- **Smoke/discover (F0-06):** `PHASE=smoke` 5/5 e `PHASE=discover` 1/1, verdes.
