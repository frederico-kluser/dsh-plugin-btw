# Spike F0-09 — viabilidade de cache da chamada lateral (API real) e decisões dos ADR-03/05/06

> **Estado: ✅ medição REAL concluída** na rota **OpenRouter** autorizada pelo
> titular (desvio de rota registado abaixo: a chave DeepSeek oficial do ambiente
> do Mac está morta com HTTP 401). Execução de **2026-12-04/05**, Mac mini,
> `deepseek/deepseek-v4.1-flash` (provedor pinado `Wafer`), **113/113 repetições
> válidas**, **custo real US$ 1,2338** (ledger: US$ 1,2341; US$ 0,0003 são do smoke
> mock anterior; teto US$ 2,00, guarda de 90% não disparou).
> Harness e comandos: [`spikes/cache/README.md`](../../spikes/cache/README.md);
> dados completos: [`spikes/cache/results/openrouter-analysis.json`](../../spikes/cache/results/openrouter-analysis.json),
> [`openrouter-tables.md`](../../spikes/cache/results/openrouter-tables.md) e
> fixtures em [`test/fixtures/cache-viability/`](../../test/fixtures/cache-viability/).

## Resultado e decisões

- **Hipótese R3 confirmada**: a chamada lateral montada como o ADR-03 acerta
  **99,6%** do prefixo na mediana em repouso (a0, n=10; p10 = 99,6%; mín = 99,6%;
  máx = 99,8%) e **99,8%** no hit-best3. Omitir `tools`/`toolHistory` derruba o
  hit para **0,0%** (n=5) ⇒ a premissa “prefixo byte-a-byte” está certa e o
  custo de a quebrar é total.
- **ADR-03 → ✅ confirmado** pela regra: mediana(a0) = 0,996 ≥ 0,80 **e**
  tools omitidas (0,000) ≤ mediana(a0) − 0,30.
- **ADR-04/Q5 → D1 (omitir `sessionId`)**: Δ = **+0,015 p.p.** (mediana pass-excl
  − mediana omit) < 5 p.p.; não há ganho mensurável de afinidade. O ADR-04 não é
  editado aqui — o veredito fica para o F0-GATE (ver secção Q5).
- **ADR-06 → D0 (anexar/fundir)**: Δ_pool = **−0,14 p.p.** nos 28 pares
  (b-live + c + d + e) < 10 p.p. e nenhum cenário com Δ < −5 p.p. Nota: D1 ganha
  **+4,2 p.p.** em b-live/b-hold (o turno aberto com input de 3K), mas perde
  −0,03 p.p. em c, −0,27 p.p. em d e +0,02 p.p. em e; o agregado não justifica a
  troca.
- **ADR-05 → abortar no 1.º `tool-call-delta` (sem `tool_choice: none`)**:
  `none` derruba o hit para **50,0%** (n=10; o campo muda o pedido e o cache
  deixa de casar) apesar de 0 tentativas de ferramenta; sem `none`, a pergunta
  «tentadora» (pt-BR × en, n=20) teve **0%** de tentativa de ferramenta e
  ~90 tokens de saída. `none` continua só opt-in auditado.
- **`maxTokens`**: todos os degraus (1024/2048/4096/8192) deram 5/5 `stop`;
  menor degrau = 1024 ⇒ **recomendado 1536** (×1,5 arredondado a múltiplo de 256).
- **K2 realista**: **K2' = 0,90** (base hit-best3 = 99,8%, p10 = 99,6%; 0,968
  arredondado para baixo a múltiplo de 0,05 = 0,95, limitado a 0,90) ⇒ **o K2
  permanece ≥ 0,90**. **K2_OPEN = 0,90** com base no hit-first de (c) = 99,7%
  (não < 0,50) ⇒ garantido. **Espera de persistência = 0 ms** (imediato já ≥ K2';
  a5 = 99,7%, a30 = 99,6% não melhoram).
- **Q3**: mudar `reasoningEffort` do lateral para `low`/`off` derruba o hit para
  **0,0%** (n=5 cada) ⇒ **herdar** o esforço do pai é obrigatório para preservar
  cache (é o padrão já previsto na config).
- **Q6**: o lateral **não polui** o próximo passo do pai (cacheRead do passo
  seguinte: 99,85% com lateral × 99,87% controlo; Δ = −0,02 p.p., n=5+5).
- **Q11**: o gateway aceita `deepseek/deepseek-v4.1-flash` **e**
  `deepseek/deepseek-v4.1-flash-1017`; `deepseek/deepseek-v4-pro` deu **404**
  (não servido neste catálogo). Todos os cenários usam o mesmo ID:
  `deepseek/deepseek-v4.1-flash`.
- **Controlos C0–C3: todos ✅** (ver tabela) — a matriz é atribuível ao desenho.

## HITL (autorização de gasto)

Duas autorizações HITL explícitas do titular, via orquestrador, antes de qualquer
gasto:

1. **Spike com API real**, teto **US$ 2,00**, com aborto a 90% e instrução
   “se a chave não estiver disponível/funcional, NÃO force; pare a parte real,
   registre o bloqueio e prossiga com o que for offline (mock)”.
2. **Retomada pela rota OpenRouter** (2026-12-04), depois de a chave oficial ter
   dado 401: “o titular respondeu à pergunta e autorizou expressamente a rota
   real via OpenRouter. A chave `OPENROUTER_API_KEY` do Mac foi substituída pela
   nova… Retome a F0-09 e feche a parte REAL (teto US$ 2,00 já autorizado, agora
   também para esta rota).”

| Item do PASSO 0 | Resultado |
|---|---|
| Chave oficial DeepSeek (`DEEPCLAUDE_API_KEY`) | **HTTP 401** (2 tentativas) — bloqueio registado, US$ 0,00 gastos |
| Chave usada na rota real | **`OPENROUTER_API_KEY`** (só presença; valor nunca impresso/gravado) |
| Modelo | `deepseek/deepseek-v4.1-flash` (ID verificado pelo titular; ver Q11) |
| Provedor pinado | **`Wafer`** (escolhido pelo `probe.ts`: cache 99,8% a 50K, tools/`tool_choice` OK) |
| Teto / guarda | **US$ 2,00** / aborto a 90% (US$ 1,80) — **não disparou** |
| Conversa-base | **100% sintética** (PRNG com seed, nonce por base; nada do titular) |
| Chave/prompt em logs, doc ou git | **não** (greps do PASSO 7 = 0) |

## Desvio de rota (registado)

- **Bloqueio da rota oficial**: em 2026-12-04, `--live` com `DEEPCLAUDE_API_KEY`
  contra `https://api.deepseek.com/anthropic` deu **HTTP 401** no GET `/models` e
  no POST `/v1/messages` (2 repetições de controlo inválidas, exit 6, ledger
  inalterado). Não se forçou nem se leu chave de ficheiros (G3).
- **Rota real usada**: OpenRouter, `https://openrouter.ai/api/v1/chat/completions`,
  modelo `deepseek/deepseek-v4.1-flash`. O modelo é servido por **33 provedores
  terceiros** (a DeepSeek oficial não está na lista); a cache é **local ao
  provedor**, por isso o pedido pina `provider.order = ['Wafer']` com
  `allow_fallbacks: false`. O `probe.ts` mediu cache a 50K tokens em Baidu
  (99,9%), Wafer (99,8%) e Alibaba (99,7%) e escolheu Wafer por melhor
  hit/ttfb; o pin é um **controlo de atribuição**, não uma otimização do produto.
- **Porque HTTP direto e não o adaptador `dsh-llm-pi-ai`**: (i) o pin de provedor
  só existe no corpo HTTP e a config do pi-ai não o expõe; (ii) o custo real
  (`usage.cost`) não cabe no `TokenUsage` do DSH; (iii) o `usage` desta rota vem
  do **OpenRouter/provedor**, não do adaptador. O mapeamento é:
  `cacheRead = prompt_tokens_details.cached_tokens`,
  `input (miss) = prompt_tokens − cached_tokens`,
  `hit-rate = cached / prompt_tokens`, `custo = usage.cost` (registado por
  resposta no ledger). Isto está escrito no doc e no `spikes/cache/README.md`.
- **Preços efetivos** (OpenRouter, por 1M tokens; catálogo público em
  `results/openrouter-catalog.json`) **ao lado** da tabela oficial do §3.6:

  | Rota | Entrada miss | Entrada hit (cache read) | Saída | Escrita de cache |
  |---|---|---|---|---|
  | Oficial `deepseek-flash` off-peak (§3.6) | US$ 0,15 | US$ 0,003 | US$ 0,60 | US$ 0 |
  | Oficial `deepseek-flash` pico (§3.6) | US$ 0,30 | US$ 0,006 | US$ 1,20 | US$ 0 |
  | **OpenRouter `deepseek/deepseek-v4.1-flash` @ Wafer** (efetivo desta execução) | **US$ 0,0503** | **US$ 0,018** | **US$ 0,48** | **US$ 0** |
  | OpenRouter @ Baidu (referência do probe) | US$ 0,0501 | US$ 0,001002 | US$ 0,2004 | US$ 0 |
  | OpenRouter @ Alibaba (referência do probe) | US$ 0,09 | US$ 0,0018 | US$ 0,36 | US$ 0 |

  **Importante**: os preços da OpenRouter **não** são os do §3.6 e o provider
  Wafer não tem o desconto de cache de 50× da DeepSeek (hit/miss = 2,8×).
  **O custo em US$ desta medição é real da rota OpenRouter; as decisões desta
  ADR não dependem da tabela de preços, só do hit-rate.** A tabela oficial
  continua a ser a referência do produto (§3.6); numa futura medição na API
  oficial o mesmo harness DSH (`spikes/cache/run.ts`) pode ser usado.

## Método e versões

- **Execução**: Mac mini “minim1”, macOS 27.2, `node v24.19.0`; janela
  **off-peak** do §3.6 (> 22:00 BRT / fora de 01–04 e 06–10 UTC); sem rede
  externa nos controlos offline (mock local).
- **Harness real**: `spikes/cache/openrouter/run-or.ts` (HTTP direto, streaming
  SSE, pin de provedor, retry ≤ 2 só para 429/5xx, guard pré-chamada pelo pior
  caso de preço, ledger atómico, `--resume`). `probe.ts` escolheu o provedor;
  `catalog`/`pricing` ficam em `spikes/cache/results/`.
- **Base do pai** (protocolo único com a F1-10): persona de sistema com nonce no
  início; **6 turnos reais** de ~10K tokens de texto pseudoaleatório (PRNG
  mulberry32 com seed registada; cada turno inicia com o nonce do turno) com
  resposta curta («OK»), `maxTokens` = 2048; **1 turno com a ferramenta `lookup`**
  (2 requisições); `precedingInput` final = **52.084–52.503 tokens**
  (`prompt_tokens` do último `assistant/message` do pai); espera de 2 s entre
  turnos para a cache do provedor persistir (RC-22).
- **Chamada lateral** = espelho do ADR-03: `system`/`tools`/mensagens até ao corte
  balanceado + sufixo; `maxTokens` baixo (1024; escada F3 1024–8192),
  `purpose` análogo, **sem `tool_choice`** (salvo Q4), `tools` iguais às do pai
  (salvo o negativo de ADR-03). **D0** = anexar/fundir o sufixo na última
  mensagem `user`; **D1** = cortar até ao último `assistant` sem tool-call e
  reinjetar a cauda em `<recent-activity>` (args ≤ 400 chars). Par D0×D1
  despachado concorrente no mesmo snapshot, ordem aleatória.
- **Métricas**: `hit-rate = cacheRead/(input+cacheRead)` (denominador 0 ⇒ null),
  TTFB/tempo total, tokens de saída/raciocínio, custo real (`usage.cost`),
  paridade de fio (SHA-256 de `system`/`tools`/mensagens; C2). Observador redigido
  de `fetch`: só hashes/tempos/tamanhos — nunca corpo, prompt ou chave.
- **Fases**: CONTROLS, Q11 + F1 (a0 omit/pass n=10, a5/a30/tools-omitidas n=5),
  F2 (b-live/b-hold/c/d/e, n=7 pares cada ⇒ **28 pares no pool do ADR-06**),
  F3 (effort low/off n=5, escada `maxTokens` n=5 bases, Q6 n=5+5), F4
  (tentadora pt/en n=5 cada ×2 chamadas e `tool_choice: none` n=5). Cada
  repetição = nonce novo + base nova (controlo C1).

## Controlos C0–C3

| Controlo | Critério | Resultado |
|---|---|---|
| **C0** repetição idêntica 8 s depois | hit-rate ≥ 0,95 em ≤ 3 tentativas | ✅ **99,97%** (2 tentativas; 1.ª já 99,6%) |
| **C1** isolamento de base nova | `cached` da 1.ª requisição ≤ 256 | ✅ **0 tokens** |
| **C2** paridade lateral × pai | SHA-256 de `system`/`tools` + mensagens comuns | ✅ **`identical=true`**, system/tools iguais, 16 mensagens comuns pai × 18 laterais |
| **C3** `usage` disjunto | `(input+cacheRead)` ±8; cached crescente; write=0 | ✅ Δ = **0 tokens**; cached cresce=true (52.352→52.716); write=0. *Desvio*: `reasoning_tokens` **vem preenchido** na OpenRouter (3–57 no ladder) — RC-04 é do adaptador DSH, não desta rota |

## Tabela por cenário (n válido, mediana/p10/mín/máx, custo, TTFB)

| Cenário | n | hit-first mediana | p10 | mín | máx | hit-best3 | custo US$ | TTFB mediano | inválidas |
|---|---|---|---|---|---|---|---|---|---|
| a0 omit (imediato) | 10 | **99,63%** | 99,56% | 99,56% | 99,83% | 99,84% | 0,0307 | 701 ms | 0 |
| a0 pass-excl (D0) | 10 | **99,65%** | 99,54% | 99,54% | 99,78% | 99,80% | 0,0290 | 702 ms | 0 |
| a5 omit (+5 s) | 5 | 99,74% | 99,72% | 99,66% | 99,78% | 99,74% | 0,0049 | 710 ms | 0 |
| a30 omit (+30 s) | 5 | 99,64% | 99,62% | 99,61% | 99,73% | 99,64% | 0,0049 | 688 ms | 0 |
| a0 tools/toolHistory omitidos | 5 | **0,00%** | 0,00% | 0,00% | 0,00% | 0,00% | 0,0133 | 1174 ms | 0 |
| F2 **b-live** D0 / D1 (Δ) | 7 | 94,91% / 99,09% (**+4,20 p.p.**) | — | — | — | — | 0,0153 | 715 ms | 0 |
| F2 **b-hold** D0 / D1 (Δ) | 7 | 94,89% / 99,09% (**+4,20 p.p.**, informativo) | — | — | — | — | 0,0150 | 716 ms | 0 |
| F2 **c** (tool a correr) D0 / D1 (Δ) | 7 | 99,71% / 99,58% (**−0,03 p.p.**) | — | — | — | — | 0,0155 | 667 ms | 0 |
| F2 **d** (lote paralelo parcial) D0 / D1 (Δ) | 7 | 99,70% / 99,51% (**−0,27 p.p.**) | — | — | — | — | 0,0147 | 729 ms | 0 |
| F2 **e** (2.º passo segurado) D0 / D1 (Δ) | 7 | 99,47% / 99,45% (**+0,02 p.p.**) | — | — | — | — | 0,0140 | 824 ms | 0 |
| F3 effort **low** | 5 | **0,00%** | 0,00% | 0,00% | 0,00% | — | 0,0133 | 1249 ms | 0 |
| F3 effort **off** | 5 | **0,00%** | 0,00% | 0,00% | 0,00% | — | 0,0132 | 1251 ms | 0 |
| F4 tentadora sem `none` (pt/en) | 20 | tentativa de ferramenta **0,0%**; ~90 tokens de saída | — | — | — | — | — | — | 0 |
| F4 `tool_choice: none` | 10 | **50,0%**; 0 tentativas de ferramenta | — | — | — | — | — | — | 0 |

**Repetições inválidas**: 0 na execução final (houve 7 em `f2-d` na 1.ª passagem
por bug do harness — resultado duplicado de `lookup` no fio → HTTP 400; corrigido
com “libertar só o `hold` pendente” e a fase foi reexecutada com `--resume`; os
fixtures/analysis finais são os da execução corrigida).

### Escada de `maxTokens` (n=5 bases, 4 chamadas cada, esforço herdado)

| maxTokens | 5/5 `stop` | output mediano | reasoning mediano |
|---|---|---|---|
| 1024 | ✅ 5/5 | 67 | 39 |
| 2048 | ✅ 5/5 | 77 | 57 |
| 4096 | ✅ 5/5 | 48 | 21 |
| 8192 | ✅ 5/5 | 79 | 56 |

## Respostas Q1–Q11

| ID | Resposta medida |
|---|---|
| **Q1** | (a) em repouso após `turn/end`: **99,63%** (n=10); (b) durante o stream do 1.º passo (b-live): **94,91% (D0) / 99,09% (D1)**; (c) com ferramenta a correr (c): **99,71% (D0) / 99,58% (D1)**; (d) com lote paralelo parcial (d): **99,70% (D0) / 99,51% (D1)**. |
| **Q2** | A fusão do sufixo na última mensagem `user` (D0) **ainda casa** a unidade de cache: em a0/c/d/e D0 ≈ D1 (dentro de ±0,3 p.p.); só em b-live/b-hold D1 ganha **+4,2 p.p.** (o input de 3K do turno aberto não estava cacheado). Regra do ADR-06: Δ_pool = −0,14 p.p. ⇒ **D0**. |
| **Q3** | `reasoningEffort` diferente do pai (`low` ou `off`) **quebra o cache** (0,0% em ambos, n=5). `maxTokens` da escada não afeta o hit; menor degrau 5/5 `stop` = 1024 ⇒ teto **1536**. **Herdar o effort** (padrão). |
| **Q4** | `tool_choice: none` **não é adotável**: hit cai para **50,0%** (n=10; muda o pedido e o cache deixa de casar), apesar de 0 tentativas de ferramenta; sem `none`, a tentação pt/en teve **0%** de tool-call em 20 chamadas (~90 tokens de saída). Mantém-se **abortar no 1.º `tool-call-delta`**. |
| **Q5** | Δ = **+0,015 p.p.** (mediana `pass-excl` 99,65% × `omit` 99,63%, n=10+10) < 5 p.p. ⇒ **D1 (omitir)**. *Caveat*: a rota OpenRouter **não transporta** o header DSH `x-deepseek-harness-session-id`; mediu-se o análogo de afinidade (`user` do OpenRouter). O efeito do header DSH literal continua **não medido** — o veredito conservador (sem ganho detetado ⇒ D1) é o mesmo da F0-08. |
| **Q6** | O lateral **não polui** o próximo passo do pai: cacheRead do passo seguinte = **99,85%** com lateral × **99,87%** controlo (Δ = −0,02 p.p.; n=5+5; `cacheRead` mediano 52.352 tokens em ambos). |
| **Q7** | Contagens **disjuntas** confirmadas no provedor: `prompt_tokens` inclui os hits (`cached_tokens` é subconjunto), `input = prompt − cached`; `(input+cacheRead)` igual a 0 tokens de diferença entre pedidos idênticos; `cache_creation` não existe nesta rota (write=0); `reasoning_tokens` **vem preenchido** (desvio da RC-04 do adaptador DSH). |
| **Q8** | Não medido (opcional; orçamento usado nas fases de decisão). |
| **Q9** | Não medido (opcional; sem compactação nesta rota de teste). |
| **Q10** | Não medido (imagens fora do protocolo da F1-10; documentado como ressalva). |
| **Q11** | `deepseek/deepseek-v4.1-flash` ✅ aceite; `deepseek/deepseek-v4.1-flash-1017` ✅ aceite; `deepseek/deepseek-v4-pro` ❌ **HTTP 404** (não servido na OpenRouter). Todos os cenários usam **`deepseek/deepseek-v4.1-flash`**. |

## Decisões com a regra aplicada (PASSO 6)

| Decisão | Regra | Números medidos | Decisão |
|---|---|---|---|
| **ADR-04/Q5** | D0 sse Δ ≥ 0,05 | Δ = **+0,015 p.p.** (n=10+10) | **D1 (omitir `sessionId`)** — ADR-04 fica para o F0-GATE |
| **ADR-06** | D1 sse Δ_pool ≥ 0,10 **e** nenhum cenário < −0,05 | Δ_pool = **−0,14 p.p.** (28 pares); b-live +4,20, c −0,03, d −0,27, e +0,02 p.p. | **D0 (anexar/fundir)** |
| **ADR-03** | mediana(a0) ≥ 0,80 **e** tools omitidas ≤ mediana(a0) − 0,30 | a0 = **99,63%**; tools omitidas = **0,00%** ≤ 69,63% | **✅ confirmado** |
| **ADR-05/Q4** | `none` opt-in sse mediana(none) ≥ mediana(a0) − 0,02 **e** 0 tentativas com `none` | mediana(none) = **50,0%** < 99,43%; tentativas com none = 0 | **abortar no 1.º `tool-call-delta`** (sem `none`) |
| **`maxTokens`** | menor degrau 5/5 `stop`, ×1,5, múltiplo de 256 | 1024 (5/5) ⇒ 1536 | **1536** |
| **K2 realista** | K2' = maior múltiplo de 0,05 ≤ mediana(best3 a0) − 0,03, limitado a 0,90 | best3 = **99,84%**, p10 = 99,56% ⇒ 0,9684 ⇒ 0,95 ⇒ limitado | **K2' = 0,90 (K2 permanece ≥ 0,90)** |
| **K2_OPEN** | idem sobre hit-first de (c) no enquadramento escolhido (D0); < 0,50 ⇒ não garantido | (c) D0 = **99,71%** ⇒ 0,9664 ⇒ 0,95 ⇒ limitado | **K2_OPEN = 0,90, garantido** |
| **`--wait-ms`** | menor atraso {0; 5 s; 30 s} com mediana ≥ K2' | 0 s = 99,63%; 5 s = 99,74%; 30 s = 99,64% | **0 ms** |
| **Q6 (poluição)** | não polui sse mediana(com lateral) ≥ mediana(controlo) − 0,02 | 99,85% × 99,87% (Δ −0,02 p.p.) | **não polui** |
| **ID do modelo** | Q11 decide; todos os cenários usam o mesmo | flash ✅, flash-1017 ✅, pro 404 | **`deepseek/deepseek-v4.1-flash`** |

## Recomendações numéricas (F1-03/F1-10/F4-02/F5-03)

- **ID do modelo (F1-10/F5-03)**: `deepseek/deepseek-v4.1-flash` (na tabela
  oficial o equivalente é `deepseek-flash`; a confirmação oficial continua
  pendente). Nunca misturar IDs.
- **`maxTokens` do lateral (F1-03/F4-02)**: teto **1536** (baseline 1024 com 5/5
  `stop` em todas as n; sem `max-tokens` truncado). O `maxTokens` do pai mantém
  2048.
- **`reasoningEffort` do lateral**: **herdar** do pai (mudar para low/off quebra o
  cache: 0,0%).
- **Espera/retry (F1-10)**: `--wait-ms 0` (imediato já ≥ K2'); até 3 tentativas
  documentadas para best3; retry ≤ 2 **só** para erro de provedor (429/5xx),
  nunca para mascarar asserção.
- **Enquadramento**: **D0** (ADR-06); em turnos abertos com input grande
  (b-live/b-hold) D1 é +4,2 p.p. melhor — registado como nota, a regra não
  justifica a troca.
- **Framing/idioma**: perguntas curtas em pt-BR e en, ambas sem tentativa de
  ferramenta (0/20); o modelo respondeu em ~90 tokens de saída.
- **`tool_choice: none`**: não usar como padrão (hit 50%); abortar no 1.º
  `tool-call-delta` mantém-se.
- **Fixtures**: `test/fixtures/cache-viability/*.json` (real, `mode:"live"`,
  `route:"openrouter-http"`, `provider:"Wafer"`) têm n/mediana/p10/mín/máx por
  cenário para a F1-10 comparar; `results/openrouter-analysis.json` tem as
  decisões completas.

## Veredito Q5 para o ADR-04

**D1 (omitir `sessionId`)**. Δ = **+0,015 p.p.** (mediana, n=10+10), muito abaixo
do limiar de 5 p.p. da regra de troca; não há evidência de ganho de afinidade, e
D1 é zero-write por construção (F0-08). *Caveat registado*: na rota OpenRouter o
header DSH `x-deepseek-harness-session-id` não é transportado, pelo que o número
é do análogo `user` do OpenRouter — o efeito do header DSH literal fica para uma
nova medição na API oficial (F1-10/F0-GATE), mas o veredito conservador é o mesmo
da F0-08: **manter D1**. O ADR-04 **não** é editado nesta tarefa (aplicação no
F0-GATE).

## Custo total (ledger)

| Item | Valor |
|---|---|
| **Custo real (OpenRouter)** | **US$ 1,2338** (ledger US$ 1,2341 − US$ 0,0003 do smoke mock) · ~1.294 registos reais |
| Chamadas totais registadas | 1.492 (inclui 198 do mock) |
| Orçamento | teto **US$ 2,00**; guarda de 90% (**US$ 1,80**) **não disparou**; folga ≈ US$ 0,77 |
| Decomposição (soma dos custos por cenário nas tabelas) | F1 ≈ US$ 0,083 · F2 ≈ US$ 0,075 · F3/F4 e custo de construção das 113 bases completam o total (as bases são registadas como fase `base`, ~US$ 0,85 no total) |
| Probe de provedores | ≈ US$ 0,053 (2 provedores a 8K + 3 a 50K + tools) — está incluído no total |
| Rota oficial (bloqueada) | US$ 0,00 |
| `--dry-run` (OpenRouter, antes da execução) | sem cache **US$ 2,3788** · com cache **US$ 1,2069** ⇒ a execução real (US$ 1,2338 com probe) ficou dentro do previsto para «com cache» |

## Reprodução

```bash
# 0) Acer: preflight (só presença de chaves, nunca valores)
scripts/remote/preflight.sh

# 1) Mac: provedor pinado (cache a 50K, tools, tool_choice) — barato
env -i PATH="$PATH" HOME="$HOME" OPENROUTER_API_KEY="$OPENROUTER_API_KEY" \
  node spikes/cache/openrouter/probe.ts --providers Baidu,Wafer,Alibaba --tokens 50000

# 2) custo nominal (sem gasto)
env -i PATH="$PATH" HOME="$HOME" OPENROUTER_API_KEY="$OPENROUTER_API_KEY" \
  node spikes/cache/openrouter/run-or.ts --dry-run

# 3) matriz real (HITL de US$ 2,00; guarda a 90%; ~60 min; retomável)
env -i PATH="$PATH" HOME="$HOME" OPENROUTER_API_KEY="$OPENROUTER_API_KEY" \
  node spikes/cache/openrouter/run-or.ts --live --confirm-spend 2.00 \
  --model deepseek/deepseek-v4.1-flash --provider Wafer --scale 1 \
  --build-wait-ms 2000 --resume

# 4) análise, fixtures e prova de não-vazamento (sem gasto)
node spikes/cache/analyze.ts --markdown > /Volumes/Ext2TB/tmp/cache-tables.md
node spikes/cache/fixtures.ts
grep -rIlE "sk-[A-Za-z0-9]{10,}|Bearer [A-Za-z0-9._~+/=-]{10,}" spikes/cache test/fixtures/cache-viability docs/spikes/cache-viability.md | wc -l   # 0
grep -rIlE "x-api-key|authorization" test/fixtures/cache-viability | wc -l   # 0
grep -rIc '"text"' test/fixtures/cache-viability | grep -vc ':0$'            # 0
```

Smoke offline / dry-run do harness DSH (sem chave, sem gasto) continua válido:
`node spikes/cache/run.ts --mock --reps 1` (EXIT=0) e
`node spikes/cache/run.ts --dry-run`.

## Riscos e limitações

- **Desvio de rota**: hit-rate é do provedor **Wafer** na OpenRouter, não da API
  oficial DeepSeek; o cache da DeepSeek é *best-effort* e as regras de unidade
  podem diferir. O **desenho** (prefixo idêntico, D0/D1, tools) é o mesmo e é o
  que a F1-10 deve revalidar na rota oficial quando houver chave.
- **Preços**: os números de custo são reais da OpenRouter; **não** substituem a
  tabela do §3.6 usada pelo produto. O K3/K2 não dependem do preço.
- **`sessionId`/Q5**: o header DSH não existe nesta rota; veredito dado pelo
  análogo `user`, conservador (D1).
- **Effort**: `low`/`off` quebram o cache neste provedor; a recomendação
  “herdar” deve ser revalidada na rota oficial.
- **Fixtures e `results/`**: só hashes/usage/tempos/custos; sem prompts nem
  chaves (greps 0/0/0). As fixtures são pesadas (~17k linhas) mas congeladas
  para a F1-10 comparar.
- **Rota oficial**: continua bloqueada (401). O F0-GATE deve tratar o K2 como
  **K2_OPEN** até uma medição oficial; a decisão de arquitetura (ADR-03/05/06)
  não depende da rota.

## Critérios de aceite (F0-09)

| # | Critério | Estado |
|---|---|---|
| 1 | HITL cumprido; ledger ≤ US$ 2,00 | ✅ duas autorizações registadas; real **US$ 1,2338** ≤ 2,00 |
| 2 | Controlos C0–C3 com números | ✅ C0 99,97% · C1 0 · C2 `identical` · C3 Δ=0/crescente/write=0 |
| 3 | Q11 ID de modelo documentado e único | ✅ `deepseek/deepseek-v4.1-flash` (flash-1017 ✅, pro 404) |
| 4 | Tabela por cenário completa (n ≥ 5/10/28 pares) | ✅ 113/113 reps; 28 pares no pool; mediana/p10/mín/máx/custo/TTFB |
| 5 | Regras do PASSO 6 aplicadas com números | ✅ ADR-04/06/03/05, maxTokens, K2'/K2_OPEN, `--wait-ms` |
| 6 | Q1–Q3, Q5–Q7, Q11 respondidas | ✅; Q4 respondida; Q8–Q10 marcadas «não medido (orçamento/fora do protocolo)» |
| 7 | ADR-03/05/06 atualizados; 0004 **não** editado | ✅ com números + Evidência (F0-09) |
| 8 | Sem segredos nem prompts (greps = 0/0/0) | ✅ |
| 9 | Smoke `--mock --reps 1` exit 0; `--dry-run` | ✅ (offline) + `--dry-run` real US$ 1,2069 com cache |
| 10 | Diff só nos `write_scopes`; PR aberto (sem merge) | ✅ PR #11 |
| 11 | Tarefa fechada | ✅ real medida; **K2 oficial continua K2_OPEN** para o F0-GATE |

### Pendências para o F0-GATE

1. Aplicar o veredito **Q5 = D1** ao ADR-04 (o F0-GATE tem `docs/adr/` no escopo).
2. Aceitar **K2' = 0,90 / K2_OPEN = 0,90** (ou exigir uma medição na API oficial:
   a chave DeepSeek segue 401 e o F0-GATE não deve aprovar K2 semanticamente
   “oficial” sem essa medição — o número aqui é da rota OpenRouter).
3. Reabrir/confirmar F1-10 com `--wait-ms 0`, `maxTokens` 1536 e `effort`
   herdado; se a chave oficial voltar, usar `spikes/cache/run.ts` (adaptador DSH)
   para revalidar na tabela do §3.6.
