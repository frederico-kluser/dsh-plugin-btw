# ADR-0005 — Sem ferramentas — bloqueio no Host

- **Status:** ✅ Aceito (Q4 respondida pela F0-09: sem `tool_choice: none` como padrão)
- **Fonte:** ROADMAP.md §5.1 (`ADR-05`)
- **Status no ROADMAP:** ✅ (Q4 fechada; ADR sem alteração de decisão)
- **Tarefas afetadas:** F1-07/F1-09

## Contexto

RC-04, RC-20.

## Decisão

**Sem ferramentas = bloqueio no Host.** `tools`/`toolHistory` **idênticos** ao pai (nunca omitir: muda o prefixo); `tool_choice` ausente (o DSH nunca o envia); o consumidor **aborta no 1º `tool-call-delta`** (poupa saída) e emite *degradação* com oferta de `f`; o sufixo **instrui** o modelo (redação própria — **não copiar** o `<system-reminder>` do Claude Code); `tool_choice: none` via extensão de corpo só como **opt-in** auditado (Q4).

## Alternativas

- `tool_choice: none` via extensão de corpo (Q4), somente como **opt-in auditado**.

## Consequências

Decisão firme (✅): as tarefas abaixo já a assumem; qualquer mudança exige atualizar este ADR e reabrir as tarefas afetadas (ROADMAP §5, preâmbulo).

## Regra de troca

Não aplicável — decisão aceita (✅); Q4 é resolvida em F1-07/F1-09 e o resultado ajusta este ADR se necessário.

## Tarefas

F1-07/F1-09

## Evidência (F0-09)

Medição **real** da rota OpenRouter autorizada em 2026-12-04/05
(`deepseek/deepseek-v4.1-flash`, provedor pinado `Wafer`; ver
[`docs/spikes/cache-viability.md`](../spikes/cache-viability.md) para o desvio de
rota — a chave oficial deu 401). 113/113 repetições válidas; custo real **US$ 1,2338**.

- **Q4 — `tool_choice: none`**: hit-rate mediano cai para **50,0%** (n=10) contra
  **99,63%** do a0 sem `none`; a regra (`none` sse mediana(none) ≥ mediana(a0) − 0,02
  e 0 tentativas de tool-call com `none`) **não se cumpre** ⇒ **não adotar** como
  padrão; mantém-se **abortar no 1.º `tool-call-delta`** e o `tool_choice` ausente.
- **Eficácia do aborto**: na pergunta «tentadora» (pede ler um arquivo; pt-BR × en,
  n=20 chamadas, 2 por base) a taxa de tentativa de ferramenta foi **0,0%**;
  ~90 tokens de saída por resposta, `finish=stop` em 20/20. O aborto no 1.º
  delta não chegou a ser exercido nesta amostra — permanece a rede de segurança.
- **`maxTokens`**: escada {1024, 2048, 4096, 8192} com 5/5 `stop` em todos os
  degraus (n=5 bases, esforço herdado) ⇒ teto recomendado **1536** (menor degrau
  1024 × 1,5, arredondado a múltiplo de 256); não foi observado `max-tokens`
  truncado.
- **Esforço**: mudar `reasoningEffort` do lateral para `low`/`off` quebra o cache
  (**0,0%**, n=5 cada) ⇒ **herdar** o esforço do pai (coerente com a decisão de
  “sem ferramentas” e com o R3).
