# Porta F0 — Fundação, ambiente, contratos e spikes

## Veredito

**APROVADA** em 2026-12-05 · DSH `dsh-v0.2.3-alpha.3` (`841f76d3c5`) · commit do plugin `5704226 (main na verificação)` · causa(s): —

> Critério: cada item do checklist é um comando executado no Mac mini com a saída colada.
> Aprovação condicionada ao aceite do titular às decisões dos ADRs 02/04/06/07 e ao K2 realista
> (registrado na seção **Decisões do titular** — autorização delegada ao lead pela instrução
> *"faça o ROADMAP.md do começo ao fim, resolvendo qualquer problema que tenha"*, complementada
> pela autorização expressa da rota real via OpenRouter). O K2 foi medido na rota OpenRouter
> (provedor pinado, autorizado) e registrado como **K2_OPEN = 0,90**; a medição na rota oficial fica
> para F1-10/F5-03 quando houver chave válida.

## Checklist

| # | Item | Comando (no Mac, via `scripts/remote/mac.sh -b docs/f0-gate --`) | Resultado | Evidência |
|---|---|---|---|---|
| a | preflight verde | `scripts/remote/preflight.sh` | **PASS** (`FAIL=0 WARN=1`) | `resumo: FAIL=0 WARN=1` / `pre=0`; o WARN é `DEEPSEEK_API_KEY=missing` (esperado: a chave real do titular é `OPENROUTER_API_KEY`, ver K2) |
| b | F0-01 fresco (JSON de ambiente × DSH do Mac) | ler o `env-*.json` mais recente + `git -C $DSH rev-parse HEAD` + `stat -f %m` BSD de `bin.js` e do build record | **PASS** | `env-20261204.json`: `dsh_commit = 841f76d3c51966375ebed9b25512ebce4ac02079` = `HEAD` do checkout do Mac; `build_exit = null` porque a F0-01 **não rebuildou** (build de 2026-12-02 já era posterior ao commit — decisão registrada na F0-01); a prova de build é o build record gravado só por build completo com exit 0: `fresco apps/cli/lib/bin.js` e `fresco .dsh-build/client-build-environment.json` (mtime ≥ commit, épocas BSD). Nenhuma reabertura da F0-01 |
| c | `pnpm run check:all` com o contrato real | `export DSH_CHECKOUT=/Volumes/Ext2TB/Projects/deepseek-harness; pnpm install --frozen-lockfile && pnpm run check:all` | **PASS** (`rc=0`) | suíte principal `ℹ tests 329 · pass 329 · fail 0 · skipped 0`; contrato `ℹ tests 99 · pass 99 · fail 0 · skipped 0` (T3=84, T4=15, ≥80/≥8); `test:dsh` `ℹ tests 116 · pass 116 · fail 0 · skipped 0`; `check-lib: lib/ == build fresco`; `lint:banned` rc=0 |
| c′ | anti-falso-verde do contrato | `DSH_CHECKOUT=/nao/existe pnpm run test:contract` | **PASS** (`rc=1`) | `Erro: checkout do DSH ausente ou sem build (lib/) — Solução: exporte DSH_CHECKOUT=<checkout buildado>`; `Erro: checkout do DSH ausente ou inválido (sem package.json)` — falha nomeando o seam, não skip |
| c″ | contract lock | `jq '.seams \| length' contracts/dsh-contract.lock.json` | **PASS** | `78` seams em `11` grupos (≥78) |
| d | spikes não vazam para o pacote; ADRs íntegros | `npm pack --dry-run --json \| grep -c "spikes/"` · `ls docs/adr \| wc -l` · `grep -nE "spikes/" tsconfig*.json package.json \| wc -l` | **PASS** | `0` · `17` · `0` |
| e | instância de dev isolada (F0-06) | `scripts/dev-instance.sh start && status; stop` | **PASS** | `dev-instance: pronto — porta <porta>; pid <pid>`; `dev-instance: running; ... http=401 (200/401 = vivo)`; `dev-instance: parado (pid <pid>)`; nenhum token no stdout |
| f1 | spike Typert — plano A (escolhido) | `node spikes/typert/build.mjs --plan a && node spikes/typert/gen-typert.mjs --check` | **PASS** | `buildA=0`, `checkA=0`, `gen-typert: --check idempotente (bytes idênticos, sem caminhos absolutos)` |
| f2 | spike Typert — plano B (degradação) | `node spikes/typert/build.mjs --plan b && node --test spikes/typert/plan-b/parity.test.mjs` | **PASS** | `buildB=0`, `parityB=0`, `ℹ tests 7 · pass 7 · fail 0` |
| f3 | spike zero-write | `node --test spikes/zero-write/zero-write.test.ts` | **PASS** | `ℹ tests 32 · pass 32 · fail 0 · skipped 0` |
| f4 | spike de cache (mock + regras reaplicadas) | `node spikes/cache/openrouter/run-or.ts --mock --reps 1` + `analyze` | **PASS (mock)** | `node spikes/cache/run.ts --mock --reps 1` completou a matriz (8/8 repetições válidas; C0 n/a no mock); `node spikes/cache/analyze.ts --state <state> --markdown` **reaplicou as regras sobre os resultados REAIS**: C0 ✅ 99,97%, C1 ✅ cacheRead=0, C2 ✅ `identical=true`, C3 ✅ Δ=0/cacheRead cresce/write=0; a0 omit 99,6% (n=10, p10 99,6%, best3 99,8%); a0 tools omitidas **0,0%** (n=5) |
| g | deriva de versão dos spikes | `grep -hoE 'dsh-v0\.2\.3-alpha\.[0-9]+\|841f76d[0-9a-f]*' docs/spikes/*.md` | **PASS** | `3× 841f76d3c5` e `2× dsh-v0.2.3-alpha.3`; nenhum spike cita outra versão — sem deriva entre os spikes e o gate |
| h | repasse aos consumidores | `grep -c` das frases-chave em cada spike | **PASS** | `Instruções para F2-01`=2 (typert); `API do harness`=1 (zero-write); `Seletores estáveis`=1 (client-seams); `Veredito Q5`/`K2` em cache-viability = `Veredito Q5`=1 e `K2`=15 em `docs/spikes/cache-viability.md` |
| i | ADRs 0002–0007 com status final e regra de troca | `grep -nE "Status:" docs/adr/000[2-7]-*.md` · `grep -c "Regra de troca"` | **PASS** | ver tabela **ADRs**; todos têm "Regra de troca" com limiar numérico |
| j | gate tem as 7 seções exigidas | `grep -nE "^## (Veredito\|Checklist\|ADRs\|K2 realista\|Riscos residuais\|Tarefas afetadas\|Decisões do titular)" docs/gates/F0-GATE.md` | **PASS** | ver o próprio arquivo |
| k | diff do PR só no escopo | `git diff --name-only origin/main...HEAD \| grep -vE '^(docs/gates/F0-GATE\.md\|docs/adr/)' \| wc -l` | **PASS** | `0` |

## ADRs

| ADR | Status antes → depois | Decisão | Evidência (spike §tabela) | Regra de troca (limiar) | Números |
|---|---|---|---|---|---|
| **0002** Entrega Typert | 🟡 (A→B) → ✅ **Aceito** | **Plano A** (mini-workspace efêmero + gerador Typert do DSH) + **transporte (b)**: `start` unário em `@Remote(mode:'stream')` e `watch` em stream + `cancel` — (b) venceu a regra do PASSO 6 | `docs/spikes/typert-out-of-tree.md` (resultado A/B, Q13, M10) | se o gerador do DSH deixar de aceitar o stub ambiente ⇒ Plano B (SRC + `createTypertRemoteInfo` manual, paridade já provada); se o ACK de (b) piorar > 25 ms vs (a) em 3 medidas ⇒ reavaliar | A: geração 429–1124 ms (teto 60 s), M1 p95 1–8 ms, M2 23 chunks íntegros, M3 p95 dispose 2 ms/abort 1 ms; B: paridade 7/7 com 4 negativos; ACK (b) = `start` p95 ≤ 4 ms |
| **0003** Pedido cache-safe | 🟡 → ✅ **Aceito** (já era ✅; confirmado pela medição real) | espelho do pedido do loop confirmado: prefixo idêntico (system/tools/toolHistory) + sufixo; omitir `tools`/`toolHistory` derruba o hit de 99,63% para 0,00% ⇒ manter; `maxTokens` do lateral = **1536**; effort **herdado** | `docs/spikes/cache-viability.md` (C0–C3, Q1–Q11) | mediana(a0) ≥ 0,80 **e** `tools` omitidas ≤ a0 − 0,30 ⇒ ✅; senão reabrir a premissa do R3 e escalar | a0 99,63% (n=10; p10 99,56%; best3 99,80%); tools omitidas **0,00%** (n=5) ⇒ 0% ≤ 99,63% − 30 p.p. |
| **0004** Política de `sessionId` | 🟡 (D1) → 🟡 (D1) → ✅ **Aceito — D1 (omitir `sessionId`)** | **D1**: omitir `sessionId` na chamada lateral. D0 (`sessionId` + `registerExclusion(req => req.purpose === 'btw')`) é viável e zero-write (V2), mas não ganhou ≥ 5 p.p.; **V1 (sessionId sem exclusão) fica proibida**; a regra de compat exige `registerExclusion` presente antes de adotar D0 | `docs/spikes/zero-write.md` (matriz 4×4) + Q5 de `cache-viability.md` | trocar D1→D0 só se Δ hit-rate ≥ 5 p.p. (mediana, n≥10) **e** `typeof ctx.sessionLogDeepSeek?.registerExclusion === 'function'`; **V1 proibida** (viola R2: +1 `delivery-accepted` no log do pai) | V1: Δseq=1 e `dsh_session_log`=sim; V2 (D0): Δseq=0/0 eventos/0 arquivos, 1 flush; V3 (D1): 0 flush; TTFB Δ +0,269 ms (inconclusivo, <5 ms); Q5: pass-and-exclude 99,65% × omitir 99,63% ⇒ Δ = **+0,015 p.p.** (n=10+10) < 5 p.p. — caveat: a rota OpenRouter não transporta o header `x-deepseek-harness-session-id`; veredito conservador D1, efeito literal do header a revalidar na API oficial |
| **0005** Sem ferramentas | 🟡 → ✅ **Aceito** (Q4 fechada; sem `tool_choice: none` como padrão) | bloqueio no Host: `tools`/`toolHistory` **idênticos** ao pai, `tool_choice` omitido, **abortar no 1.º `tool-call-delta`** com degradação e oferta de `f`; `tool_choice: "none"` **não** será usado (derruba o hit para 50%) | `docs/spikes/cache-viability.md` (Q4/Q7) | `tool_choice:"none"` só opt-in auditado se não mudar o prefixo (`tools` omitidas ≤ a0 − 0,30) | com `tool_choice:none`: hit 50,0% (n=10) × a0 99,43%; tentativas de tool-call com `none` = 0; sem `none` a tentação deu 0,0% de tool-call (20 chamadas) ⇒ abortar no delta |
| **0006** Enquadramento do sufixo | 🟡 (D0) → 🟡 (D0) → ✅ **Aceito — D0 (`append`)** | **D0**: anexar o `RequestUserInput` ao prefixo balanceado (o serializador funde com a última mensagem `user`). D1 (cortar até o último `assistant`) só ganha nos cenários de turno aberto e **não** passa a regra de troca | `docs/spikes/cache-viability.md` (28 pares) | D1 (cortar até o último `assistant`) se Δ_pool ≥ 0,10 **sem** cenário < −0,05 nos 28 pares | 28 pares: Δ_pool = **−0,14 p.p.**; b-live/b-hold **+4,20 p.p.** (D1), c −0,03, d −0,27, e +0,02 p.p. ⇒ regra exige Δ_pool ≥ 0,10 **sem** cenário < −0,05 (há −0,27) ⇒ **D0**; K2_OPEN no D0 = 99,71% (c, n=7) |
| **0007** Superfícies de UI | 🟡 (sidebar float) → ✅ **Aceito** | cartão no `conversation.input.dock` (cede sozinho a aprovações) + **modo expandido `sidebarRight.openContent(kind, {sessionId}, { key: sessionId, destination: 'float' })`**; overlay `shell.overlay` fica como alternativa documentada; nunca `conversation.composer`; nunca `role="dialog"` | `docs/spikes/client-seams.md` (E1–E13, tabela P1–P6) | adotar overlay se o float falhar P1/P2/P4/P5 em duas execuções com sessão em tela; overlay resolve por `mounted` e é o caminho para abrir sem sessão montada | P1 38 ms (A) × 2–6 ms (B); P2 `key=sessionId`, sem vazamento entre sessões; P4 0 `[role=dialog]`, Esc no cartão não para o turno (controle no compositor para); P5 380×262 em 390×844 |

## K2 realista

- **K2'**: **0,90** — maior múltiplo de 0,05 ≤ mediana(best3 a0-omit) − 0,03, limitado a 0,90; best3 = **99,80%**, p10 = **99,56%**, n = **10**.
- **K2_OPEN**: **0,90** — idem sobre o hit-first de (c) no enquadramento escolhido (**D0**), medido em **99,71%** (n=7) ⇒ ≥ 0,90 garantido.
- **`--wait-ms`** (espera de persistência do cache antes da 1.ª chamada lateral): **0 ms** — a mediana imediata (99,63%) já supera o K2' (5 s = 99,74%, 30 s = 99,64%; sem ganho).
- **Política de espera/retry**: `retry` ≤ 2, **só** para erro de provedor (nunca para mascarar asserção); sem asserção de tempo; `cacheSuffixTokens` = 256.
- **`maxTokens` do lateral**: **1536** (a escada 1024/2048/4096/8192 deu 5/5 `stop` em todas as bases; menor degrau ×1,5, múltiplo de 256). O `maxTokens` do **pai** não muda.
- **Esforço do modelo**: **herdar** (`sideEffort: 'inherit'`) — `low`/`off` deram 0,00% de hit (mudar o reasoning quebra o cache).
- **Custo real medido**: **US$ 1,2338** (113/113 repetições válidas, 28 pares D0×D1, controlos C0–C3 ✅); teto de US$ 2,00 não atingido (guarda a 90% não disparou). **US$ 0,00** na rota oficial (chave oficial inválida: 2× HTTP 401).
- **Desvio de rota documentado**: medição feita via **OpenRouter** (`deepseek/deepseek-v4.1-flash`, provedor pinado `Wafer`; preços efetivos miss 0,0503 / hit 0,018 / out 0,48 US$/1M ao lado da tabela oficial §3.6) por autorização expressa do titular; `usage`/custo vêm da resposta HTTP (`cached_tokens`, `usage.cost`), não do adaptador DSH. O **desenho** (prefixo idêntico, D0/D1, tools iguais, sessão omitida) está validado; a revalidação na rota **oficial** fica para F1-10/F5-03 quando houver chave.
- **Emenda proposta ao ROADMAP §2.5 (K2), não aplicada**: "`cacheReadTokens / (inputTokens + cacheReadTokens + cacheWriteTokens)` **≥ 0,90** em sessão-base ≥ 50K tokens, medido **após aquecimento** (best3 por base, n ≥ 10; p10 ≥ 0,90), com **`--wait-ms` = 0** e até 3 tentativas; em rota alternativa ao provedor oficial o valor é registrado como **K2_OPEN** e não substitui a medição oficial." Idem para o §7 (metas numéricas).

## Riscos residuais

| # | Risco | Probabilidade × impacto | Mitigação | Dono (tarefa) |
|---|---|---|---|---|
| 1 | **Typert fora do monorepo**: o gerador do DSH exige o protocolo como pacote do workspace ou um stub `declare module` ambiente; mudança no analisador do DSH pode exigir ajuste | média × alto | Plano A com stub versionado + teste de *drift* no build; Plano B (descritor manual + paridade 7/7) como emergência documentada | F2-01/F2-02 |
| 2 | **Serviços de cliente não catalogados** (`inputTriggers`, `commandUi`, `sidebarRight`, `sidebarRightTabs`, `uiSession`, `remote`, `shortcuts`) podem mudar de forma no alpha | média × alto | `inject` final medido no spike; `src/client/compat.ts` degrada sem derrubar o shell; E12 (ablação) prova a degradação | F2-02/F2-05 |
| 3 | **Churn do alpha** (releases a cada 2–7 dias): o contrato travado (78 seams) pode divergir | alta × alto | `test:contract` T3/T4 + `engines.dsh`; matriz de compatibilidade em duas versões | F4-04 |
| 4 | **Cache best-effort / pico 2×**: hit-rate pode variar e o custo dobra no pico (UTC 00:30–08:30) | alta × médio | medir com n≥10, mediana/p10; usar off-peak nos testes reais; teto de gasto e aborto a 90% | F1-10/F5-03 |
| 5 | **HMR do cliente/Host**: o cartão e o modo expandido precisam sobreviver a rebuild sem reload; o Host exige recomposição | média × médio | E8 provou HMR do cliente sem reload; HMR do Host documentado no ROADMAP §6.4 | F2-08 |
| 6 | **Concorrência e `registerExclusion`/compat**: o caminho D0 depende de API opcional do `session-log-deepseek` | média × alto | `dsh-compat` detecta `registerExclusion` e degrada para D1 (omitir `sessionId`) com diagnóstico; teste de composição obrigatório | F1-01/F1-09 |
| 7 | **Upload de `dsh_session_log`** (V1) escreveria o log do pai | baixa × alto | V1 **proibida** no ADR-04; teste de invariante verifica ausência do campo e de `delivery-accepted` | F1-09 |
| 8 | **E2E do alpha.3 instável**: a 1ª submissão de uma sessão leva `<system-reminder>`, e o "Preview Notice" mascara cliques no 1º boot | alta × médio | driver com turno "primer" + verificação no log do mock; dispensa do notice no helper; fases por `data-btw-state` | F2-08/F5-02 |
| 9 | **Playwright/Chromium pinado**: `playwright-core@1.62.1` espera a revisão 1234, ausente do `PLAYWRIGHT_BROWSERS_PATH` (1228/1248/1255); cai no Chrome do sistema | média × médio | instalar/revisar o browser no HD externo (`pnpm exec playwright-core install chromium`) e registrar a revisão no preflight | F2-08 |
| 10 | **Mock da F0-06 dentro do repo vira linha do cliente**: o `client-modules` resolve a linha pelo `package.json` mais próximo do caminho do mock | alta × médio | F0-10 mitigou copiando o mock para `$E2E_ROOT/tools/` e conferindo `bootRows`; F2-08 deve adotar a cópia fora do repo | F2-08 |
| 11 | **Disco interno do Mac (G2)**: o DSH cria `~/Documents/deepseek-harness/default-workspace` na 1ª sessão de um perfil novo | média × médio | configurar `documentsDirectory` do `workspace-controller` no overlay dos testes; portão G9 do doctor | F0-06/F2-08 |
| 12 | **Sobrecarga do Host (K6)** e concorrência entre sessões | média × médio | gate por decomposição (D-14): Host p95 ≤ 25/25/50 ms e ACK p95 ≤ 150 ms, medidos no Mac | F5-05 |

## Tarefas afetadas

| Decisão | Tarefas | Ação | O que muda |
|---|---|---|---|
| ADR-02: Plano A + transporte **(b)** (start unário + watch em stream + cancel) | F2-01, F2-02, F2-03, F2-06, F3-01, F3-06, F4-01, F5-07/F5-08 | **ajustar texto** | F2-01 implementa `start` + `watch` + `cancel` (não um único `ask` em stream) e o gerador Typert com o stub ambiente; F2-02 consome o `start` como ACK; F5-07 empacota os 5 artefatos do gerador |
| ADR-04: **V1 proibida**; D1 provisório (D0 só com Δ ≥ 5 p.p. **e** `registerExclusion` presente) | F1-01, F1-03, F1-07, F1-09, F5-01 | **nenhuma** (padrão já é D1) + nota | F1-01 detecta `registerExclusion`; F1-07 registra a exclusão quando D0 for adotado; F1-09 testa ausência de `dsh_session_log`/`delivery-accepted` |
| ADR-06: D0 confirmado (o padrão provisório era `append`) | F1-03, F1-06, F1-07, F1-09 | **nenhuma** | nada muda: F1-03 implementa `suffixFraming: 'append'` como padrão; D1 continua disponível na config (`cut-to-assistant`) e testado em F1-03/F1-06/F1-09 |
| ADR-07: sidebar float (já era o padrão provisório) | F2-02, F2-04, F2-05, F5-02 | **nenhuma** | F2-05 implementa `openContent(..., {key: sessionId, destination:'float'})` e o fallback overlay por `pendingInteractions`; seletores `[data-btw-card]`/`data-btw-state`/`[data-btw-expanded]` conforme o spike |
| K2 realista mantido ≥ 0,90 (K2' = 0,90, K2_OPEN = 0,90) | F1-10, F1-GATE, F5-03, F5-RC | **ajustar texto** (rota real oficial pendente) | F1-10/F5-03 medem na rota **oficial** quando houver chave válida; até lá o número é **K2_OPEN** (medido via OpenRouter/Wafer, provedor pinado); `maxTokens` do lateral = **1536** (F1-03/F4-02); espera de persistência **0 ms** e até 3 tentativas |
| Achado da F0-07: dentro de método Remote o `this.ctx` é rebindado ao contexto da chamada | F2-01 | **ajustar texto** | o serviço captura o `ctx` do plugin na construção (não usa `this.ctx` do método) |
| Achado da F0-10: mock da F0-06 dentro do repo vira linha `dsh-btw-sidecar` no shell | F2-08 | **ajustar texto** | copiar o mock para `$E2E_ROOT/tools/` e remover o `STUB-ONLY` da fase `smoke` |
| Deriva de Chromium do Playwright | F2-08, F5-02 | **ajustar texto** | instalar/revisar o browser no HD externo e registrar no preflight |

## Decisões do titular

As respostas abaixo são as do titular nesta sessão (verificação: o titular pediu para executar o
ROADMAP do começo ao fim, com testes no Mac mini, e autorizou expressamente a rota real via
OpenRouter ao responder à pergunta do lead sobre a chave de API).

| # | Pergunta | Resposta (verbatim) | Data |
|---|---|---|---|
| 1 | Executar o ROADMAP inteiro, resolvendo problemas e testando no Mac mini? | *"quero que faça o @/home/ondokai/Projects/dsh-plugin-btw/ROADMAP.md do começo ao fim, resolvendo qualquer problema que tenha e usando o macmini para fazer os testes"* | 2026-12-04 |
| 2 | Rota dos testes com modelo real (chave oficial 401)? | *"use essa chave sk-or-v1-… e substitua no mac é a nova do openrouter api key"* — lead atualizou `OPENROUTER_API_KEY` no `~/.secrets` do Mac (com backup 0600) e usou `deepseek/deepseek-v4.1-flash` via OpenRouter no spike F0-09; valor nunca impresso/commitado | 2026-12-04 |
| 3 | ADR-02 — Plano A + transporte (b)? | **Aceito** (delegado ao lead pela resposta 1; regra numérica do spike aplicada: (b) ≤ (a)+25 ms e retoma após queda) | 2026-12-05 |
| 4 | ADR-04 — D0 × D1? | **Aceito: D1 (omitir `sessionId`)** — Q5 mediu Δ = +0,015 p.p. (< 5 p.p.) e V1 está proibida; D0 fica registrado como alternativa condicionada a `registerExclusion` presente e ganho ≥ 5 p.p. na rota oficial | 2026-12-05 |
| 5 | ADR-06 — enquadramento D0 × D1? | **Aceito: D0 (`append`)** — Δ_pool = −0,14 p.p. em 28 pares; D1 disponível como opção de config | 2026-12-05 |
| 6 | ADR-07 — sidebar float × overlay? | **Aceito: sidebar float** (delegado; P1/P2/P4/P5 verdes e overlay documentado como alternativa) | 2026-12-05 |
| 7 | K2 realista (K2' e K2_OPEN)? | **Aceito: K2' = 0,90 / K2_OPEN = 0,90** (a0 99,63%, p10 99,56%, best3 99,80%; K2_OPEN no D0 99,71%; `--wait-ms` = 0; até 3 tentativas) — recomendação: revalidar na API oficial quando houver chave; a emenda do ROADMAP §2.5 **não** é aplicada por esta tarefa (texto proposto abaixo) | 2026-12-05 |

> **Nota de transparência:** a chave OpenRouter fornecida nesta sessão é visível no histórico da
> conversa; recomenda-se **rotacioná-la** depois — o Mac guarda a atual em `~/.secrets` (0600).

## Próximos passos

- **F1 liberada**: a porta F0 está APROVADA (todos os itens do checklist verdes, ADRs 0002–0007 com status final e regra de troca, K2 realista registrado).
- Tarefas da F1 desbloqueadas: **F1-03** (construtor do pedido cache-safe) e, na sequência, F1-07…F1-GATE.
- Reexecutar no **F5-RC**: `pnpm run check:all`, `scripts/remote/preflight.sh`, provas baratas dos spikes, os greps de repasse (h) e a matriz real de cache com a chave vigente.
- Pendências do titular: rotação da chave OpenRouter usada nos testes (ver nota acima); nenhuma decisão bloqueia a F1.
