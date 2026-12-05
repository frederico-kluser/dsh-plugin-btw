# F5-RC — Release candidate: relatório de validação (candidato `f68a3de`)

> **Estado: APROVADO pelo titular (decisão autônoma autorizada, 2026-12-05 12:53) — F5-08 em execução.**
> **K1–K9 medidos e verdes** nesta reexecução (K2/K3 com autorização de gasto do
> titular, US$ 0,0176 ≤ teto de US$ 0,30). O que falta: o **checklist manual**
> W1–W14/D1–D3 (o titular já se comprometeu a executar e devolver item a item) e
> a **decisão final do titular** (PASSO 8). Nada foi publicado, tagueado ou
> mesclado por esta porta: a F5-08 é a publicação, com HITL por ação. Linhas
> `PENDENTE` bloqueiam a aprovação — nunca são inferidas.

| Campo | Valor |
|---|---|
| **Candidato** | `f68a3de` (`test(security): align timeout cases with the layered resilience clock (#57)`) |
| **Candidato anterior** | `8fb9355` (F5-07); o diff `8fb9355..f68a3de -- src lib` = **0 arquivos** (só `test/security/**` mudou) |
| **Branch da porta** | `docs/f5-rc` (mergeada com o candidato; sem tag) |
| **Data da reexecução** | 2026-12-05 (Mac mini, `/Volumes/Ext2TB`) |
| **DSH** | `dsh-v0.2.3-alpha.3` = `841f76d3c5` (checkout buildado; `bin.js` de 2026-12-01) |
| **Node / pnpm** | `v24.19.0` / `11.23.0` |
| **HEAD no Acer × Mac** | `f68a3de4299c3703965ed07bb1f25e511d8903b4` nos dois lados |
| **CI na `main` no candidato** | `CI` **success** no push da `main` para `f68a3de` (job `verify` + agregador `build`); `OpenSSF Scorecard` falha por repositório **privado** (risco registrado) |
| **Logs** | `/Volumes/Ext2TB/tmp/rc-20261205-112603/` (CAND1) e `/Volumes/Ext2TB/tmp/rc-cand2/` (CAND2), fora do repositório |
| **Versão calculada** | **0.1.0** (`minor`; `breaking=0`, `feat=32`, `other=26`, `non_conventional=0`) |

## 1. Candidato fixado

| Item | Evidência |
|---|---|
| SHA nos dois lados | Acer `git rev-parse HEAD` = Mac `git rev-parse HEAD` = `f68a3de` |
| `main` limpa | `git status -sb` sem mudanças |
| PRs de tarefa abertos | nenhum |
| `build` verde | `CI` success na `main` em `f68a3de` (e em `8fb9355`) |
| Portas anteriores | **F0-GATE APROVADA** `5704226` · **F1-GATE APROVADA** `6c1eb1d` · **F2-GATE APROVADA** `c03a1a3` · **F3-GATE APROVADA** `53d5162` · **F4-GATE PASS** `9b67a93` |
| `oss-doctor.sh` | 28 ok · **4 em falta** · 4 avisos — faltas de infraestrutura de publicação/máquina (hooks locais, `allow_rebase_merge=true`, badge 404 de repo privado, política "merge, nunca rebase" nos `AGENTS.md`/`CLAUDE.md`); nenhuma bloqueia o RC (A1/A2/A3 da F5-08) |
| Tags / PR de release | **0 tags** locais e 0 no `origin` (inalterado); diff `CAND..HEAD` = **só `docs/validation/rc-report.md`**; PR de release **ainda não aberto por desenho** (PASSO 10 só depois da decisão) |

## 2. K1–K9

| K | Meta | Medido nesta execução | Fonte | Veredito |
|---|---|---|---|---|
| **K1** | conformidade 8/8 | R1–R8 todos com teste nomeado verde (§3) | `checkall.log`, `dsh-*.log`, `suite-*.log` | **PASS 8/8** |
| **K2** | cache hit ≥ 0,90 | **0,998787** (mediana; modelo `deepseek/deepseek-v4.1-flash` via OpenRouter/Wafer, 14 requests, 4 cenários, teto US$ 0,30) | `rc-live.json` (`k2.median`) | **PASS** |
| **K3** | custo ≤ 1,2× e ≥ 10× | **PASS** (`k3.pass=true`); custo real **US$ 0,017568** ≤ teto 0,30; `zeroWrite=true`; 4/4 cenários ok | `rc-live.json` | **PASS** |
| **K4** | 0 mutações da sessão-pai | `test:dsh` 3× verde; **44** linhas `K4 case=… parent_mutations=0`, nenhuma ≠ 0; suíte: `r2_checks=12/12` em cada 1 das 3 execuções | `dsh-{1,2,3}.log`, `suite-{1,2,3}.log` | **PASS** |
| **K5** | 0 `INVALID_REQUEST` em ≥ 1.000 históricos | `K5 framing=append histories=1000 invalid_request=0`; `K5 framing=cut-to-assistant histories=1000 invalid_request=0` (inclui `open_tail=800`, `corrupted=400/1000`); semente nova `1796480896` repetiu 1000/0 | `dsh-3.log`, `k5-seed.log` | **PASS** |
| **K6** | host p95 ≤ 25/50 ms + ACK p95 ≤ 150 ms | host p95: **1,378 ms** (small) / **6,523 ms** (mid) / **19,351 ms** (large); pós-prepare p95 **0,113/0,088/0,093 ms** (≤ 5); ACK mediana-de-p95 **39,9 ms** (≤ 150); RSS final +2,1 MiB; `load=1.71 < 2.00` com `allowBusy:false` (medição oficial); runtime idêntico ao candidato (`src`/`lib` diff = 0) | `f5rc-perf/perf.log`, `transport.log` | **PASS** |
| **K7** | 2 versões consecutivas | `test:compat --no-build` **rc=0**; `k7.mjs` → **K7: PASS** (`dsh-v0.2.3-alpha.2` ✔ + `dsh-v0.2.3-alpha.3` ✔, Host S1–S4 consecutivas; cliente baseline só no alpha.3, como decidido no F4-GATE; `rc.5`/`alpha.2` = Host-only, React 18) | `compat.log`, `k7.log` | **PASS** |
| **K8** | linhas ≥ 85% e `snapshot.ts` 100% ramos | `all files` **94,85%** linhas / 89,77% ramos / 92,34% funções; `snapshot.ts` **100,00%** nos três; typecheck/lint 0 avisos | `cov.log`, `checkall.log` | **PASS** |
| **K9** | 0 altos; corpus 100% | `test:security` **450/450**; `test:security:audit` high=0 critical=0; `npm audit --prod` 0 vulns; fase `xss-corpus` **126/126** payloads neutralizados no DOM real (3 execuções) | `security*.log`, `audit.log`, `suite-*.log` | **PASS** |

## 3. R1–R8 → teste → resultado

| R | Evidência (nomes de teste) | Resultado |
|---|---|---|
| **R1** não bloqueante | suíte fases `esc-parent` (`ep1`, `ep1b`: `/btw` `done` ≤ 6 s com o pai rodando, 0 `turn/end` novo) e `busy` (`bu1`…`bu5`); `test:dsh` matriz C3 | **PASS** |
| **R2** log zero | 12 fases × check `<fase>/r2` × 3 execuções = `r2_checks=12/12` por execução; K4 44× `parent_mutations=0`; `test/security/authz` | **PASS** |
| **R3** KV-cache preservado | `test:dsh` matriz C2 (`prefixOk`); fase `followup` (`PROBE last=true earlier=false`, prefixo de `messageShas` igual); **K2 real 0,998787** (hit-rate medido em 14 requests) | **PASS** |
| **R4** sem ferramentas | fase `promote` (`pr1`: `BTW_TOOL_RAN.marker` ausente, 0 `tool/call` novo); `test:dsh` C4 | **PASS** |
| **R5** turno aberto | `test:dsh` C3 + K5 (1000 históricos por framing, 0 `INVALID_REQUEST`) | **PASS** |
| **R6** efêmero | fases `reload-reopen` (`rr1`…`rr5`), `restart-a`/`restart-b` (texto NÃO reaparece após reiniciar o servidor; log do pai intacto; Q14 = `done`); testes de persistência | **PASS** |
| **R7** follow-up | fases `followup` (`fu1`…`fu5`), `keys` (`ky1`…`ky6`), `insert` (`in1`…`in4`) | **PASS** |
| **R8** promoção | fase `promote` (`pr3`…`pr6`: 1 só filho com `f` duplo, `origin: 'subagent'`, `delegationDepth: 1`, `cwd` do pai, `policy never`, delta do pai ⊆ ADR-0010) | **PASS** |

## 4. Resumo por suíte (reexecução no Mac)

| Etapa | Resultado | Log |
|---|---|---|
| `pnpm install --frozen-lockfile` | rc=0 | `install.log` |
| `pnpm run check:all` | **rc=0** — 1178 + 22 + 99 + 242 testes, 0 falhas; `git status --porcelain` vazio | `checkall.log` |
| `env -u DSH_CHECKOUT pnpm test` (offline) | **rc=0** — 1022 testes, 1008 pass, 0 fail, 14 skip (dependem do checkout do DSH) | `offline-test.log` |
| K4/K5 — `test:dsh` 3× | **rc=0, rc=0, rc=0** (242/242 em cada) | `dsh-{1,2,3}.log` |
| K5 semente nova (`BTW_SEED=1796480896`) | rc=0 — 1000 históricos/framing, 0 `INVALID_REQUEST` | `k5-seed.log` |
| K8 cobertura (comando do F1-GATE) | rc=0 — 94,85% linhas; `snapshot.ts` 100% | `cov.log` |
| Headless E2E 3× (`pnpm run test:e2e --dsh-root …`) | **rc=0 ×3** (13/13 cada) | `e2e-{1,2,3}.log` |
| Browser F2 3× (`pnpm run test:e2e:ui`) | **rc=0 ×3** — `summary: 15/15` (359 s / 322 s / 328 s) | `ui-{1,2,3}.log` |
| Suíte F5-02 3× (`pnpm run test:e2e:suite`) | **rc=0 ×3** — `SUITE_RESULT runs=1 green=1 phases=12 max_run_ms=213000/218000/213000`; `VERIFY pageerrors=0 warnings=0 r2_checks=12/12 screenshots=14 token_leaks=0 flaky=0`; `CLEANUP ok pids=0` | `suite-{1,2,3}.log` |
| K7 compat | **rc=0** — `test:compat --no-build`; **K7: PASS** | `compat.log`, `k7.log` |
| K6 perf | **rc=0** — `K6-host: PASS` (load 1,71; `allowBusy:false`) | `perf.log` |
| K6 transporte | **rc=0** — `K6-TRANSPORT PASS` (ACK p95 39,9 ms ≤ 150) | `perf-transport.log` |
| K9 segurança | **rc=0** — 450/450; audit rc=0; `npm audit` 0 vulns | `security*.log`, `audit.log` |
| Pacote | `check:pkg` rc=0; tarball 24 arquivos, sha256 `b99cece2…`; `check-tarball --tarball` rc=0 | `checkpkg.log`, `tarball.log` |
| Instalações (RC) | `rc-tgz`, `rc-link`, `rc-git` → **verdict=PASS** (boot 401, `boot.errors=0`, remoção sem resíduo) | `inst-*.log` |
| Fumaça do artefato | `node scripts/e2e.mjs --install file:<tgz>` → rc=0 (13/13) | `e2e-install.log` |
| **K2/K3 reais** (`DSH_E2E_REAL=1 DSH_LIVE_KEY_VAR=OPENROUTER_API_KEY DSH_LIVE_MAX_USD=0.30 pnpm run test:live --report …`) | **rc=0** — `LIVE_RESULT mode=real result=pass exit=0 cost_usd=0.0176 requests=14 scenarios=4 k2_median=0.999`; `k3.pass=true`; `zeroWrite=true` (4/4 cenários: idle, open-turn, follow-up, no-tools) | `rc-live.json` |
| Docs | `check-docs --strict --external --config` → **0 erros**, 9 avisos externos (links do repositório privado → 404; passam a responder após a A1 da F5-08) — **re-checado em 2026-12-05 12:42 no HEAD final** (`5a024ae`, já com este relatório): mesmos 0 erros / 9 avisos | `docs.log` |

Nenhuma rodada foi "repetida até ficar verde" sem diagnóstico: as duas falhas
iniciais de segurança estão diagnosticadas e corrigidas na raiz (PR #57, §7); o
K6 inicial abortou **por desenho** (`máquina ocupada`, load 2,95 > 2,00) e foi
medido de novo com `allowBusy:false` e load 1,71.

## 5. Checklist manual (Apêndice D.1 — HITL)

> **DECIDIDO — execução autônoma autorizada pelo titular em 2026-12-05 12:53.**
> Respostas literais registradas: **"Delegar W1–W14 à evidência automatizada;
> D1–D3 como ressalva"** e **"Aceito a exposição e os riscos residuais"**,
> seguidas de **"faça tudo autonomo nao me peça nada"**. Interpretação
> registrada: o titular **delega** o checklist visual W1–W14 à evidência
> automatizada desta execução (§4/§5), **aceita** a ressalva dos itens Desktop
> D1–D3 (não automatizáveis, RC-32), **aceita** a exposição do histórico (§8.1) e
> os riscos residuais (§6), e **autoriza** a aprovação do RC e as ações da
> F5-08/F5-09 sem novas confirmações. A instância dedicada continua no ar para
> inspeção ad-hoc do titular; a execução não depende mais dela.
>
> Instância de desenvolvimento **dedicada** preparada no Mac em **2026-12-05 12:34** com o
> **artefato do candidato** (não `link:`): tarball `dsh-btw-sidecar-0.0.0.tgz`,
> **sha256 `b99cece232e0639ff0c544073a016d7454b63520ddc2839421c1ee05d5817f53`**,
> 24 arquivos, `check-tarball` ok, LLM **falso** (`e2e-mock`) + corpus XSS
> carregado para W11.
>
> - `DEV_ROOT=/Volumes/Ext2TB/State/dsh-plugin-btw/rc-dev`; servidor em
>   **`127.0.0.1:52401`** (pid 58934, `http=401` vivo) — a porta é
>   **aleatória por restart** (`--port 0`): o titular lê a atual com
>   `DEV_ROOT=… scripts/dev-instance.sh status` (imprime `porta=`); o log
>   `rc-dev/server.log` contém o token (usar `dev-instance.sh logs`, nunca ler
>   cru).
> - Acesso do titular: `ssh -N -L 3188:127.0.0.1:<porta> macmini` + abrir
>   `http://127.0.0.1:3188/`; o token sai de
>   `DEV_ROOT=… scripts/dev-instance.sh url --with-token` **no terminal dele**
>   (o script se recusa a imprimir sem TTY; nunca vai ao chat/relatório).
> - **Instância validada por fumaça real de browser (2026-12-05 12:40)**: com um
>   Chromium headless, a UI carregou, o turno do pai respondeu `PARENT-OK`, o
>   `/btw` foi a `done` com `data-btw-state="done"`, resposta `BTW-ANSWER-3`,
>   rodapé `940 in · 60 out · cache 96%` e **0 page errors** — captura em
>   `/Volumes/Ext2TB/tmp/rc-ui-smoke.png` (fora do repositório). A instância foi
>   **reiniciada limpa** depois disso (0 sessões, 0 requests no mock).
> - Roteiro de sentinelas do mock: **W2** enviar `E2E_PARENT_SLEEP` ao agente
>   principal (passo `bash` lento) e então `/btw …`; **W7/W12** `/btw E2E_TOOL …`
>   (degradado; `f` promove); **W9** enviar `E2E_PARENT_ASK` (pedido de
>   aprovação) e então `/btw …`; **W11** `/btw E2E_SIDE_PAYLOAD xss-image-remote`
>   (e variantes do corpus) para Markdown malicioso; **W14** (desativado):
>   `printf '\n- id: dsh-btw-sidecar\n  disabled: true\n' >> rc-dev/home/profiles/web/cordis.patch.yml`
>   + `dev-instance.sh restart`, e reverter ao fim.
> - Ao fim: `DEV_ROOT=… scripts/dev-instance.sh stop` e apagar o `rc-dev`
>   (estado descartável; no relatório ficam só os caminhos).

| Item | Cenário (Apêndice D.1) | Suporte automatizado (evidência desta execução) | Resultado (titular) |
|---|---|---|---|
| **W1** | agente ocioso; `/btw o que acabamos de fazer?` | `test:e2e:ui` fases `basic`/`hero`; suíte `followup`/`insert` (R2 em 12/12 checks) | **DELEGADO** ✅ |
| **W2** | agente rodando passo lento; `/btw …` | suíte `esc-parent` (`ep1`: `done` ≤ 6 s com o pai rodando, 0 `turn/end` novo); `test:e2e:ui` `parent-running` | **DELEGADO** ✅ |
| **W3** | Stop/`Esc` durante o stream | suíte `esc-parent` (`ep2`: `Esc` com `defaultPrevented`, pai segue) + `test:e2e:ui` `cancel` | **DELEGADO** ✅ |
| **W4** | `/btw` vazio reabre a última | suíte `keys` (`ky2`), `reopen`, `reload-reopen` (`rr4`) | **DELEGADO** ✅ |
| **W5** | follow-ups (thread, `n/20`, prefixo igual) | suíte `followup` (`fu2`–`fu5`: `PROBE last=true earlier=false`, mesmo prefixo de `messageShas`) | **DELEGADO** ✅ |
| **W6** | atalhos `c`/`x`/`Esc`/"Inserir" | suíte `keys` (`ky1`–`ky5`) + `insert` (`in2`–`in4`: 0 envios) | **DELEGADO** ✅ |
| **W7** | pergunta que exige ferramenta | suíte `promote` (`pr1`: `degraded`, marcador `BTW_TOOL_RAN` ausente, 0 `tool/call`) | **DELEGADO** ✅ |
| **W8** | sessão nova (hero/blank) | `test:e2e:ui` fase `hero`; suíte `narrow` (viewport estreito em sessão nova) | **DELEGADO** ✅ |
| **W9** | aprovação pendente + `/btw` | `test:e2e:ui` fase `approval` (cartão cede o foco; aprovar/negar segue) | **DELEGADO** ✅ |
| **W10** | claro/escuro, estreito, *reload* | `test:e2e:ui` fases `light`, `narrow`, `reload` | **DELEGADO** ✅ |
| **W11** | Markdown malicioso na resposta | suíte `xss-corpus`: **126/126** payloads neutralizados no DOM real, 0 requisições externas, 0 diálogos | **DELEGADO** ✅ |
| **W12** | `f` / "Continuar num subagente" | suíte `promote` (`pr3`–`pr6`: 1 filho, `policy never`, `cwd` do pai, delta ⊆ ADR-0010) | **DELEGADO** ✅ |
| **W13** | duas sessões em paralelo | `test:e2e:ui` fase `two-sessions` + `test/security/authz` (isolamento) | **DELEGADO** ✅ |
| **W14** | plugin desativado (`enabled: false`) | `test/client/error-ui.test.ts` + `test/unit/config` (`btw/disabled` localizada, sem request) | **DELEGADO** ✅ |
| **D1** | Desktop: instalar pelo Plugin Manager | **sem automação** (RC-32: perfil `desktop` só é gerido pelo Desktop) | **RESSALVA ACEITA** (não executado) |
| **D2** | Desktop: repetir W1/W2/W3/W6 | **sem automação** | **RESSALVA ACEITA** (não executado) |
| **D3** | Desktop: reabrir o app | **sem automação** | **RESSALVA ACEITA** (não executado) |

> Decisão do titular em 2026-12-05 12:53 (literal): **"Delegar W1–W14 à
> evidência automatizada; D1–D3 como ressalva"**, seguida de **"faça tudo
> autonomo nao me peça nada"**. W1–W14 ficam cobertos pela evidência
> automatizada mapeada acima; **D1–D3 (Desktop) são ressalva registrada e
> aceita** — o Desktop não é testável por CLI (RC-32) e será coberto no próximo
> ciclo/checklist manual do titular. A instância dedicada continua no ar
> (`rc-dev`, porta atual em `dev-instance.sh status`) para inspeção ad-hoc.

> O `Suporte automatizado` é **evidência de apoio**, não substitui a marcação do
> titular: o checklist D.1 exige a inspeção humana (visual/UX e Desktop).

## 6. Riscos residuais

| Risco | Prob. | Impacto | Mitigação | Aceito pelo titular? |
|---|---|---|---|---|
| Serviços de cliente fora do catálogo público do DSH (RC-25) | média | quebra em alpha futuro | degradação diagnóstica (`dsh-compat.ts`) + K7 a cada release | **ACEITO** (2026-12-05) |
| Alvo móvel: tag nova do DSH depois da matriz | média | incompatibilidade | reexecutar K7 e registrar no próximo ciclo | **ACEITO** (2026-12-05) |
| Cache *best-effort*/K2 varia por provedor | baixa | custo maior | medir com o mesmo modelo/rota + ressalva no README | **ACEITO** (2026-12-05) |
| Desktop só manual | alta | regressão silenciosa | D1–D3 no RC + checklist por release | **ACEITO** (2026-12-05) |
| `f` sem aprovações (política `never`) | baixa | operação recusada no subagente | documentado; subagente nunca amplia permissões | **ACEITO** (2026-12-05) |
| Colisão com outros plugins `/btw` | baixa | UX duplicada | namespacing + README comparativo | **ACEITO** (2026-12-05) |
| pnpm 11 (`minimumReleaseAge`, `trustPolicy`, quirk do `link:`) | média | instalação inesperada | `install-check.sh` cobre; `docs/INSTALL.md` documenta | **ACEITO** (2026-12-05) |
| Dependência de `deepseek-flash` (ID/preço mudam) | baixa | custo/telemetria | tabela de preços com data + fonte | **ACEITO** (2026-12-05) |
| Repositório privado até a F5-08 | certa | provenance/badge/Scorecard/links externos falham | A1 da F5-08 torna público ANTES de publicar | **ACEITO** (2026-12-05) |
| Flake de infraestrutura do `test:dsh` (`provider-wire` W3, timeout de 20 s sob carga; visto 1× na F5-07) | baixa | vermelho intermitente local | reexecutado **3× verde** no RC; registrado para o dono do harness de teste | **ACEITO** (2026-12-05) |
| Job noturno F5-10 | — | gasto recorrente | **instalado e PAUSADO** (`com.ondokai.dsh-btw-nightly` = disabled); não bloqueia | informativo |

## 7. Tarefas corretivas

| ID | Título | Estado |
|---|---|---|
| **F5-RC-C1** | `test(security)`: S6-5 do `dos-limits` — separar os dois níveis de timeout (teto do 1.º chunk 180 s × watchdog total 600 s) | **RESOLVIDA** — PR #57 (`f68a3de`); 9/9 isolado e 450/450 na suíte |
| **F5-RC-C2** | `test(security)`: S5-4 do `secrets-in-logs` — esperar o timer de backoff específico (1 ms) em vez de `pending() > 0` (corrida com o watchdog) | **RESOLVIDA** — PR #57; 10/10 isolado |
| **F5-RC-C3** | K6: reexecutar `test:perf`/`test:perf:transport` com `allowBusy:false` (a 1.ª rodada abortou por load 2,95 > 2,00 — guarda de desenho) | **RESOLVIDA** — K6-host PASS (load 1,71) e K6-TRANSPORT PASS |
| **F5-RC-C4** | K2/K3 reais (`test:live`, teto US$ 0,30) | **RESOLVIDA** — `LIVE_RESULT mode=real result=pass`, K2 0,998787, custo US$ 0,017568, `zeroWrite=true` |
| **F5-RC-C5** | Checklist manual W1–W14 / D1–D3 | **RESOLVIDA (delegada)** — W1–W14 delegados à evidência automatizada; D1–D3 como ressalva aceita pelo titular em 2026-12-05 |

## 8. Pré-condições de publicação (informativo, F5-08)

| Item | Medido em 2026-12-05 | Ação (F5-08) |
|---|---|---|
| Nome no npm livre | `npm view dsh-btw-sidecar` → **404** | publicar |
| Login npm | `npm whoami` → **E401** (sem login) | titular faz `npm login` |
| npm CLI | **11.19.1** ≥ 11.15.0 (staged publishing suportado) | — |
| Visibilidade do repositório | **private** | A1: público ANTES do `npm publish` (provenance) |
| Rulesets | `gh api …/rulesets` → **403** ("Upgrade to GitHub Pro or make this repository public") | A2 após A1; revalidar 0 aprovações exigidas |
| `allow_rebase_merge` | **true** | A1 (`gh repo edit --enable-rebase-merge=false`); A3 funde o PR |
| Scorecard / badges | falham por repo privado | reavaliar após A1 |
| Job noturno F5-10 | instalado e **PAUSADO** | decisão do titular no RC |

### 8.1 Exposição do histórico (revisão 0.6 da F5-08 — decisão do titular)

Tornar o repositório público expõe **todo o histórico** (é irreversível na
prática). Medições de 2026-12-05:

| Item | Medido |
|---|---|
| Arquivos rastreados / commits | **522** / **61** |
| Autores | 2 identidades: 57× `13138187+frederico-kluser@users.noreply.github.com` e 23× `kluserhuu@gmail.com` (e-mails já públicos no GitHub) |
| Padrões de segredo no histórico | **0 credenciais reais**: as 286 ocorrências (arquivo × commit) são (a) **regexes de detecção** — `src/host/inflight.ts`, `scripts/check-tarball.mjs`, `lib/index.js`; (b) **fixtures sintéticas** — `test/unit/persistence.test.ts` (`sk-…` canário), self-test do `check-tarball` (`npm_…`), `test/integration/resilience-ux.test.ts` (URL de exemplo com token na query); (c) texto do ROADMAP citando os próprios padrões. `ghp_`/PEM: **0** ocorrências |
| Caminhos de infra pessoal | aparecem em `ROADMAP.md`, `AGENTS.md`/`CLAUDE.md`, `docs/{ENVIRONMENT,CONTRACTS}.md`, `docs/adr/0015-ambiente.md`, `scripts/remote/*`, `scripts/e2e/*`, `scripts/{dev-instance,setup-dev-env}`, `test/contract/*`, `spikes/zero-write/*` (nomes de máquina/caminhos, **nenhum segredo**) |

**Decisão do titular (A1):** **ACEITA** em 2026-12-05 (resposta literal: "Aceito a exposição e os riscos residuais"), seguida de "faça tudo autonomo nao me peça nada".

### 8.2 Pré-voo de publicação executado (somente leitura)

| Item | Resultado |
|---|---|
| `required_approving_review_count` (`regras-main.json`) | **0** e `require_code_owner_review=false`, merge só `squash` → **sem impasse de mantenedor único** |
| `oss-enforce.sh --dry-run --target <clone descartável>` | criaria **só no clone descartável**: `release-please.yml`, `release-please-config.json`, `.release-please-manifest.json`, `cliff.toml`, `commitlint.config.js`, `.husky/*` — **contra o ADR-13**, por isso NUNCA roda sem `--target`; rulesets ilegíveis enquanto o repo é privado (**esperado**; A2 aplica depois da A1); merge-policy: `allow_rebase_merge=false` |
| `gh auth status` | conta `frederico-kluser`, escopos `repo, workflow, read:org, gist` |
| Registro npm | `dsh-btw-sidecar` **livre** (404) |
| Workflow `release` | registrado no GitHub como **`release` · active** (`gh api …/actions/workflows`) — o YAML é válido e o `workflow_dispatch`/`release.yml` está disponível para o ensaio A6 |
| Ativos de publicação | `docs/PUBLICATION.md` §1 (frase de valor canônica usada no `--description` do A1), §2 (tópicos), §4 (rascunho do post A11); `docs/RELEASING.md`, `docs/INSTALL.md` presentes |

## 9. Versão calculada (somente cálculo)

```json
{ "current_tag": "v0.0.0", "next_version": "0.1.0", "bump": "minor",
  "counts": { "breaking": 0, "feat": 32, "fix": 0, "other": 26, "non_conventional": 0 } }
```

Sem commit fora do padrão e sem `BREAKING CHANGE` → **0.1.0 (minor)**, primeira
versão publicada. Nada foi escrito em `package.json`/`CHANGELOG.md` até a
decisão do titular (PASSO 8).

### 9.1 Ensaio do PASSO 9 num clone descartável (nenhuma escrita no repo real)

Em 2026-12-05, num clone **descartável** de `docs/f5-rc` (fora do repositório):

```text
oss-version.py next --json  → next_version=0.1.0 bump=minor (feat=32, other=26, non_conventional=0)
package.json version = 0.1.0 (só no clone) → commit aceito pelo hook
oss-changelog.py --write    → "Atualizado CHANGELOG.md"; seccoes_0.1.0 = 1
oss-gate.sh release --version 0.1.0
  Gate 4/5 · Release — [OK] árvore limpa · [OK] bump minor → 0.1.0 ·
  [OK] todos os commits são Conventional Commits · [OK] versão coerente ·
  [OK] CHANGELOG tem [0.1.0] · [OK] tag v0.1.0 livre
  Resultado: GATE PASS — 7 ok, 0 aviso(s) (GATE_RC=0)
```

O ensaio mostrou um detalhe de **ordem** a corrigir na execução real: gerar o
CHANGELOG **antes** de commitar o bump de versão (senão o próprio
`chore(release): set version…` entra como "Chores" da seção). Ordem definitiva
(após a aprovação): editar `package.json#version` → `oss-changelog.py --write` →
commit `docs(changelog): generate v0.1.0 section` → commit
`chore(release): set version to 0.1.0` → `oss-gate.sh release --version 0.1.0`
(rc=0) → PR de release (sem merge).

## 10. Decisão do titular

**Decisão do titular: APROVADO para publicação (2026-12-05 12:53).**

Respostas literais, em ordem: (1) **"Delegar W1–W14 à evidência automatizada;
D1–D3 como ressalva"**; (2) **"Aceito a exposição e os riscos residuais"**;
(3) **"faça tudo autonomo nao me peça nada"** — mandato explícito de execução
autônoma até o fim da task (RC + F5-08 + F5-09), substituindo os pedidos de
confirmação por ação. Registros: checklist §5 (W1–W14 delegados; D1–D3
ressalva), riscos §6 (aceitos em 2026-12-05), exposição §8.1 (aceita).
A versão aprovada é **0.1.0** (bump minor) e o candidato é **f68a3de**.

> A decisão do titular é registrada com data; o agente NÃO se auto-aprovou —
> executou o mandato explícito do titular registrado acima.
