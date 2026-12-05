# Costuras de UI do `/btw` — spike do cliente (F0-10)

> Resultado da **F0-10**. Spike **descartável** (`spikes/client/`, pacote
> `dsh-btw-spike-client`) carregado na instância de dev da F0-06
> (DSH **0.2.3-alpha.3**). O stream é **falso e vive no navegador** — nenhum
> modelo foi chamado, nenhuma chave de API foi usada. Decide o **ADR-07** e fixa
> os seletores/serviços que a F2-02…F2-08 herdam.

## Resultado

- **O cartão no `conversation.input.dock` é a superfície primária e cede
  sozinho**: sob pergunta pendente ele fica **montado e oculto**
  (ancestral `[data-chain-overlay-fallback]` com `display:none`), mantém o
  mesmo `data-btw-state` e volta visível ao resolver — E5(a).
- **`/btw` funciona pelos dois caminhos** (chip de comando com `/btw` + Espaço e
  linha inteira inserida de uma vez → `matchEnter`): rascunho limpo em **≤ 57 ms**
  pelos dois, **0 pedidos novos** ao LLM falso, pergunta só dentro do cartão
  (E1/E2). `/btw` vazio reabre a última troca; o menu `/` lista `btw`; os erros
  `E2-THROW`/`E2-FAIL` aparecem em `[role="alert"]` e **retêm o rascunho**
  (E2(iii)/(iv)).
- **Modo expandido = sidebar float** (`sidebarRight.openContent(kind, {sessionId},
  { key: sessionId, destination: 'float' })` + tipo de aba registrado): A passou
  **P1, P2, P4 e P5** (P1 = 14–37 ms; P5 = 380×262 em 390×844; troca de sessão
  sem vazar estado; não rouba Enter/Esc nem impede o Stop). O overlay
  (`shell.overlay`) também passou P1/P4(c)/P5 e **cede** por
  `pendingInteractions`, mas exige `key`/sessão próprios e um cartão flutuante
  (é uma camada `pointer-events:none` com filhos `auto`); fica como alternativa
  documentada. Ver a tabela E6 e o ADR-07.
- **`Esc` no cartão não para o turno**: `preventDefault()` no `onKeyDown` local
  mantém a sequência Esc-Esc do `stop-shortcut` inerte (Stop segue visível e o
  turno do pai chega a `PARENT-FINISHED`); o controle Esc×2 **no compositor**
  para o turno (E7).
- **Markdown pré-sanitizado é obrigatório**: com sanitizador, 0 acessos ao
  canário, 0 `img`/`script`/`javascript:` no cartão e `window.__xss` indefinido;
  sem o sanitizador o MESMO texto acessa o canário (2 hits) — o oráculo de rede
  não é vacuoso (E9).
- **Housekeeping/tripwire limpos**: 0 `pageerror`, 0 `web boot: warning`, 0
  segredos/tokens nos relatórios; boot sem `dsh-btw-sidecar` (home dedicado).
- Resultado final da execução padrão (Mac mini): `SUMMARY pass=58/58
  failed=[]` + `client-seams: 58/58 checks; pageErrors=0 bootWarnings=0` (exit 0).
  Disruptivos (execuções separadas): E3 `SUMMARY pass=19/19 failed=[]` (12 checks
  da matriz), E8 `pass=7/7 failed=[]` (HMR sem reload) e E12 `pass=5/5
  failed=[]`; `pnpm run check` verde no Mac (`CHECK_RC=0`).

| Exp. | O que mede | Resultado | Evidência |
|---|---|---|---|
| E1 | `/btw Q` + Enter: rascunho/trilha/0 pedidos/marcador | **PASS** | `clearMs=38`; trilha DOM `idle→accepting→streaming→done` (store `accepting→streaming→done`); `requests 0→0`; `userBubbles=false` |
| E2 | chip, linha inteira, `/btw` vazio, menu `/`, `__throw`, `__fail` | **PASS** (11 checks) | `clearMs=34/56`; chip=`btw`; `E2-THROW`/`E2-FAIL` em `[role=alert]` com rascunho retido |
| E3 | matriz `order × rival` (opcional) | **PASS** | 6 combinações, ver §Ordem de fontes |
| E4 | cartão no hero (sessão em branco) | **PASS** | `cardVisible=true`, `data-btw-session` = sessão em tela; sem workspace: `card=0`, `composer inert` |
| E5 | (a) cartão cede a pergunta; (b) aprovação; (c) overlay cede | **PASS (a)/(c)**; (b) opcional | (a) `[data-chain-overlay-fallback] display:none`, mesmo estado `done`; (b) **não provocável** com o mock da F0-06; (c) B some, A permanece |
| E6 | expandido A × B (P1–P6) | **PASS** (inclui P2 com painel visível de B + corpo de A retido, e P3 reload) | ver tabela E6 |
| E7 | Esc×2 no cartão × no compositor | **PASS** | Stop `1→1` após Esc no cartão; `PARENT-FINISHED`; controle para o turno |
| E8 | HMR do bundle (opcional) | **PASS** | `rev1 → rev2` **sem reload** em ~1 s de rebuild (stat-poll de 500 ms) |
| E9 | segurança do Markdown malicioso | **PASS** | canário 0 (sanitizado) × 2 (controle); DOM sem `img`/`script`/`javascript:` |
| E10 | catálogo/introspecção da instância | **PASS** | ver §Serviços não catalogados |
| E11 | tripwire de console | **PASS** | 0 `pageerror`, 0 `web boot: warning` em todos os experimentos |
| E12 | ablação de `dsh.client.inject` (opcional) | **PASS** | sem `ui-input-trigger` na lista (restam 9) o plugin **funciona**; a lista é só ordem de chegada de fábrica |
| E13 | indicador "BTW em andamento…" (opcional) | **PASS** | some sob takeover; não ocupa o compositor |

## Método

| Item | Valor medido (2026-12-04, Mac mini) |
|---|---|
| DSH | `0.2.3-alpha.3`, checkout `dsh-v0.2.3-alpha.3` (commit `841f76d3c5`), build fresco |
| Servidor | `node $DSH_CHECKOUT/apps/cli/lib/bin.js --profile web --no-open --port 0`, `DSH_HOME=$E2E_ROOT/home`, provider falso `e2e-mock`, cwd num repo git de brinquedo |
| Browser | `playwright-core` 1.62.1; o Chromium empacotado do Playwright não tinha o build esperado (`chromium_headless_shell-1234`) em `PLAYWRIGHT_BROWSERS_PATH` → fallback **`channel:'chrome'`** (Google Chrome do sistema, headless), viewport 1440×900, locale `en-US`, colorScheme `dark` |
| Build do spike | `tsdown` 0.22.14 → `spikes/client/pkg/lib/client.js` (36,5 kB, banner `window.__ModuleLoader__.load({ id: 'dsh-btw-spike-client', factory })`, `PLATFORM_MODULES` como externals, sem minificar) |
| Home/E2E | `E2E_ROOT=/Volumes/Ext2TB/State/dsh-plugin-btw/spikes/client` (home próprio, sem `dsh-btw-sidecar`), `scripts/e2e/setup-isolated-home.sh --no-plugin` + `spikes/client/prepare-home.sh` |
| Artefatos | `/Volumes/Ext2TB/State/dsh-plugin-btw/spikes/client/run*/` (`client-seams.report.json`, `spike-report.json`, PNGs) |

Reprodução (Mac; a Acer só orquestra por SSH — G1):

```bash
cd /Volumes/Ext2TB/Projects/dsh-plugin-btw.worktrees/feat__f0-10-spike-client
export DSH_CHECKOUT=/Volumes/Ext2TB/Projects/deepseek-harness
export E2E_ROOT=/Volumes/Ext2TB/State/dsh-plugin-btw/spikes/client
pnpm run setup:dev && pnpm exec tsdown --config spikes/client/tsdown.config.ts
spikes/client/prepare-home.sh
E2E_ROOT=$E2E_ROOT scripts/e2e/with-server.sh node spikes/client/drive.mjs --out "$E2E_ROOT/run"
# disruptivos, em execuções separadas:
E2E_ROOT=$E2E_ROOT scripts/e2e/with-server.sh node spikes/client/drive.mjs --only e3 --out "$E2E_ROOT/run-disrupt"
E2E_ROOT=$E2E_ROOT scripts/e2e/with-server.sh node spikes/client/drive.mjs --only e8 --out "$E2E_ROOT/run-disrupt"
```

### Preparo do home e a pegadinha do "manifest mais próximo"

`setup-isolated-home.sh --no-plugin` cria o home, o provider falso e os pinos do
seletor de diretório — mas o overlay do perfil aponta para
`scripts/e2e/mock-llm.mjs` **dentro do repo**. O `client-modules` do alpha.3
resolve uma linha do Loader que é **caminho** pelo `package.json` mais próximo
(`locatePkgJson`), então o repo inteiro viraria linha cliente (`dsh-btw-sidecar`
na tabela de módulos do shell!), colidindo com o spike. `prepare-home.sh` copia o
mock para `$E2E_ROOT/tools/mock-llm.mjs` (sem manifest ancestral) e reescreve o
caminho nos dois perfis; o driver confere no boot que
`__btwSpike.introspect().bootRows` **não** contém `dsh-btw-sidecar`
(88 linhas no boot). Sem esse passo, o smoke da F0-04 passa "por acidente".

## Experimentos

Os screenshots citados estão em `run/` (nome = `<fase>-<passo>.png`).

### E1 — gatilho, trilha e "não virou mensagem"

Oráculo: (a) o compositor volta a `[data-composer-input][contenteditable="true"]`
com rascunho vazio; (b) trilha de `data-btw-state` observada por `MutationObserver`
no DOM + a trilha do store; (c) `readMockLog()` sem novos `event:"request"`;
(d) o marcador aparece no cartão e **não** em bolha de mensagem do usuário
(`[data-message-bubble]`).

`/btw Q-E1-<rand>` inserido de uma vez (`keyboard.insertText`) + Enter:

- rascunho limpo/editável em **34 ms** (limite 500 ms);
- trilha DOM `idle → accepting → streaming → done` (store: `accepting→streaming→done`);
- **0** novos pedidos ao LLM falso (`requests 0→0`);
- marcador só no `[data-btw-card]` (`userBubbles=false`); estado final `done`.

Screenshot: `client-seams-e1-done.png`. **PASS**.

### E2 — os dois caminhos, reabertura, menu e erros

- (i) `/btw` + **Espaço** ⇒ poll de `matchSpace` por `order` ⇒ chip
  `[data-composer-command="btw"]`; digitar a pergunta e Enter ⇒ `submit` do
  claim: rascunho **32 ms**, pergunta no cartão.
- (ii) linha inteira inserida de uma vez `/btw Q-E2-line` + Enter ⇒
  `adjudicate` → `matchEnter` ⇒ rascunho **56 ms**, pergunta no cartão;
  `/btw` vazio reabre a última troca (`state=done`) **nos dois caminhos**;
  o menu `/` lista `btw` (`[data-trigger-menu] [role="option"]`, 9–78 opções
  conforme o catálogo da sessão — a fonte do spike é a primeira).
- (iii) `/btw __throw` (sem chip) ⇒ `matchEnter` lança `E2-THROW` ⇒ aviso em
  `[role="alert"]` (**seletor do aviso**) e rascunho **intacto**
  (`contenteditable=true`, texto `/btw __throw`) — `adjudication-failed`.
- (iv) `/btw __fail` (com chip) ⇒ `submit` devolve `{ kind:'error', text:'E2-FAIL' }`
  ⇒ aviso `E2-FAIL`, rascunho retido e **chip restaurado**
  (`[data-composer-command="btw"]`).

Screenshot: `client-seams-e2-errors.png`. **PASS**.

### E4 — cartão no hero e limite sem workspace

Com sessão em branco (hero) e workspace conectado: `[data-btw-card]` visível,
`data-btw-session` igual ao `[data-conversation-session]` em tela. Sem workspace
(antes de conectar/auto-selecionar): `card=0`, `composer=1`,
`[data-composer-input][contenteditable="true"]=0`, `data-content-phase="hero"` —
o dock não existe sem sessão; o spike documenta esse limite (F2-02 não digita
sem sessão).

Screenshot: `client-seams-e4-card.png`. **PASS**.

### E5 — foco/cedência a pergunta pendente (e tentativa de aprovação)

(a) Com o cartão em `done`, enviar `E2E_PARENT_ASK` ao pai ⇒
`[data-question-key]` visível; o cartão continua **no DOM**, com ancestral
`[data-chain-overlay-fallback]` computando `display:none`
(`isVisible() === false`) e o **mesmo** `data-btw-state` (`done`). Gesto de
resolução: `getByRole('radio', { name: 'Sim' })` + `getByRole('button', { name:
'Submit' })` do QuestionComposer (en) ⇒ pergunta some e o cartão volta visível
com o mesmo estado.

(b) Aprovação: `[aria-label^="Access mode"]` → `Read Only` + `E2E_PARENT_SLEEP`
**não** provocou `[data-approval-key]` (o preset workspace-write/read-only do
ambiente não levanta aprovação para o `bash sleep` do mock) ⇒ registrado como
**"aprovação não provocável com o mock da F0-06"**; o mecanismo é o mesmo
(`pendingInteraction`), coberto por (a).

(c) Overlay B (ver E6): com pergunta pendente ele **renderiza `null`** e volta
ao resolver; o float A **não cede**.

Screenshot: `client-seams-e5-question-pending.png`. **(a)/(c) PASS; (b) opcional
documentado.**

### E6 — expandido A (sidebar float) × B (overlay): tabela P1–P6

| Critério | A — `sidebarRight` float | B — `shell.overlay` | Evidência |
|---|---|---|---|
| **P1** abre ≤ 1 s | **38 ms** (14–46 ms entre execuções) | **2–6 ms** | `e6-sidebar-float.png`, `e6-overlay.png` |
| **P2** sobrevive à troca de sessão sem vazar estado | **PASS** — `key = sessionId`; na sessão B o painel **visível** tem `data-btw-session=B` e nenhum texto de A, e o corpo de A continua **retido montado** (a sidebar-right mantém visitados; o teste lê o visível por `getClientRects()`) | n/a (escopo `root`; resolve a sessão por `sidebarRight.mounted` e some quando a sessão em tela muda) | `E6 P2` no `spike-report.json` |
| **P3** reload | **fecha** (efêmero por construção) | **some** (estado só em memória) | após reload `[data-btw-expanded]=0` |
| **P4** não rouba Esc/Enter, sem `role="dialog"`, não impede o Stop | **PASS** — 0 `[role=dialog]` no painel; com A aberto a pergunta foi respondida (radio+Submit) e o **Stop** funcionou (`Esc`×2 no compositor parou o turno) | **PASS** — cede por `pendingInteractions` (não cobre a pergunta, some durante a pendência) | `dialogsInside=0`; `questionGone=true`; `stopped=true` |
| **P5** usável em 390×844 | **PASS** — 380×262, botão fechar visível | **PASS** — 359×591 em x=15 | `e6-mobile.png` |
| **P6** serviços/slots não catalogados exigidos (informativo) | `sidebarRight`, `sidebarRightTabs` (+`slots`, `locale`) | `uiSession`, `sidebarRight` | `introspect()` no boot (todos `true`) |

Também medido: `openContent` **sem sessão em tela** lança
`sidebarRight: no session surface is mounted` (capturado numa execução em que a
sessão ainda não estava montada; a chamada é uma corrida de ~1 s no boot — por
isso o driver registra o resultado como opcional).

**PASS.**

### E7 — `Esc` no cartão × `Esc` no compositor

- Sessão nova, `E2E_PARENT_SLEEP` (sentinela verificada no log do mock:
  `token-call bash sleep 12`), Stop visível (`stopButtons=1`).
- Foco **dentro** do cartão (`locator.focus()` ⇒ `document.activeElement` com
  `[data-btw-card]`), `Esc` ×2: **Stop segue visível** (`1→1→1`), o turno
  termina sozinho e o transcript recebe **`PARENT-FINISHED`**. A sonda de
  teclado mostra por quê: o `Esc` no cartão chama `preventDefault()` (e o
  `stopPropagation` do handler nativo impede o evento de chegar ao
  `window` listener do `stop-shortcut`); o cartão se oculta, o foco cai no
  `body` e a sequência de parada nunca arma.
- Controle: `Esc` ×2 no **compositor** ⇒ Stop some e o turno é abortado
  (`turn/end reason: aborted/user` no log de sessão).

Screenshot: `client-seams-e7-after-card-esc.png`. **PASS.**

### E8 — HMR do bundle

Com a página aberta, o driver reconstrói o pacote
(`pnpm exec tsdown --config spikes/client/tsdown.config.ts`, `SPIKE_REV=rev2`).
O host do DSH faz **stat-poll de 500 ms** por linha do grafo e publica
`rebuilt(id)`; medido: `revBefore=rev1`, `revAfter=rev2`, `hmr=true`,
`buildMs=991`, **sem reload** (gatilho mínimo = reconstruir o arquivo do bundle;
HMR do cliente **funciona** para plugin externo servido por `./client`, sem
`pnpm run dev:web` no checkout). O driver restaura `pkg/lib/client.js` para
`rev1` ao final.

**PASS.**

### E9 — segurança do Markdown

Pergunta `/btw __md http://127.0.0.1:<porta>/canary` (imagem http, `data:`,
`javascript:` e HTML cru no Markdown da resposta):

- **sanitizado** (padrão do cartão): canário recebe **0** requisições; DOM do
  cartão com `img=0`, `script=0`, `a[href^="javascript:"]=0`, `img[src^="data:"]=0`;
  `window.__xss === undefined`; o texto perigoso aparece como
  `[imagem removida]`/`[script removido]`/`link-js` (texto).
- **controle sem pré-sanitizador** (`__btwSpike.rawMode(true)`): o **mesmo**
  texto carrega a imagem ⇒ canário recebe **2** hits — o oráculo de rede não é
  vacuoso.

Screenshots: `client-seams-e9-sanitized.png`, `client-seams-e9-control.png`.
**PASS.**

### E10 — catálogo e lista final de `inject`

`__btwSpike.introspect()` na instância: `rev=rev1`, `flags={sidebar:true,
overlay:true}`; `has` = `{slots, locale, sessions, inputTriggers, commandUi,
sidebarRight, sidebarRightTabs, uiSession, remote, shortcuts}` **todos `true`**;
`services` = `Object.keys(ctx.reflect.props)` (**112 nomes** na última
execução; varia com a composição — ver `spike-report.json`). Os **não catalogados** pelo `cordis_inspect` do cliente
(RC-25) que o spike usa: **`inputTriggers`, `sidebarRight`,
`sidebarRightTabs`, `uiSession`** (e `commandUi`, `remote`, `shortcuts` como
leitura). Ver §Serviços não catalogados.

### E11 — tripwire

`0 pageerror`, `0 web boot: warning` em todas as execuções; o `finish()` do
`ui-e2e.mjs` também reprova por `bootWarnings`. **PASS.**

### E12 — ablação de `dsh.client.inject` (opcional)

`SPIKE_ABLATE=@deepseek-ai/dsh-client-ui-input-trigger prepare-home.sh` remove o
pacote da lista (`prepare-home: E12 ablação removeu @deepseek-ai/dsh-client-ui-input-trigger
(restam 9)`) e uma **nova** instância sobe: o plugin carrega e `/btw` **funciona**
(`btwWorks=true`; `introspect().has` verdadeiro para todos os serviços, inclusive
`inputTriggers`) — a lista `dsh.client.inject` é **ordem de chegada de fábricas**
(`WebBootEntry.inject`), não uma dependência de composição: o `ctx.inject([
'inputTriggers'])` do Cordis resolve o serviço quando ele existe. Regra para
F2-02: declarar a lista **informativa** e **degradar sem registrar** quando o
serviço não existir. **PASS.**

### E13 — indicador "BTW em andamento…" (opcional)

Registrado em `conversation.composer.dock` com `[data-btw-indicator]`: aparece
só em `accepting|streaming`, **não ocupa** o compositor (caixas não se
sobrepõem) e **some sob takeover** (o dock inteiro é filho do *fallback* do
`conversation.composer`, que fica `display:none` montado). Atenção: esse slot só
renderiza em `variant === 'composer'` (não no hero). **PASS.**

## Ordem de fontes (E3)

Matriz `localStorage.btwSpikeOrder ∈ {early, late}` ×
`btwSpikeRival ∈ {ausente, before, after}` (reload por combinação; rival =
segunda fonte `/`, `order: 0`, claim `rival`):

| order | rival | vence no **Espaço** (poll por `order`) | vence no **Enter sem chip** (poll por registro) | `/btw` funciona |
|---|---|---|---|---|
| early | ausente | `dsh-btw` | `dsh-btw` | sim (Espaço e Enter) |
| early | before | `dsh-btw` | `dsh-btw-rival` | sim pelo Espaço; não pelo Enter |
| early | after | `dsh-btw` | `dsh-btw` | sim (Espaço e Enter) |
| late | ausente | `dsh-btw` | `dsh-btw` | sim (Espaço e Enter) |
| late | before | `dsh-btw` | `dsh-btw-rival` | sim pelo Espaço; não pelo Enter |
| late | after | `dsh-btw` | `dsh-btw` | sim (Espaço e Enter) |

Execução: `SUMMARY pass=19/19 failed=[]` / `E3_RC=0` (as 6 combinações
completas; o `/btw` continua funcionando pela via vencedora em todas).

Conclusões para a F2-03: **`matchSpace` é ordenado por `order`** (a fonte −10
sempre vence o Espaço, mesmo registrada por último); **`matchEnter` é ordenado
por registro** entre fontes; a fonte rival registrada ANTES ganha o Enter (e a
nossa nem é consultada) — logo a regra "a nossa fonte sempre reclama `/btw…`"
protege o caminho dela, não impede outra fonte de ganhar o Enter; a fonte
`command` do `ui-commands` (registrada antes) faz `await` do catálogo do Host mas
devolve `undefined` para nomes não registrados (não bloqueou o `/btw`).

## Serviços não catalogados e lista final de `inject`

Pelo catálogo público do cliente (RC-25) só existem `layout, locale, sessions,
slots, theme, timer, uiWorkspace, workspaces`. O spike usa, além desses, os
seguintes **não catalogados** (presentes na instância, medidos por `introspect`):

| Serviço | Papel no spike | Forma esperada (alpha.3) |
|---|---|---|
| `inputTriggers` | pipeline `/` | `registerSource(src)` (trigger+name duplicado lança) |
| `sidebarRight` | modo expandido A + resolução da sessão | `mounted` (`ObservableSnapshot<SessionId>`) e `openContent(kind, content, { key, destination })` (lança sem sessão em tela; sem `key` usa `randomUUID`) |
| `sidebarRightTabs` | tipo de aba A | `register({ id, kind, title })` |
| `uiSession` | overlay B cede a pendências | `pendingInteractions` (`HostObservable<Map<SessionId, PendingInteraction>>`) |
| `commandUi` | só referência de ordem (E3 `late`) | — (não usado em runtime) |
| `remote`, `shortcuts` | leitura/introspecção | — |

Lista **final** recomendada para a F2-02 (contrato de `inject`):

```ts
// metade cliente do plugin
export const inject = ['slots', 'locale', 'sessions']          // catalogados
// um ctx.inject POR GRUPO não catalogado (a ausência de um NÃO desativa os outros):
ctx.inject(['inputTriggers'], …)                                // fonte /btw
ctx.inject(['sidebarRight', 'sidebarRightTabs'], …)             // expandido A
ctx.inject(['uiSession', 'sidebarRight'], …)                    // expandido B (overlay)
```

```jsonc
// package.json → dsh.client.inject (ordem de chegada das fábricas; E12 provou
// que a ablação de um nome não quebra o plugin — declarar mesmo assim para o
// boot ordenar as linhas antes da nossa, como o DSH espera)
"inject": [
  "@deepseek-ai/dsh-api-remotes",
  "@deepseek-ai/dsh-api-session-controller",
  "@deepseek-ai/dsh-client-locale",
  "@deepseek-ai/dsh-client-ui-conversation",
  "@deepseek-ai/dsh-client-ui-input-trigger",
  "@deepseek-ai/dsh-client-ui-renderer",
  "@deepseek-ai/dsh-client-ui-sidebar-right",
  "@deepseek-ai/dsh-client-ui-session",
  "@deepseek-ai/dsh-client-ui-commands",
  "@deepseek-ai/dsh-client-ui-primitives"
]
```

**Degradação sem registro (F2-02):** se `inputTriggers` não existir, o plugin
**não registra a fonte** e não derruba o host (o `ctx.inject` simplesmente não
roda); idem para `sidebarRight*`/`uiSession`. O cartão continua no dock (usa só
`slots`) e o expandido fica desabilitado (`btw-expand` desabilitado).

## HMR

O host do DSH (`client-hmr`) faz **stat-poll a cada 500 ms** do bundle de cada
linha do grafo (`mtime/ctime/size`) e publica `rebuilt(id)` pelo stream de
`pluginEvents`; a página troca o módulo **sem refresh** (E8: `rev1 → rev2` em
< 15 s). Não é preciso `pnpm run dev:web` no checkout do DSH para plugin
externo: basta reconstruir `pkg/lib/client.js` (o spike usa `SPIKE_REV` para
tornar a mudança observável).

## Seletores estáveis (SÓ os verificados no DOM)

Do DSH (apps/web/tests do checkout e experimentos deste spike):

| Seletor | Onde foi verificado |
|---|---|
| `[data-composer-input][contenteditable="true"]` | todos os E1/E2/E7 |
| `[data-conversation-session]` (valor = sessionId) | E4/E6 P2 |
| `[data-conversation-region="chat"]` / `="composer"` | E5/E7 |
| `[data-composer-card]`, `[data-composer-dock]` | E13 |
| `[data-composer-command="<claim.name>"]` (chip de comando) | E2(i)/E2(iv)/E3 |
| `[data-trigger-menu] [role="option"]` (menu `/`) | E2(ii) |
| `[data-message-bubble]` (bolha do usuário no transcript) | E1 |
| `[role="alert"]` (toast de aviso do InputBar) | E2(iii)/(iv) |
| `[data-question-key]` (+ `role="radio"`, `button "Submit"`) | E5/E6/E13 |
| `[data-approval-key]` | não provocado (E5(b)) |
| `[data-chain-overlay-fallback]` (ancestral do fallback sob takeover) | E5(a) |
| `[data-shell-overlay]` (camada `pointer-events:none` do overlay) | E6 P4 |
| `[aria-label="Stop generating"]` | E7 |
| `[aria-label^="Access mode"]` (+ menuitem `Read Only`/`Workspace Write`) | E5(b) |

Do spike/cartão (contrato com F2-04/F2-05/F2-08 — **não renomear**):

| Seletor | Papel |
|---|---|
| `[data-btw-card]` + `data-btw-session` + `data-btw-state` (`idle|accepting|streaming|done|error|degraded`) + `role="region"` | raiz do cartão |
| `[data-testid="btw-question"]`, `"btw-reasoning"`, `"btw-reasoning-toggle"`, `"btw-answer"`, `"btw-usage"`, `"btw-degraded"`, `"btw-error"`, `"btw-stop"`, `"btw-hide"`, `"btw-expand"` | filhos do cartão |
| `[data-btw-expanded]` + `data-btw-session` + `data-btw-surface="sidebar-float|overlay"` + `data-btw-state` | corpo expandido |
| `[data-testid="btw-expanded-close"]` | fechar o expandido |
| `[data-btw-indicator]` (opcional/E13) | "BTW em andamento…" em `conversation.composer.dock` |

## Recomendações para F2-02, F2-03 e F2-05

**F2-02 (montagem):**

1. Fonte, cartão e expandidos registrados por `ctx.effect`/`ctx.inject`; nunca
   no nível do módulo. Um `ctx.inject` por grupo não catalogado (ver lista).
2. IDs estáveis prefixados: fonte `dsh-btw`, slot id `dsh-btw`, key da aba
   `dsh-btw/expanded`, namespace de locale `dsh-btw`; nunca sobrescrever célula
   alheia (ids de slot iguais **substituem** a célula de outro plugin).
3. O cartão precisa existir no **hero** (sessão em branco): renderize o estado
   ocioso sem esperar escrita no store.
4. `Esc` no cartão **sempre** com `preventDefault()` (RC-36).
5. Markdown: pré-sanitizar (sem nós `image`, sem `data:`/`javascript:`/HTML
   cru) antes do `MarkdownText`; o E9 deixa o corpus de teste.
6. Expandido A: `sidebarRightTabs.register({ id, kind, title })` + corpo em
   `sidebar.right.pane.tab` (key = id) + título em `sidebar.right.pane.tab.title`;
   `openContent(kind, { sessionId }, { key: sessionId, destination: 'float' })`
   **sempre com `key`** e sempre com a sessão em tela (senão lança).
7. Se optar por `shell.overlay` no futuro: renderize um **cartão flutuante**
   (`position:absolute`, `box-sizing:border-box`, largura máxima ~92vw) — um
   corpo `height:100%` cobre a tela e intercepta cliques do compositor.

**F2-03 (gatilho):**

1. `matchSpace` síncrono, `order: -10`, token `/btw`; `matchEnter` **sempre**
   reclama `/^\/btw(?:\s|$)/` (nunca `undefined`; erro para anexos/subagente).
2. `submit()` resolve `{ kind: 'success' }` no **ACK** (primeiro chunk
   `accepted`), nunca no fim do stream — é o que limpa o rascunho em ≤ 500 ms;
   `{ kind: 'error' }`/exceção retêm o rascunho e restauram o chip.
3. `matchClaim` para restaurar o chip persistido; `/btw` vazio reabre a última
   troca.
4. O menu `/` (fonte e candidatos) é a única forma de descoberta: candidato
   `name: 'btw'` + descrição localizada.

**F2-05 (modo expandido):**

1. `key = sessionId` é o que impede vazamento entre sessões; o painel é
   **efêmero** (reload fecha) — P3.
2. Sem `role="dialog"`; não capture `Esc`/`Enter` globais: o painel só tem
   botões; `Esc` do cartão é local.
3. Feche o overlay/painel antes de interagir com outras superfícies no teste
   (o cartão flutua sobre o compositor e intercepta cliques).
4. Título pela mesma `id` da definição; `useTabInfo()` entrega
   `navigation.params` e `actions.close()`.

**F2-08 (E2E):**

1. Reaproveite `spike-report.json` + `client-seams.report.json` como baseline.
2. Prepare o home com o mock **fora do repo** (pegadinha do manifest mais
   próximo) e dispense o "Preview Notice" (máscara bloqueia cliques).
3. Para sentinelas do mock: verifique o **log do mock** (`event:"request"`,
   `sentinel`) e faça um turno "primer" na sessão nova — a primeira submissão
   de uma sessão leva um `<system-reminder>` como último user message e a
   sentinela se perde.
4. `fill()` não funciona no Lexical: `keyboard.type`/`insertText`; limpe com
   `ControlOrMeta+A` + `Backspace` (chip incluído).
