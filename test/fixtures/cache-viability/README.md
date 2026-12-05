# Fixtures do spike F0-09 — medição **REAL** (rota OpenRouter)

Estes ficheiros foram gerados por `spikes/cache/fixtures.ts` a partir da execução
**real** da F0-09 em 2026-12-04/05 (`mode: "live"`, `route: "openrouter-http"`,
modelo `deepseek/deepseek-v4.1-flash`, provedor pinado `Wafer`, 113/113
repetições válidas, custo real **US$ 1,2338**). Ver
[`docs/spikes/cache-viability.md`](../../docs/spikes/cache-viability.md) para o
desvio de rota (a chave DeepSeek oficial deu HTTP 401; o titular autorizou a
OpenRouter) e para as decisões/números completos.

- **Fases**: `controls.json` (C0–C3), `q11.json` (aceitação de IDs), `f1.json`
  (a0/a5/a30/tools omitidas), `f2.json` (pares D0×D1), `f3.json`
  (effort/escada/Q6), `f4.json` (tentadora/`tool_choice: none`).
- **Conteúdo**: `usage` do provedor (`prompt/cached/completion/reasoning`),
  `hitRate`, `usd` (custo real de `usage.cost`), tempos (TTFB/total), hashes de
  `system`/`tools`/mensagens e paridade de fio; **nunca** prompt, texto de
  resposta, chave ou cabeçalhos de autenticação.
- **Não reescrever à mão**: para comparar com a F1-10 use
  `results/openrouter-analysis.json` (decisões) e `results/openrouter-tables.md`
  (tabelas); os fixtures são o congelamento dos dados por repetição.
- Se a API oficial DeepSeek voltar (a chave oficial continua 401), o harness
  `spikes/cache/run.ts` (adaptador DSH real) regenera os fixtures na rota oficial
  com a tabela de preços do §3.6 — a F1-10 deve preferir essa via.
