# ADR-0012 — Estratégia de testes

- **Status:** ✅ Aceito
- **Fonte:** ROADMAP.md §5.1 (`ADR-12`)
- **Status no ROADMAP:** ✅
- **Tarefas afetadas:** F0-04, F1-06, F5-01/02/03

## Contexto

RC-17, RC-39–41.

## Decisão

**Estratégia de testes.** Pirâmide do §7: unit (`node:test` + `tsc --noEmit`), **contrato de fonte** e **de runtime** (padrão `dsh-orquestrator`), integração **Host real** (`LlmRuntime` + `ScriptedAdapter` + `llm-mock-server`), **teste de prefixo byte-a-byte** pai × lateral (modelo: `MichengAI/tests/cache-prefix.test.ts`), replay **só para o fio principal**, cliente (`node:test` + `jsdom` + `__ModuleLoader__` falso), E2E **lane B** (`dsh --profile web --port 0` + `playwright-core` + `DSH_HOME` isolado), E2E **lane A** opcional, real **opt-in** (`DEEPSEEK_API_KEY` **e** `DSH_E2E_REAL=1`, teto de gasto). **Tudo roda no Mac.**

## Alternativas

- Pirâmide do ROADMAP §7: unit, contrato de fonte e de runtime, integração Host real, teste de prefixo byte-a-byte, replay, cliente, E2E lane B e lane A opcional, real **opt-in**.

## Consequências

Decisão firme (✅): as tarefas abaixo já a assumem; qualquer mudança exige atualizar este ADR e reabrir as tarefas afetadas (ROADMAP §5, preâmbulo).

## Regra de troca

Não aplicável — decisão aceita (✅).

## Tarefas

F0-04, F1-06, F5-01/02/03
