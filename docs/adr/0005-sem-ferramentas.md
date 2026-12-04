# ADR-0005 — Sem ferramentas — bloqueio no Host

- **Status:** ✅ Aceito (com Q4 em aberto)
- **Fonte:** ROADMAP.md §5.1 (`ADR-05`)
- **Status no ROADMAP:** ✅ (+Q4)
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

Spike real **bloqueado na autenticação (HTTP 401)** com a chave disponível no
ambiente do Mac; nenhuma chamada paga, Q4 (frequência de tentativa de ferramenta
sem `none`, efeito de `tool_choice: none` no hit/thinking) e o teto de `maxTokens`
ficaram **não medidos** — ver [`docs/spikes/cache-viability.md`](../spikes/cache-viability.md).

Preservado sem alteração: **bloqueio no Host** com `tools`/`toolHistory`
**idênticos** ao pai, `tool_choice` ausente por omissão, aborto no 1.º
`tool-call-delta` e instrução no sufixo com redação própria. `tool_choice: none`
continua **só opt-in auditado** até a medição; o harness já implementa a extensão
de corpo (`setToolChoiceNone`) e o teste de pergunta «tentadora» (pt-BR × en,
abort no 1.º delta) para correr com chave válida. O teto provisório de `maxTokens`
do produto (F0-04: 16384) não é alterado por esta tarefa.
