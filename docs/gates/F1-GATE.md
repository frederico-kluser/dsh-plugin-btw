# Porta F1 — Núcleo Host cache-safe verificado

## Veredito

**APROVADA** em 2026-12-05 · gate no commit `6c1eb1d` (main) · DSH do checkout `dsh-v0.2.3-alpha.3` (`841f76d3c5`; o checkout do Acer tem +1 commit local de CSS, irrelevante para os testes) · **F2 liberada**.

> **Ambiente (mudança autorizada pelo titular).** Até a F1-10 as execuções rodaram no Mac mini (ADR-15). Em **2026-12-05** o titular instruiu — *"não rode mais no macmini"* / *"rode nessa máquina aqui agora"* — e todas as provas deste gate foram **executadas no Acer** (Linux 7.2.2 CachyOS, node v24.19.0, pnpm 11.23.0, `DSH_CHECKOUT=/home/ondokai/Projects/deepseek-harness`), sem parar nem tocar no DSH em execução. Esta é a única divergência de ambiente em relação ao ROADMAP §6/ADR-15 e está registrada aqui por decisão do titular.
>
> **K2/K3 (rota real).** A chave oficial DeepSeek do ambiente está inválida (**HTTP 401**); a medição real da F1-10 foi feita na rota **OpenRouter** (`deepseek/deepseek-v4.1-flash`, provedor pinado Wafer) com autorização expressa do titular, teto de US$ 0,50 e gasto real de **US$ 0,026491**. O valor entra como **K2_OPEN**, aceito no F0-GATE (K2′ = 0,90). A revalidação na API oficial fica para o F5-RC/F5-10 quando houver chave válida.

## Checklist

| # | Item | Comando (no Acer, na worktree `docs/f1-gate`) | Resultado | Evidência |
|---|---|---|---|---|
| a | pré-voo e dependências integradas | `scripts/remote/preflight.sh` (leitura do Mac, só diagnóstico) · `ls src/host/*.ts` | **PASS** | preflight: `FAIL=0 WARN=1` (WARN = `DEEPSEEK_API_KEY=missing`, esperado); **17** módulos de `src/host/` presentes + `test/helpers/README.md`, `docs/validation/f1-real.md`, `docs/gates/F0-GATE.md` |
| b | suíte completa + estática | `DSH_CHECKOUT=… pnpm run check:all` | **PASS** (`rc=0`) | suíte principal `ℹ tests 1067 · pass 1067 · fail 0 · skipped 0`; `test:compat:range` `22/22`; `test:contract` `99/99`; `test:dsh` `195/195`; `check-lib: lib/ == build fresco`; `check:typert: 7 artefatos em dia`; client bundle 335,3 KiB |
| b′ | offline, sem checkout | `env -u DSH_CHECKOUT pnpm test` | **PASS** (`rc=0`) | `ℹ tests 925 · pass 908 · fail 0 · skipped 17` (os 17 skips são T3/T4 que exigem o checkout, com motivo `DSH_CHECKOUT`); `test/integration/invariants-static.test.ts` `16/16` |
| b″ | lint + sem cobertura "fabricada" | `pnpm run lint:banned` · `grep -rn "node:coverage" src/` | **PASS** | `lint=0`; **0** pragmas `node:coverage` em `src/` (limite era ≤ 3, só em `snapshot.ts`) |
| c | **K4** — zero mutações do pai | `pnpm run test:dsh` (3×) e extração de `K4 case=… parent_mutations=0` | **PASS** | 3 execuções seguidas `3x_OK` (`195/195`, `fail 0`); **44** linhas `K4 case=… parent_mutations=0` e **0** com valor ≠ 0. Controles negativos **B-NEG1** (detecta `delivery-accepted`/`dsh_session_log` no pai, RC-07) e **B-NEG2** (`registerBtwExclusion` ⇒ mundo idêntico) presentes e verdes |
| d | **K5** — zero `INVALID_REQUEST` em ≥ 1.000 históricos | idem (framings aceitos) + `BTW_SEED=$(date +%s) node --test --test-timeout=120000 test/dsh/invariants-property-1000.test.ts` | **PASS** | `K5 framing=append histories=1000 invalid_request=0` (seed 20261204, seed2 20261205, corrompido 20261206) e `K5 framing=cut-to-assistant histories=1000 invalid_request=0` (seed 20261204); **semente nova** `1796447478` ⇒ 4/4 pass e `K5 … invalid_request=0` (seeds 1796447479/…480); **4/4 mutações** do `wire-diff` detectadas (15 referências de mutação no teste de paridade) |
| e | **K8** — cobertura | `DSH_CHECKOUT=… node --experimental-test-coverage --test-coverage-include='src/host/**/*.ts' --test-coverage-lines=85 --test-reporter=spec --test "test/unit/**/*.test.ts" "test/integration/**/*.test.ts" "test/dsh/**/*.test.ts"` | **PASS** (`rc=0`) | `ℹ tests 1025 · pass 1025 · fail 0 · skipped 0`; **all files lines 94,18%** (≥ 85%); **`snapshot.ts` 100,00 / 100,00 / 100,00** (ramos = 100%); typecheck/lint sem avisos |
| f | validação real (**K2/K3**) | `node scripts/live/summary.mjs docs/validation/f1-real.md --check` | **PASS (K2_OPEN)** | `{"date":"2026-12-05T04:44:36.140Z","model":"deepseek/deepseek-v4.1-flash","k2":{"target":0.9,"median":0.999066,"pass":true},"k3":{"pass":true,"basis":"official-table-projection"},"zeroWrite":true,"spendUsd":0.026491,"requests":24,"mode":"live","route":"openrouter","precedingInput":60753}` — `cacheReadTokens > 0` nas tentativas, K3 oficial ≤ 1,2× / ≥ 10× (**PASS**), zero-write **PASS**; gasto US$ 0,026 ≤ teto US$ 0,50; `routePass:false` por desenho (preço efetivo da rota ≈ 2,8× hit/miss) documentado |
| f′ | frescor do relatório real | `git log -1 --format=%cI -- src/host` × campo `date` do summary | **PASS** | última mudança em `src/host/`: `2026-12-05T01:43:39-03:00` (= 04:43:39Z); relatório: `04:44:36Z` ⇒ **posterior** por 57 s |
| f″ | sem segredos | `grep -rEn "sk-[A-Za-z0-9]{10,}" docs/ scripts/live test/live \| wc -l` | **PASS** | `0` ocorrências |
| g | ADRs relidos | `grep Status/Regra` em 0003/0004/0005/0006/0008 | **PASS** | ver tabela **ADRs** |
| h | diff do gate | `git diff --name-only origin/main...HEAD` | **PASS** | só `docs/gates/F1-GATE.md` (nenhum código/teste alterado) |

## Métricas (K2/K3/K4/K5/K8)

| KPI | Meta | Medido | Veredito |
|---|---|---|---|
| **K2** cache hit (rota real) | ≥ 0,90 (ou o K2′ aceito no F0-GATE) | mediana **0,999066** (n=24 req; `--wait-ms 0`; piso K2′ 0,90) — rota OpenRouter autorizada | ✅ **K2_OPEN** (oficial pendente) |
| **K3** custo | ≤ 1,2× preservado **e** ≥ 10× menor que quebrado | aprovado na **projeção da tabela oficial §3.6**; na tabela efetiva da rota a razão hit/miss ≈ 2,8× reprova por desenho (documentado) | ✅ |
| **K4** mutação da sessão-pai | 0 | **44** casos `parent_mutations=0`; B-NEG1 detecta escrita real | ✅ |
| **K5** `INVALID_REQUEST` com turno aberto | 0 em ≥ 1.000 históricos | `append` 1.000 (3 sementes), `cut-to-assistant` 1.000, corrompidos 1.000, semente nova ⇒ **0** | ✅ |
| **K8** cobertura | ≥ 85% linhas `src/host/**`; 100% ramos `snapshot.ts` | **94,18%** linhas; `snapshot.ts` **100% ramos**; 0 pragmas de ignorar | ✅ |

## Matriz de requisitos R1–R5

| Req. | Oráculo | Teste/evidência | Resultado |
|---|---|---|---|
| **R1** não bloqueante | pai com ferramenta em `hang`: `/btw` responde antes do fim; inbox/eventos do pai inalterados; turno igual ao controle | `non-blocking.test.ts` N1–N8 (F2-06) + `invariants-open-turn.test.ts` C1 (1.º delta antes do gate) | ✅ |
| **R2** log zero | `session.seq` + hash + tipos de evento + arquivos `*.jsonl` + `ctx.sessions.list()` antes×depois; 0 `delivery-accepted`; lateral sem `dsh_session_log` | `invariants-zero-write.test.ts` (2 políticas + B-NEG1/B-NEG2), `assertZeroWrite` em C1/C3/C17/C18 | ✅ |
| **R3** prefixo idêntico | `wireBody`/`assertPrefixParity` no fio real (system, tools, toolsHistory, model, headers) com 4 mutações detectadas | `invariants-prefix-parity.test.ts` A (16 células) + `f1-real` (prefixo no fio real) | ✅ |
| **R4** sem ferramentas | 0 execuções em `ctx.tools`, 0 `tool/call` novo, chunk `degraded`, `tools` do lateral = pai | `invariants-no-tools.test.ts` E1/E2; `service-core` C3/C4 | ✅ |
| **R5** turno aberto | `K5` 0 em ≥1.000 históricos por framing; tabela de verdade de `snapshot.ts` (100% ramos); caso órfão em turno fechado saneado | `invariants-property-1000.test.ts`, `invariants-open-turn.test.ts` C1–C7, `test/unit/snapshot.test.ts` | ✅ |

## ADRs (relidos; decisões mantidas)

| ADR | Status | Decisão | Evidência no gate | Tarefas afetadas |
|---|---|---|---|---|
| 0003 pedido cache-safe | ✅ Aceito | espelho do loop; `maxTokens` 1536; effort herdado | R3 16/16; `f1-real` K2 99,91% | F1-03/F1-07/F1-09/F1-10/F4-02 |
| 0004 `sessionId` | ✅ Aceito — **D1** (omitir) | V1 proibida; D0 condicionado a `registerExclusion` + Δ≥5 p.p. | R2 nas 2 políticas; sem `dsh_session_log` no lateral; B-NEG1 | F1-01/F1-07/F1-09/F5-01 |
| 0005 sem ferramentas | ✅ Aceito (Q4 fechada) | abortar no 1.º `tool-call-delta`; sem `tool_choice:none` por padrão | R4 E1/E2; policy F4-02 (`none` só opt-in) | F1-07/F1-09/F4-02 |
| 0006 enquadramento do sufixo | ✅ Aceito — **D0 (`append`)** | D1 disponível na config; Δ_pool −0,14 p.p. | K5 `append` 1.000 e `cut-to-assistant` 1.000 sem `INVALID_REQUEST` | F1-03/F1-06/F1-07/F1-09 |
| 0008 turno aberto | ✅ Aceito | corte balanceado; nunca `buildForkSeed`; resumo factual só no sufixo | C1–C7; `snapshot.ts` 100% ramos; K5 | F1-02/F1-04 |

**Q1–Q11 (estado ao fim da Fase 1)**: Q1/Q2 respondidas (prefixo/fusão da última mensagem medidos na F0-09; `fusedLast` provado em C1 — `fusedLast=true`); Q3 (effort herdado ⇒ cache preservado); Q4 fechada (sem `tool_choice:none` por padrão); Q5 = D1; Q6/Q7 (não polui o próximo passo; `tools` idênticas); Q8–Q10 fora do orçamento do spike (documentado na F0-09); Q11 = `deepseek/deepseek-v4.1-flash` (rota OpenRouter; oficial pendente).

## Riscos residuais

| # | Risco | Probabilidade × impacto | Mitigação | Dono |
|---|---|---|---|---|
| 1 | **Rota oficial pendente**: K2/K3 medidos em OpenRouter, não na API oficial DeepSeek | alta × alto | K2_OPEN registrado; revalidar na F5-RC/F5-10 com chave oficial válida | F5-03/F5-RC |
| 2 | Cache *best-effort*/pico 2× | alta × médio | mediana/p10, off-peak, teto de gasto e guarda a 90% | F5-03/F5-RC |
| 3 | Flakes de *timing* sob carga (testes de concorrência/perf) | média × médio | suítes do gate rodadas 3× e com o Mac/Acer ocioso; smoke de perf com folga (PR #35); falhas de *event loop* só sob carga extrema | F5-05/F5-RC |
| 4 | Churn do alpha (contrato T3/T4 pode divergir) | alta × alto | `test:contract` a cada tag; matriz de compat (F4-04) e `engines.dsh` ampliado só com evidência | F4-04 |
| 5 | `session-log-deepseek` ausente em perfis | média × baixo | `dsh-compat` degrada e D0 cai para D1 | F1-01 |
| 6 | Formatos V4 futuros com `INVALID_REQUEST` | baixa × alto | K5 com 1.000 históricos + sementes + corrompidos; teste de propriedade no F5-01 | F5-01 |
| 7 | Cobertura de `remote.ts` baixa no recorte unit/integration/dsh (57,91%) | média × baixo | o contrato do Remote é provado por T4/`remote-*.test.ts`; K8 é global (`src/host/**` ≥ 85%) | F5-RC |

## O que a F2 herda (contrato `BtwCore`/`ctx.btw`)

`BtwCore` público: `ask(sessionId, question, { signal })` → `AsyncIterable<BtwChunk>`, `compat`, `isBusy`, `activeCount`, `dispose`, `onExchangeDone`; Remote Typert (`start`/`watch`/`cancel`/`list`/`clear`/`status`/`promote`) com `sessionId` de topo e `signal` por último; `ctx.btw` público com `apiVersion: 1`; config Cordis com defaults `maxTokens=1536`, `sessionIdPolicy='omit'`, `suffixFraming='append'`; eventos `BtwChunk`/`BtwErrorCode`/`BtwUsage` congelados; gate de cache/zero-write provado.
