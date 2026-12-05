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
| **K6-host** (camada A) | `host = pré-LLM + pós-LLM` p95, mediana de 3 lotes, por tamanho de histórico | ≤ 25 ms (small), ≤ 25 ms (≈50K tokens), ≤ 50 ms (≈200K tokens); `pós` ≤ 5 ms | **PASS** — 0,48 / 2,06 / 4,32 ms e pós 0,03 ms |
| **K6-transporte** (camada E) | `tCleared − t0` p95 no cliente (ACK `accepted` com LLM falso), mediana de 3 lotes | ≤ 150 ms | **PASS** — **53,7 ms** (180 amostras válidas) |

A estabilidade (camada C) também passou: heap estável em **500 perguntas
sequenciais** e em **50 sessões × 20 trocas**, zero *listeners* residuais no
`sinal` de vida longa, zero *timers* de *watchdog* vazando, fio lateral no teto
do anel (20) e RSS do servidor estável na medição de transporte. A concorrência
entre sessões (camada D) não tem *cross-talk*, respeita `maxInFlight = 4` e o
impacto no turno do pai (R1) ficou em **1,005×** a mediana do controle (dentro
da folga de +5 ms). O primeiro *chunk* de texto **é informativo**, como o D-14
manda: ele inclui a latência do LLM falso (modelo de 50 ms na camada A; deltas
de 40 ms no `e2e-mock` na camada E). A parte **real** (modelo pago, HITL,
≤ US$ 0,10) **não foi executada** nesta tarefa — ver §7.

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
`[t]sc|…` e pela flag `--expose-gc`; comandos de **monitoramento** (`pgrep -f
'chrome-headless|playwright'`) são excluídos porque carregam a palavra no próprio
argumento. A fotografia do ambiente (JSON `PERF-ENV`) sai no log e embasa o §3.

O Acer também rodava **tarefas paralelas do ROADMAP** durante a janela: a
medição oficial **iniciou** com a máquina limpa (load 1,92 na camada A e 1,88 na
camada E, sem processos concorrentes no portão de entrada); ruído de terceiros
no meio do suite é **avisado** no log (`PERF-WARN`), nunca escondido.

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

Duas execuções oficiais, ambas com a árvore **limpa** (`dirty=false`) e
`allowBusy=false`; o commit difere porque uma corrida na instrumentação do 1.º
texto da camada E (texto renderizado num frame depois do `state=done`) foi
corrigida entre elas — nenhum número das camadas A–D mudou com o fix, que só
toca a captura do cliente:

```json
// test:perf (camadas A–D)
{"at":"2026-12-05T06:20:14.432Z","node":"v24.19.0","platform":"linux",
 "arch":"x64","kernel":"7.2.2-1-cachyos",
 "cpuModel":"Intel(R) Core(TM) i9-14900HX","cpus":32,"totalMemMiB":31786,
 "load":[1.92,2.67,2.72],"loadPerCpu":0.06,"maxLoad":2,"allowBusy":false,
 "dsh":{"checkout":"/home/ondokai/Projects/deepseek-harness",
   "version":"0.2.3-alpha.3",
   "describe":"dsh-v0.2.3-alpha.3-1-gb6fb083065",
   "commit":"b6fb083065d74dad05538035c46b1600a8235760","built":true},
 "plugin":{"branch":"feat/f5-05-perf-soak","commit":"e95d1b1","dirty":false}}

// test:perf:transport (camada E)
{"at":"2026-12-05T06:34:47.112Z","node":"v24.19.0","platform":"linux",
 "arch":"x64","kernel":"7.2.2-1-cachyos",
 "cpuModel":"Intel(R) Core(TM) i9-14900HX","cpus":32,"totalMemMiB":31786,
 "load":[1.88,2.87,2.93],"loadPerCpu":0.05875,"maxLoad":2,"allowBusy":false,
 "dsh":{"checkout":"/home/ondokai/Projects/deepseek-harness",
   "version":"0.2.3-alpha.3",
   "describe":"dsh-v0.2.3-alpha.3-1-gb6fb083065",
   "commit":"b6fb083065d74dad05538035c46b1600a8235760","built":true},
 "plugin":{"branch":"feat/f5-05-perf-soak","commit":"65f459f","dirty":false}}
```

- **Máquina**: Acer Predator (Linux CachyOS 7.2.2-1-cachyos, i9-14900HX,
  32 CPUs lógicos, 31.786 MiB de RAM) — execução **local** no Acer, não no Mac
  mini (mudança autorizada pelo titular; ver F1-GATE).
- **Node/pnpm**: `v24.19.0` / `pnpm 11.23.0`.
- **DSH**: checkout buildado `0.2.3-alpha.3`, `dsh-v0.2.3-alpha.3-1-gb6fb083065`,
  commit `b6fb083065d74dad05538035c46b1600a8235760`.
- **Plugin**: branch `feat/f5-05-perf-soak`; base `origin/main` = `cc1c26d`
  (merge `e95d1b1`); commits da tarefa `c768980`, `76df81c`, `ac97f37`,
  `36d7978`, `65f459f`.
- **Carga no início**: `loadavg` 1 min = **1,92** (camadas A–D) e **1,88**
  (camada E); limiar ≤ 2,0; `allowBusy=false`.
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
| small | 10 | 2.080 | 520 | 510 | 0,293 | **0,479** | 0,683 | 2,141 | 0,448 | **0,031** | 0,201 |
| mid | 1.000 | 201.100 | 50.275 | 510 | 1,297 | **2,089** | 2,205 | 2,588 | 2,072 | **0,026** | 0,293 |
| large | 4.000 | 803.770 | 200.943 | 510 | 3,740 | **4,950** | 6,488 | 7,575 | 4,936 | **0,026** | 0,420 |

Valores em **ms**; gate: host p95 ≤ 25/25/50 ms, pós ≤ 5 ms. A **mediana dos p95
dos 3 lotes** (o gate) foi **0,484 / 2,061 / 4,317 ms**: **K6-HOST PASS**, com
margem de ~50×. A ordem sorteada dos tamanhos foi `large,small,mid`.

Custo isolado de `session.deriveMessages()` (30 amostras após `append`): 1.ª
chamada após `append` p50 0,000 ms (p95 0,001) × chamada em cache p50 0,000 ms
(p95 0,001): a projeção é mantida de forma incremental e `deriveMessages()`
devolve cópia O(n) do array; o custo que importa no caminho quente é o do
builder, medido acima.

### 4.2 Camada B — escalabilidade do *snapshot*

| Medida | Valor | Gate |
|---|---|---|
| `balancedPrefixLength` (cauda k=8), média de 20.000 chamadas, n=1.000 | 0,328 µs | — |
| idem, n=20.000 | **0,317 µs** | ≤ 50 µs |
| idem, n=100.000 | 0,325 µs | — |
| razão n=100.000 / n=1.000 | **0,989** | ≤ 3 (O(k), não O(n)) |
| `validateAgainstSerializerRules` n=4.000, 100 amostras | p50 0,335 ms · **p95 0,739 ms** · p99 3,518 ms | p95 ≤ 2 ms |
| idem, n=100.000 (1 medida, sem gate) | 11,296 ms | reportado |

### 4.3 Camada C — *soak* de memória

**Sessão única, N = 500 perguntas** (adaptador sem atraso, resposta ~2 KiB,
**um** `AbortController` de vida longa em todas as perguntas):

| Perguntas | 50 | 100 | 150 | 200 | 250 | 300 | 350 | 400 | 450 | 500 |
|---|---|---|---|---|---|---|---|---|---|---|
| heap (MiB) | 9,862 | 9,993 | 10,022 | 10,145 | 10,122 | 10,209 | 10,184 | 10,245 | 10,220 | 10,268 |

| Oráculo | Medido | Gate |
|---|---|---|
| `heap(500) − heap(250)` | **0,146 MiB** | ≤ 1 MiB |
| inclinação da 2.ª metade (regressão linear) | **493,7 bytes/pergunta** | ≤ 2 KiB/pergunta |
| `getEventListeners(signal,'abort')` residuais após GC | **0** | 0 |
| `Timeout` vivos × linha de base | **0 × 0** | igual |
| `status().busy` no fim | **false** | false |
| streams abertos no adaptador | **0** | 0 |
| anel do fio lateral | **20 / 20** (maxExchanges) | ≤ 20 |

**50 sessões × 20 trocas** (1.000 perguntas): heap retido **3,683 MiB** para
**1,959 MiB** teóricos (razão **1,880**; teto `4 × teórico + 8 MiB` =
15,837 MiB); depois de `clear` em todas: **0,509 MiB** acima da linha de base
(≤ 2 MiB), e o fio de cada sessão vazio. Com `persistence: 'none'` o heap fica
**plano** (Δ **0,115 MiB** em 100 perguntas; ≤ 1 MiB) e o fio não retém trocas.

**Descarregamento**: ao fechar o mundo, `Timeout` volta à linha de base
(**0 → 0**); o `InflightTracker` recebeu 50 streams sintéticos e 50
`agent/disposed` — nenhuma sessão permaneceu retida (`snapshot === undefined`
em todas).

O arquivo de soak inteiro roda em **0,54 s** com N=500; o modo rápido
`DSH_PERF_SOAK_N=100` (exigência do PASSO 3, ≤ 60 s) terminou em **0,57 s**
(suite de 4 testes, `# pass 4`, `# fail 0`, `# skipped 0`).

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
| COM 2 `/btw` concorrentes | 30 | **425,063** | 467,361 |
| SEM `/btw` (controle) | 30 | 423,107 | 442,873 |

Razão de medianas **1,0046** (alvo de R1 ≤ 1,05), `median(com) ≤` limite
449,262 ms e `p95(com) ≤` limite 519,304 ms: **PASS**. A assinatura de eventos do
turno do pai (sequência de tipos) é **idêntica** com e sem `/btw`
(`distinct=1`) — o `/btw` não entra no *inbox* nem no log do pai (R2).

### 4.5 Camada E — K6-transporte (ACK no cliente)

Instância de desenvolvimento efêmera (`with-server.sh`, `--port 0`, home
isolado), LLM falso `e2e-mock`, histórico mid construído **pela UI** (30 prompts
de 6.144 chars ≈ 184 KB; último pedido do pai com 63 mensagens), 3 lotes × 70
amostras `/btw pergunta-<i>` (10 de aquecimento por lote ⇒ **180 válidas**):

| Lote | amostras válidas | ACK p50 (ms) | ACK p95 (ms) |
|---|---|---|---|
| 1 | 60 | 48,7 | 53,7 |
| 2 | 60 | 49,1 | 53,5 |
| 3 | 60 | 49,6 | 54,3 |
| **Agregado / gate** | **180** | **49,2** | p95 54,1 · **mediana dos p95 = 53,7** (limiar 150) |

Distribuição agregada do ACK: min 45,8 · p50 49,2 · p95 54,1 · p99 63,0 · max
66,7 ms. `tStreaming − t0`: p50 29,4 ms / p95 33,5 ms; `tFirstText − t0`:
p50 94,1 ms / p95 100,7 ms (informativos, incluem o LLM falso). RSS do processo
do DSH após cada lote: **395,7 / 395,7 / 395,9 MiB**;
`rss(lote 3) − rss(lote 1)` = **+0,2 MiB** (≤ 64 MiB) e
`rss(lote 3) − rss(lote 2)` = **+0,1 MiB** (≤ 10 MiB).
Veredito: **K6-TRANSPORTE PASS** (margem ~2,8×).

`tStreaming − t0` e `tFirstText − t0` incluem a latência do LLM falso (deltas
de 40 ms do `e2e-mock`) e a renderização do cliente, por isso são só
informativos; o ACK (`tCleared`, rascunho vazio e editável) é o limite superior
do transporte, que inclui editor/React e o *round-trip* do Remote. Como o ACK
não cobre o trabalho pré-LLM, a camada A o cobre — é exatamente a leitura do
D-14.

### 4.6 Execução completa

`pnpm run test:perf` (camadas A–D): `# tests 10`, `# suites 5`, `# pass 10`,
`# fail 0`, `# cancelled 0`, `# skipped 0`, duração **126,8 s** (limite de 10
min). `pnpm run test:perf:transport` (camada E): `K6-TRANSPORT PASS`, exit 0.

## 5. Veredito do K6 (por decomposição)

| Parcela | Limiar | Medido | Veredito |
|---|---|---|---|
| K6-host small (histórico pequeno) | p95 ≤ 25 ms | 0,484 ms | ✅ |
| K6-host mid (≈50K tokens) | p95 ≤ 25 ms | 2,061 ms | ✅ |
| K6-host large (≈200K tokens) | p95 ≤ 50 ms | 4,317 ms | ✅ |
| K6-host pós-LLM | p95 ≤ 5 ms | 0,029 ms | ✅ |
| K6-transporte ACK `accepted` | p95 ≤ 150 ms | 53,7 ms | ✅ |
| 1.º chunk de texto | informativo (inclui o LLM) | — | registrado, sem gate |

**K6 = PASS** por decomposição, com margem de ~50× no Host e ~2,8× no ACK.

## 6. Limites conhecidos

1. **A UI é o limite superior do transporte**: `tCleared` inclui o ACK do Host
   + o *round-trip* do Remote + o editor/React do DSH. Se um dia estourar
   150 ms, decompõe-se com `tStreaming`/`tFirstText` e com a camada A antes de
   culpar o plugin (o ROADMAP chama de achado real se o `submit()` deixar de
   resolver no ACK).
2. **O histórico de 200K tokens só é medido no Host**: o corpo do `/btw` no
   transporte não carrega o histórico do pai (só a pergunta e o fio lateral).
3. **Modelo falso**: na camada A o atraso-modelo (50 ms) fica fora do gate por
   construção; na camada E o `e2e-mock` responde com deltas de 40 ms e o
   1.º texto inclui essa parcela — é informativo.
4. **Ambiente compartilhado**: a medição oficial iniciou com `loadavg` 1,92
   (camadas A–D) e 1,88 (camada E), ≤ 2,0, sem processos concorrentes no portão
   de entrada; tarefas paralelas no Acer no meio do suite geram `PERF-WARN` no
   log e podem inflar p95/p99 (não os números acima, com margem de 50×/2,8×).
5. **`deriveMessages()`/validação** ficam na casa dos micro/milissegundos; o
   p95 da validação de 4.000 mensagens (0,739 ms) usa 100 amostras porque p95
   de 30 amostras é o 2.º pior caso e oscila com pausas de GC (o p99 de 3,5 ms
   é GC, não custo de algoritmo).
6. **Hardware diferente do ROADMAP**: os limiares foram escritos para o Mac mini
   M1; o Acer tem 32 núcleos. Os limiares **não foram afrouxados** (a mudança de
   máquina já estava autorizada no F1-GATE); os números de uma máquina dedicada
   de 8 núcleos tendem a ser compatíveis, mas uma regressão grande apareceria
   em qualquer máquina por causa da margem.
7. **Captura do 1.º texto é assíncrona**: num cliente com o F4-03 mesclado o
   texto da resposta pode ser renderizado num frame **depois** de
   `data-btw-state="done"`; a instrumentação continua observando até
   `tDone`/`tCleared`/`tFirstText` (achado da rodada oficial; corrigido antes da
   execução definitiva).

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

# Modo rápido do soak (≤ 60 s, exigência do PASSO 3; medido em 0,57 s):
DSH_CHECKOUT=… DSH_PERF_SOAK_N=100 pnpm run test:perf

# Camada E (instância de dev efêmera; ~1,5–2 min; precisa de browser):
DSH_CHECKOUT=… E2E_ALLOW_ANY_ROOT=1 E2E_ROOT=/tmp/f5-05-e2e \
  pnpm run test:perf:transport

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
- Determinismo: sem `sleep` fixo, sem aleatoriedade global (PRNG com semente),
  relógio monotônico, aquecimento descartado e mediana de lotes; os greps do
  ROADMAP estão limpos em `test/perf/` (`grep -rnE "Math\.random|waitForTimeout|
  whenTurnSettled"` vazio; `setTimeout` só no helper marcado como **modelo de
  latência**).
- Sem segredos: nenhuma saída deste documento ou da suíte contém chave, URL com
  token ou conteúdo de sessão do usuário.
