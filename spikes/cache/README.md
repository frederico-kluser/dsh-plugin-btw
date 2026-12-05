# Spike F0-09 — viabilidade de cache com a API real

> Harness **descartável** (ROADMAP §F0-09) que mede, com o adaptador DeepSeek REAL,
> a fração de cache da chamada lateral do `/btw` montada como o ADR-03 — e decide
> ADR-03/05/06 + veredito Q5 (ADR-04), K2 realista, `maxTokens` e espera de
> persistência. Os resultados entram em
> [`docs/spikes/cache-viability.md`](../../docs/spikes/cache-viability.md); este
> README é o manual de reprodução.

## Invariantes

- **G3**: nenhuma chave/prompt é impresso, gravado no repositório ou enviado em
  claro ao ledger/JSONL. O observador de `fetch` guarda só SHA-256 de
  `system`/`tools`/mensagens, tamanhos, headers `x-deepseek-harness-*`/
  `anthropic-*` (ids só em hash) e tempos.
- **G5**: o checkout do DSH é importado por `pathToFileURL` (somente leitura),
  via `spikes/zero-write/harness/dsh-loader.ts` (F0-08, sem edição).
- **G8**: o modo real exige opt-in duplo (`DSH_E2E_REAL=1` + chave) e
  `--live --confirm-spend 2.00`; o ledger persistente aborta a 90% do teto.
- Estado no Mac (fora do repositório):
  `/Volumes/Ext2TB/State/dsh-plugin-btw/spikes/cache/{ledger.json,results/,home/}`
  (modo 0700; `DSH_HOME` FIXO para o `x-deepseek-harness-user-id` ser estável).

## Ficheiros

| Ficheiro | Papel |
|---|---|
| `cost.ts` | tabela do ROADMAP §3.6 (via `src/host/cost.ts`) + `costUsd`/pior caso |
| `ledger.ts` | ledger atómico + `guard` (exit 5) + `record` por resposta |
| `redact.ts` | observador redigido de `fetch` + paridade de fio (C2) |
| `host.ts` | composição REAL do Host (web profile da F0-08 + AgentLoop) nos modos `live`/`mock` |
| `base.ts` | base ≥ 50K tokens por turnos reais + turno da ferramenta `lookup` |
| `side.ts` | pedido lateral D0/D1, par concorrente, abort no 1.º `tool-call-delta` |
| `scenarios.ts` | fases F1–F4, controlos C0–C3 e Q11 |
| `run.ts` | CLI (`--mock`, `--dry-run`, `--live`, `--only`, `--scale`, `--resume`; exits 0/2/5/6) |
| `analyze.ts` | JSONL ⇒ tabelas Markdown + decisões do PASSO 6 (`--json` para máquina) |

## Comandos (Mac mini; nunca no Acer — G1)

```bash
# 0) estado e checkout
export DSH_CHECKOUT=/Volumes/Ext2TB/Projects/deepseek-harness
export DSH_HOME=/Volumes/Ext2TB/State/dsh-plugin-btw/spikes/cache/home

# 1) smoke offline e custo nominal (sem chave, sem gasto)
node spikes/cache/run.ts --mock --reps 1
node spikes/cache/run.ts --dry-run

# 2) matriz real (SÓ depois do HITL; a chave entra por allowlist, nunca é impressa)
env -i PATH="$PATH" HOME="$HOME" DSH_CHECKOUT="$DSH_CHECKOUT" DSH_HOME="$DSH_HOME" \
  DSH_E2E_REAL=1 DEEPCLAUDE_API_KEY="$DEEPCLAUDE_API_KEY" \
  node spikes/cache/run.ts --live --confirm-spend 2.00 \
  --model deepseek-flash --key-env DEEPCLAUDE_API_KEY --resume

# 3) análise e prova de não-vazamento
node spikes/cache/analyze.ts --markdown > /Volumes/Ext2TB/tmp/cache-tables.md
node -e 'const l=JSON.parse(require("fs").readFileSync(process.env.DSH_HOME + "/../ledger.json"));console.log(l.spentUsd,l.calls.length)'
```

## Cenários

- **a0/a5/a30** (ocioso após `turn/end`, +0/+5/+30 s), **a0 omit × pass-excl**
  (Q5/ADR-04) e **a0 com `tools`/`toolHistory` omitidos** (ADR-03 negativo).
- **Pares D0 × D1** no mesmo snapshot, despachados concorrentes em ordem
  aleatória: **b-live** (1.º chunk de `agent/assistant-stream`), **b-hold**
  (pedido do pai segurado no waterfall `llm/stream`), **c** (`hold` a correr),
  **d** (lote paralelo `lookup`+`hold` com cauda parcial) e **e** (2.º passo
  segurado; `tool(A)` commitada).
- **F3**: `reasoningEffort` {low, off} × herdado; escada de `maxTokens`
  {1024, 2048, 4096, 8192}; Q6 (o lateral não polui o próximo passo do pai).
- **F4**: pergunta «tentadora» com abort no 1.º `tool-call-delta` (ADR-05),
  pt-BR × en; `tool_choice: none` por extensão de corpo (Q4, opcional).
- **Q11**: aceitação de `deepseek-flash` × `deepseek-v4-flash` × `deepseek-v4-pro`.

## Notas

- `--mock` usa o `llm-mock-server` do checkout (zero rede externa); cenários com
  ferramenta obrigatória ficam `skipped (mock)`.
- `K2'` só vale para sessões ≥ 50K (`--prefix-tokens 50000`); com 30K fica
  marcado «medido a 30K».
- Rep inválida (roteiro, provider) é registada com a causa e pode ser
  reexecutada com `--resume`; `401/402` param o run (G11).

## Rota real alternativa: OpenRouter (autorizada pelo titular em 2026-12-04)

A chave DeepSeek oficial do ambiente do Mac está morta (HTTP 401; ver
`docs/spikes/cache-viability.md`). O titular autorizou a retomada pela rota
**OpenRouter** com `deepseek/deepseek-v4.1-flash`; o caminho HTTP está em
`spikes/cache/openrouter/`:

| Ficheiro | Papel |
|---|---|
| `openrouter/http.ts` | cliente chat-completions em streaming + mapeamento de `usage` (`prompt_tokens_details.cached_tokens`, `usage.cost`) + pin de provedor |
| `openrouter/pricing.ts` | catálogo/pricing público do OpenRouter (por provedor) |
| `openrouter/probe.ts` | escolhe o provedor a pinar (cache a 8K e 50K, tools, `tool_choice`) |
| `openrouter/run-or.ts` | matriz real (F1–F4, controlos C0–C3, Q11) na mesma estrutura de `repId` do `analyze.ts` |

```bash
# provador de provedores (barato; ~US$ 0,01)
env -i PATH="$PATH" HOME="$HOME" OPENROUTER_API_KEY="$OPENROUTER_API_KEY" \
  node spikes/cache/openrouter/probe.ts --providers Baidu,Wafer,Alibaba --tokens 50000

# custo nominal e execução real (HITL de US$ 2,00; aborta a 90%)
env -i PATH="$PATH" HOME="$HOME" OPENROUTER_API_KEY="$OPENROUTER_API_KEY" \
  node spikes/cache/openrouter/run-or.ts --dry-run
env -i PATH="$PATH" HOME="$HOME" OPENROUTER_API_KEY="$OPENROUTER_API_KEY" \
  node spikes/cache/openrouter/run-or.ts --live --confirm-spend 2.00 \
  --provider Wafer --build-wait-ms 2000 [--scale 1] [--only F1,...] [--resume]
```

**Porquê HTTP direto e não o adaptador `dsh-llm-pi-ai`**: o modelo é servido por
33 provedores terceiros no OpenRouter e a cache é local ao provedor; o pin
(`provider.order` + `allow_fallbacks: false`) só existe no corpo HTTP e o
`TokenUsage` do DSH não transporta o **custo real** (`usage.cost`). O desvio de
rota está documentado no spike, com a tabela de preços efetiva ao lado da do
§3.6; os preços do oficial continuam a ser a referência do produto.

## Resultado real (OpenRouter, 2026-12-04/05)

Execução concluída: **113/113 repetições válidas**, custo real **US$ 1,2338**
(teto 2,00), provedor pinado `Wafer`, modelo `deepseek/deepseek-v4.1-flash`.
Números e decisões em `docs/spikes/cache-viability.md`; dados em
`spikes/cache/results/` (`openrouter-analysis.json`, `openrouter-tables.md`,
`openrouter-summary.json`, `openrouter-catalog.json`, `openrouter-probe.json`).
Resumo: a0 **99,63%** hit (n=10); tools omitidas **0,00%**; ADR-06 **D0**
(Δ_pool −0,14 p.p. em 28 pares); Q5 **D1** (Δ +0,015 p.p.); K2' = **0,90**
(limitado; best3 99,84%, p10 99,56%); `maxTokens` **1536**; effort **herdar**
(low/off quebram o hit para 0%); `tool_choice: none` **não adotar** (hit 50%).
