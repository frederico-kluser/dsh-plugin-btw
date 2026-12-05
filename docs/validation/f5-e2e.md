# F5-02 — suíte complementar de browser (lane B): evidência das execuções

> **Gerado automaticamente** por `scripts/e2e/run-suite.sh --write-doc` a partir de
> `suite-report.json`; não editar à mão. Comando: `pnpm run test:e2e:suite`
> (ou `bash scripts/e2e/run-suite.sh --runs N --write-doc`).

A suíte cobre 12 fases que o `test:e2e:ui` (F2-08/F2-09) não cobre: follow-up com prefixo
estável, atalhos e foco, inserir no rascunho, `Esc` com o pai rodando, `btw/busy`, promoção `f`,
UX de retry, reabrir após `reload`, reinício do servidor e o corpus XSS no DOM real.

## Ambiente

| Item | Valor |
|---|---|
| Data | 2026-12-05T13:44:46.662Z |
| Host | minim1s-Mac-mini.local |
| Commit | f5108551e041e7af270def05080d5de2556a100a |
| DSH | dsh-v0.2.3-alpha.3 |
| Node | v24.19.0 |
| playwright-core | 1.62.1 |
| Execuções | 3 |
| Jobs (grupos paralelos) | 2 |
| Fases | followup keys insert narrow esc-parent busy promote retry-ux reload-reopen restart-a restart-b xss-corpus |
| Corpus XSS | 126 payloads |
| Artefatos | `<runs-root>` (fora do repositório, sob o HD externo) |

## Resultado

```text
SUITE_RESULT runs=3 green=3 phases=12 max_run_ms=213000
VERIFY pageerrors=0 warnings=0 r2_checks=36/36 screenshots=42 token_leaks=0 flaky=0
```

Cada execução tem no máximo **213.0s** (teto de 600 s do aceite).

## Matriz fase × execução

| Fase | Grupo | Requisitos | run1 | run2 | run3 |
|---|---|---|---|---|---|
| `followup` | g1 | R7 R3 R2 | PASS 9/9 · 13.0s | PASS 9/9 · 13.0s | PASS 9/9 · 13.0s |
| `keys` | g1 | R7 N6 R2 | PASS 9/9 · 37.0s | PASS 9/9 · 37.0s | PASS 9/9 · 37.0s |
| `insert` | g1 | R7 N6 R2 | PASS 6/6 · 6.0s | PASS 6/6 · 6.0s | PASS 6/6 · 6.0s |
| `narrow` | g1 | N6 R2 | PASS 6/6 · 5.0s | PASS 6/6 · 5.0s | PASS 6/6 · 5.0s |
| `esc-parent` | g2 | R1 N6 R2 | PASS 9/9 · 38.0s | PASS 9/9 · 38.0s | PASS 9/9 · 37.0s |
| `busy` | g2 | R1 N8 R2 | PASS 8/8 · 34.0s | PASS 8/8 · 34.0s | PASS 8/8 · 35.0s |
| `promote` | g3 | R8 R4 R2 | PASS 15/15 · 16.0s | PASS 15/15 · 16.0s | PASS 15/15 · 16.0s |
| `retry-ux` | g3 | N8 R2 | PASS 9/9 · 5.0s | PASS 9/9 · 5.0s | PASS 9/9 · 5.0s |
| `reload-reopen` | g4 | R6 R7 R2 | PASS 7/7 · 14.0s | PASS 7/7 · 14.0s | PASS 7/7 · 14.0s |
| `restart-a` | g5 | R6 R2 | PASS 6/6 · 12.0s | PASS 6/6 · 13.0s | PASS 6/6 · 13.0s |
| `restart-b` | g5 | R6 R2 | PASS 6/6 · 35.0s | PASS 6/6 · 35.0s | PASS 6/6 · 35.0s |
| `xss-corpus` | g6 | N5 R2 | PASS 9/9 · 109.0s | PASS 9/9 · 110.0s | PASS 9/9 · 111.0s |

**Flakes:** nenhum (matriz idêntica entre as execuções).

## Requisitos cobertos (`byRequirement`)

| Requisito | ok/total | Fases |
|---|---|---|
| R7 | 4/4 | followup, keys, insert, reload-reopen |
| R3 | 1/1 | followup |
| R2 | 12/12 | followup, keys, insert, narrow, esc-parent, busy, promote, retry-ux, reload-reopen, restart-a, restart-b, xss-corpus |
| N6 | 4/4 | keys, insert, narrow, esc-parent |
| R1 | 2/2 | esc-parent, busy |
| N8 | 2/2 | busy, retry-ux |
| R8 | 1/1 | promote |
| R4 | 1/1 | promote |
| R6 | 3/3 | reload-reopen, restart-a, restart-b |
| N5 | 1/1 | xss-corpus |

`R3` e `N8` entram como cobertura informativa (`R8`/`N8` na matriz de requisitos do aceite).

## Fases e oráculos

| Fase | Requisitos | Checks | Oráculos |
|---|---|---|---|
| `followup` | R7 R3 R2 | 9 | followup/fu1 · followup/fu2 · followup/fu2 · followup/fu3 · followup/fu4 · followup/fu5 · followup/fu6 · followup/r2 · followup/tripwire |
| `keys` | R7 N6 R2 | 9 | keys/ky0 · keys/ky1 · keys/ky1b · keys/ky2 · keys/ky3 · keys/ky4 · keys/ky5 · keys/r2 · keys/tripwire |
| `insert` | R7 N6 R2 | 6 | insert/in1 · insert/in2 · insert/in3 · insert/in4 · insert/r2 · insert/tripwire |
| `narrow` | N6 R2 | 6 | narrow/na1 · narrow/na2 · narrow/na3 · narrow/na4 · narrow/r2 · narrow/tripwire |
| `esc-parent` | R1 N6 R2 | 9 | esc-parent/ep0 · esc-parent/ep1 · esc-parent/ep1b · esc-parent/ep2 · esc-parent/ep2b · esc-parent/ep3 · esc-parent/ep3b · esc-parent/r2 · esc-parent/tripwire |
| `busy` | R1 N8 R2 | 8 | busy/bu0 · busy/bu1 · busy/bu2 · busy/bu3 · busy/bu4 · busy/bu5 · busy/r2 · busy/tripwire |
| `promote` | R8 R4 R2 | 15 | promote/pr0 · promote/pr1 · promote/pr1b · promote/pr1c · promote/pr2 · promote/r2 · promote/pr3 · promote/pr3b · promote/pr4 · promote/pr4b · promote/pr5 · promote/pr6 · promote/pr6b · promote/pr7 · promote/tripwire |
| `retry-ux` | N8 R2 | 9 | retry-ux/ru0 · retry-ux/ru1 · retry-ux/ru1b · retry-ux/ru1c · retry-ux/ru2 · retry-ux/ru3 · retry-ux/ru3b · retry-ux/r2 · retry-ux/tripwire |
| `reload-reopen` | R6 R7 R2 | 7 | reload-reopen/rr1 · reload-reopen/rr2 · reload-reopen/rr3 · reload-reopen/rr4 · reload-reopen/rr5 · reload-reopen/r2 · reload-reopen/tripwire |
| `restart-a` | R6 R2 | 6 | restart-a/ra1 · restart-a/ra2 · restart-a/ra3 · restart-a/ra4 · restart-a/r2 · restart-a/tripwire |
| `restart-b` | R6 R2 | 6 | restart-b/rb1 · restart-b/rb2 · restart-b/rb3 · restart-b/rb4 · restart-b/r2 · restart-b/tripwire |
| `xss-corpus` | N5 R2 | 9 | xss-corpus/px0 · xss-corpus/dom · xss-corpus/controles · xss-corpus/dialogs · xss-corpus/requests · xss-corpus/global · xss-corpus/cobertura · xss-corpus/r2 · xss-corpus/tripwire |

## Decisões e achados registrados pelas fases

| Grupo | Chave | Valor observado |
|---|---|---|
| g3 | openSubagent | ausente (openSession indisponível no perfil) |
| g3 | promoteDelta | subagent/catalog,agent/inbox/spliced,turn/start,step/start,user/message,assistant/message,step/end,turn/end |
| g3 | retrySubstates | retrying |
| g4 | reloadReopenState | idle |
| g5 | sessionPanelSelector | [data-row-key="session:session-ef21fc1f-2315-4da5-a2da-c709b8b70772"] (role treeitem; expande [data-row-key^="workspace:"][aria-expanded="false"] antes) — via=sidebar-direto |
| g5 | q14Resume | done (resposta="BTW-ANSWER-1") |

## Artefatos e higiene

- Raiz: `<runs-root>` (relatórios e capturas ficam fora do repositório).
- Relatórios por fase: `<run>/<grupo>/out/<fase>.report.json` e `crash.json` em caso de falha.
- Screenshots (PNG > 1 KiB): **42**.
- Gate de segredos: `token_leaks=0` (nenhum arquivo de `out/` com `token`).
- `pageerrors=0` e `warnings=0` (tripwire do DSH).

## Lane A (opcional, fora do aceite)

Não executada nesta rodada: a lane A exige um worktree descartável do DSH com `apps/web/dist`
e um fixture de *listener* `llm/stream`; o aceite da F5-02 é a lane B (12 fases acima).

## Como reproduzir

```bash
bash scripts/e2e/run-suite.sh --runs 3 --write-doc
```

O runner cria `$RUNS_ROOT` em `/Volumes/Ext2TB/State/dsh-plugin-btw/runs/<carimbo>-suite`
(fora do repositório), roda os grupos de `scripts/e2e/suite/groups.txt` e remove `home/`, `ws/` e
`server.log` de cada grupo ao final (sem `--keep`).
