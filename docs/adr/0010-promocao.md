# ADR-0010 — Promoção `f`

- **Status:** ✅ Aceito (Q13/Q15 resolvidas por F3-04/05)
- **Fonte:** ROADMAP.md §5.1 (`ADR-10`)
- **Status no ROADMAP:** ✅ (+Q13/Q15)
- **Tarefas afetadas:** F3-04/05

## Contexto

RC-12, RC-13.

## Decisão

**Promoção `f`.** `ctx.subagents.startActivation({ provider: 'fork', parent, prompt, label, delivery, signal, maxDepth })` a partir do serviço Host; **sem** `agentPreset`/`agentOptions`; **`AbortController` próprio** (não o `signal` da chamada Remote — Q13); `delivery` padrão **`'parent'`** (resultado volta ao fio principal e acorda o pai ocioso — como o `f` do Claude Code; configurável `'caller'`; **Q15 é do titular**); a troca lateral e (se `running`) um *snapshot* textual do passo em curso vão no `prompt` (a semente exclui o turno em curso); UX avisa que o filho **não pode pedir aprovações** (`approval: 'never'`). Substitui o aviso do #10753 por **teste de paridade de header**.

## Alternativas

- `delivery` padrão **`'parent'`** (resultado volta ao fio principal e acorda o pai ocioso — como o `f` do Claude Code); configurável **`'caller'`**.
- Sem `agentPreset`/`agentOptions`; `AbortController` próprio.

## Consequências

Decisão firme (✅): as tarefas abaixo já a assumem; qualquer mudança exige atualizar este ADR e reabrir as tarefas afetadas (ROADMAP §5, preâmbulo).

## Regra de troca

Não aplicável — decisão aceita (✅); Q15 é decisão do titular e F3-04/05 registram o resultado.

## Tarefas

F3-04/05
