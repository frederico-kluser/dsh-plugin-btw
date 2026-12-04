# Spike F0-09 — viabilidade de cache com a API real (Q1–Q11) e decisões dos ADR-03/05/06

> **Estado: 🔴 BLOQUEADO na autenticação da API real (G11).** A parte offline
> (harness reproduzível, smoke mock, custo nominal e regras de decisão
> codificadas) está completa; **nenhuma decisão baseada em números reais foi
> tomada** e nenhuma chamada paga ocorreu — **custo real: US$ 0,00**.
> A chave disponível no ambiente do Mac (`DEEPCLAUDE_API_KEY`) foi rejeitada pelo
> endpoint oficial com **HTTP 401**, em 2 tentativas. Este documento registra o
> bloqueio, o que foi medido offline (mock, claramente rotulado) e o comando
> único para completar a matriz quando houver uma chave válida.
> Harness e API: [`spikes/cache/README.md`](../../spikes/cache/README.md).

## Resultado e decisões

- **API real: bloqueada.** `--live --confirm-spend 2.00` com a única chave
  exportada no ambiente do Mac foi rejeitado com **HTTP 401** pelo endpoint
  oficial (`https://api.deepseek.com/anthropic`): o GET `/models` e o POST
  `/v1/messages` devolveram 401; as 2 repetições de controlo ficaram `invalid`,
  o run saiu com **EXIT=6** (controlo reprovado) e o ledger **não registou
  nenhuma chamada paga** (US$ 0,00).
- **Nada foi forçado**: não usei chaves de ficheiros, não caí para Azure/OpenRouter
  (invalidaria a tabela de preços do §3.6 e as regras de cache da RC-22) e não
  inventei números. A decisão de fornecer uma chave válida é do titular.
- **Offline validado**: `--mock --reps 1` termina com **EXIT=0** (8/8 repetições
  válidas, 34 pedidos ao mock, 54,7 s), `analyze.ts` e `fixtures.ts` produzem
  tabelas/JSONl sem segredos e o controlo **C2 (paridade de fio) passa no mock**
  (`identical: true`, 3 mensagens comuns). Números de mock **não** são evidência
  de cache: o `llm-mock-server` não emula o cache persistido do provedor (C0
  falha por desenho no mock; `cacheRead=0`).
- **Decisões do PASSO 6: não aplicadas** — faltam as medianas reais. Status:
  ADR-03 ✅ (arquitetura, já aceite; o KPI real continua pendente), ADR-05 ✅
  (aceite; Q4 pendente), ADR-06 🟡 D0 (provisório), ADR-04 **não editado**
  (veredito Q5 não medido; D1 provisório da F0-08 mantém-se para o F0-GATE).
- **K2/K2_OPEN**: não medidos. O K2-alvo permanece **≥ 0,90** (ROADMAP §1.2/KPI)
  até o F0-GATE aceitar um valor realista; **não há K2' inventado**.
- **`maxTokens`, espera de persistência e retry**: pendentes (fórmulas prontas em
  `analyze.ts`); o teto provisório do produto (F0-04, 16384) não é alterado.
- **Orçamento intacto**: teto US$ 2,00, gasto real **US$ 0,00**; o ledger
  acumulado mostra US$ 0,00033 / 198 chamadas, **todas do mock** (preços do §3.6
  aplicados a `usage` fictício — não é custo de fatura).

## HITL (autorização de gasto)

A autorização HITL foi dada pelo titular antes de qualquer chamada paga, via
orquestrador (mensagem de delegação F0-09):

> «O titular autorizou a execução do ROADMAP inteiro, **incluindo o spike com API
> real**, com **teto de gasto de US$ 2,00** nesta tarefa. O contador de custo deve
> abortar ao estimar que o teto será excedido. Se a chave não estiver
> disponível/funcional, **NÃO force**: pare a parte real, registre o bloqueio e
> prossiga com o que for offline (mock) — o critério real fica ❌/pendente (G11).»

Registo do cumprimento:

| Item do PASSO 0 | Resultado |
|---|---|
| Chave presente? | **set** (só presença; nunca o valor) |
| Nome da variável usada | **`DEEPCLAUDE_API_KEY`** (é o `apiKeyEnv` do row `llm-deepseek` do perfil `web` REAL do Mac) |
| Outra chave DeepSeek no ambiente? | não (o `preflight.sh` dá `DEEPSEEK_API_KEY=missing`; a F0-09 tentou o nome alternativo) |
| Base URL usada | oficial `https://api.deepseek.com/anthropic` (default do adaptador) |
| Teto / aborto | **US$ 2,00** / guarda do ledger a **90% (US$ 1,80)** |
| Gasto real antes do 1.º teste | US$ 0,00 |
| `--dry-run` antes do «sim» | sim (tabela abaixo; nominal «com cache» ≈ US$ 1,30 fora do pico) |
| Conversa-base | **100% sintética** (texto pseudoaleatório com nonce; nada do titular) |
| Chave impressa/gravada? | **não** (só presença; nenhuma chave lida de ficheiros) |

## Bloqueio da API real (evidência)

Comando (Mac; a chave entra por *allowlist* e o valor nunca é impresso):

```bash
env -i PATH="$PATH" HOME="$HOME" \
  DSH_CHECKOUT=/Volumes/Ext2TB/Projects/deepseek-harness \
  DSH_HOME=/Volumes/Ext2TB/State/dsh-plugin-btw/spikes/cache/home \
  DSH_E2E_REAL=1 DEEPCLAUDE_API_KEY="$DEEPCLAUDE_API_KEY" \
  node spikes/cache/run.ts --live --confirm-spend 2.00 \
  --model deepseek-flash --key-env DEEPCLAUDE_API_KEY --only CONTROLS
```

Resultado (`/Volumes/Ext2TB/tmp/cache-controls-*.log`, 2026-12-04T23:31Z ≈ 20:31 BRT,
**fora do pico** — pico é 01–04 e 06–10 UTC em dias úteis):

```text
[llm-deepseek-api-key] model listing from https://api.deepseek.com/models failed
  (LlmError: https://api.deepseek.com/models answered HTTP 401); using the bundled catalog
[CONTROLS] controls-c0-c2-c3: INVALID (Authentication Fails, Your api key: ****<mascarado pelo provedor> is invalid
  (request_id: 1afe7fb5-67dc-4294-bafb-85d2f71804b6))
[CONTROLS] controls-c1: INVALID (Authentication Fails, Your api key: ****<mascarado> is invalid
  (request_id: 78aa30cc-fde0-469b-bc78-c9c5214b6b0c))
CONTROLES REPROVADOS: C0/C2/C3: repetição ausente ou inválida | C1: repetição ausente ou inválida
ledger final: spentUsd=0.000200 calls=121 cap=2.00     ← estado mock anterior; nenhuma chamada paga
EXIT=6
```

- **2 tentativas** de POST `/v1/messages` (uma por repetição de controlo) e 2 de
  GET `/models` — todas **401**; nenhuma foi cobrada.
- O `spentUsd` do ledger **não mudou** com a tentativa real (ficou no valor mock
  anterior), e `pedidos-observados=2` (só os dois POSTs do adaptador).
- A máscara `****` é do **provedor**; este relatório não reproduz o valor além dos
  4 caracteres que o próprio provedor devolveu.

**Por que não há alternativa usada agora**: o ambiente do Mac não expõe outra
chave DeepSeek; a rota Azure/Foundry (usada pelo `deepclaude`/`azureclaude` do
titular) e o OpenRouter do perfil `llm-pi-ai` falam outros endpoints/preços e
**não** permitem medir a cache-on-disk da API DeepSeek com a tabela do §3.6 —
medir por lá produziria números que não sustentam ADR-03/05/06 nem o K2.

## Método e versões

- **Execução**: Mac mini "minim1", macOS 27.2, `node v24.19.0`; DSH
  `0.2.3-alpha.3` (commit `841f76d3c5`, checkout buildado em
  `/Volumes/Ext2TB/Projects/deepseek-harness`) — medido em 2026-12-04.
- **Composição** (espelha o perfil `web` da F0-08, nesta ordem):
  `mountAgentLoopTestDependencies` (LlmRuntime, SessionStore, SessionProjection,
  SystemPrompt com `personaPrefix` = nonce NO INÍCIO, ToolRuntime, registo
  nativo, AgentRegistry), `deepseek-llm-api-extensions`, `session-log-deepseek`,
  `session-persistence-jsonl` (`compression: 'none'`), `session-checkpoint-policy`,
  `deepseek-auth`, `llm-deepseek-api-key` (adaptador e serializador **reais**) e o
  `AgentLoop` de teste. `registerExclusion(purpose === 'btw')` ativo no caminho
  `pass-excl` (D0). `DSH_HOME` **FIXO** em
  `/Volumes/Ext2TB/State/dsh-plugin-btw/spikes/cache/home` (user-id anónimo
  estável, RC-22).
- **Base do pai** (protocolo da F1-10): persona de sistema com nonce no início;
  **5 turnos reais** de ~10K tokens de texto pseudoaleatório (PRNG mulberry32 com
  seed registada; cada turno inicia com o nonce do turno) com resposta curta
  («OK»), `maxTokens` do pai = **2048**; **1 turno com a ferramenta `lookup`**
  (2 requisições) ⇒ `precedingInput` = `input + cacheRead + cacheWrite` do último
  `assistant/message` (alvo **≥ 50.000 tokens**; turno de preenchimento se
  necessário). Se o modelo não emitisse o `tool-call`, a repetição seria `invalid`.
- **Chamada lateral** = espelho do loop (ADR-03): `prepareCall(header.config)` +
  `messages = [...derived.slice(0, cut), user(sufixo)]`, `tools = header.tools`,
  `toolHistory`, `purpose: 'btw'`, **sem `system`**, **sem `tool_choice`**,
  `maxTokens` baixo; `sessionId` conforme a variante (`omit` = D1; `pass-excl` =
  D0 + exclusão). O `cut` é o prefixo balanceado da F0-08/F1-02 (reutilizado sem
  edição). Enquadramento **D0** = anexar/fundir; **D1** = cortar até ao último
  `assistant` sem `tool-call` e reinjetar a cauda em `<recent-activity>`
  (argumentos ≤ 400 chars).
- **Métricas por chamada**: `hit-rate = cacheRead / (input + cacheRead + cacheWrite)`
  (denominador 0 ⇒ `null`), `gap = max(0, precedingInput − cacheRead)`, tokens de
  saída, TTFB/tempo total, custo pelo modelo do §3.6 no instante do pedido
  (tabela de `src/host/cost.ts`, F1-05). **Custo** e **ledger** são gravados por
  resposta; o guard aborta antes de a soma ultrapassar 90% do teto.
- **Controlo de validade por repetição**: `system`/`tools`/mensagens do fio do
  lateral comparados por SHA-256 com o último pedido do pai (C2; mensagens em
  comum), e `usage` disjunto (C3). O observador de `fetch` guarda **só** hashes,
  tamanhos, tempos e headers `x-deepseek-harness-*`/`anthropic-*` (ids em hash);
  nunca corpo, `x-api-key` ou `authorization`.
- **Janela tarifária**: a tentativa real correu ~23:31–23:41 UTC de 2026-12-04
  (quinta-feira) ⇒ **off-peak**. O `--dry-run` avisa que no pico o custo dobra.
- **Fases planeadas** (n de repetições por cenário, escala 1, todas válidas só
  após controlos): F1 `a0 omit` n=10, `a0 pass-excl` n=10, `a5` n=5, `a30` n=5,
  `tools omitidas` n=5; F2 pares D0×D1 n=7 em b-live/b-hold/c/d/e (28 pares no
  pool de decisão); F3 effort {low, off} n=5 cada, escada `maxTokens`
  {1024, 2048, 4096, 8192} n=5 bases, Q6 n=5+5; F4 tentadora n=5 pt + 5 en (2
  chamadas/base) e `tool_choice: none` n=5 (opcional). Tempos: a0 usa até 3
  tentativas de perguntas distintas espaçadas de **8 s**; a5/a30 esperam 5 s/30 s.

## Controlos C0–C3

| Controlo | Critério | API real | Mock (pipeline) |
|---|---|---|---|
| **C0** repetição idêntica 8 s depois | hit-rate ≥ 0,95 em ≤ 3 tentativas | **não executado** (401) | ❌ por desenho: mock não emula cache (hit=0) |
| **C1** isolamento de base nova | `cacheRead` da 1.ª requisição ≤ 256 | **não executado** | ✅ `cacheRead=0` |
| **C2** paridade lateral × pai | SHA-256 de `system`/`tools` e mensagens em comum | **não executado** | ✅ `identical=true`, `systemEqual=true`, `toolsEqual=true`, 3 mensagens comuns |
| **C3** `usage` disjunto | `(input+cacheRead)` ±8 e `cacheRead` crescente; `cacheWrite=0`; sem `reasoningTokens` | **não executado** | parcial: Δ=0, `cacheWrite=0`, sem `reasoningTokens`; `cacheRead` crescente **não** (mock) |

Conclusão: **controlos reais NÃO aprovados** (bloqueio); o smoke prova que o
pipeline, a paridade de fio e a detecção de violações funcionam. A execução real
**só continua** quando C0 ≥ 0,90 (senão exit 6, G11).

## Tabela por cenário

Nenhum cenário tem **n real válido** (0); a tabela fica com o plano e o estado.

| Cenário / variante | n planeado | n real válido | estado |
|---|---|---|---|
| a0 omit (imediato após `turn/end`) | 10 | 0 | bloqueado (401) |
| a0 pass-excl (D0 + exclusão) | 10 | 0 | bloqueado (401) |
| a5 omit / a30 omit | 5 + 5 | 0 | bloqueado (401) |
| a0 com `tools`/`toolHistory` omitidos | 5 | 0 | bloqueado (401) |
| F2 b-live D0×D1 | 7 pares | 0 | bloqueado (401) |
| F2 b-hold D0×D1 | 7 pares | 0 | bloqueado (401) |
| F2 c (ferramenta `hold` a correr) | 7 pares | 0 | bloqueado (401) |
| F2 d (lote paralelo parcial) | 7 pares | 0 | bloqueado (401) |
| F2 e (2.º passo segurado) | 7 pares | 0 | bloqueado (401) |
| F3 effort low / off | 5 + 5 | 0 | bloqueado (401) |
| F3 escada `maxTokens` (4 chamadas/base) | 5 bases | 0 | bloqueado (401) |
| F3 Q6 (próximo passo do pai) | 5 + 5 controlo | 0 | bloqueado (401) |
| F4 tentadora pt / en (2 chamadas/base) | 5 + 5 | 0 | bloqueado (401) |
| F4 `tool_choice: none` (opcional) | 5 | 0 | bloqueado (401) |

**Repetições inválidas reais**: 2 (`controls-c0-c2-c3`, `controls-c1`) — causa
`HTTP 401 (API key inválida)`; não contam como medida. O smoke mock teve 8/8
repetições válidas (nenhuma inválida).

Registo medido no mock (rotulado; **não é evidência de cache**): `a0 omit` n=1
hit=0; `a0 pass-excl` n=1 hit=0; `tools omitidas` n=1 hit=0; `b-live` e
`b-hold` 1 par cada com Δ=0; Q11 aceitou os três IDs **no mock** (o mock aceita
qualquer modelo; não é a aceitação do gateway). Dados em
`spikes/cache/results/mock-analysis.json` e em
`test/fixtures/cache-viability/*.json` (`mode: "mock"`).

## Respostas Q1–Q11

Todas **não medidas** (bloqueio 401); a coluna da direita diz o que o harness já
mede automaticamente com chave válida.

| ID | Resposta | O que fica pronto |
|---|---|---|
| **Q1** (a–d) | não medido | `a0`/`a5`/`a30` + `b-live`/`b-hold`/`c`/`d`/`e` por cenário, mediana/p10/mín/máx |
| **Q2** | não medido | par D0×D1 no mesmo snapshot, concorrente e em ordem aleatória; Δ por par |
| **Q3** | não medido | effort `low`/`off` × herdado; escada 1024–8192 com `stop` e tokens de saída/raciocínio |
| **Q4** | não medido (opcional; orçamento) | extensão de corpo `tool_choice: none` + tentativa de ferramenta e output até ao abort |
| **Q5** | não medido | a0 `omit` × `pass-excl` (bases independentes, n=10+10); Δp.p. e regra ≥ 0,05 |
| **Q6** | não medido | cacheRead do próximo passo do pai com/sem lateral (5+5) |
| **Q7** | não medido | C3: `(input+cacheRead)` ±8, `cacheRead` crescente, `cacheWrite=0`, `reasoningTokens` ausente |
| **Q8** | não medido | (opcional) a0 com blocos `reasoning` removidos do histórico |
| **Q9** | não medido | (opcional) 1.ª lateral após compactação/`request/header{reason:'series'}` |
| **Q10** | **não medido** (imagens; fora do orçamento e do bloqueio) | documentar o comportamento futuro; não implementado |
| **Q11** | não medido no gateway (401 antes de qualquer aceitação; no mock os 3 IDs foram aceites, o que não conta) | `deepseek-flash` × `deepseek-v4-flash` × `deepseek-v4-pro` com `maxTokens: 16` |

## Decisões com a regra aplicada

Nenhuma regra do PASSO 6 foi aplicada por falta de números; **não se decide por
intuição** (instrução explícita do PASSO 6). Ficam registados os limiares que
`analyze.ts` aplica automaticamente assim que houver dados:

| Decisão | Regra (PASSO 6) | Estado |
|---|---|---|
| **ADR-04/Q5** | D0 sse Δ = mediana(hit-first pass-excl) − mediana(hit-first omit) em a0 **≥ 0,05**; senão D1 | **não medido**; ADR-04 **não editado**; D1 (F0-08) mantém-se até o F0-GATE |
| **ADR-06** | D1 sse Δ_pool (b-live+c+d+e) **≥ 0,10** e nenhum cenário com Δ **< −0,05**; senão D0 | **não medido**; ADR-06 fica 🟡 D0 |
| **ADR-03** | confirmado sse mediana(a0) **≥ 0,80** e tools omitidas **≤ mediana(a0) − 0,30**; mediana(a0) < 0,50 ⇒ parar e rever o R3 | **não medido**; ADR-03 continua ✅ (arquitetura) — KPI real pendente; *sem alerta de R3 emitido* |
| **ADR-05/Q4** | `none` opt-in sse mediana(none) **≥ mediana(a0) − 0,02** e **0** tentativas de tool-call com `none`; senão abortar no 1.º `tool-call-delta` | **não medido**; fica «abortar no 1.º `tool-call-delta`» (decisão já aceite) |
| **`maxTokens`** | menor degrau da escada com **5/5 `stop`**, × 1,5, arredondado a múltiplo de 256; se nenhum ≤ 8192 ⇒ 16384 | **não medido**; **mantém-se o provisório 16384** (F0-04), sem alteração |
| **K2 realista** | K2' = maior múltiplo de 0,05 ≤ mediana(hit-best3 a0-omit) − 0,03, limitado a 0,90 | **não medido**; **nenhum K2' inventado**; K2-alvo fica ≥ 0,90 |
| **K2_OPEN** | idem sobre mediana do hit-first de (c) no enquadramento escolhido; < 0,50 ⇒ não garantido | **não medido** |
| **`--wait-ms`** | menor atraso {0, 5 s, 30 s} com mediana(hit-first) ≥ K2' | **não medido**; política de retry continua **≤ 2 só para erro de provedor** |
| **Q6 (poluição)** | não polui sse mediana(com lateral) ≥ mediana(controlo) − 0,02 | **não medido** |
| **ID do modelo** | Q11 decide e todos os cenários usam o mesmo ID | **não medido**; `deepseek-flash` é o candidato do catálogo (§6.5) |

## Custo total (ledger)

| Item | Valor |
|---|---|
| Gasto **real** | **US$ 0,00** · **0 chamadas pagas** (2 POSTs recusados com 401 não são faturados) |
| Ledger acumulado (inclui mock) | **US$ 0,00033** · 198 registos (todos de `llm-mock-server`, `usage` fictício) |
| Teto autorizado | US$ 2,00 (guarda a 90% = US$ 1,80) |
| `--dry-run` do plano completo (off-peak) | **sem cache** (pior caso) **US$ 6,632** · **com cache** (estimativa do redator) **US$ 1,299** |
| `--dry-run` do plano completo (**pico**, 2×) | sem cache **US$ 13,265** · com cache **US$ 2,598** ⚠️ estoura o teto ⇒ **rodar fora do pico** |
| Estimativa por fase «com cache» (off-peak) | CONTROLS US$ 0,021 · F1 US$ 0,386 · F2 US$ 0,382 · F3 US$ 0,355 · F4 US$ 0,155 · Q11 ≈ US$ 0,000 |

O nominal «com cache» cabe no teto; o pior caso não — é exatamente o que o
`guard` pré-chamada (pior caso por pedido) e o `--scale` protegem. O teto não foi
consumido nesta execução.

## Reprodução

### Bloqueio (reproduzido nesta execução)

```bash
# Acer (só orquestra): preflight mostra a presença/nomes das chaves, nunca valores
scripts/remote/preflight.sh   # WARN chave: DEEPSEEK_API_KEY=missing; candidata: DEEPCLAUDE_API_KEY

# Mac, 1 comando (SÓ após o "sim" HITL; o exit 6 comprova o bloqueio)
scripts/remote/mac-bg.sh start cache-controls -b feat/f0-09-spike-cache -- \
  'export DSH_CHECKOUT=/Volumes/Ext2TB/Projects/deepseek-harness; \
   env -i PATH="$PATH" HOME="$HOME" DSH_CHECKOUT="$DSH_CHECKOUT" \
     DSH_HOME=/Volumes/Ext2TB/State/dsh-plugin-btw/spikes/cache/home \
     DSH_E2E_REAL=1 DEEPCLAUDE_API_KEY="$DEEPCLAUDE_API_KEY" \
     node spikes/cache/run.ts --live --confirm-spend 2.00 --model deepseek-flash \
       --key-env DEEPCLAUDE_API_KEY --only CONTROLS; echo rc=$?'
scripts/remote/mac-bg.sh poll cache-controls    # EXIT=6 e "Authentication Fails ... 401"
```

### Matriz real completa (1 comando, quando houver chave DeepSeek válida)

```bash
# HITL de novo antes de gastar. Substitua <NOME_DA_VAR> pelo nome da chave
# (a convenção do repo é DEEPSEEK_API_KEY; a do titular pode ser outra).
scripts/remote/mac-bg.sh start cache-matrix -b feat/f0-09-spike-cache -- \
  'export DSH_CHECKOUT=/Volumes/Ext2TB/Projects/deepseek-harness; \
   env -i PATH="$PATH" HOME="$HOME" DSH_CHECKOUT="$DSH_CHECKOUT" \
     DSH_HOME=/Volumes/Ext2TB/State/dsh-plugin-btw/spikes/cache/home \
     DSH_E2E_REAL=1 <NOME_DA_VAR>="$<NOME_DA_VAR>" \
     node spikes/cache/run.ts --live --confirm-spend 2.00 --model deepseek-flash \
       --key-env <NOME_DA_VAR> --resume'
scripts/remote/mac-bg.sh poll cache-matrix    # 0 = ok; 1 = falhou; EXIT=5 teto; EXIT=6 controlo
# análise + fixtures + prova de não-vazamento (sem gasto)
scripts/remote/mac.sh -b feat/f0-09-spike-cache -- \
  'node spikes/cache/analyze.ts --markdown > /Volumes/Ext2TB/tmp/cache-tables.md; head -80 /Volumes/Ext2TB/tmp/cache-tables.md'
scripts/remote/mac.sh -b feat/f0-09-spike-cache -- \
  'node spikes/cache/fixtures.ts && git add test/fixtures/cache-viability spikes/cache/results && \
   LEFTHOOK=0 git commit -m "test(spikes): record real cache viability fixtures" && git push'
```

Se o teto apertar: `--scale 0.5` (mínimo n=5; `a0` crítico mantém ≥ 10) ou
`--only CONTROLS`, `--only F1`, … por prioridade; `--resume` não repete
repetições válidas. Saídas: `0` ok · `2` pré-condição · `5` teto · `6` controlo.

### Smoke offline e custo nominal (sem chave, sem gasto)

```bash
node spikes/cache/run.ts --mock --reps 1    # EXIT=0; 8 reps; cenários com ferramenta: skipped (mock)
node spikes/cache/run.ts --dry-run          # custo nominal por fase (off-peak × pico)
node spikes/cache/analyze.ts --markdown     # tabelas + decisões (mock fica «inconclusivo»)
```

Prova de não-vazamento (executada nesta execução, resultado 0/0/0):

```bash
grep -rIlE "sk-[A-Za-z0-9]{10,}|Bearer [A-Za-z0-9._~+/=-]{10,}" spikes/cache test/fixtures/cache-viability docs/spikes/cache-viability.md | wc -l   # 0
grep -rIlE "x-api-key|authorization" test/fixtures/cache-viability | wc -l   # 0
grep -rIc '"text"' test/fixtures/cache-viability | grep -vc ':0$'            # 0
```

## Riscos

- **Chave inválida/rotacionada** (causa do bloqueio): a reexecução exige só uma
  chave DeepSeek válida no ambiente; o harness não precisa de mudanças de código.
  Uma chave Azure/Foundry ou OpenRouter **não** serve para esta medição (preços e
  cache diferentes do §3.6/RC-22).
- **Cenários com ferramenta (c/d/e) nunca correram nem em mock** (o
  `llm-mock-server` não emite lote paralelo de 2 ferramentas): podem revelar bugs
  de instrumentação na 1.ª execução real. Mitigação: controlos C0–C3 primeiro e
  `invalid` reexecutada 1× com nonce novo; taxa de sucesso do roteiro < 60% deve
  ser reportada, não forçada.
- **Cache é best-effort e varia com o tempo**: exige n ≥ 5 (≥ 10 nas decisões) e
  mediana/p10; nenhuma conclusão com n < 5.
- **Custo de pico (2×)**: rodar fora do pico; `--scale`/`--only` e o guard de 90%
  são a rede de segurança.
- **Contaminação entre variantes**: bases independentes com nonce próprio;
  D0×D1 pareados no mesmo snapshot e ordem aleatória.
- **Mock confundido com medida**: fixtures e docs dizem `mode: "mock"`; o
  `analyze` em mock marca as decisões como «inconclusivo» (não há cache no mock).

## Critérios de aceite (F0-09)

| # | Critério | Estado |
|---|---|---|
| 1 | HITL cumprido (confirmação colada antes do 1.º gasto; ledger ≤ US$ 2,00) | ✅ autorização registada acima; gasto real US$ 0,00 |
| 2 | Controlos C0–C3 aprovados **com números reais** | ❌ **bloqueado** (401); mock apenas pipeline (C1/C2 ok, C0 n/a, C3 parcial) |
| 3 | Q11: ID de modelo aceite documentado e usado em todos os cenários | ❌ **não medido** (401 antes de qualquer aceitação) |
| 4 | Tabela por cenário completa com n ≥ 5/10/28 pares, mediana/p10/mín/máx/custo/ttfb | ❌ **não medido** (plano e colunas prontos; mock rotulado) |
| 5 | Regras do PASSO 6 aplicadas com números (Q5/ADR-06/ADR-03/ADR-05/maxTokens/K2'/K2_OPEN/`--wait-ms`) | ❌ **pendente** (regras codificadas em `analyze.ts`, sem dados) |
| 6 | Q1–Q3, Q5–Q7 e Q11 respondidas | ❌ **não medidas** (bloqueio); Q4/Q8–Q10 marcadas «não medido (orçamento/bloqueio)» |
| 7 | ADR-0003/0005/0006 atualizados (Evidência + regras; 0004 **não** editado) | ✅ evidência de bloqueio e regras prontas; status inalterado |
| 8 | Sem segredos nem prompts (3 greps = 0) | ✅ 0/0/0 (executado no Mac e no Acer) |
| 9 | Smoke offline `--mock --reps 1` exit 0; `--dry-run` imprime custo por fase | ✅ EXIT=0 (8/8 reps, 34 pedidos mock); tabela nominal acima |
| 10 | Diff só nos `write_scopes` e PR aberto com Conventional Commits (sem merge) | ✅ ver PR (squash); diff esperado = `spikes/cache/`, `test/fixtures/cache-viability/`, este doc e ADR-03/05/06 |
| 11 | Tarefa fechada (G11) | ❌ **tarefa fica aberta**: bloqueio persistente na chave; proposta de DAG abaixo |

### Pendências e proposta de DAG

1. **Titular**: fornecer uma chave DeepSeek **oficial e válida** (variável de
   ambiente ou secret de CI) — o nome pode ser qualquer um; o run aceita
   `--key-env NOME`.
2. **Reexecutar a F0-09 real** (1 comando acima; ~US$ 1,30 estimado «com cache»
   fora do pico, teto 2,00): `--only CONTROLS` → validar C0–C3 → matriz completa
   `--resume` → `analyze` → atualizar este doc e ADRs com os números e aplicar as
   decisões; exportar fixtures reais.
3. **F0-GATE** não aprova K2 sem medição (K2_OPEN registado); a alternativa é o
   titular aceitar explicitamente um K2 provisório ou a F1-10 medir K2 dentro do
   seu teto (US$ 0,50) e devolver ao gate.
4. **F1-10** pode absorver a medição real usando o mesmo harness/protocolo
   (importar `spikes/cache/` como referência; o protocolo de base/medida já é o
   único definido com a F1-10).
