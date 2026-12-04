# ADR-0008 — Turno aberto

- **Status:** ✅ Aceito
- **Fonte:** ROADMAP.md §5.1 (`ADR-08`)
- **Status no ROADMAP:** ✅
- **Tarefas afetadas:** F1-02, F1-04

## Contexto

RC-10; lições do dsh-TUI/MichengAI.

## Decisão

**Turno aberto.** Cortar a cauda de `deriveMessages()` (assistant aberto **e** resultados parciais); **nunca** `buildForkSeed`/`openTurnClosers` (injetam resultados sintéticos); resumo factual **só** na mensagem final: nomes das ferramentas em curso (+ *args* ≤ 400 chars) e texto parcial do assistente (via *listener* de `agent/assistant-stream`, com teto); órfãos em turnos **fechados** → remover **só** o órfão, nunca truncar o resto.

## Alternativas

- Descartados explicitamente: `buildForkSeed` e `openTurnClosers` (injetam resultados sintéticos).
- Órfãos em turnos fechados: remover **só** o órfão, nunca truncar o resto.

## Consequências

Decisão firme (✅): as tarefas abaixo já a assumem; qualquer mudança exige atualizar este ADR e reabrir as tarefas afetadas (ROADMAP §5, preâmbulo).

## Regra de troca

Não aplicável — decisão aceita (✅).

## Tarefas

F1-02, F1-04
