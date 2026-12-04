# ADR-0013 — Distribuição

- **Status:** ✅ Aceito
- **Fonte:** ROADMAP.md §5.1 (`ADR-13`)
- **Status no ROADMAP:** ✅
- **Tarefas afetadas:** F5-06/07/08

## Contexto

RC-32, §4.8.

## Decisão

**Distribuição.** `lib/` **pré-compilado e commitado** (guarda `check-lib`), **zero *lifecycle scripts***; `dsh.bundle.patch`; `keywords: ['dsh-plugin','deepseek-harness','btw','side-question','cordis']`; tópicos GitHub `dsh-plugin`, `deepseek-harness`, `btw`, `cordis`; npm com *provenance* (1ª versão: token efêmero + `npm stage publish --provenance` a partir de CI de repositório **público**, aprovada com `npm stage approve` + 2FA do titular; *trusted publishing* só depois de o pacote existir — F5-08); documentar `pnpm 11` (`minimumReleaseAge`, `strictDepBuilds`, `allowBuilds`) e o fluxo especial do **Desktop**; README com seções oficiais **"Model Experience"** e **"KV Cache effect"**. **Publicar/tornar público = HITL.**

## Alternativas

- npm com *provenance*: 1ª versão via token efêmero + `npm stage publish --provenance` a partir de CI de repositório **público**; *trusted publishing* só depois de o pacote existir (F5-08).

## Consequências

Decisão firme (✅): as tarefas abaixo já a assumem; qualquer mudança exige atualizar este ADR e reabrir as tarefas afetadas (ROADMAP §5, preâmbulo).

## Regra de troca

Não aplicável — decisão aceita (✅). **Publicar/tornar público = HITL.**

## Tarefas

F5-06/07/08
