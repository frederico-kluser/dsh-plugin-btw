# ADR-0009 — Estado e superfícies não-web

- **Status:** ✅ Aceito
- **Fonte:** ROADMAP.md §5.1 (`ADR-09`)
- **Status no ROADMAP:** ✅
- **Tarefas afetadas:** F3-01/02, F4-01

## Contexto

RC-14, RC-24.

## Decisão

**Estado e superfícies não-web.** Padrão `persistence: 'memory'`; `'none'`; `'private-jsonl'` **opt-in** (`$DSH_HOME/btw-sidecar/`, 0700/0600, TTL 7 d, máx. 500 registros — **nunca** default: o Claude Code parou de gravar cópia da conversa em disco na 2.1.101); estado **fora do log** (sem `appendPluginRecord`, sem novos tipos de evento). `ctx.btw` é o serviço para TUI/CLI; o *fallback* em `ctx.commands` é **opt-in e desligado por padrão** (grava `command/run`/`command/done` ⇒ viola R2) e documentado como degradação.

## Alternativas

- `persistence: 'memory'` (padrão), `'none'` e `'private-jsonl'` **opt-in**.
- Fallback em `ctx.commands` — **opt-in e desligado por padrão** (grava `command/run`/`command/done` ⇒ viola R2), documentado como degradação.

## Consequências

Decisão firme (✅): as tarefas abaixo já a assumem; qualquer mudança exige atualizar este ADR e reabrir as tarefas afetadas (ROADMAP §5, preâmbulo).

## Regra de troca

Não aplicável — decisão aceita (✅); `private-jsonl` nunca é padrão.

## Tarefas

F3-01/02, F4-01
