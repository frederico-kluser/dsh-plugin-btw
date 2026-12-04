# ADR-0014 — Segurança e privacidade

- **Status:** ✅ Aceito
- **Fonte:** ROADMAP.md §5.1 (`ADR-14`)
- **Status no ROADMAP:** ✅
- **Tarefas afetadas:** F2-04/07, F3-02, F5-04

## Contexto

RC-16, RC-35, §4.7.

## Decisão

**Segurança e privacidade.** Markdown **pré-sanitizado** (sem HTML, sem `data:`, sem imagens remotas); limites de entrada/saída (pergunta ≤ 8.000 chars; resposta ≤ 256 KiB; 1 ativo por sessão / 4 globais; *watchdog* 10 min — valores iniciais inspirados em `dsh-btw-marginalia`, configuráveis); **autorização por sessão** em todo Remote (parâmetro de topo `agent`/`sessionId`; `remoteAccess.allows` em listas); **sem segredos em logs**; sem `eval`; `getRandomValues` na LAN; **redação própria** do prompt lateral; recusar sessões `origin: 'subagent'` por padrão.

## Alternativas

- Limites e valores iniciais inspirados em `dsh-btw-marginalia`, configuráveis.

## Consequências

Decisão firme (✅): as tarefas abaixo já a assumem; qualquer mudança exige atualizar este ADR e reabrir as tarefas afetadas (ROADMAP §5, preâmbulo).

## Regra de troca

Não aplicável — decisão aceita (✅).

## Tarefas

F2-04/07, F3-02, F5-04
