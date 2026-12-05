# Porta F2 — Transporte Typert e superfície Web/Desktop funcionando

## Veredito

**APROVADA** em 2026-12-05 · gate no commit `c03a1a3` (main, com F2-09 e F5-05) · DSH do checkout `dsh-v0.2.3-alpha.3` (`841f76d3c5`; o checkout do Acer tem +1 commit local de CSS, irrelevante) · **F3 liberada** (F2-GATE é pré-requisito do F3-GATE).

> **Ambiente.** Por instrução do titular em 2026-12-05 (*"não rode mais no macmini"*), todas as provas deste gate foram **executadas no Acer** (Linux 7.2.2 CachyOS, node v24.19.0, pnpm 11.23.0, `DSH_CHECKOUT=/home/ondokai/Projects/deepseek-harness`, Chromium/Playwright revisão **1234** local). O DSH em execução no Acer não foi tocado. A única alteração em relação ao texto original do gate é a adaptação dos dois oráculos do E2E (`RL2`/`LN3`) ao **transporte (b) do ADR-02 ACEITO**, decidida pelo lead no F0-GATE/F2-09 e registrada abaixo.
>
> **Entrada obrigatória:** `docs/gates/F1-GATE.md` = **APROVADA** (K2_OPEN/K3/K4/K5/K8) — conferido antes de qualquer execução.

## Checklist

| # | Critério / suíte | Comando (Acer; `DSH_CHECKOUT=…`) | Resultado | Evidência colada (resumo) |
|---|---|---|---|---|
| 1 | **C1 — não bloqueante com `bash`** | `node --test test/integration/non-blocking.test.ts` + fase `parent-running` do E2E | **PASS** | N1–N8: `tests 8 · pass 8 · fail 0 · skipped 0`; fase `parent-running` **11/11 checks**; `done` do /btw antes do `turn/end` do pai; fila vazia; JSONL idêntico; `+1` no fio |
| 2 | **C1 — não bloqueante com edições** | fase `parent-edit` do E2E + N2 | **PASS** | fase `parent-edit` **8/8**; `/btw` done em 268–317 ms; `BTW_TOOL_RAN.marker` ausente no cwd real e em `$E2E_WS`; 0 `tool/call` novo |
| 3 | **C2 — Stop/Esc → abort do adaptador** | `node --test test/client/cancel.test.ts` + fases `cancel`/`cross-cancel` | **PASS** | `cancel` K1–K7 `tests 7 · pass 7 · fail 0 · skipped 0`; E2E `cancel` **11/11** (Stop→aborted **57–211 ms**, Esc→aborted **5–11 ms**, New session→aborted **189–216 ms**); `cross-cancel` **10/10** (lateral aborted **213–220 ms**; parar o pai não cancela o /btw e vice-versa); N4/N7/N8: abort→fim **0,4 / 0,5–0,9 / 1,4 ms** |
| 4 | **C2 — reload/aba** | fase `reload` (oráculo **RL2′**, ADR-02 (b)) | **PASS (RL2′)** | cartão ausente após reload; R2 (`sha256` idêntico); troca **não abortada** e `finished stop` em **14 736–14 815 ms**, retomável por `/btw` vazio. Literal original "aborted ≤ 5 s" = **❌ por desenho** (spec escrita para o transporte (a); ver Riscos) |
| 5 | **R1 — não bloqueante (nível de composição)** | `non-blocking.test.ts` N1/N2 | **PASS** | `/btw` responde em paralelo enquanto o pai executa ferramenta longa/passo *streaming*; inbox/status/log do pai intactos; 1 pedido no mock sem `tool_use`/`tool_result` |
| 6 | **R2 — zero escrita na sessão-pai (JSONL)** | fases `basic`, `parent-running`, `parent-edit`, `tool-attempt`, `two-sessions` | **PASS** | `sha256` do JSONL do pai **idêntico antes/depois** nas 5 fases; **0** ocorrências do token de pergunta; **0** eventos `command/*` |
| 7 | **R4 — sem ferramentas** | fase `tool-attempt` + `test/dsh/invariants-no-tools.test.ts` | **PASS** | `tool-attempt` **7/7**: 0 execuções, 0 `tool/call` novo, `degraded:'tool-call-attempt'`, `tools` do lateral = pai; invariantes R4 `3/3` (herdados do F1-GATE) |
| 8 | **N2 — sem rota HTTP ad-hoc** | `git grep -nE "registerRoute\|createServer\|app\.(get\|post)" -- src` + check `b6` da fase `basic` | **PASS** | `git grep` **sem saída**; fase `basic` check `b6` verde (nenhuma rota fora de `/api/`) |
| 9 | **N5 — autorização por sessão** | `node --test test/integration/authz.test.ts` | **PASS** | A1–A8 `tests 8 · pass 8 · fail 0 · skipped 0`; owner sem `decide`, peer negado nos 7 métodos, revogação dinâmica, isolamento |
| 10 | **N6 — superfícies (dock/expanded/cessão)** | fases `hero`, `approval`, `expanded`, `light` | **PASS** | `hero` 9/9; `approval` 9/9 (cartão cede e volta com o mesmo estado); `expanded` 10/10 (`data-btw-surface="sidebar-float"`, devolve foco ao compositor); `light` 8/8 (contraste 15,03:1 dark / 18,90:1 light ≥ 4,5) |
| 11 | **Remote: handlers/superfície/descritor** | `node --test test/integration/remote-{handlers,surface,descriptor}.test.ts` | **PASS** | `17/17` + `10/10` + `5/5`, todos `fail 0 · skipped 0` (7 endpoints, `watch` com `signal` por último, codec dos 7 `kind`s) |
| 12 | **Suítes do cliente (expanded/ordem/ids)** | `node --test test/client/{expanded,source-order,ids}.test.ts` | **PASS** | `16/16` + `8/8` + `4/4`, todos `fail 0 · skipped 0`; ids `btw-<uuid v4>` sem `crypto.randomUUID` |
| 13 | **`check:all` completo** | `DSH_CHECKOUT=… pnpm run check:all` | **PASS** (`rc=0`) | principal `ℹ tests 1178 · pass 1178 · fail 0 · skipped 0`; compat `22/22`; contrato `99/99`; `test:dsh` `242/242`; `check-lib: lib/ == build fresco`; `check:typert: 7 artefatos em dia`; client bundle 351,2 KiB |
| 14 | **E2E 3× sequenciais** | `pnpm run test:e2e:ui` (3×) | **PASS** | 3 execuções **sequenciais** (`pnpm run test:e2e:ui`): **15/15 fases, 136/136 checks em cada**, `pageErrors=0` e `bootWarnings=0`, matriz **idêntica** nas 3 (0 *flake*), suíte **307/306/307 s** (parede 309/309/309 s, limite 900 s). `summary.json` em `dsh-plugin-btw.e2e/state/f2-gate/runs/{20261205-034744,035254,035802}-ui` |
| 15 | **K8 (cobertura)** | `node --experimental-test-coverage --test-coverage-include='src/host/**/*.ts' --test-coverage-lines=85 …` | **PASS** | `ℹ tests 1102 · pass 1102 · fail 0`; all files **94,60% linhas**; `snapshot.ts` **100/100/100**; `authz.ts` 100/100; `remote.ts` 57,91% linhas (contrato do Remote provado por T4/e2e — ver Riscos) |

## Números

| Item | Valor medido |
|---|---|
| DSH (checkout) | `dsh-v0.2.3-alpha.3`, commit `841f76d3c5` (+1 commit local de CSS no Acer) |
| Plugin (gate) | `c03a1a3` (main) |
| Node / pnpm | v24.19.0 / 11.23.0 |
| Playwright / Chromium | `playwright-core` do lockfile; **Chromium revisão 1234** (`~/.cache/ms-playwright`) |
| `check:all` | 1178 (principal) + 22 (compat) + 99 (contrato) + 242 (`test:dsh`) — `fail 0`, `skipped 0` |
| K8 | `src/host/**` 94,60% linhas; `snapshot.ts` 100% ramos; `authz.ts` 100% |
| K4 (mutações do pai) | **0** (44 casos `parent_mutations=0` herdados do F1-GATE; R2 idêntico em 5 fases reexecutadas) |
| Abort lateral (Stop/Esc) | **57–220 ms** (Stop 57–218; Esc 5–11); limite 1000 ms |
| ACK do `accepted` (cliente) | **28–35 ms** (F2-08) — referência K6: p95 53,7 ms ≤ 150 ms (F5-05) |
| E2E | 15 fases, **136 checks**; 15 fases × 3 execuções (03:47–04:03), 136 checks/execução, **306–307 s** de suíte; 1.ª tentativa do gate falhou em 0 s por `E2E_STATE_DIR` ainda apontar para o estado do Mac — reexecutado com estado local (`E2E_ALLOW_ANY_ROOT=1`, ver Nota de ambiente), não é *flake* de produto |
| K6 (transporte, F5-05) | ACK p95 mediana **53,7 ms** ≤ 150; host p95 0,48/2,06/4,32 ms |

## Flake log

| Execução | Início | Fases | Checks | Falhas | pageErrors / bootWarnings | Suíte (s) | Assinatura da matriz |
|---|---|---|---|---|---|---|---|
| RUN 1 (`20261205-034744-ui`) | 03:47:42 | **15/15** | **136/136** | 0 | 0 / 0 | 307 | `basic:1:8 · reopen:1:8 · cancel:1:11 · parent-running:1:11 · hero:1:9 · approval:1:9 · cross-cancel:1:10 · parent-edit:1:8 · expanded:1:10 · tool-attempt:1:7 · errors:1:11 · light:1:8 · reload:1:9 · lan:1:8 · two-sessions:1:9` |
| RUN 2 (`20261205-035254-ui`) | 03:52:52 | **15/15** | **136/136** | 0 | 0 / 0 | 306 | idem RUN 1 |
| RUN 3 (`20261205-035802-ui`) | 03:58:02 | **15/15** | **136/136** | 0 | 0 / 0 | 307 | idem RUN 1 |

**Matriz idêntica nas 3 execuções** (`MATRIZ_IDENTICA=true`), 0 *flake*. Nota: a primeira tentativa do gate terminou `rc=3` em ~1 s porque o script E2E herdava `E2E_STATE_DIR=/Volumes/Ext2TB/...` (caminho do Mac, inexistente no Acer) — **não** é flake de produto (0 fases executadas); reexecutado com `E2E_STATE_DIR` local, conforme `docs/validation/f2-smoke.md`.

## Nota de ambiente

O ROADMAP descreve o gate executando no Mac mini. Por instrução do titular (2026-12-05), **tudo foi executado no Acer**, com os adaptadores documentados em `docs/validation/f2-smoke.md`: `DSH_CHECKOUT=/home/ondokai/Projects/deepseek-harness`, `E2E_ALLOW_ANY_ROOT=1` e `E2E_STATE_DIR=/home/ondokai/Projects/dsh-plugin-btw.e2e/state/f2-gate`. O DSH em execução no Acer não foi tocado. Nenhum limiar foi afrouxado.

## ADRs

| ADR | Status | Mudou nesta fase? | Nota |
|---|---|---|---|
| **0002** Entrega Typert | ✅ Aceito — Plano A + transporte **(b)** (`start`/`watch`/`cancel`) | **não** (decisão do F0-07/F0-GATE) | F2-01 implementou (b); o E2E validou o contrato (b) em `lan`/`reload` |
| **0004** Política de `sessionId` | ✅ Aceito — **D1 (omitir)** | **não** | R2 preservado; `pass-and-exclude` coberto nos testes do Remote |
| **0007** Superfícies de UI | ✅ Aceito — cartão no dock + **sidebar float** | **não** | `hero`/`approval`/`expanded`/`light` confirmam |

## Riscos residuais

| # | Risco | Evidência / impacto | Mitigação | Dono |
|---|---|---|---|---|
| 1 | **Serviços de cliente fora do catálogo público** (`inputTriggers`, `sidebarRight`, `uiSession`) | F2-05/F2-09: funcionam no alpha.3, mas não são API pública estável | `compat` detecta e degrada com 1 aviso; `inject` final medido; revalidar por tag | F4-04/F5-RC |
| 2 | **Ordem de fontes**: fonte `command` registrada antes e **rejeitando** bloqueia o `/btw` colado (o chip/Espaço é imune) | F2-03 W7b, `source-order` SO2/SO3 | documentado no E2E/docs; README deve orientar desativar um dos dois | F5-06 |
| 3 | **Q13 (abort do Gateway)** e plano A/B do Typert | F0-07: o Gateway **não** aborta o `signal` ao concluir normalmente; `cancel` explícito é necessário | F2-01 implementou `cancel` explícito; E2E `cancel`/`cross-cancel` provam a propagação | F2-01 (feito) |
| 4 | **Superfície do expandido**: sidebar float depende de `sidebarRight.openContent(...)`; overlay é a alternativa | F2-05 E6/E7; `expanded` 10/10 | fallback overlay documentado; troca exigiria atualizar ADR-07 e o E2E | F2-05/F5-RC |
| 5 | **Fase "por pouco"**: `reload` leva ~14,7 s para o Host finalizar a troca com o `watch` abortado | F2-09 RL2′ medido | comportamento do contrato (b) documentado; UI não depende do abort | F5-RC |
| 6 | **1.º clique no Stop pode ser perdido** por reflow do cartão (achado F2-08) | 3 execuções E2E com `clickWhenStable`: 0 cliques perdidos | correção de produto sugerida à F3/F4 (pointerdown/estabilização da caixa); hoje mitigado no teste | F3/F4 (backlog) |
| 7 | **`remote.ts` com cobertura de linhas menor no recorte unit/integration/dsh (57,91%)** | contrato do Remote é exercitado por T4, `remote-*.test.ts` e E2E | K8 global ≥ 85% cumprido; cobertura de transporte é do F5-05/E2E | F5-RC |
| 8 | **Checklist manual Web (W1,W2,W3,W4,W8,W9,W10) pendente** | `hitl: none` neste gate; PASSO 4 exige interação humana | registrado como **pendente (vai para o F5-RC)**, sem bloquear a F3 | F5-RC |

## Tarefas afetadas

**Nenhuma tarefa reaberta** — todos os critérios da Fase 2 foram cumpridos. Os itens abaixo **não** reabrem tarefas, mas geram ação na Fase 3/5:

| Item | Tarefa | Ação |
|---|---|---|
| Oraculo `reload`/`lan` do E2E escrito para o transporte (a) | F2-09 (feito) / **emenda textual no ROADMAP** | registrar a emenda RL2′/LN3′ no §9 da F2-09 na próxima revisão do texto (não altera o contrato (b) nem o produto) |
| Primeiro clique no Stop (reflow) | **F3/F4 backlog** | estabilizar a caixa do cartão em `pointerdown` antes do clique (proposta registrada; mitigado no E2E com `clickWhenStable`) |
| Serviços de cliente fora do catálogo | F4-04/F5-RC | revalidar a matriz de compatibilidade após cada tag nova |
| Checklist manual Web | F5-RC | executar W1–W4/W8–W10 com o titular no RC |

## Decisões do titular

| # | Pergunta | Resposta / estado |
|---|---|---|
| 1 | Ambiente de execução do roadmap (Mac × Acer) | **2026-12-05: executar localmente no Acer**; o macmini não é mais usado e o DSH em execução não é tocado. Registrado no F1-GATE e aqui. |
| 2 | Oráculos `reload`/`lan` escritos para o transporte (a) | **Decisão do lead (delegada):** asserir o contrato **ADR-02 (b)** como **RL2′/LN3′**, com a divergência da spec documentada em `docs/validation/f2-smoke.md` — **não é relaxamento**: o contrato vigente é (b). |
| 3 | Checklist manual Web W1–W4/W8–W10 (PASSO 4) | **Pendente (vai para o F5-RC)** — `hitl: none` neste gate; não bloqueia a F3. |
| 4 | ADRs 0002/0004/0007 | **Confirmados sem mudança** nesta fase. |
