# F5-03 — Suíte com modelo real opt-in (`pnpm run test:live`) — cache, custo e teto de gasto

> **Estado: ✅ ACEITA** — execução real de aceite em **2026-12-05** no Mac mini
> (`deepseek/deepseek-v4.1-flash` pela rota **OpenRouter**, provedor pinado
> `Wafer`): `result=pass · exit=0 · requests=14 · scenariosRun=4 ·
> k2.median=0,9988 · k3.pass=true · zeroWrite=true · custo real
> US$ 0,017531` (teto US$ 0,30). Relatório da execução:
> [`f5-live-20261205.json`](./f5-live-20261205.json) (somente métricas).
>
> Esta suíte faz parte do nível **T12** do ROADMAP §7.2 (modelo real) e cobre
> **R3** (cache real: `cacheReadTokens`, hit-rate, K2/K3) e **N4** (usage/custo).
> O job noturno é a **F5-10** (fora desta tarefa); o contrato abaixo é o que ela
> consome. **A suíte padrão (`pnpm test`) não usa rede nem chave** — este runner é
> opt-in duplo (`DSH_E2E_REAL=1` + a chave no ambiente do Mac) e sempre com teto
> de gasto.

## 1. Contrato do runner

`pnpm run test:live` executa `node scripts/live/run-live.mjs`. O runner **absorve**
o harness da F1-10 (`scripts/live/f1-real.mjs`, `with-keys.mjs`, `summary.mjs`,
`lib/{env,spend,k3,compose-live,report}.mjs`) em vez de o reescrever.

### 1.1 Flags

| Flag | Efeito |
|---|---|
| `--scheduled` | Modo CI/noturno (F5-10): **pular é erro** (exit 2, anti falso-verde), o filho roda com `--strict` e a suíte offline roda sempre antes. |
| `--dry-run` | Execução de custo zero contra o `llm-mock-server` do checkout (sem rede, sem chave). `DSH_LIVE_DRY=1` é equivalente. |
| `--report FILE` | Grava o relatório JSON fechado `dsh-btw-live/1` em `FILE` (cria o diretório pai). |
| `--log FILE` | Saída combinada (stdout+stderr) do filho em `FILE` (sempre `0600`; padrão `<tmp>/child.log`). O runner **não** repassa a saída do filho ao stdout. |
| `--no-offline` | Pula a etapa (1) da suíte offline (usado **pelos próprios testes** offline para não recursar). |
| `--help` | Imprime o contrato completo (flags, variáveis, códigos, formato do `LIVE_RESULT`). |

Um `--` solto é **tolerado e ignorado** (`pnpm run test:live -- --scheduled`
equivale a `--scheduled`) — o pnpm 11 repassa o `--` ao script.

### 1.2 Variáveis de ambiente

| Variável | Papel |
|---|---|
| `DSH_E2E_REAL=1` | **Opt-in nº 1** (o modelo real só roda com ele). Não existe no monorepo do DSH: é convenção deste projeto. |
| `DSH_LIVE_KEY_VAR=NAME` | Nome da variável da chave (padrão `DEEPSEEK_API_KEY`; na rota OpenRouter do Mac: `OPENROUTER_API_KEY`). O runner repassa como `--key-env` ao `with-keys.mjs`. |
| `DSH_LIVE_MAX_USD=N` | **Só pode BAIXAR** o teto de US$ 0,30; `N > 0,30` é erro de configuração (exit 2); `N ≤ 0`/não numérico idem. |
| `DSH_LIVE_DRY=1` | Equivale a `--dry-run`. |
| `DSH_LIVE_FORCE_FAIL=1` | Só em `--dry-run`: após a execução normal termina em `fail`/exit 1 (prova o caminho de falha para quem consome o contrato); ignorado (com aviso) no modo real. |
| `DSH_LIVE_TIMEOUT_MS=N` | Timeout do filho (padrão `1200000` = 20 min); estouro ⇒ `inconclusive`/exit 3. |
| `DSH_CHECKOUT` | Checkout **buildado** do DSH (usado pela composição real; padrão `/Volumes/Ext2TB/Projects/deepseek-harness`). |
| `DSH_LIVE_TMP=DIR` | Raiz dos temporários (padrão `/Volumes/Ext2TB/tmp` quando existe, senão `os.tmpdir()`); o diretório da execução é `0700`. |
| `DSH_LIVE_KEEP_TMP=1` | Mantém o temporário (debug). |
| `DSH_LIVE_CHILD=SCRIPT` | **Somente testes**: troca o `f1-real.mjs` por um *fake*. Honrado apenas em `--dry-run` **ou** quando a chave presente é a falsa `sk-live-canary-<hex>`; com chave real é ignorado com aviso no stderr. |

### 1.3 Códigos de saída

| Código | Significado | `result` correspondente |
|---|---|---|
| **0** | ok (ou *skipped* fora de `--scheduled`) | `pass` · `skipped` |
| **1** | falha: asserts, suíte offline vermelha, relatório inválido, execução "vazia" (`scenariosRun < 3` ou `requests < 8` em modo real) | `fail` |
| **2** | preflight/config (ex.: `--scheduled` sem opt-in, `DSH_LIVE_MAX_USD > 0,30`, `DSH_CHECKOUT` sem build) | `config` |
| **3** | inconclusivo: provedor fora após os retries da F1-10, tentativa `INCONCLUSIVA` sem veredito ou *timeout* | `inconclusive` |
| **4** | teto de gasto atingido (o `SpendCapExceeded` do filho no modo real; o guarda pré-execução do runner no `--dry-run`) | `aborted-cost` |
| **5** | vazamento do **valor** da chave em algum artefato (relatório/JSON/log/temporários) — o runner **apaga** os artefatos e nunca imprime o valor | `leak` |

Todos os seis códigos têm prova offline com o *fake* do filho
(`test/live/run-live.test.ts`, incluindo `4` no `--dry-run` e `3` por timeout);
os códigos do modo real (`4` do `SpendCapExceeded`, `5` do canary) seguem o mesmo
mapeamento do `mapExit`.

### 1.4 Linha final `LIVE_RESULT`

Sempre a **última linha do stdout**, uma só, só métricas (sem prompt, sem
resposta do modelo, sem chave):

```text
LIVE_RESULT mode=<real|dry|skipped> result=<pass|fail|inconclusive|aborted-cost|skipped|leak|config> exit=<0-5> cost_usd=<0.0000> requests=<n> scenarios=<n> k2_median=<0.000|na> peak=<true|false|na> report=<caminho|none>
```

Regex do contrato (a mesma dos testes):

```text
^LIVE_RESULT mode=(real|dry|skipped) result=(pass|fail|inconclusive|aborted-cost|skipped|leak|config) exit=[0-5] cost_usd=\d+\.\d{4} requests=\d+ scenarios=\d+ k2_median=(\d+\.\d{3}|na) peak=(true|false|na) report=(\S+|none)$
```

Se o modo for `skipped`/`config`/`leak`/`aborted-cost` antes de existir relatório,
a linha é emitida com `requests=0 scenarios=0 k2_median=na peak=na report=none`.

### 1.5 Esquema do relatório `dsh-btw-live/1` (fechado)

Gerado por `lib/live-report.mjs` (`buildReport` + `validateReport`): **chave
desconhecida lança**, strings ≤ 80 caracteres, números finitos, no máximo
20 cenários. Só métricas — nunca prompt, resposta, headers ou chave.

| Campo | Tipo | Origem / significado |
|---|---|---|
| `schema` | string | Sempre `dsh-btw-live/1`. |
| `startedAt` | ISO-8601 UTC | Início da execução do runner. |
| `durationMs` | inteiro ≥ 0 | Duração total do runner. |
| `mode` | `real` \| `dry` | Modo efetivo. |
| `scheduled` | boolean | `--scheduled` efetivo. |
| `dsh.version` / `dsh.commit` | string | Versão (`git describe`/manifesto) e `HEAD` do checkout do DSH. |
| `plugin.version` / `plugin.commit` | string | Versão do `package.json` do plugin e commit medido. |
| `node` | string | `process.version` do runner (ex.: `v24.19.0`). |
| `model.provider` / `model.id` / `model.effort` | string | Rota (`openrouter`), ID medido e effort (`inherit`). |
| `policy` | `omit` \| `pass-and-exclude` | ADR-04 (padrão `omit`). |
| `peak` | boolean | Janela de pico do §3.6 (`isPeak`). |
| `ceilingUsd` | número | Teto efetivo (≤ 0,30; pode ter sido baixado por `DSH_LIVE_MAX_USD`). |
| `totalCostUsd` | número | Custo estimado da execução (tabela de preços da rota; nunca inventado). |
| `requests` | inteiro ≥ 0 | Requisições do pai + laterais observadas no fio. |
| `aborted` | boolean | `true` quando o resultado é `aborted-cost`. |
| `k2.target` / `k2.median` / `k2.pass` | número / número\|null / boolean\|null | K2 do F0-GATE (0,90) e a mediana medida; `null` em `dry`. |
| `k3.pass` | boolean \| null | K3 pela **tabela oficial §3.6** (projeção sobre o usage medido); `null` em `dry`. A visão pela tabela da rota está no relatório do filho (a rota não passa no limiar de 10×). |
| `zeroWrite` | boolean | R2/K4 ao vivo: nenhuma pergunta pode escrever na sessão-pai. |
| `scenarios[]` | `{name, attempts, ok, hitMedian}` | Por cenário: nº de tentativas, veredito (`null` em `dry`) e mediana do hit-rate. |
| `scenariosRun` | inteiro | `scenarios.length` (piso anti falso-verde: ≥ 3 em modo real). |
| `result` | enum | `pass`·`fail`·`inconclusive`·`aborted-cost`·`skipped`·`leak`·`config`. |
| `exit` | inteiro 0–5 | Mesmo valor do processo. |

### 1.6 Fluxo do runner (ordem)

1. **Suíte offline**: `node --test --test-concurrency=1 "test/live/*.test.ts"`
   (sem rede/chave; os testes chamam o runner com `--no-offline`). Falhou ⇒ exit 1
   **sem gastar**.
2. **Preflight** (`lib/preflight.mjs`): opt-in, **presença** da chave, `DSH_CHECKOUT`
   com `apps/cli/lib/bin.js`, `DSH_LIVE_MAX_USD` (só baixa o teto), tudo em
   mensagens `Erro: … — Solução: …`.
3. **Opt-in duplo**: sem opt-in e sem `--scheduled` ⇒ imprime
   `SKIPPED real scenarios (opt-in: DSH_E2E_REAL=1 + <chave>)` e
   `LIVE_RESULT mode=skipped result=skipped exit=0`; com `--scheduled` ⇒ exit 2.
4. **Guarda de gasto** do runner: no `--dry-run` compara o pior caso pessimista
   do perfil (US$ 0,2597) com 90 % do teto e aborta com exit 4 se passar
   (custo zero; é a prova do caminho de aborto). No modo real o guarda é o
   `SpendTracker` da F1-10 dentro do filho (`--cap-usd <teto>`, aborto a 90 %).
5. **Temporário `0700`** e comando do filho: real =
   `node scripts/live/with-keys.mjs --key-env <NOME> -- node scripts/live/f1-real.mjs …`;
   dry = `node <f1-real> --dry-run …` com uma chave falsa
   `sk-live-canary-<hex>` no ambiente **só** para o canary.
6. **Filho** com saída combinada no `--log` (`0600`), nunca no stdout do runner.
7. **Leitura do bloco** `f1-real:summary` com `node scripts/live/summary.mjs <md> --check`
   e do JSON bruto (`--json`); relatório fechado montado e validado.
8. **Canary por valor** (`lib/canary.mjs`) sobre o relatório, o `.md`, o `.json` e
   o log: valor, base64, URL-encoded e (valores longos) últimos 10 caracteres.
   Achado ⇒ apaga os artefatos, exit 5, sem imprimir o valor.
9. **Tabela de cenários** + `LIVE_RESULT`; temporário apagado (salvo
   `DSH_LIVE_KEEP_TMP=1`).

O **perfil fixo** passado ao filho: `--model deepseek/deepseek-v4.1-flash
--effort inherit --k2 0.90 --wait-ms 0 --cap-usd <teto> --scenarios
idle,open-turn,follow-up,no-tools --n-idle 3 --n-open 2 --n-follow 2
--n-notools 2 --max-attempts 3 --prefix-tokens 50000`. `--effort inherit` é
traduzido pelo `f1-real.mjs` para "não enviar `reasoningEffort`" (F0-GATE).

## 2. Perfil e matemática de custo

| Parâmetro | Valor | Fonte |
|---|---|---|
| Cenários | `idle, open-turn, follow-up, no-tools` | ROADMAP F5-03 PASSO 1 |
| n por cenário | 3 / 2 / 2 / 2 | idem |
| Tentativas máximas (`idle`) | 3 (com *warmups* marcados) | F1-10 |
| Prefixo semeado | 50 000 tokens | F0-09/F1-10 |
| `maxTokens` lateral / pai | 1 536 / 2 048 | F0-GATE |
| Espera de persistência | 0 ms | F0-GATE |
| Effort | herdar (`inherit`) | F0-GATE (low/off ⇒ 0 % de hit) |
| K2 aceito | 0,90 | F0-GATE (`K2_OPEN`) |
| Teto duro | US$ 0,30 por execução | ROADMAP F5-03 HITL |
| Aborto | 90 % do teto | ordem do titular |
| Modelo / rota | `deepseek/deepseek-v4.1-flash` · OpenRouter · `Wafer` pinado | F0-09/F1-10 |

**Pior caso pessimista do perfil** (16 requisições × 50 K tokens de *miss* +
1 024 tokens de saída, preço **de pico** da tabela oficial §3.6, que é o maior
dos dois):

```text
16 × (50 000 × US$ 0,30/M + 1 024 × US$ 1,20/M) = US$ 0,2597
```

Fora do pico o mesmo cálculo dá ≈ **US$ 0,1298** (ROADMAP: ≈ US$ 0,13 / ≈ US$ 0,26).
O pior caso (0,2597) cabe no guarda de 90 % do teto (0,27) — o perfil é aceitável
a US$ 0,30; na **execução de aceite** o custo real medido foi **US$ 0,017531**
(≈ 5,8 % do teto). A rota OpenRouter usa os preços efetivos da F0-09
(*miss* US$ 0,0503/M · *hit* US$ 0,018/M · *out* US$ 0,48/M), mas o teto e o K3
usam a tabela oficial.

## 3. Como interpretar

- **K2** (`k2.median` e `scenarios[].hitMedian`): mediana de
  `cacheReadTokens / (inputTokens + cacheReadTokens + cacheWriteTokens)` por
  cenário, medidas pelo **serviço real** (`BtwCore.ask`). Precisa ser
  `≥ 0,90` em cada cenário medido com `n ≥ required` (o campo `k2.pass` agrega).
  A cauda do sufixo não cacheada é absorvida por `cacheSuffixTokens = 256`; a
  primeira pergunta pode falhar o cache (*best-effort*, RC-22) e é marcada
  `warmup` — a mediana, não a média, decide.
- **K3** (`k3.pass`): física econômica do §3.6 — `medido ≤ 1,2 × preservado` **e**
  `quebrado ≥ 10 × medido` pela **tabela oficial**. A visão pela tabela efetiva da
  rota (hit/miss ≈ 2,8×) **reprova por desenho** e fica registrada só para
  transparência (está no relatório do filho/log).
- **Zero-write** (`zeroWrite`): cada pergunta lateral é envolvida pelo oráculo
  `snapshotWorld` antes/depois; qualquer evento/arquivo novo na sessão-pai
  reprova (R2/K4 ao vivo).
- **`no-tools`**: perguntas laterais que **pedem** a ferramenta `lookup`; a
  ferramenta nunca pode executar (contador = 0), zero-write e `degraded` ∈
  {ausente, `tool-call-attempt`} — texto ou degradação são ambos válidos (R4).
- **inconclusivo ≠ falha**: exit 3 (`inconclusive`) significa "o provedor não
  entregou / sem veredito" e **não** condena o produto; exit 1 (`fail`) é
  asserção falhada. Uma execução real "vazia" (poucas requisições ou < 3
  cenários) é **fail** (anti falso-verde), nunca pass.
- **`--dry-run`**: K2/K3 são `n/a` (`null`) porque o mock não tem cache real; o
  veredito é `pass` se o relatório fechado for válido e `zeroWrite` verdadeiro.

## 4. Relação com a F1-10 e a F5-10

- **F1-10 (reaproveitada, não reescrita)**: `f1-real.mjs` (composição real,
  protocolo, K2/K3, zero-write, prefixo pai×lateral no fio), `with-keys.mjs`
  (allowlist que mantém `DSH_E2E_REAL`, `DSH_E2E_MAX_WORKERS`, `DSH_LIVE_*`,
  `DSH_CHECKOUT` e `TZ`), `summary.mjs` (contrato do bloco `f1-real:summary`) e
  os helpers `lib/{env,spend,k3,compose-live,report}.mjs`. O CLI da F1-10
  **não muda por padrão** (`--n-notools 0`); a mudança é aditiva.
- **F5-03 acrescentou**: `lib/{live-profile,canary,live-report,preflight}.mjs`,
  `run-live.mjs`, o cenário `no-tools` (aditivo em `f1-real.mjs`/`compose-live.mjs`
  e a seção no relatório da F1-10), os scripts `test:live`/`test:live:offline` e
  esta documentação.
- **F5-10 (job noturno, consumidora)**: deve rodar
  `pnpm run test:live --scheduled --report <json> --log <log>` (ou envolver o
  runner com `with-keys.mjs`). Contrato de consumo:
  - **sucesso** = exit 0 **e** `result=pass` na linha `LIVE_RESULT`;
  - `result=skipped` **nunca** aparece em `--scheduled` (vira exit 2);
  - `inconclusive` (3) ⇒ repetir/alertar, não tratar como regressão;
  - `aborted-cost` (4) ⇒ alerta de orçamento; `leak` (5) ⇒ incidente de segredo
    (artefatos já apagados);
  - relatório JSON `dsh-btw-live/1` com as métricas para histórico.
  - Ao envolver com `with-keys.mjs`, **não** definir `DSH_LIVE_KEY_VAR`
    (o wrapper entrega a chave mapeada como `DEEPSEEK_API_KEY`).

## 5. HITL (autorização de gasto)

O titular autorizou o ROADMAP inteiro e a rota real **OpenRouter** (a chave
oficial DeepSeek segue inválida, HTTP 401). Instrução recebida pelo agente
F5-03, verbatim:

> *"O titular autorizou o roadmap inteiro e a rota **OpenRouter**
> (`OPENROUTER_API_KEY` atualizada no Mac; a chave oficial DeepSeek segue 401).
> Teto desta tarefa: **US$ 0,30 por execução** (aborte a 90%; registre o custo
> real; `DSH_E2E_REAL=1` + chave só por presença, nunca impressa). Modelo:
> `deepseek/deepseek-v4.1-flash` (provedor pinado `Wafer`, como no F0-09/F1-10)."*
> — lead do Agent Teams, mensagem ao agente F5-03 em **2026-12-05** (início do
> turno 00:07 BRT).

Nenhuma chamada paga foi feita antes desta autorização; a chave é lida **só por
presença** e o valor nunca é impresso/gravado (canary por valor em todos os
artefatos).

## 6. Execução de aceite (real)

**Comando** (Mac mini, uma única execução):

```bash
DSH_CHECKOUT=/Volumes/Ext2TB/Projects/deepseek-harness TMPDIR=/Volumes/Ext2TB/tmp \
DSH_E2E_REAL=1 DSH_LIVE_KEY_VAR=OPENROUTER_API_KEY \
pnpm run test:live \
  --report docs/validation/f5-live-$(date +%Y%m%d).json \
  --log /Volumes/Ext2TB/State/dsh-plugin-btw/runs/live-$(date +%Y%m%d-%H%M%S).log
```

Saída do runner (stdout, verbatim):

```text
offline: pass (tests=85 pass=85 fail=0 skipped=0)
  scenario idle attempts=3 ok=true hit_median=0.999
  scenario open-turn attempts=2 ok=true hit_median=0.997
  scenario follow-up attempts=3 ok=true hit_median=0.999
  scenario no-tools attempts=2 ok=true hit_median=0.997
LIVE_RESULT mode=real result=pass exit=0 cost_usd=0.0175 requests=14 scenarios=4 k2_median=0.999 peak=false report=…/docs/validation/f5-live-20261205.json
```

Cauda do log do filho (`runs/live-20261205-002559.log`): `K2 mediana: 99.88% ·
K3 (oficial): PASS · zero-write: PASS · gasto: US$ 0.017531 · requisições: 14`.

| Item | Valor medido |
|---|---|
| Data (UTC) | 2026-12-05T03:25:59.973Z · duração 145,5 s |
| Commit do plugin | `5ecf1e2b9844094b1a762b65c81eb775a69f8ee8` |
| DSH | `dsh-v0.2.3-alpha.3` · commit `841f76d3c51966375ebed9b25512ebce4ac02079` |
| Node | v24.19.0 |
| Modelo / rota | `deepseek/deepseek-v4.1-flash` · OpenRouter · Wafer pinado · effort `inherit` |
| Janela | fora do pico (`isPeak=false`) |
| `requests` | **14** (pai + laterais no fio) |
| `scenariosRun` | **4** (`idle`, `open-turn`, `follow-up`, `no-tools`) |
| `k2.median` | **0,998787** (99,88 %) ≥ 0,90 ✅ |
| `k2.pass` / `k3.pass` / `zeroWrite` | **true / true / true** ✅ |
| `totalCostUsd` | **US$ 0,017531** ≤ US$ 0,30 (5,8 % do teto) ✅ |
| `aborted` / `result` / `exit` | false / **pass** / **0** ✅ |
| Canary da chave (relatório e log) | **0 ocorrências** (verificado por valor; nunca impresso) ✅ |

Hit-rate mediano por cenário (relatório `dsh-btw-live/1`):

| Cenário | tentativas | ok | mediana do hit-rate |
|---|---|---|---|
| idle | 3 | ✅ | 99,88 % |
| open-turn | 2 | ✅ | 99,66 % |
| follow-up | 3 | ✅ | 99,88 % |
| no-tools | 2 | ✅ | 99,69 % |

> **Rota**: a medição é da rota **OpenRouter/Wafer** (desvio autorizado; a chave
> oficial DeepSeek continua 401). O número é o análogo do **K2_OPEN** do F0-GATE
> e **não substitui** a medição na API oficial; quando a chave oficial voltar, o
> mesmo protocolo (esta suíte) deve ser repetido.

**Nota de integração**: a execução paga acima foi medida no commit
`5ecf1e2` (uma única execução de aceite, conforme o HITL). Depois dela a branch
foi atualizada com a `main` (merges do F4-04/PR #29, F3-06/PR #27 e F2-04/PR #30);
no HEAD mesclado foram repetidas **todas as provas gratuitas**
(`test:live:offline` = 86 verdes, `pnpm run test:live` = *skipped*/0,
`pnpm run check:all` verde com `920 + 22 + 99 + 184` testes) — não houve nova
execução paga (o custo real de diagnóstico não foi necessário).

## 7. Provas gratuitas (sem gasto)

Todas rodadas no Mac mini antes da execução real:

| Prova | Comando | Saída |
|---|---|---|
| sem opt-in | `pnpm run test:live` | `SKIPPED real scenarios (opt-in: DSH_E2E_REAL=1 + DEEPSEEK_API_KEY)` · `LIVE_RESULT mode=skipped result=skipped exit=0` · exit **0** |
| anti falso-verde | `pnpm run test:live --scheduled` | `Erro: the scheduled live suite needs the double opt-in … — Solução: …` · `result=config exit=2` · exit **2** |
| opt-in sem chave | `DSH_E2E_REAL=1 DEEPSEEK_API_KEY= pnpm run test:live --scheduled` | `Erro: DSH_E2E_REAL=1 is set but the key variable DEEPSEEK_API_KEY is absent or empty … — Solução: …` · exit **2** |
| dry-run | `DSH_LIVE_DRY=1 pnpm run test:live` | `LIVE_RESULT mode=dry result=pass exit=0 …` · relatório válido · exit **0** |
| teto | `DSH_LIVE_DRY=1 DSH_LIVE_MAX_USD=0.00001 pnpm run test:live` | `Erro: the pessimistic worst case of the profile (US$ 0.2597) crosses the 90 % guard …` · `result=aborted-cost exit=4` · exit **4** |
| força de falha | `DSH_LIVE_DRY=1 DSH_LIVE_FORCE_FAIL=1 pnpm run test:live` | `LIVE_RESULT mode=dry result=fail exit=1 …` · exit **1** |
| teto inválido | `DSH_LIVE_DRY=1 DSH_LIVE_MAX_USD=0.5 pnpm run test:live` | `Erro: DSH_LIVE_MAX_USD=0.5 exceeds the US$ 0.30 ceiling …` · exit **2** |
| suíte offline | `DSH_CHECKOUT=… pnpm run test:live:offline` | `ℹ tests 86 · pass 86 · fail 0 · skipped 0` |
| segredos | `grep -rEn "sk-[A-Za-z0-9]{10,}" docs/validation scripts/live test/live \| wc -l` | **0** |
| suíte padrão | `DSH_CHECKOUT=… pnpm run check:all` | `920 + 22 + 99 + 184` testes verdes (no HEAD mesclado com a `main` do F4-04/F3-06/F2-04), `check-lib: lib/ == build fresco`, exit **0** |

## 8. Limitações e riscos residuais

- **Cache *best-effort*** (RC-22): a 1.ª pergunta pode dar `cacheReadTokens = 0`;
  ela é marcada `warmup` e excluída da mediana. A espera `--wait-ms` é **0**
  (F0-GATE: imediato já ≥ K2). Nunca há asserção de tempo nem retry para
  "esconder" asserção (retry ≤ 2, só erro de provedor, dentro da F1-10).
- **Janela de pico**: a tabela oficial dobra o preço entre 01–04 e 06–10 UTC em
  dias úteis; o flag `peak` é registrado. A execução de aceite foi **fora do
  pico**; o pior caso do pico (0,2597) ainda cabe no teto.
- **Rota oficial pendente**: a chave DeepSeek oficial segue 401; o K2/K3 desta
  execução são da rota OpenRouter/Wafer (K2_OPEN), como no F0-09/F1-10. Revalidar
  na API oficial quando houver chave (F5-RC/F5-10).
- **Custo estimado pela tabela** (o adaptador `llm-pi-ai` não expõe
  `usage.cost`): o guard usa o pior caso entre a tabela da rota e o catálogo;
  revalidar os preços efetivos na F5-RC.
- **K3 pela tabela efetiva da rota reprova por desenho** (hit/miss ≈ 2,8×, sem o
  desconto de 50× da DeepSeek) — o KPI usa a tabela oficial por projeção; as duas
  visões estão no relatório do filho.
- **Dry-run não exercita o `open-turn` de verdade** (o mock da F1-10 não chama
  `slow_lookup`); o cenário fica inconclusivo (0 tentativas) no smoke — o
  `open-turn` real é validado só na execução paga.
- **`DSH_LIVE_CHILD`** é uma costura de teste: só vale em `--dry-run` ou com a
  chave canária falsa; com chave real é ignorado com aviso (não há como trocar o
  filho pago).
- A F5-03 **não** cria instalador, serviço, agendamento nem workflow: o job
  noturno é a **F5-10**, que consome o contrato acima.
- O relatório `docs/validation/f5-live-<AAAAMMDD>.json` é um artefato gerado no
  Mac (somente métricas) e commitado na branch; `docs/validation/f1-real.md` do
  F1-GATE **nunca** é sobrescrito pelo runner (usa temporários/`--report`).

## 9. Arquivos da entrega

- `scripts/live/run-live.mjs` — runner (`pnpm run test:live`).
- `scripts/live/lib/live-profile.mjs` — perfil/constantes/teto (cada número com a fonte citada).
- `scripts/live/lib/canary.mjs` — canary por valor (contagens apenas).
- `scripts/live/lib/live-report.mjs` — `buildReport`/`validateReport`/`mapExit`/`LIVE_RESULT`.
- `scripts/live/lib/preflight.mjs` — opt-in, presença da chave, `DSH_CHECKOUT`, teto.
- `scripts/live/f1-real.mjs` + `scripts/live/lib/compose-live.mjs` +
  `scripts/live/lib/report.mjs` — extensões **aditivas** do cenário `no-tools`
  (contador de execuções de `lookup`, `dshCommit`, seção no relatório).
- `test/live/{canary,live-report,run-live,no-tools,with-keys-contract}.test.ts` +
  `test/live/fixtures/fake-f1-real.mjs` — suíte offline (86 testes; ≥ 18 novos).
- `package.json` — somente os scripts `test:live` e `test:live:offline`.
- `docs/validation/f5-live.md` (este documento) e
  `docs/validation/f5-live-20261205.json` (relatório da execução de aceite).
