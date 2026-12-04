# ADR-0001 — Nomes

- **Status:** ✅ Aceito
- **Fonte:** ROADMAP.md §5.1 (`ADR-01`)
- **Status no ROADMAP:** ✅
- **Tarefas afetadas:** F0-04

## Contexto

`dsh-btw` indisponível; nome distintivo ligado ao `BtwSidecarService` do relatório; MIT casa com os outros plugins do titular e permite reuso com `NOTICE` de MIT/Apache.

## Decisão

**Nomes.** Repositório `dsh-plugin-btw` (GitHub `frederico-kluser/dsh-plugin-btw`, **privado até F5-08**); pacote npm **`dsh-btw-sidecar`** (livre em 2026-12-04; alternativa `@frederico-kluser/dsh-btw`); comando **`/btw`**; serviço Cordis **`ctx.btw`** (classe `BtwSidecarService`); *namespace* Typert `btw`; `purpose: 'btw'`; fonte de gatilho `dsh-btw`; *slot id* `dsh-btw`; licença **MIT**. `dsh-btw` (npm) está **ocupado** (`iluluyu`).

## Alternativas

- Pacote npm alternativo `@frederico-kluser/dsh-btw` (o nome `dsh-btw` está ocupado por `iluluyu`).

## Consequências

Decisão firme (✅): as tarefas abaixo já a assumem; qualquer mudança exige atualizar este ADR e reabrir as tarefas afetadas (ROADMAP §5, preâmbulo).

## Regra de troca

Não aplicável — decisão aceita (✅). Alteração exige novo ADR e reabertura das tarefas afetadas.

## Tarefas

F0-04
