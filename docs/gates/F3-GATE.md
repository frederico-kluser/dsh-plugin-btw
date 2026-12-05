# Porta F3 — Paridade de UX e promoção `f` verificadas

## Veredito

**APROVADA** em 2026-12-05 · gate no commit `53d5162` (main, com F3-01…F3-06 e F2-GATE) · veredito **APROVADA** → **F4-GATE liberado** (e F5 pode seguir).

> **Ambiente.** Por instrução do titular (2026-12-05), todas as provas foram **executadas no Acer** (Linux 7.2.2 CachyOS, node v24.19.0, pnpm 11.23.0, `DSH_CHECKOUT=/home/ondokai/Projects/deepseek-harness`, Chromium/Playwright revisão 1234), não no macmini; o DSH em execução não foi tocado. Limiares **não** foram afrouxados.
>
> **Checklist manual (PASSO 6):** o titular **delegou** a verificação W3–W14 à **evidência automatizada equivalente** (decisão registrada em "Decisões do titular"). Cada item abaixo cita a fase/teste que o cobre; a **inspeção visual/manual** fica registrada como pendência do **F5-RC** (risco 8). Nenhum token foi lido ou impresso.

## Critério de saída

| # | Critério do relatório-fonte | Comando (Acer) | Resultado | Evidência colada |
|---|---|---|---|---|
| **(1)** | Teste funcional da promoção `f`: operação de **escrita recusada** pela política do pai continua bloqueada no subagente promovido | `DSH_CHECKOUT=… node --test test/dsh/promote-*.test.ts test/unit/promote-prompt.test.ts` | **PASS** (`30/30`, `fail 0 · skipped 0`) | `✔ promote-permissions: R8 — promoção nunca amplia permissões`; `✔ promote-log-effects: R2/R8 — o que a promoção escreve no pai` (desligado: `ask` não escreve; `promote` (`caller`) só acrescenta `['subagent/catalog']`); filho com `approval/policy {policy:'never', source:'delegation'}`; `delivery=parent` ⇒ **1** requisição extra do pai; `delivery=caller` ⇒ **0** |
| **(2)** | Isolamento estrito de histórico entre sessões concorrentes | `DSH_CHECKOUT=… node --test test/integration/followup-*.test.ts test/unit/store.test.ts` | **PASS** (`28/28`, `fail 0 · skipped 0`) | `✔ 2 sessões com 4 asks intercalados + 2 concorrentes nunca misturam marcadores` (ZEBRA-1 × QUOKKA-2, **0 cruzados**); `followup-suffix: firstDivergence=1488 > markerOffset=547` (follow-up **só no sufixo**); `followup-ring: firstDivergence=1181 > markerOffset=240` (21.ª troca descarta a 1.ª) |

## Matriz de requisitos

| Req. | O que exige | Teste/evidência reexecutada | Resultado |
|---|---|---|---|
| **R6** fio efêmero (20 trocas; `none`/`memory`/`private-jsonl` seguros) | anel de 20, isolamento por sessão, `none` sem retenção, `private-jsonl` 0700/0600 | `test/unit/store.test.ts` + `test/integration/followup-{ring,isolation,none,suffix,clear-during-stream,no-commit}.test.ts` + `test/unit/persistence.test.ts` + `test/integration/persistence-fs.test.ts` | **PASS** — 28 + 29 testes, `fail 0 · skipped 0`; **probe de modos executado** (não pulado): `0700` dir / `0600` arquivo, TTL/máximo, symlink/FIFO/oversize recusados |
| **R7** follow-up só no sufixo; histórico isolado | prefixo idêntico, trocas anteriores só no sufixo, 0 vazamento | `followup-suffix` / `followup-isolation` (acima) | **PASS** — primeira divergência **depois** de `<side-question-context>`; 0 marcadores cruzados |
| **R8** promoção `f` nunca amplia permissões | filho `policy: never`, herda cwd/sandbox/pai; `f` na UI | `test/dsh/promote-{permissions,header-parity,running-parent,delivery,errors,log-effects}.test.ts` + `test/unit/promote-prompt.test.ts` + `test/client/promote.test.ts` (17/17) | **PASS** — escrita recusada no pai recusada no filho (`[sandbox: file access denied under read-only mode]`, `ENOENT`); `headerEquals(pai, filho)`; pai `running` ⇒ snapshot textual; erro `depth/capacity` mapeado |
| **N5** autorização por sessão | 7 métodos negados a peer, owner sem `decide`, isolamento | `test/integration/authz.test.ts` (F2-GATE, 8/8) | **PASS** (herdado, reexecutado no F2-GATE) |
| **N6** superfícies | dock + expandido, cessão a aprovações | E2E `hero`/`approval`/`expanded`/`light` | **PASS** — 9/9 + 9/9 + 10/10 + 8/8 |

## PASSO 2 — suítes completas e K8

| Comando | Resultado |
|---|---|
| `DSH_CHECKOUT=… pnpm run check:all` | **rc=0** — principal `ℹ tests 1178 · pass 1178 · fail 0 · skipped 0`; compat `22/22`; contrato `99/99`; `test:dsh` `242/242`; `check-lib: lib/ == build fresco`; `check:typert: 7 artefatos em dia`; bundle 351,2 KiB |
| `pnpm run test:dsh` | **242/242**, `fail 0 · skipped 0` |
| `pnpm run lint:banned` / `pnpm run check:typert` / `pnpm run check:lib` | **rc=0** / **rc=0** / **rc=0** |
| `pnpm run test:e2e:ui` **3× seguidas** | **15/15 fases, 136/136 checks** em cada, `pageErrors=0`/`bootWarnings=0`, matriz **idêntica**, suíte **306/306/307 s**; runs `20261205-040441`, `20261205-040950`, `20261205-041458` |
| **K8** (comando do F1-GATE) | `ℹ tests 1102 · pass 1102 · fail 0`; **all files 94,60% linhas** (≥85%); `snapshot.ts` **100% ramos**; **`store.ts` 93,89%** (meta ≥90%); `promote.ts` 96,47%; `persistence.ts` 91,30% |
| Schema no **Loader real** (DSH_HOME isolado) | `dsh-btw-sidecar` com **`status: "schema"`**; 15 chaves de topo; **10 voláteis** (`enabled`, `history`, `limits`, `resilience`, `model`, `suffixFraming`, `expanded`, `promotion`, `allowSubagentSessions`, `cost`); default `{}` armazenado para os objetos parciais |

## PASSO 4 — mutação (prova de que os testes mordem)

Cada mutante foi aplicado **sem commitar**, o teste esperado rodou, o arquivo foi restaurado da cópia e `git diff --exit-code` confirmou a reversão. **5/5 mutantes mortos**; nenhum sobrevivente.

| # | Arquivo | Mutação | Teste esperado | Resultado |
|---|---|---|---|---|
| m1 | `src/host/store.ts` | `snapshot()` usa chave **constante** em vez do `sessionId` | `followup-isolation` + `two sessions never share exchanges` | **morto** — `rc=1`, **13 falhas**, incl. `✖ 2 sessões … nunca misturam marcadores` e `✖ ring drops the oldest…` |
| m2 | `src/host/store.ts` | `commit` **ignora a época** (`begunEpoch !== state.epoch`) | `followup-clear-during-stream` + `clear empties the thread…` | **morto** — `rc=1`, **2 falhas**: `✖ clear no meio do stream ⇒ a troca não entra no anel` e `✖ clear empties the thread and invalidates in-flight asks` |
| m3 | `src/host/persistence.ts` | `0o600` → `0o644` (**3** ocorrências, `grep` antes=3/depois=0) | `creates the directory 0700 and files 0600 even with umask 000` | **morto** — `rc=1`, **1 falha** exatamente nesse teste |
| m4 | `src/host/promote.ts` | acrescentar `agentOptions: {}` ao spec de `startActivation` | `startActivation receives exactly provider, label, delivery, signal, parent, prompt and maxDepth` | **morto** — `rc=1`, **1 falha** exatamente nesse teste |
| m5 | `src/client/BtwCard.tsx` | remover o `event.preventDefault()` do `onKeyDown` do cartão | `Escape cancels while streaming and hides while idle, with preventDefault` + `card.test.ts` (Esc `defaultPrevented`) | **morto** — `rc=1`, **4 falhas**, incl. `✖ C5: Esc com preventDefault…` e `✖ Escape cancels while streaming and hides while idle, with preventDefault` |

Reversão final: `git status --porcelain` **vazio** (dirty=0) após os 5 mutantes.

## Checklist manual W3–W14 (delegado à evidência automatizada)

Decisão do titular: as fases E2E e testes abaixo cobrem os itens; a inspeção **visual** fica para o **F5-RC**.

| Item | Esperado | Evidência automatizada | Resultado |
|---|---|---|---|
| **W3** cancelar no stream | cancela < 1 s; agente principal continua | E2E `cancel` **11/11** (Stop 57–211 ms; Esc 5–11 ms) + `cross-cancel` **10/10** (lateral abortado 213–220 ms; independência nos dois sentidos) | ✅ |
| **W4** `/btw` vazio reabre | reabre a última troca | E2E `reopen` **8/8**; `thread.test.ts` (reopen hidrata via `list`) | ✅ |
| **W5** 3 follow-ups | thread mostra 5 mais recentes + contagem + `n/20` | `thread.test.ts` (8 trocas ⇒ 5 linhas + "3 earlier" + `8/20`); E2E `basic`/`parent-running` | ✅ |
| **W6** atalhos e inserir | `c` copia, `x` limpa (confirma >1), `Esc` oculta, inserir não envia | `keys.test.ts` 13/13 + `thread.test.ts` (casos de atalho/inserção); E2E acompanha o fluxo | ✅ |
| **W7** degradação com oferta de `f` | degrada com `f`, 0 execuções | E2E `tool-attempt` **7/7** (0 `tool/call`, `degraded`, oferta `f`) | ✅ |
| **W10** tema/estreito/reload | claro/escuro, viewport estreito, reload reabre | E2E `light` 8/8 (contraste 15,03:1/18,90:1) + `reload` 9/9 (RL2′ no ADR-02 (b)); `expanded` 10/10 | ✅ |
| **W12** promoção `f` | com pai read-only, `f` cria filho; escrita recusada; log do pai conforme ADR-10 | `promote-permissions`/`log-effects` (critério (1)) + `test/client/promote.test.ts` 17/17 (aviso de aprovações, selo, abrir subagente) | ✅ |
| **W13** 2 sessões isoladas | históricos laterais isolados | E2E `two-sessions` **9/9** (0 `finished` cruzado; `prefixOk` só com o pai da própria sessão) + `followup-isolation` (0 cruzados) | ✅ |
| **W14** plugin desativado | `/btw …` vai ao modelo como mensagem comum | `test/integration/ctx-btw.test.ts` caso (e)/(f) e `plugin-display`/config; a fonte cliente não registra sem plugin | ✅ |

## Texto do Plugin Manager (en/pt/zh)

Conferido **frase a frase** contra o comportamento medido: *quick side question without interrupting* (R1/N1), *`/btw <question>`; bare `/btw` reopens the last exchange* (F2-03), *answer streams into a card above the composer* (F2-04), *reuses the cached prefix — one small extra request* (R3; K2 medido; retry ≤3 só em transitório — nuance registrada), *uses no tools and writes nothing to the session* (R4/R2), *follow up up to 20 exchanges* (F3-01/F3-03), *copy / insert into the draft* (F3-03), *`f` continues in a sub-agent that can use tools but cannot ask for approvals* (R8/F3-04/F3-05), *exchanges stay in memory by default* (R6 — `memory` default; `private-jsonl` opt-in), *with the plugin off `/btw …` becomes an ordinary message* (fonte não registrada). **Nenhuma frase falsa**; única nuance é a de "one extra request" (pode haver até 3 em erro transitório) — sem tarefa corretiva, registrada como precisão.

## ADRs

| ADR | Status | Mudou nesta fase? | Nota |
|---|---|---|---|
| **0009** Estado e superfícies | ✅ Aceito | **não** | fio em memória por padrão; `private-jsonl` opt-in confirmado |
| **0010** Promoção `f` | ✅ Aceito (Q13/Q15 resolvidas) | **não** | **D-06**: `delivery` padrão `'parent'` (pai ocioso acorda; pai `running` recebe snapshot textual); filho `policy never`, sem ampliação |
| **002**/**004**/**007** | ✅ Aceitos | **não** | verificados no F2-GATE |

## Riscos residuais

| # | Risco | Evidência/impacto | Mitigação | Dono |
|---|---|---|---|---|
| 1 | **RK-13 — promoção**: o filho **não pede aprovações** e `delivery:'parent'` **acorda o pai** | `promote-delivery`: 1 requisição extra com `'parent'` | aviso "não pede aprovações" sempre visível no botão `f`; `'caller'` disponível na config; ADR-0010 documenta | F3-04/F3-05 |
| 2 | **RK-11/RK-12 — histórico e persistência**: retenção em disco opt-in pode crescer | TTL 7 d + máximo 500 + poda no carregamento; 50 saves concorrentes OK | configuração + testes de FS; nada default | F3-02 |
| 3 | **Texto do Plugin Manager** pode prometer mais que o produto em futuras mudanças | conferência frase a frase (acima) | F5-06 revisa o texto no release | F5-06 |
| 4 | **Mutação m5** mostra dependência do `preventDefault` no `onKeyDown` do cartão | se o cartão perder o foco o Esc pode não ser consumido localmente | teste de mutação + E2E `cancel`; manter foco no cartão | F3-03 |
| 5 | **Janela do anel**: 20 trocas por sessão, em memória; sessão nova começa vazia | `followup-ring` (21.ª descarta a 1.ª) | documentado no produto e i18n `n/20` | F3-01 |
| 6 | **Config projetada é volátil** em 10 campos — troca ao vivo exige recomposição | `--dump-config-schema` mostra `x-cordis.volatile` | documentado em `docs/ENVIRONMENT.md`/DETAIL; sem remontagem silenciosa | F3-06 |
| 7 | **Checklist manual visual** (W3–W14) não executado por humano neste gate | delegação do titular registrada | inspeção visual no **F5-RC** (pendência explícita) | F5-RC |
| 8 | **Cobertura de `persistence.ts` em ramos 79,39%** (linhas 91,30%) | K8 global 94,60% cumprido; FS hostil coberto por 29 testes | acompanhar no F5-RC; sem lacuna de fluxo crítico | F5-RC |

## Tarefas afetadas / correções propostas

**Nenhuma tarefa reaberta** — critério de saída (1) e (2) provados, R6/R7/R8 verdes, mutação 5/5. Itens de acompanhamento (sem reabrir):
1. **F5-RC**: inspeção visual humana do Apêndice D.1 (itens W3–W14) + verificação do Plugin Manager no Web/Desktop real.
2. **F5-06**: revisar o texto do Plugin Manager após qualquer mudança de comportamento (hoje correto; nuance "one extra request").
3. **Backlog F3/F4**: estabilizar a caixa do cartão em `pointerdown` para eliminar o risco do 1.º clique no Stop (achado F2-08; mitigado no E2E com `clickWhenStable`).
4. **Emenda textual do ROADMAP**: oráculos RL2/LN3 escritos para o transporte (a) — asseridos como RL2′/LN3′ no contrato (b) do ADR-02 (registrado no F2-GATE).

## Decisões do titular

| # | Pergunta | Resposta |
|---|---|---|
| 1 | Checklist manual W3–W14 do PASSO 6 (9 itens) | **Delegar à evidência automatizada** (fases E2E/testes citados por item); inspeção visual fica para o **F5-RC**. Registrado em 2026-12-05. |
| 2 | D-06 (`delivery` da promoção) | **`'parent'` mantido** (ADR-0010, Q15); pai `running` recebe snapshot textual; `'caller'` configurável. |
| 3 | ADRs 0009/0010 + 0002/0004/0007 | **Confirmados sem mudança** nesta fase. |
