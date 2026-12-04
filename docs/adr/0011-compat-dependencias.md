# ADR-0011 — Compatibilidade e dependências

- **Status:** ✅ Aceito
- **Fonte:** ROADMAP.md §5.1 (`ADR-11`)
- **Status no ROADMAP:** ✅
- **Tarefas afetadas:** F0-04/05, F1-01, F4-04

## Contexto

RC-01, RC-11, RC-25, RC-31, RC-33.

## Decisão

**Compatibilidade e dependências.** **Todas** as importações/serviços do DSH ficam em `src/host/dsh-compat.ts` (e `src/client/compat.ts`): detecção de recursos no *boot*, degradação com diagnóstico, nunca derrubar `dsh web`. `engines.dsh` inicial **`^0.2.3-alpha.3`** (com `includePrerelease`), ampliado só após a matriz de compat (F4-04). **Nenhum `@deepseek-ai/*` é instalado do npm no repositório do plugin** (peers exatos criariam uma 2ª cópia dos singletons `Context`/`LlmAdapter`/`Session`): **tipos e runtime de teste vêm do checkout** (`DSH_CHECKOUT`) por *symlinks* em `node_modules` (`scripts/setup-dev-env.mjs`, modelo `dsh-worktree-jump`) e `import type`; `@deepseek-ai/cordis` entra só como *peer* (`~4.2.0-alpha.2`). **Proibições** do §4.5 viram lint + teste de contrato.

## Alternativas

- `engines.dsh` inicial **`^0.2.3-alpha.3`** (com `includePrerelease`), ampliado só após a matriz de compatibilidade (F4-04).
- **Nenhum `@deepseek-ai/*` é instalado do npm** no repositório do plugin; `@deepseek-ai/cordis` entra só como *peer* (`~4.2.0-alpha.2`) e tipos/runtime de teste vêm do checkout (`DSH_CHECKOUT`).

## Consequências

Decisão firme (✅): as tarefas abaixo já a assumem; qualquer mudança exige atualizar este ADR e reabrir as tarefas afetadas (ROADMAP §5, preâmbulo).

## Regra de troca

Não aplicável — decisão aceita (✅); ampliação de `engines.dsh` só após F4-04.

## Tarefas

F0-04/05, F1-01, F4-04
