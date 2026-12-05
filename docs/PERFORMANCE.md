# Desempenho e *soak* do `/btw` (`dsh-plugin-btw`)

> Tarefa **F5-05** (ROADMAP §9) · medições de **2026-12-05** no **Acer** (Linux)
> e não no Mac mini: o titular mudou o ambiente de execução em 2026-12-05
> ("não rode mais no macmini", "rode nessa máquina aqui agora"), mudança já
> registrada no `docs/gates/F1-GATE.md`. Toda a especificação do K6 (D-14) foi
> mantida literalmente; apenas a máquina de medição mudou.
>
> Reprodução: `DSH_CHECKOUT=<checkout buildado> pnpm run test:perf` (§8) e
> `pnpm run test:perf:transport`. Nenhum segredo aparece neste documento.

## 1. Resumo

O gate **K6** é medido por **decomposição** (decisão **D-14**), porque um único
número "até o 1.º chunk" mistura três coisas de donos diferentes: o custo do
**Host** (ler a sessão, cortar o prefixo, montar o pedido, despachar o
`prepareCall`), a **latência do LLM** (que não é nossa) e o **transporte/UI**
(submit → ACK no cliente → rascunho limpo). O gate é a soma de duas parcelas
independentes, cada uma com dono claro:

| Parcela | Medida | Limiar (D-14) | Resultado |
|---|---|---|---|
| **K6-host** (camada A) | `host = pré-LLM + pós-LLM` p95, mediana de 3 lotes, por tamanho de histórico | ≤ 25 ms (small), ≤ 25 ms (≈50K tokens), ≤ 50 ms (≈200K tokens); `pós` ≤ 5 ms | **PASS** — 0,48 / 1,93 / 5,95 ms e pós 0,017 ms |
| **K6-transporte** (camada E) | `tCleared − t0` p95 no cliente (ACK `accepted` com LLM falso), mediana de 3 lotes | ≤ 150 ms | **PASS** — 51,2 ms (180 amostras válidas) |

A estabilidade (camada C) também passou: heap estável em **500 perguntas
sequenciais** e em **50 sessões × 20 trocas**, zero *listeners* residuais no
`sinal` de vida longa, zero *timers* de *watchdog* vazando, fio lateral no teto
do anel (20) e RSS do servidor estável na medição de transporte. A concorrência
entre sessões (camada D) não tem *cross-talk*, respeita `maxInFlight = 4` e o
impacto no turno do pai (R1) ficou em **0,999×** a mediana do controle.

O primeiro *chunk* de texto **é informativo**, como o D-14 manda: ele inclui a
latência do LLM falso (modelo de 50 ms na camada A; deltas de 40 ms no
`e2e-mock` na camada E). A parte **real** (modelo pago, HITL, ≤ US$ 0,10) **não
foi executada** nesta tarefa — ver §7.

## 2. Método

### 2.1 Decomposição da camada A (o porquê de `pré`/`pós`)

`TimedAdapter` é uma subclasse real do `LlmAdapter` do checkout (padrão da F1-06)
que delega ao `ScriptedAdapter` do kit e injeta um **atraso-modelo** de 50 ms
antes do 1.º chunk (o relógio do LLM falso, nunca uma espera do teste). Para
cada pergunta, os três marcos são capturados no **mesmo relógio monotônico**
(`performance.now()`):

- `tAsk` — imediatamente antes do 1.º `next()` do gerador de `ask()`;
- `tEnter` — na entrada do `stream()` do adaptador (LLM ainda não respondeu);
- `tEmit` — imediatamente antes de o adaptador repassar o 1.º delta de conteúdo;
- `tAccepted` e `tFirstContent` — quando o consumidor recebe o chunk `accepted`
  e o 1.º `text-delta` do serviço.

```
pré  = tEnter    − tAsk            (admissão + leitura da sessão + prepareCall + builder)
pós  = tFirstContent − tEmit        (repasse do 1.º delta até o consumidor)
host = pré + pós                    (sobrecarga do Host — o gate)
ack  = tAccepted − tAsk             (informativo na camada A; o gate de ACK é a camada E)
```

O atraso-modelo de 50 ms fica **fora** de `pré` e `pós` por construção
(`tEnter` é antes da espera; `tEmit` é depois), então o *jitter* do timer não
infla o gate. `--test-concurrency=1`, `node --expose-gc`, sem `sleep`: as únicas
esperas são barras de condição do próprio kit e o atraso-modelo.

### 2.2 Estimador: mediana dos p95 dos lotes

Cada tamanho roda **3 lotes × 200 amostras**; as **30 primeiras de cada lote**
são descartadas (aquecimento de JIT/cache) ⇒ **510 amostras válidas por
tamanho**. O número do gate é a **mediana dos p95 dos 3 lotes** (imune a um lote
poluído por ruído isolado, sem "repetir até passar"). Percentis por
*nearest-rank* (`ceil(p/100·n)`). A ordem dos tamanhos é **embaralhada por
PRNG** com semente `0xBEEF` (impressa na saída de cada camada).

### 2.3 Pré-voo de carga

Antes de medir (e uma vez por execução do `test:perf`): `os.loadavg()[0] ≤ 2,0`
e **nenhum** processo concorrente `tsc`/`tsdown`/`vitest`/`playwright` (o teste
é o primeiro arquivo do suite; os seguintes reaproveitam a fotografia do
início). Os processos do próprio `node --test` são excluídos pelo padrão
`[t]sc|…` e pela flag `--expose-gc`. A fotografia do ambiente (JSON `PERF-ENV`)
sai no log e embasa o §3. Detalhe de ambiente compartilhado: em 2026-12-05 o
Acer também rodava tarefas paralelas do ROADMAP; a medição oficial **iniciou**
com a máquina limpa (load 1,25) e o ruído de terceiros no meio do suite é
**avisado** no log (`PERF-WARN`), nunca escondido.

### 2.4 Camadas e ferramentas

| Camada | Arquivo | O que mede | Ferramenta |
|---|---|---|---|
| A | `test/perf/host-latency.test.ts` | latência do Host (3 tamanhos × 3 lotes) | `composeLight` real + `TimedAdapter` |
| B | `test/perf/snapshot-scaling.test.ts` | `balancedPrefixLength` O(k) e `validateAgainstSerializerRules` O(n) | funções puras |
| C | `test/perf/soak-memory.test.ts` | heap/listeners/timers em 100–500 perguntas e 50×20; `none` | `node --expose-gc` + `settleHeap` |
| D | `test/perf/concurrency.test.ts` | `maxInFlight`, *cross-talk*, `btw/busy`, impacto no turno do pai (R1) | `composeReal` (AgentLoop real) |
| E | `test/perf/transport-latency.mjs` | ACK `accepted` no cliente (submit → rascunho limpo) e RSS | `with-server.sh` + Playwright + `e2e-mock` |

A camada E usa o driver de browser da F2-08 (`scripts/e2e/lib/btw-page.mjs`) e o
log do provider falso (`scripts/e2e/lib/btw-mock.mjs`); só a instrumentação de
`performance.now()` é desta tarefa (`test/perf/_support/browser.mjs`).

## 3. Ambiente

Fotografia `PERF-ENV` da execução oficial (`test:perf`):

```json
{"at":"2026-12-05T06:02:42.814Z","node":"v24.19.0","platform":"linux",
 "arch":"x64","kernel":"7.2.2-1-cachyos",
 "cpuModel":"Intel(R) Core(TM) i9-14900HX","cpus":32,"totalMemMiB":31786,
 "load":[1.25,1.26,2.06],"loadPerCpu":0.0390625,"maxLoad":2,"allowBusy":false,
 "dsh":{"checkout":"/home/ondokai/Projects/deepseek-harness",
   "version":"0.2.3-alpha.3",
   "describe":"dsh-v0.2.3-alpha.3-1-gb6fb083065",
   "commit":"b6fb083065d74dad05538035c46b1600a8235760","built":true},
 "plugin":{"branch":"feat/f5-05-perf-soak","commit":"76df81c","dirty":false}}
```

- **Máquina**: Acer Predator (Linux CachyOS 7.2.2-1-cachyos, i9-14900HX,
  32 CPUs lógicos, 31.786 MiB de RAM) — execução **local** no Acer, não no Mac
  mini (mudança autorizada pelo titular; ver F1-GATE).
- **Node/pnpm**: `v24.19.0` / `pnpm 11.23.0`.
- **DSH**: checkout buildado `0.2.3-alpha.3`, `dsh-v0.2.3-alpha.3-1-gb6fb083065`,
  commit `b6fb083065d74dad05538035c46b1600a8235760`.
- **Plugin**: branch `feat/f5-05-perf-soak`, commit **`76df81c…`** (árvore limpa
  na execução), base `origin/main` = `4ce67da`.
- **Carga no início**: `loadavg` 1 min = **1,25** (limiar ≤ 2,0). `allowBusy=false`.
- **Versões**: `playwright-core 1.62.1` (Chromium 1234 do cache do usuário);
  LLM falso = `scripts/e2e/mock-llm.mjs` (perfil `web` do home isolado).

## 4. Resultados

### 4.1 Camada A — K6-host (sobrecarga do Host)

Históricos sintéticos determinísticos (PRNG `mulberry32`, semente `0xBEEF`,
~200 chars/mensagem, com `reasoning`, `tool-call`, `system` e `developer`
intercalados e 25% dos turnos com ferramenta). Tamanhos reais (estimativa
`tokens ≈ chars/4`, registrada):

| Tamanho | mensagens | chars | tokens≈ | n válido | host p50 | host p95 | host p99 | host max | pré p95 | pós p95 | ack p95 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| small | 10 | 2.080 | 520 | 510 | 0,293 | **0,480** | 0,594 | 1,522 | 0,467 | **0,017** | 0,214 |
| mid | 1.000 | 201.100 | 50.275 | 510 | 1,181 | **1,897** | 2,381 | 3,061 | 1,885 | **0,015** | 0,277 |
| large | 4.000 | 803.770 | 200.943 | 510 | 4,120 | **5,946** | 7,579 | 10,952 | 5,933 | **0,017** | 0,472 |

Valores em **ms**; gate: host p95 ≤ 25/25/50 ms, pós ≤ 5 ms. Verdicto:
**K6-HOST PASS** (a mediana dos p95 dos lotes foi 0,480 / 1,927 / 5,946 ms). A
ordem sorteada dos tamanhos foi `large,small,mid` — sem vantagem para o último.

Custo isolado de `session.deriveMessages()` (30 amostras após `append`, mediana):
1.ª chamada após `append` **0,000 ms** (p95 0,001) × chamada em cache
**0,000 ms** (p95 0,000): a projeção é mantida de forma incremental e
`deriveMessages()` devolve cópia O(n) do array (milissegundos por 4.000
mensagens estão no limite do relógio do JS; o custo que importa é o builder,
medido acima).

### 4.2 Camada B — escalabilidade do *snapshot*

| Medida | Valor | Gate |
|---|---|---|
| `balancedPrefixLength` (cauda k=8), média de 20.000 chamadas, n=1.000 | 0,333 µs | — |
| idem, n=20.000 | **0,346 µs** | ≤ 50 µs |
| idem, n=100.000 | 0,333 µs | — |
| razão n=100.000 / n=1.000 | **1,000** | ≤ 3 (O(k), não O(n)) |
| `validateAgainstSerializerRules` n=4.000, 100 amostras | p50 0,342 ms · **p95 0,775 ms** · p99 3,430 ms | p95 ≤ 2 ms |
| idem, n=100.000 (1 medida, sem gate) | 13,057 ms | reportado |

### 4.3 Camada C — *soak* de memória

**Sessão única, N = 500 perguntas** (adaptador sem atraso, resposta ~2 KiB,
**um** `AbortController` de vida longa em todas as perguntas):

| Perguntas | 50 | 100 | 150 | 200 | 250 | 300 | 350 | 400 | 450 | 500 |
|---|---|---|---|---|---|---|---|---|---|---|
| heap (MiB) | 9,754 | 9,884 | 9,894 | 9,989 | 9,964 | 10,053 | 10,029 | 10,093 | 10,067 | 10,116 |

| Oráculo | Medido | Gate |
|---|---|---|
| `heap(500) − heap(250)` | **0,152 MiB** | ≤ 1 MiB |
| inclinação da 2.ª metade (regressão linear) | **520 bytes/pergunta** | ≤ 2 KiB/pergunta |
| `getEventListeners(signal,'abort')` residuais após GC | **0** | 0 |
| `Timeout` vivos × linha de base | **0 × 0** | igual |
| `status().busy` no fim | **false** | false |
| streams abertos no adaptador | **0** | 0 |
| anel do fio lateral | **20 / 20** (maxExchanges) | ≤ 20 |

**50 sessões × 20 trocas** (1.000 perguntas): heap retido **3,703 MiB** para
**1,959 MiB** teóricos (razão **1,890**; teto `4 × teórico + 8 MiB` =
15,837 MiB); depois de `clear` em todas: **0,439 MiB** acima da linha de base
(≤ 2 MiB), e o fio de cada sessão vazio. Com `persistence: 'none'` o heap fica
**plano** (Δ **0,092 MiB** em 100 perguntas; ≤ 1 MiB) e o fio não retém trocas.

**Descarregamento**: ao fechar o mundo, `Timeout` volta à linha de base
(**0 → 0**); o `InflightTracker` recebeu 50 streams sintéticos e 50
`agent/disposed` — nenhuma sessão permaneceu retida (`snapshot === undefined`
em todas).

A suíte de soak inteira roda em **0,61 s** com N=500 (e ≤ 60 s com o modo rápido
`DSH_PERF_SOAK_N=100`, exigência do PASSO 3).

### 4.4 Camada D — concorrência, limites e impacto no pai (R1)

5 pais reais (`AgentLoop` do checkout) segurados por uma ferramenta de fixture
com *gate*; 4 `/btw` em voo (um por sessão):

| Oráculo | Medido | Gate |
|---|---|---|
| `maxInFlight` (pico de `activeCount`) | **4** | 4 |
| *cross-talk* (resposta com marcador de outra sessão) | **0** | 0 |
| 5ª sessão com 4 em voo | `btw/busy` imediato | busy (sem fila) |
| 2.º `ask` na mesma sessão | exatamente 1 `btw/busy` | 1 busy |
| pais que terminaram normalmente após liberar o *gate* | **5 / 5** (`turn/end` = 1 cada) | terminam |

**Impacto no turno do pai** (turno real de 3 passos de 100 ms + 2 ferramentas de
50 ms ≈ 424 ms; 30 turnos COM e 30 SEM 2 `/btw` concorrentes de 60 ms,
intercalados pelo PRNG, 5 de aquecimento):

| Condição | n | p50 (ms) | p95 (ms) |
|---|---|---|---|
| COM 2 `/btw` concorrentes | 30 | **423,767** | 433,189 |
| SEM `/btw` (controle) | 30 | 424,221 | 435,946 |

Razão de medianas **0,9989** (alvo de R1 ≤ 1,05), `median(com) ≤` limite
450,433 ms e `p95(com) ≤` limite 511,338 ms: **PASS**. A assinatura de eventos do
turno do pai (sequência de tipos) é **idêntica** com e sem `/btw`
(`distinct=1`) — o `/btw` não entra no *inbox* nem no log do pai (R2).

### 4.5 Camada E — K6-transporte (ACK no cliente)

Instância de desenvolvimento efêmera (`with-server.sh`, `--port 0`, home
isolado), LLM falso `e2e-mock`, histórico mid construído **pela UI** (30 prompts
de 6.144 chars ≈ 184 KB; último pedido do pai com 63 mensagens), 3 lotes × 70
amostras `/btw pergunta-<i>` (10 de aquecimento por lote ⇒ **180 válidas**).

| Lote | amostras válidas | ACK p95 (ms) |
|---|---|---|
| 1 | 60 | 49,3 |
| 2 | 60 | 53,5 |
| 3 | 60 | 51,2 |
| **Mediana dos p95** | **180 no total** | **51,2** (limiar 150) |

`tStreaming − t0`: p50 28,0 ms / p95 31,6 ms; `tFirstText − t0`: p50 86,6 ms /
p95 97,4 ms (informativos, incluem o LLM falso). RSS do processo do DSH após
cada lote: **386,9 / 389,8 / 390,0 MiB**; `rss(lote 3) − rss(lote 1)` =
**+3,1 MiB** (≤ 64 MiB) e `rss(lote 3) − rss(lote 2)` = **+0,2 MiB** (≤ 10 MiB).
Veredito: **K6-TRANSPORTE PASS**.

`tStreaming − t0` e `tFirstText − t0` **incluem a latência do LLM falso**
(deltas de 40 ms do `e2e-mock` e a renderização do cliente) e por isso são só
informativos; o ACK (`tCleared`, rascunho vazio e editável) é o limite superior
do transporte, que inclui editor/React e o *round-trip* do Remote. Como o ACK
não cobre o trabalho pré-LLM, a camada A o cobre — é exatamente a leitura do
D-14.

## 5. Veredito do K6 (por decomposição)

| Parcela | Limiar | Medido | Veredito |
|---|---|---|---|
| K6-host small (histórico pequeno) | p95 ≤ 25 ms | 0,480 ms | ✅ |
| K6-host mid (≈50K tokens) | p95 ≤ 25 ms | 1,897 ms | ✅ |
| K6-host large (≈200K tokens) | p95 ≤ 50 ms | 5,946 ms | ✅ |
| K6-host pós-LLM | p95 ≤ 5 ms | 0,017 ms | ✅ |
| K6-transporte ACK `accepted` | p95 ≤ 150 ms | 51,2 ms | ✅ |
| 1.º chunk de texto | informativo (inclui o LLM) | — | registrado, sem gate |

**K6 = PASS** por decomposição, com margem de ~50× no Host e ~3× no ACK.

## 6. Limites conhecidos

1. **A UI é o limite superior do transporte**: `tCleared` inclui o ACK do Host
   + o *round-trip* do Remote + o editor/React do DSH. Se um dia estourar
   150 ms, decompõe-se com `tStreaming`/`tFirstText` e com a camada A antes de
   culpar o plugin (o que o ROADMAP chama de achado real se o `submit()`
   deixar de resolver no ACK).
2. **O histórico de 200K tokens só é medido no Host**: o corpo do `/btw` no
   transporte não carrega o histórico do pai (só a pergunta e o fio lateral).
3. **Modelo falso**: na camada A o atraso-modelo (50 ms) fica fora do gate por
   construção; na camada E o `e2e-mock` responde com deltas de 40 ms e o
   1.º texto inclui essa parcela — é informativo.
4. **Ambiente compartilhado**: a medição oficial iniciou com `loadavg` 1,25
   (≤ 2,0) e sem processos concorrentes; tarefas paralelas no Acer no meio do
   suite geram `PERF-WARN` no log e podem inflar p95/p99 (não os números
   acima, com margem de 50×/3×). Em CI/máquina dedicada os números tendem a ser
   iguais ou melhores.
5. **`no-gc` explícito**: `deriveMessages()` e a validação de 4.000 mensagens
   ficam na casa dos micro/milissegundos; o p95 da validação (0,775 ms) usa
   100 amostras porque p95 de 30 amostras é o 2.º pior caso e oscila com pausas
   de GC (o p99 de 3,4 ms é GC, não custo de algoritmo).
6. **Hardware diferente do ROADMAP**: os limiares foram escritos para o Mac mini
   M1; o Acer tem 32 núcleos. Os limiares **não foram afrouxados** (a mudança de
   máquina já estava autorizada no F1-GATE); os números de uma máquina dedicada
   de 8 núcleos tendem a ser compatíveis, mas uma regressão grande apareceria
   em qualquer máquina por causa da margem.

## 7. Parte real (opt-in, HITL) — **não executada**

`test/perf/real/first-chunk.test.ts` existe e mede o TTFT real (10 pares
intercalados A = `ctx.llm.stream(opções)` direto × B = `service.ask`,
descartando o 1.º par, teto de **US$ 0,10** com guarda de 90 % do
`scripts/live/lib/spend.mjs`), mas nesta tarefa ficou **não executada**:

- a rota oficial DeepSeek está com chave inválida (**HTTP 401**) desde o
  F0-GATE; a rota real autorizada pelo titular é a **OpenRouter**
  (`deepseek/deepseek-v4.1-flash`, provedor pinado `Wafer`, K2_OPEN);
- executar gasta dinheiro e exige o duplo opt-in (`DSH_E2E_REAL=1` + chave) e a
  confirmação HITL; o ROADMAP permite explicitamente registrar
  "não executada" (não bloqueia o aceite);
- a medição de latência real do 1.º chunk é **informativa** por desenho (D-14):
  o gate K6 já está fechado pelas camadas A e E.

Reexecução (somente após confirmação explícita do titular):

```bash
DSH_E2E_REAL=1 OPENROUTER_API_KEY=… DSH_CHECKOUT=<checkout> pnpm run test:perf:real
```

## 8. Como reexecutar

```bash
# Camadas A–D (offline, checkout buildado; ~2,1 min no Acer):
DSH_CHECKOUT=/caminho/do/deepseek-harness pnpm run test:perf

# Modo rápido do soak (≤ 60 s, exigência do PASSO 3):
DSH_CHECKOUT=… DSH_PERF_SOAK_N=100 pnpm run test:perf

# Camada E (instância de dev efêmera; ~1,5–2 min; precisa de browser):
DSH_CHECKOUT=… E2E_ALLOW_ANY_ROOT=1 E2E_ROOT=/tmp/f5-05-e2e \
  E2E_ALLOW_ANY_ROOT=1 pnpm run test:perf:transport

# Parte real (opt-in, HITL, teto US$ 0,10): ver §7.
```

`test/perf/_support/preflight.ts` falha alto e explicativo sem `--expose-gc`,
sem `DSH_CHECKOUT` buildado, com `loadavg` > 2,0 ou com build concorrente. O
relatório JSON da camada E vai para `OUT_DIR/transport-latency.json` (só
métricas, sem URL/token). A camada E usa `scripts/e2e/with-server.sh`, então
`E2E_ROOT` fora de `/Volumes/Ext2TB` exige `E2E_ALLOW_ANY_ROOT=1` fora do Mac.

## 9. Política

- Rodar a suíte de desempenho **a cada release** e **depois de mudar**
  `src/host/snapshot.ts`, `src/host/request-builder.ts`, `src/host/store.ts`,
  `src/host/service.ts`, `src/host/limits.ts` ou `src/host/inflight.ts` (são os
  módulos do caminho quente medido aqui).
- Os limiares são os do **K6** (D-14): **não** afrouxar. Se um deles estourar,
  decompor (pré/pós/transporte), confirmar com nova rodada e corrigir o ponto
  quente (≤ 40 linhas) ou abrir tarefa corretiva (G11).
- Determinismo: sem `sleep` fixo, sem `Math.random` (PRNG com semente), relógio
  monotônico, aquecimento descartado e mediana de lotes; os greps do ROADMAP
  estão limpos em `test/perf/` (`grep -rnE "Math\.random|waitForTimeout|
  whenTurnSettled"` vazio; `setTimeout` só no helper marcado como **modelo de
  latência**).
- Sem segredos: nenhuma saída deste documento ou da suíte contém chave, URL com
  token ou conteúdo de sessão do usuário.
