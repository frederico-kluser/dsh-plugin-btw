# ADR-0015 — Ambiente de validação

- **Status:** ✅ Aceito
- **Fonte:** ROADMAP.md §5.1 (`ADR-15`)
- **Status no ROADMAP:** ✅
- **Tarefas afetadas:** F0-03/06

## Contexto

§4.8; F0-01.

## Decisão

**Ambiente de validação.** Mac mini; **instância de desenvolvimento isolada** (a instância `btw-dev` = perfil `web` num `DSH_HOME` próprio em `/Volumes/Ext2TB/State/dsh-plugin-btw/home`, porta própria/`--port 0`, chamar `node <dsh-root>/apps/cli/lib/bin.js` direto — o *wrapper* `dsh` faz `tee` do `?token=` para `~/.dsh/logs`); **nunca** usar `:3080` nem `~/.dsh` do Mac nos testes; `.node-version` com pino; Node/pnpm por *preflight*.

## Alternativas

- Instância de desenvolvimento isolada `btw-dev` (perfil `web`, `DSH_HOME` próprio, `--port 0`, binário direto) em vez da instância padrão — **nunca** usar `:3080` nem `~/.dsh` do Mac nos testes.

## Consequências

Decisão firme (✅): as tarefas abaixo já a assumem; qualquer mudança exige atualizar este ADR e reabrir as tarefas afetadas (ROADMAP §5, preâmbulo).

## Regra de troca

Não aplicável — decisão aceita (✅).

## Tarefas

F0-03/06
