# ADR-0007 — Superfícies de UI

- **Status:** ✅ **Aceito** — **sidebar float** como modo expandido; cartão no
  `conversation.input.dock` como superfície primária (decidido na F0-10 com
  medições P1–P6; ver "Evidência (F0-10)")
- **Fonte:** ROADMAP.md §5.1 (`ADR-07`)
- **Status no ROADMAP:** 🟡 → ✅ (decidido em F0-10)
- **Tarefas afetadas:** F0-10 (decidiu); F2-04, F2-05, F2-08 (consomem)

## Contexto

RC-29. O `/btw` precisa de uma **superfície primária** (§5.1: o cartão no
`conversation.input.dock`, porque o *fallback* do compositor — dock incluído —
fica `display:none` **montado** sob takeover de aprovação/pergunta e volta
sozinho) e de um **modo expandido** para leitura longa. Duas candidatas do
estudo do cliente:

- `sidebarRight.openContent(kind, content, { key, destination: 'float' })` —
  aba efêmera (reload fecha), layout **por sessão**, `openContent` lança
  `sidebarRight: no session surface is mounted` sem sessão em tela e usa
  `randomUUID` quando falta `key`; o corpo é um tipo de aba registrado
  (`sidebarRightTabs.register` + `sidebar.right.pane.tab` com `useTabInfo()`).
- `shell.overlay` — slot de escopo `root` **sem `sessionId`**: teria de resolver a
  sessão por `ctx.sidebarRight.mounted` e **ceder** lendo
  `ctx.uiSession.pendingInteractions`; a camada é `pointer-events:none` com
  filhos `auto`, então o corpo precisa ser um cartão flutuante, nunca uma tela
  cheia.

Proibidos por decisão (§5.1): ocupar `conversation.composer` e usar
`role="dialog"` (bloqueia comandos de aplicação, inclusive a parada do turno).

## Decisão

**Superfícies de UI.**

1. **Cartão no `conversation.input.dock`** (primário) — confirmado no E5: ele
   **cede sozinho** a aprovações/perguntas, fica montado e oculto sob
   `[data-chain-overlay-fallback]` (`display:none`) e volta com o **mesmo**
   `data-btw-state`.
2. **Modo expandido = `sidebarRight.openContent(kind, { sessionId }, { key:
   sessionId, destination: 'float' })`**, com tipo de aba próprio
   (`sidebarRightTabs.register({ id, kind, title })`), corpo em
   `sidebar.right.pane.tab` (key = id, `useTabInfo()` para
   `navigation.params`) e título em `sidebar.right.pane.tab.title`. O painel
   **sempre** abre com `key` explícita (`= sessionId`) e com a sessão em tela.
3. **`shell.overlay` fica como alternativa documentada** (não é a escolha):
   passou P1/P4(c)/P5 e cede por `pendingInteractions`, mas é escopo `root`
   (sem `sessionId`), exige carregar dois serviços não catalogados
   (`uiSession` + `sidebarRight`) e um cartão flutuante à prova de
   `pointer-events`; a regra de troca abaixo o reabilita se o sidebar float
   falhar numa alpha futura.
4. **Nunca** `conversation.composer`; **nunca** `role="dialog"`.
5. Indicador opcional "BTW em andamento…" em `conversation.composer.dock`
   (E13, opcional): só em `accepting|streaming`, some sob takeover; só renderiza
   em `variant === 'composer'` (não no hero).

## Alternativas

- **A — `sidebarRight` float** (**escolhida**): P1 14–37 ms; P2 com
  `key = sessionId` sem vazamento; P3 fecha no reload (efêmero); P4 sem
  `role=dialog`, não rouba Enter/Esc e não impede o Stop; P5 380×262 em
  390×844.
- **B — `shell.overlay`**: P1 3–6 ms; P4 cede por `pendingInteractions`
  (some com pendência) e volta; P5 359×591 em 390×844; porém escopo `root` e
  camada de overlay exigem cuidados extras (sessão por `mounted`,
  `pointer-events`, cartão flutuante) — fica como alternativa.
- **C — só o dock, sem modo expandido**: descartada — o modo expandido é
  requisito de leitura longa e ambas as candidatas passaram nos critérios
  mínimos.
- Descartados por decisão: ocupar `conversation.composer`; `role="dialog"`.

## Consequências

- **F2-04** implementa o cartão no dock com os seletores/`data-*` acordados
  (`[data-btw-card]`, `data-btw-state` nos 6 valores, filhos `data-testid`) e o
  Markdown pré-sanitizado; o `Esc` local **sempre** chama `preventDefault()`.
- **F2-05** implementa o expandido com o sidebar float:
  `sidebarRightTabs.register({ id: 'dsh-btw/expanded', kind: 'dsh-btw', title })`,
  corpo/título em `sidebar.right.pane.tab`/`.title` (key = id),
  `openContent('dsh-btw', { sessionId }, { key: sessionId, destination:
  'float' })`; fechar via `tab.actions.close()`; **nunca** `role="dialog"`.
- **F2-08** reusa os seletores verificados na F0-10
  (`docs/spikes/client-seams.md` §Seletores estáveis) e as barreiras
  `data-btw-state`/`[data-question-key]`/`[role="alert"]`.
- O `shell.overlay` não é usado no produto; se vier a ser, o requisito é ler
  `ctx.uiSession.pendingInteractions` e renderizar `null` durante pendência.
- Fonte, slot id e namespace de locale continuam `dsh-btw` (ADR-01).

## Regra de troca

A decisão foi tomada pela **regra do PASSO 5 da F0-10** (ROADMAP linhas
3321–3322): *modo expandido = sidebar float **sse** A passar P1, P2, P4 e P5;
senão overlay **sse** B passar P1, P2, P4 e P5 (lendo `pendingInteractions`);
senão só o dock, sem modo expandido*. A passou os quatro critérios medidos no
DSH `0.2.3-alpha.3` (Mac mini, 2026-12-04). Reabrir este ADR e reexecutar
`spikes/client/drive.mjs` (E6) **se**: (a) o DSH mudar os slots
`sidebar.right.*`/`shell.overlay` ou `sidebarRight.openContent`; (b) o
`openContent` float regredir P1/P2/P4/P5; (c) o produto precisar do expandido em
telas sem sessão em tela (aí o overlay B, que resolve por `mounted`, entra na
conta). Qualquer troca exige novo `docs/adr/` e reabertura das tarefas F2-04/
F2-05/F2-08 no ROADMAP.

## Tarefas

**F0-10** (decidiu) · **F2-04** (cartão) · **F2-05** (expandido) · **F2-08**
(E2E)

## Evidência (F0-10)

- Spike descartável: `spikes/client/` (pacote `dsh-btw-spike-client`), home
  isolado `E2E_ROOT=/Volumes/Ext2TB/State/dsh-plugin-btw/spikes/client` na
  instância de dev da F0-06 (DSH `0.2.3-alpha.3`, checkout `841f76d3c5`).
- Execução padrão no Mac mini: `SUMMARY pass=58/58 failed=[]`,
  `pageErrors=0 bootWarnings=0` (exit 0); disruptivos E3/E8/E12 verdes;
  `pnpm run check` verde; relatórios/screenshots em
  `/Volumes/Ext2TB/State/dsh-plugin-btw/spikes/client/run/`.
- Tabela E6 (A × B, P1–P6) e todos os seletores:
  `docs/spikes/client-seams.md` §§E6/Seletores estáveis.
- Destaques: P1 A = 38 ms / B = 2–6 ms; P2 com `key = sessionId` sem
  vazamento (painel visível é o da sessão em tela; corpo visitado retido); P3 float fecha no reload e overlay some; P4 sem `role="dialog"`,
  pergunta respondida e **Stop** funcionando com o float aberto; P5 A =
  380×262 e B = 359×591 em 390×844; o dock cede sozinho (E5(a)) e o `Esc` no
  cartão não para o turno (E7).
