# ADR-0002 — Entrega — plugin dual Host + Client e Typert Remote em stream

- **Status:** 🟡 Provisório — o padrão **Plano A** vale até o spike F0-07
- **Fonte:** ROADMAP.md §5.1 (`ADR-02`)
- **Status no ROADMAP:** 🟡 (Plano A→B)
- **Tarefas afetadas:** **F0-07**

## Contexto

RC-14, RC-16, RC-26, RC-27, RC-34.

## Decisão

**Entrega: plugin dual Host + Client; gatilho de cliente + Typert Remote em *stream*.** *Sem* comando Host (grava `command/run`/`command/done`), *sem* `commandUi` (só token nu), *sem* fork/sessão-filha, *sem* rotas HTTP ad-hoc. **Typert fora do monorepo = risco aberto:** tentar **Plano A** (mini-workspace p/ o gerador); se falhar, **Plano B** (SRC no Host + `createTypertRemoteInfo` manual com teste de paridade); **Plano C** (não usar Typert) só por decisão do titular.

## Alternativas

- **Plano A** — mini-workspace para o gerador Typert (padrão provisório).
- **Plano B** — SRC no Host + `createTypertRemoteInfo` manual, com teste de paridade (se o Plano A falhar).
- **Plano C** — não usar Typert, só por decisão do titular.
- Descartados: comando Host (grava `command/run`/`command/done`), `commandUi` (só token nu — RC-27), fork/sessão-filha e rotas HTTP ad-hoc.

## Consequências

Padrão provisório (🟡): as tarefas do ROADMAP §9 já o assumem; o *spike* **F0-07** decide e, se a decisão mudar, este ADR é atualizado e as tarefas afetadas são reabertas (ROADMAP §5, preâmbulo).

## Regra de troca

Revisada pelo resultado do spike **F0-07** (Plano A → B; Plano C só por decisão do titular). Sem regra numérica explícita no ROADMAP §5.1.

## Tarefas

**F0-07**
