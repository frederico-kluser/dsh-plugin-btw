# Porta F4 — multi-superfície e resiliência

**Data:** 2026-12-05 · **Commit do main:** `9b67a93` · **Node:** v24.19.0 (suíte do plugin) / v24.23.0 (build da tag alpha.2) · **pnpm:** 11.23.0 (projeto) / 11.28.5 (checkout do DSH) · **DSH principal (Acer):** `dsh-v0.2.3-alpha.3-1-gb6fb083065` @ `b6fb083065` (tag `dsh-v0.2.3-alpha.3` = `841f76d3c5`) · **decisão: PASS**

> **Ambiente (instrução do titular, 2026-12-05).** Todas as provas foram **reexecutadas no Acer** (Linux 7.2.2 CachyOS), não no macmini; o DSH em execução não foi tocado. Para o K7, o Acer recebeu um **espelho local de `/Volumes/Ext2TB`** (symlink com sudo) e o **alpha.2 foi buildado aqui** (`node scripts/compat/build.mjs --tag …`, `EXIT=0`, `MISSING_EXPORT=0`). O pré-voo do `test-compat` tem duas checagens exclusivas do macOS (`df -g` e "VM rodando"); para reexecutar a matriz foi aplicado um **shim local NÃO commitado** (df -k + checagem de VM ignorada — o qemu detectado é o emulador Android pré-existente do operador) e **revertido** ao fim (`git status` limpo). O `docs/COMPATIBILITY.md` que o runner reescreve foi **restaurado** (o gate só toca `docs/gates/F4-GATE.md`); a linha do `rc.5` no doc continua a medição da F4-04.

## 1. Pré-voo e entrada

| Item | Evidência |
|---|---|
| F4-01…F4-05 no `main` | PRs mesclados: **#33** (ctx.btw/fallback), **#37** (provider policy), **#44** (resiliência UX), **#29** (matriz compat), **#36** (harness headless) |
| F3-GATE | `docs/gates/F3-GATE.md` = **APROVADA** (commit `53d5162`, todas as provas do F2-GATE/F3 reexecutadas) |
| Artefatos presentes | `src/host/{provider-policy,errors,fallback-command}.ts`, `src/client/error-ui.ts`, `types/consumer-fixture.ts`, `examples/headless/`, `docs/{INTEGRATION,COMPATIBILITY,PERFORMANCE}.md`, `scripts/compat/matrix.json`, `test/compat/*` — **18** itens conferidos |
| Ambiente | node v24.19.0 / pnpm 11.23.0; `DSH_CHECKOUT=/home/ondokai/Projects/deepseek-harness` (buildado); Chromium 1234 local |
| Principal do DSH intacto | `git -C <principal> status --porcelain \| wc -l` = **0**; HEAD `b6fb083065` e `bin.js` 1182 B idênticos antes×depois da matriz |

## 2. Suíte offline e K8

| Comando | Resultado |
|---|---|
| `DSH_CHECKOUT=… pnpm run check:all` | **rc=0** — principal `1178/1178`, compat `22/22`, contrato `99/99`, `test:dsh` `242/242`, fail 0, skipped 0; `check-lib: lib/ == build fresco`; `check:typert: 7 artefatos em dia`; `lint:banned` verde; bundle 351,2 KiB |
| **K8** (mesmo comando das portas anteriores) | `ℹ tests 1102 · pass 1102 · fail 0`; **all files 94,60% de linhas** (≥85%); **`snapshot.ts` 100% de ramos** |
| Testes pulados | **nenhum** (`skipped 0` em todas as suítes; os `skip` internos das tags S2/S3 estão explicados na seção 3 — são de tags antigas, não do baseline) |

## 3. N3 / K7 — matriz de compatibilidade (reexecutada)

Comando: `pnpm run test:compat --no-build --tags dsh-v0.2.3-alpha.2,dsh-v0.2.3-alpha.3` → **exit 0**; `node scripts/compat/k7.mjs` → **K7: PASS**, `K7_RC=0`.

| Tag | S1 range | S2 contrato | S3 runtime | S4 boot | S5 cliente | Veredito | Ressalvas |
|---|---|---|---|---|---|---|---|
| `dsh-v0.2.3-alpha.2` | ✅ 14/14 | ✅ 96/99 (3 skip de seam da tag) | ✅ 60/87 (27 skip de kit da tag) | ✅ 7/7 | ✅ 1/1 | 🟡 **Host-only** (`clientSupported=false`) | React `^18.2.0 (<19)` em `packages/client/web` ⇒ sem UI Web |
| `dsh-v0.2.3-alpha.3` | ✅ 14/14 | ✅ 98/99 (1 skip de seam da tag) | ✅ **242/242** | ✅ 7/7 | ✅ 1/1 | ✅ **suportada** | baseline (principal) |

- **K7 (Host)**: `PASS — dsh-v0.2.3-alpha.2 ✔ + dsh-v0.2.3-alpha.3 ✔ (consecutivas; Host S1–S4)`; **K7-client**: `alpha.3 ✔ (baseline); alpha.2: Host-only` com a causa (React 18).
- `engines.dsh` no `package.json` = **`>=0.2.3-alpha.2 <0.3.0-0`**, coerente com `docs/COMPATIBILITY.md`; o cruzamento real com `evaluatePluginCompatibility` **executou** (não pulou) em `test:compat:range` (22/22 no `check:all`).
- **`dsh-v0.2.2-rc.5` não foi reexecutado neste gate** (exigiria segundo build completo; a linha do doc mantém a medição da F4-04: Host S1–S4 ✔, cliente React 18 ✗, veredito "não suportada"). Pendência para o **F5-RC**.
- O `rc.5` e o `alpha.2` têm S2/S3 com skips **motivados por seam ausente na tag** (o teste registra o motivo); o baseline alpha.3 não tem skip em S3.

## 4. N1 — `ctx.btw`, superfícies e fallback

| Verificação | Comando (Acer) | Resultado |
|---|---|---|
| API pública tipada | `pnpm run typecheck` (inclui `types/consumer-fixture.ts`) | **rc=0** |
| `ctx.btw` público + fallback | `node --test test/integration/ctx-btw.test.ts` | **27/27**, `fail 0 · skipped 0` — (e) desligado por padrão (`commands.list` sem `btw`); (f) ligado **sem** superfície web grava **exatamente** `command/run` + `command/done`; (g) ligado com `webApp`/`clientModules` **não** registra |
| Headless/TUI (SDK não alcança `ctx.btw`) | `pnpm run test:e2e --dsh-root $DSH_CHECKOUT` **3×** | **13/13** em cada (`E1–E7`), `rc=0`, 13,4–14,1 s |
| Fallback ao vivo em perfil web real | — | **não verificado ao vivo** (exigiria pacote empacotado + boot com overlay; a spec permite): coberto pelo caso (g) de `ctx-btw.test.ts` — **limitação registrada** |

## 5. N7 — política por provedor

`node --test test/unit/provider-policy.test.ts test/dsh/provider-wire.test.ts test/dsh/provider-pi-ai.test.ts` → **43/43**, `fail 0 · skipped 0`.

- **W1** (padrão): corpo lateral espelha o pai — **sem `cache_control`**, **sem `tool_choice`**, mesmo conjunto de chaves; sem header de sessão em D1.
- **W3**: `tool_choice` **só** com opt-in e **só** com `purpose:'btw'` (`{type:'none'}`); nunca por padrão.
- ADR-0005: **✅ Aceito (Q4 respondida)** — `none` segue **experimental/opt-in** (medição F0-09: hit 50,0% × 99,63%).
- **Não exercitado**: fio real Anthropic/OpenAI (pi-ai) — coberto por contratos de fonte P1; validação real fica no F5-RC/F5-03.

## 6. N8 — resiliência, fila e inferência local

`node --test test/integration/resilience-ux.test.ts test/client/error-ui.test.ts` → **44/44**, `fail 0 · skipped 0`.

| Cenário | Comportamento provado |
|---|---|
| 400/401/402/422/`quota_exceeded`/`context_overflow`/AUTH | **1 pedido** HTTP, sem `status` de retry, terminal com `reason/httpStatus/retryable` |
| 429/500/503/504 | repetem **só antes do 1.º chunk**, cada retry precedido de `status{retrying, attempt, maxAttempts, retryAfterMs}` |
| falha após conteúdo | 1 pedido, texto parcial preservado, `error{network}` |
| `stall` | `status{waiting}` em `stalledNoticeMs`, depois `first-chunk-timeout` (relógio próprio; keep-alive do SSE não engana) |
| **R11 — inferência local serializada** | backend serial coberto **pelo adaptador-dublê que serializa** (`maxActive=1`; 3/3 serializadas); **`llama-server --parallel 1` NÃO foi testado ao vivo** (não provisionado neste projeto) |
| fila | `status.queued` não é fabricado: `btw/busy` imediato (RC-06); tipo/banner/i18n prontos |

## 7. Regressão de UI (F4-03 alterou o cartão)

`pnpm run test:e2e:ui` **1×** → **15/15 fases, 136/136 checks**, `pageErrors=0`, `bootWarnings=0`, **311 s**; run `dsh-plugin-btw.e2e/state/f4-gate/runs/20261205-091630-ui`.

## 8. ADRs, riscos residuais, tarefas a reabrir, pendências

**ADRs (status confirmado):** **0005** ✅ Aceito (opt-in `tool_choice` experimental), **0009** ✅ Aceito (fallback opt-in documentado; R2 violado **só** nele), **0011** ✅ Aceito (`engines.dsh = >=0.2.3-alpha.2 <0.3.0-0`; alpha.2 Host-only; cliente só em `clientSupported:true`). Nenhuma nota de atualização foi necessária.

**Riscos residuais:**

| # | Risco | Mitigação | Dono |
|---|---|---|---|
| 1 | `rc.5` não reexecutado neste gate (linha do doc vem da F4-04) | reexecutar a matriz completa (3 tags) no F5-RC | F5-RC |
| 2 | Serviços de cliente fora do catálogo (`inputTriggers`, `sidebarRight`, `uiSession`) — alpha.2 é Host-only | `compat` degrada com 1 aviso; detectar via `probeClient`; revalidar por tag | F4-04/F5-RC |
| 3 | Inferência **local** real (`llama-server --parallel 1`) não testada | texto declara a limitação; coberta só pelo dublê serial | F5-RC |
| 4 | Fio real pi-ai (Anthropic/OpenAI) não exercitado | contratos de fonte P1; validação no F5-03/F5-RC | F5-03 |
| 5 | Fallback ao vivo em perfil web não verificado | caso (g) de `ctx-btw.test.ts`; F5-RC pode validar com pacote empacotado | F5-RC |
| 6 | Desktop (superfície nativa) não exercitado | Declarado como não testado; fica no F5-RC/D.1 | F5-RC |
| 7 | Preflight do `test:compat` tem checagens exclusivas do macOS (df -g/VM) — rodar em Linux exige shim | shim não commitado documentado acima; script pode ganhar detecção de plataforma numa tarefa futura | F5-RC (backlog) |

**Tarefas a reabrir:** **nenhuma** — N1, N3/K7 (duas versões adjacentes), N7 e N8 estão provados; o K7-client está no eixo correto (baseline alpha.3; alpha.2 Host-only com causa).

**Pendências para a F5:** reexecutar `test:compat` completo (incluindo rc.5) depois do F5-01 para incluir o replay T5 em duas versões adjacentes; validar fallback ao vivo e fio pi-ai real no F5-RC; suíte de UI já verde nesta porta.
