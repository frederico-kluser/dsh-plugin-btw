# ADR-0007 — Superfícies de UI

- **Status:** 🟡 Provisório — o padrão **sidebar float** vale até F0-10
- **Fonte:** ROADMAP.md §5.1 (`ADR-07`)
- **Status no ROADMAP:** 🟡 (sidebar float, senão overlay)
- **Tarefas afetadas:** **F0-10**

## Contexto

RC-29.

## Decisão

**Superfícies de UI.** **Cartão no `conversation.input.dock`** (primário; cede sozinho a aprovações). **Modo expandido:** decidir entre `sidebarRight.openContent(…, { destination: 'float' })` (efêmero, recomendado pelo estudo do cliente) e `shell.overlay` (exige ler `pendingInteraction`); **nunca** ocupar `conversation.composer`; **nunca** `role="dialog"` (bloqueia a parada). Indicador opcional "BTW em andamento…" em `conversation.composer.dock`.

## Alternativas

- `sidebarRight.openContent(…, { destination: 'float' })` — efêmero, recomendado pelo estudo do cliente (padrão provisório).
- `shell.overlay` — exige ler `pendingInteraction`.
- Descartados: ocupar `conversation.composer`; e `role="dialog"` (bloqueia a parada).

## Consequências

Padrão provisório (🟡): as tarefas do ROADMAP §9 já o assumem; o *spike* **F0-10** decide e, se a decisão mudar, este ADR é atualizado e as tarefas afetadas são reabertas (ROADMAP §5, preâmbulo).

## Regra de troca

Decidida em **F0-10**. Sem regra numérica explícita no ROADMAP §5.1.

## Tarefas

**F0-10**
