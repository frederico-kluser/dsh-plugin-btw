# F1-10 — Validação real do núcleo no Mac — cache pelo serviço, custo e K2

> Relatório **medido com a API real** (rota registrada abaixo) gerado por `scripts/live/f1-real.mjs` em **2026-12-05T02:27:16.463Z**.

## Ambiente e configuração

| Item | Valor |
|---|---|
| Data (ISO-8601 UTC) | 2026-12-05T02:27:16.463Z |
| Commit do plugin | `713a705ed3e1070704a54105085fd38af746d5e4` |
| Versão do DSH | `dsh-v0.2.3-alpha.3` |
| Checkout | `/Volumes/Ext2TB/Projects/deepseek-harness` |
| Modelo | `deepseek/deepseek-v4.1-flash` |
| Effort | `inherit` |
| Política de `sessionId` | `omit` (ADR-04) |
| Enquadramento do sufixo | `append` (D0, ADR-06) |
| `maxTokens` do lateral / do pai | 1536 / 2048 |
| Janela de pico (§3.6) | fora do pico (`isPeak`) |
| Opt-in | `DSH_E2E_REAL=1` + chave presente (só presença) |
| Teto de gasto | US$ 0.50 (guarda a 90 %) |
| Protocolo de espera | `--wait-ms 0` (F0-09) · `--gap-ms 1500` (medição) · até 3 tentativas |
| Tolerância de cache | `cacheSuffixTokens` = 256 tokens |
| Rota | openrouter — OpenRouter + `deepseek/deepseek-v4.1-flash` via `llm-pi-ai`, provedor pinado **Wafer** (pelo proxy de pin loopback; `provider.order=[Wafer]`, `allow_fallbacks=false`). Desvio de rota registrado abaixo. |
| Seed da fixture | `20261204` nonce `20261204-f1real` |
| Prefixo semeado | 7 turnos, ≈ 70281 tokens estimados (1.41× o alvo) |
| Prefixo medido (`precedingInput`) | 60753 tokens (alvo 50000); `prefixShort` = não |

## HITL (autorização de gasto)

Titular, por instrução ao lead do Agent Teams em **2026-12-04T23:05:44-03:00**: autorizada a execução real do ROADMAP (incluindo F1-10) com **teto de US$ 0,50** e a **rota OpenRouter** (`deepseek/deepseek-v4.1-flash`, provedor pinado Wafer), porque a chave oficial DeepSeek do ambiente do Mac está **inválida (HTTP 401)**. A chave é lida só por presença (`DEEPSEEK_API_KEY`, mapeada por `scripts/live/with-keys.mjs --key-env OPENROUTER_API_KEY`) e nunca é impressa nem gravada.

## Método

1. **Composição real** (sem mock): `mountAgentLoopTestDependencies` (LlmRuntime, SessionStore,
   SessionProjection, SystemPrompt, ToolRuntime, NativeToolRegistry, AgentRegistry) +
   `mountAgentLoopTestHarness` (AgentLoop real) + `session-log-deepseek` +
   `session-persistence-jsonl` + `session-checkpoint-policy`, e o **`BtwCore` de produção**
   (`src/host/service.ts`, F1-07/F1-08) montado num escopo de plugin. Ferramentas: só
   `lookup` e `slow_lookup` (sem `bash`).
2. **Rota real**: OpenRouter + `deepseek/deepseek-v4.1-flash` via `llm-pi-ai`, provedor pinado **Wafer** (pelo proxy de pin loopback; `provider.order=[Wafer]`, `allow_fallbacks=false`). Desvio de rota registrado abaixo.
3. **Base semeada** (sem chamadas ao modelo): pares `user`/`assistant` de texto pseudoaleatório
   determinístico (PRNG com seed; cada mensagem começa pelo nonce) anexados à `Session` com
   `seedMessages` do kit (turnos fechados, sem `request/header`); a lista começa pelo único nó
   `system` (posição 0). Depois **1 turno real do pai** com a ferramenta `lookup`
   (`maxTokens` do pai 2048), que aquece o cache e fixa `precedingInput`.
4. **Medições**: `idle` (após o último pedido do pai), `open-turn` (durante a ferramenta
   `slow_lookup` retida) e `follow-up` (2.ª pergunta com `sideHistory`). Cada `ask` é envolvido
   por `snapshotWorld` antes/depois (oráculo de zero-write) e tem a requisição observada pelo
   waterfall passivo `llm/stream` (só hashes/tamanhos) e pelo proxy de pin (corpo real, só digests).
5. **Métricas**: `hit-rate = cacheRead / (input + cacheRead + cacheWrite)`; mediana por cenário
   (aquecimentos marcados são excluídos da mediana e contados à parte); custo pela tabela de
   preços da rota; K3 pela fórmula do §3.6 (`scripts/live/lib/k3.mjs`).

## Tabela por cenário

| Cenário | tentativas | medidas | warmup | mediana hit | p10 | mín | máx | cacheRead mediano | custo mediano |
|---|---|---|---|---|---|---|---|---|---|
| idle | 10 | 10 | 0 | 99.98% | 99.98% | 99.98% | 99.98% | 60992 | $0.001099 |
| open-turn | 5 | 5 | 0 | 99.92% | 99.92% | 99.92% | 99.92% | 61056 | $0.001102 |
| follow-up | 5 | 5 | 0 | 99.91% | 99.91% | 99.91% | 99.99% | 60992 | $0.001102 |

## Tentativas

| Cenário | # | input | cacheRead | cacheWrite | output | hit-rate | custo US$ | preservado US$ | quebrado US$ | vs preservado | quebrado/medido | openTurn | warmup | zero-write |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| idle | 1 | 10 | 60992 | 0 | 2 | 99.98% | $0.001099 | $0.000221 | $0.009151 | 0.841× | 49.29× | false | — | ✅ |
| idle | 2 | 10 | 60992 | 0 | 2 | 99.98% | $0.001099 | $0.000221 | $0.009151 | 0.841× | 49.29× | false | — | ✅ |
| idle | 3 | 10 | 60992 | 0 | 2 | 99.98% | $0.001099 | $0.000221 | $0.009151 | 0.841× | 49.29× | false | — | ✅ |
| idle | 4 | 10 | 60992 | 0 | 2 | 99.98% | $0.001099 | $0.000221 | $0.009151 | 0.841× | 49.29× | false | — | ✅ |
| idle | 5 | 10 | 60992 | 0 | 2 | 99.98% | $0.001099 | $0.000221 | $0.009151 | 0.841× | 49.29× | false | — | ✅ |
| idle | 6 | 10 | 60992 | 0 | 2 | 99.98% | $0.001099 | $0.000221 | $0.009151 | 0.841× | 49.29× | false | — | ✅ |
| idle | 7 | 10 | 60992 | 0 | 2 | 99.98% | $0.001099 | $0.000221 | $0.009151 | 0.841× | 49.29× | false | — | ✅ |
| idle | 8 | 10 | 60992 | 0 | 2 | 99.98% | $0.001099 | $0.000221 | $0.009151 | 0.841× | 49.29× | false | — | ✅ |
| idle | 9 | 10 | 60992 | 0 | 2 | 99.98% | $0.001099 | $0.000221 | $0.009151 | 0.841× | 49.29× | false | — | ✅ |
| idle | 10 | 10 | 60992 | 0 | 2 | 99.98% | $0.001099 | $0.000221 | $0.009151 | 0.841× | 49.29× | false | — | ✅ |
| follow-up | 1 | 9 | 60992 | 0 | 2 | 99.99% | $0.001099 | $0.000221 | $0.009151 | 0.841× | 49.33× | false | — | ✅ |
| follow-up | 2 | 57 | 60992 | 0 | 2 | 99.91% | $0.001102 | $0.000228 | $0.009159 | 0.846× | 47.52× | false | — | ✅ |
| follow-up | 3 | 57 | 60992 | 0 | 2 | 99.91% | $0.001102 | $0.000228 | $0.009159 | 0.846× | 47.52× | false | — | ✅ |
| follow-up | 4 | 57 | 60992 | 0 | 2 | 99.91% | $0.001102 | $0.000228 | $0.009159 | 0.846× | 47.52× | false | — | ✅ |
| follow-up | 5 | 57 | 60992 | 0 | 2 | 99.91% | $0.001102 | $0.000228 | $0.009159 | 0.846× | 47.52× | false | — | ✅ |
| open-turn | 1 | 47 | 61056 | 0 | 2 | 99.92% | $0.001102 | $0.000236 | $0.009167 | 0.811× | 47.89× | true | — | ✅ |
| open-turn | 2 | 47 | 61056 | 0 | 2 | 99.92% | $0.001102 | $0.000236 | $0.009167 | 0.811× | 47.89× | true | — | ✅ |
| open-turn | 3 | 47 | 61056 | 0 | 2 | 99.92% | $0.001102 | $0.000236 | $0.009167 | 0.811× | 47.89× | true | — | ✅ |
| open-turn | 4 | 47 | 61056 | 0 | 2 | 99.92% | $0.001102 | $0.000236 | $0.009167 | 0.811× | 47.89× | true | — | ✅ |
| open-turn | 5 | 47 | 61056 | 0 | 2 | 99.92% | $0.001102 | $0.000236 | $0.009167 | 0.811× | 47.89× | true | — | ✅ |

## Asserts (PASS/FAIL)

| # | Asserção | Resultado | Evidência |
|---|---|---|---|
| (i) | `cacheReadTokens > 0` em ≥ 1 das primeiras 3 tentativas `idle` | PASS | tentativas: 60992, 60992, 60992 tokens |
| (ii) | mediana do hit-rate por cenário ≥ K2 = 0.9 (valor aceito no F0-GATE) | PASS | idle: 99.98% (n=10/10) · open-turn: 99.92% (n=5/5) · follow-up: 99.91% (n=5/4) |
| (iii) | cada tentativa `cacheRead ≥ precedingInput − 256` (violações isoladas = aviso; mediana violar = FAIL) | PASS | precedingInput=60753; mediana cacheRead=60992; violações=0 |
| (iv) | zero-write em TODAS as perguntas (R2/K4 ao vivo) | PASS | 20/20 perguntas sem mutação |
| (v) | K3 na mediana (tabela oficial §3.6): medido ≤ 1,2× preservado e quebrado ≥ 10× medido | PASS | medido 1.8568e-4 × preservado 2.2081e-4 = 0.841×; quebrado/medido = 49.29×; rota (preço próprio): FAIL (2.79×) |
| (vi) | retry ≤ 2 por pergunta e só para erro de provedor (nunca mascarando asserção) | PASS | nenhum retry nesta execução |
| (vii) | prefixo do pedido lateral idêntico ao do pai e ao da 1.ª pergunta do follow-up | PASS | serviço: pai×lateral=true · follow-up=true; fio: pai×lateral=true · follow-up=true · system@0=true · pin=24/24 |
| (viii) | open-turn: todas as tentativas com `accepted.openTurn===true`; pai conclui e a resposta contém o valor da ferramenta | PASS | openTurn=true · pai concluiu=true · resposta contém o valor=true |

## Zero-write (R2/K4 ao vivo)

- Perguntas envolvidas por `snapshotWorld`: **20**; violações: **0**.
- Resultado: ✅ nenhum evento novo, nenhum arquivo novo/alterado na sessão-pai (R2 mantido em 100 % das perguntas).

## K3 (física econômica do §3.6)

| Base de preço | mediana preservado | mediana quebrado | mediana medida | vs preservado | quebrado/medido | PASS |
|---|---|---|---|---|---|---|
| Tabela oficial §3.6 (projeção) | $0.000221 | $0.009151 | $0.000186 | 0.841× | 49.29× | PASS |
| Preço efetivo da rota | $0.001107 | $0.003069 | $0.001099 | 0.993× | 2.79× | FAIL |

## Custo

| Item | Valor |
|---|---|
| Requisições medidas (pai + lateral) | **24** |
| Gasto estimado | **$0.026476** |
| Teto | US$ 0.50 (guarda a 90 % = US$ 0.45) |
| Guarda disparou | não |
| Fonte do custo | tabela de preços da rota (OpenRouter/Wafer efetivo do F0-09: miss US$ 0,0503/M · hit US$ 0,018/M · out US$ 0,48/M (a rota não tem tarifa de pico)); o adaptador não expõe `usage.cost` |

## Desvio de rota (documentado)

A chave oficial DeepSeek do ambiente do Mac segue **inválida (HTTP 401, medida na F0-09)**, e o titular
autorizou expressamente a rota real via **OpenRouter** para a F0-09/F1-10. Esta execução usa
`deepseek/deepseek-v4.1-flash` pela OpenRouter, com o provedor **pinado em `Wafer`** (o mesmo provedor do
F0-09). O pin é injetado por um **proxy loopback** (`scripts/live/lib/compose-live.mjs`), porque o
adaptador `llm-pi-ai` não expõe o campo `provider` da OpenRouter; o proxy só adiciona
`provider: { order: ['Wafer'], allow_fallbacks: false }` e encaminha o SSE intacto. O tráfego de rede, o
modelo e o provedor são reais; os preços usados no custo são os efetivos da rota (não os do §3.6).
O hit-rate medido é registrado como **K2_OPEN** e **não substitui** a medição oficial DeepSeek do K2:
quando a chave oficial voltar, a F5-03 deve repetir este protocolo na API oficial.

## Riscos e limitações

- **Cache best-effort** (RC-22): a 1.ª pergunta pode dar `cacheRead = 0`; tentativas de aquecimento são marcadas e a espera `--wait-ms` segue o F0-09 (0 ms). A mediana, não a média, decide.
- **Pin de provedor por proxy loopback** (`provider.order=[Wafer]`, `allow_fallbacks=false`): é um controlo de atribuição, não do produto; se o Wafer estiver indisponível a requisição falha em vez de trocar de provedor (fail-closed) e o custo não atribuído não é mascarado.
- **Custo estimado pela tabela da rota** (o adaptador `llm-pi-ai` não expõe `usage.cost`): os preços efetivos são os medidos no F0-09 em 2026-12-04 (miss US$ 0,0503/M · hit US$ 0,018/M · out US$ 0,48/M) e o guard usa o pior caso entre esses e o catálogo do modelo; revalidar na F5-RC.
- **Base semeada × base do F0-09**: aqui a base é anexada à `Session` sem chamadas ao modelo (custo menor), então o 1.º pedido real do pai é um *miss* total; se o prefixo medido `< --prefix-tokens`, o relatório marca `prefixShort` em vez de refazer (o gasto é limitado).
- **K3 depende da tabela de preços**: os limiares (≤ 1,2× e ≥ 10×) são os da tabela oficial §3.6; na tabela efetiva da OpenRouter/Wafer a razão hit/miss é ~2,8×, por isso o K3 com preço da rota não passa por desenho — as duas visões estão no relatório.
- **Retry** ≤ 2, só para erro de provedor (nunca para mascarar asserção); a execução registra a lista de retries.

## Conclusão

**PASS**: K2 medido pelo serviço (mediana de todas as tentativas medidas) = **99.98%**; K2 alvo (F0-GATE) = **90%**.
- `idle`: mediana 99.98% com n=10/10 ⇒ PASS.
- `open-turn`: mediana 99.92% com n=5/5 ⇒ PASS.
- `follow-up`: mediana 99.91% com n=5/4 ⇒ PASS.
K3 pela tabela oficial §3.6 (projeção sobre o usage medido): PASS (medido 0.841× preservado; quebrado/medido 49.29×).
Zero-write: PASS (20/20 perguntas).
Ressalvas do protocolo: cache é *best-effort* (RC-22) — a 1.ª pergunta pode falhar o cache e seria marcada `warmup`; `--wait-ms` = 0 s segue o F0-09 (imediato já ≥ K2); a tolerância de 256 tokens absorve o sufixo não cacheado; `retry` ≤ 2 só para erro de provedor. A janela de pico do §3.6 não se aplica a esta rota (preço da OpenRouter é único), mas o flag `peak` é registrado para a tabela oficial.
Esse resultado é medido na rota OpenRouter (desvio autorizado) e registrado como **K2_OPEN**; a medição oficial DeepSeek continua pendente (chave oficial 401) e deve ser refeita pela F5-03 quando houver chave válida.

## Pendências e próximos passos

- Revalidar o K2 na API oficial DeepSeek (chave oficial 401) quando houver chave válida — F5-03/F5-10; este número fica registrado como **K2_OPEN**.
- Revalidar os preços efetivos da rota na F5-RC (os do §3.6 continuam sendo a referência do produto e do K3).
- Repetir a execução em janela off-peak quando a rota oficial voltar (a OpenRouter não tem tarifa de pico; o flag `peak` já é medido).
- F1-GATE: ler o bloco `f1-real:summary` com `node scripts/live/summary.mjs docs/validation/f1-real.md --check` e usar `k2.median`/`k3.pass`/`zeroWrite` como evidência desta tarefa.

<!-- f1-real:summary:start -->
{
  "date": "2026-12-05T02:27:16.463Z",
  "commit": "713a705ed3e1070704a54105085fd38af746d5e4",
  "dshVersion": "dsh-v0.2.3-alpha.3",
  "model": "deepseek/deepseek-v4.1-flash",
  "effort": "inherit",
  "policy": "omit",
  "peak": false,
  "k2": {
    "target": 0.9,
    "median": 0.999836,
    "pass": true
  },
  "k3": {
    "pass": true,
    "basis": "official-table-projection",
    "routePass": false
  },
  "zeroWrite": true,
  "spendUsd": 0.026476,
  "requests": 24,
  "mode": "live",
  "route": "openrouter",
  "precedingInput": 60753,
  "warmups": 0
}
<!-- f1-real:summary:end -->
