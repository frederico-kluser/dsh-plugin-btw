# Ambiente de desenvolvimento e validação (`dsh-plugin-btw`)

> Valores medidos em **2026-12-04** no Mac mini; reconfira com `scripts/remote/preflight.sh`.
> Regra de ouro (ROADMAP §1.4/G1): **editar no Acer, executar no Mac mini**. Nunca rode
> aplicação, servidor, build ou testes no Acer.

## 1. Papéis

| Máquina | Papel | Pode | Não pode |
|---|---|---|---|
| **Acer** (`/home/ondokai/Projects/dsh-plugin-btw`) | edição | ler/editar código e docs, `git add/commit/push`, pesquisar, orquestrar SSH (`scripts/remote/*`) | rodar app, servidor, build, `pnpm install`, Playwright, testes |
| **Mac mini "minim1"** (macOS 27.2, 16 GB) | execução | `git pull --ff-only`, `pnpm install/build/test`, DSH de desenvolvimento, Playwright, E2E | usar o disco interno para qualquer coisa nova (≥ 50 GiB livres); mexer na instância de produção `:3080` sem aprovação |

Alias SSH: **`macmini`** (nunca IP do DHCP; o hostname é `minim1s-mac-mini.local`).

## 2. Mapa de caminhos

| O quê | Acer | Mac mini |
|---|---|---|
| Repositório do plugin | `/home/ondokai/Projects/dsh-plugin-btw` | `/Volumes/Ext2TB/Projects/dsh-plugin-btw` (**sempre na `main`**) |
| Worktree por branch | (não usado) | `/Volumes/Ext2TB/Projects/dsh-plugin-btw.worktrees/<slug>` (`<slug>` = branch com `/` → `__`) |
| Checkout do DSH (somente leitura) | `/home/ondokai/Projects/deepseek-harness` | `/Volumes/Ext2TB/Projects/deepseek-harness` |
| Estado do projeto no Mac | — | `/Volumes/Ext2TB/State/dsh-plugin-btw/` (`env-*.json`, `locks/`, `bg/`, `home/`, `ws/`, `runs/`) |
| Logs de builds/testes longos | — | `/Volumes/Ext2TB/tmp/` |
| Skill macmini (leitura) | `~/Agent-Skills/macmini` | `/Volumes/Ext2TB/Agent-Skills/macmini` |

O clone principal do Mac **nunca sai da `main`**; cada branch roda numa worktree própria,
o que permite tarefas em paralelo (Agent Teams, ROADMAP §1.3 modo B) sem uma trocar a
branch da outra. `scripts/remote/mac.sh --prune` remove worktrees de branches mescladas
(ancestral de `origin/main` **ou** PR com estado `MERGED`) ou apagadas no remoto, e que
estejam **limpas**.

## 3. Versões medidas

| Ferramenta | Valor medido (2026-12-04) |
|---|---|
| macOS do Mac mini | 27.2 (26B123) |
| node | v24.19.0 (`~/.local/bin/node`; abaixo do piso `engines.node` do DSH `^24.22.3` — desvio registrado, ver `env-*.json`) |
| pnpm (global) | 11.23.0 |
| pnpm (no checkout do DSH) | 11.28.5 (`packageManager` do DSH; o pnpm baixa a versão declarada sozinho) |
| git | 2.54.0 (Apple Git-157) |
| DSH (checkout) | `0.2.3-alpha.3` · commit `841f76d3c5` · build de 2026-12-01/02 (`apps/cli/lib/bin.js` + `.dsh-build/client-build-environment.json`) |
| HD externo | `/Volumes/Ext2TB` (APFS, ~905 GiB livres) |
| Disco interno | ≥ 50 GiB livres (portão G9; 81 GiB em 2026-12-04) |
| Instância de produção | `:3080` (mac.kluser.me), mantida por watchdog — **não usar nos testes** |

Fonte: `/Volumes/Ext2TB/State/dsh-plugin-btw/env-<data>.json` (gerado na F0-01).

## 4. Scripts de execução remota

### `scripts/remote/mac.sh`

```
scripts/remote/mac.sh [-b BRANCH] [-n] [-s] -- COMANDO [ARGS...]
scripts/remote/mac.sh --prune
```

- `-b BRANCH`: branch a sincronizar (padrão: branch atual do Acer). Faz `git push` no
  Acer, e no Mac: `fetch --prune`, cria/reaproveita a **worktree da branch**, `pull
  --ff-only` e executa o comando.
- `-n`: não faz push (a branch já está no `origin`).
- `-s`: strict — aborta se houver mudanças não commitadas no Acer.
- Contrato do comando:
  - **1 argumento** após `--` = *snippet* de shell enviado verbatim
    (`-- 'pnpm install --frozen-lockfile && pnpm run check'`);
  - **2+ argumentos** = *argv* exato, cada argumento citado com `printf '%q'`
    (`-- node --test 'test/unit/a b.test.ts'`);
  - prefixos de ambiente valem nos dois modos
    (`-- DSH_CHECKOUT=/Volumes/Ext2TB/Projects/deepseek-harness pnpm run test:contract`).
- Exit code = exit code do comando remoto. Cabeçalho curto em stderr
  (`[mac] branch=… worktree=… commit=… cmd=…`) — valores de variáveis aparecem como `VAR=…`.
- `--prune`: remove worktrees limpas de branches mescladas/apagadas no remoto e lista as
  que pulou (sujas ou em uso). Nunca usa `--force` e nunca apaga trabalho não commitado.

### `scripts/remote/mac-bg.sh` (execuções longas)

```
scripts/remote/mac-bg.sh start NOME [-b BRANCH] -- COMANDO [ARGS...]
scripts/remote/mac-bg.sh poll NOME [--lines N]
scripts/remote/mac-bg.sh stop NOME
scripts/remote/mac-bg.sh list
```

- Sincroniza a branch pela mesma worktree do `mac.sh` e roda o comando destacado
  (`nohup` + grupo de processos próprio via `perl -MPOSIX -e 'POSIX::setsid(); exec @ARGV'`)
  com log em `/Volumes/Ext2TB/tmp/<NOME>-<carimbo>.log`, `EXIT=<rc>` na última linha e
  estado em `/Volumes/Ext2TB/State/dsh-plugin-btw/bg/<NOME>.json`.
- `poll` devolve **0** terminou com `EXIT=0` · **1** terminou com `EXIT!=0` ou morreu sem
  `EXIT=` · **3** ainda rodando · **4** nome desconhecido.
- `stop` envia `TERM` ao **grupo** de processos (senão `pnpm`/`node` filhos ficam órfãos).
- **Nunca** use `| tail` no comando executado (o exit do pipeline seria o do `tail`).

### `scripts/remote/preflight.sh`

Uma chamada SSH que imprime uma tabela `PASS/WARN/FAIL` e sai **1** se houver `FAIL`:
SSH, HD externo legível, disco interno ≥ 50 GiB, node/pnpm × `.node-version`/`package.json`,
DSH (HEAD/`describe`/build fresco/`--version`), `:3080`, `PLAYWRIGHT_BROWSERS_PATH`,
**presença** da chave de API (só `set|missing`, nunca o valor) e o clone/worktrees do projeto.

## 5. Ciclo por tarefa

```bash
# 1) ACER — editar na worktree/branch da tarefa e commitar (Conventional Commits)
git switch -c feat/f1-03-request-builder
git add -A && git commit -m "feat(host): add cache-safe request builder"

# 2) MAC — o helper faz push + worktree + pull --ff-only e roda (propaga o exit code)
scripts/remote/mac.sh -b feat/f1-03-request-builder -- pnpm run check

# execuções longas
scripts/remote/mac-bg.sh start check -- 'pnpm run check'
scripts/remote/mac-bg.sh poll check
```

Artefatos gerados no Mac (`pnpm-lock.yaml`, `lib/`, fixtures gravadas) são commitados
**pelo Mac** na mesma branch e trazidos ao Acer com `git pull --ff-only`. Código-fonte
**nunca** é editado no Mac.

## 6. Regras de execução (G1–G3)

- **G1** — edite no Acer; execute só no Mac por `scripts/remote/mac.sh`/`mac-bg.sh`
  (`ssh macmini 'zsh -l -s'` com script por STDIN é o equivalente manual).
- **G2** — tudo novo no HD externo `/Volumes/Ext2TB`; disco interno do Mac ≥ 50 GiB.
  `TMPDIR` do shell de login aponta para o disco interno: prefixe comandos pesados com
  `TMPDIR=/Volumes/Ext2TB/tmp`.
- **G3** — sem segredos: verifique só presença de variáveis (`set|missing`), nunca valores;
  o `?token=` do DSH nunca é impresso (use `node …/apps/cli/lib/bin.js` direto, nunca o
  wrapper `dsh`, que faz `tee` do token para `~/.dsh/logs`).

## 7. Como interpretar as saídas

- `PASS` — verificação ok. `WARN` — desvio aceito e registrado (ex.: node abaixo do piso,
  chave de API ausente para testes opt-in). `FAIL` — corrija antes de executar (disco
  interno < 50 GiB, HD externo inacessível, checkout do DSH ausente).
- `Erro: <o quê> — Solução: <o que fazer>` é o formato de erro dos scripts.
- `mac.sh` recusa `-b main` no push por desenho: a `main` nunca é enviada pelo helper; no
  Mac ela só recebe `fetch` + `pull --ff-only`.

## 8. Instância de desenvolvimento e E2E de browser

> Seção criada na **F0-06**. Nada aqui usa a instância de produção `:3080`, o `~/.dsh`
> do Mac nem o *wrapper* `dsh` (ele faz `tee` do `?token=` para `~/.dsh/logs`): o
> servidor é sempre `node "$DSH_CHECKOUT/apps/cli/lib/bin.js"` com `DSH_HOME` isolado,
> `--port 0` e `cwd` num repo git de brinquedo.

### 8.1 Instância de desenvolvimento (`scripts/dev-instance.sh`)

Estado em `DEV_ROOT` (default `/Volumes/Ext2TB/State/dsh-plugin-btw`): `home/`
(`DSH_HOME`), `ws/` (repo de brinquedo), `out/`, `mock-requests.jsonl`, `server.log`
(**0600: contém o token**), `dev-instance.pid` e `dev-instance.port`. Duas instâncias
simultâneas = dois `DEV_ROOT` (o perfil tem *lock*: um `DSH_HOME` por servidor).

```bash
scripts/dev-instance.sh start
# dev-instance: pronto — porta 54321; pid 4242; log /Volumes/Ext2TB/State/dsh-plugin-btw/server.log (contém o token: não leia nem cole); URL sem token: http://127.0.0.1:54321/
# dica: ssh -N -L 3188:127.0.0.1:54321 macmini  e abra http://127.0.0.1:3188/ (o humano cola o token)

scripts/dev-instance.sh status
# dev-instance: running; pid=4242; porta=54321; uptime=00:12; http=401 (200/401 = vivo)   → exit 0
# dev-instance: stopped                                                                  → exit 1

scripts/dev-instance.sh logs -n 40          # redigido: token=REDACTED (nunca `cat server.log`)
scripts/dev-instance.sh url                 # http://127.0.0.1:54321/  (exit 1 se parada)
scripts/dev-instance.sh stop                # dev-instance: parado (pid 4242); sem instância ⇒ exit 0
scripts/dev-instance.sh restart             # stop + start (após `pnpm run build`: o código do clone É o carregado)
```

Já em execução (pid vivo e `ps -p <pid> -o command=` contendo `apps/cli/lib/bin.js`):
`start` imprime o mesmo estado e sai 0. `start` exige `lib/index.js` e
`lib/client.cjs` (`Erro: plugin não construído — Solução: pnpm run build`) e, na
primeira vez, roda `scripts/e2e/setup-isolated-home.sh` com `E2E_ROOT=$DEV_ROOT`.

**Abrir a UI a partir do Acer:** `ssh -N -L 3188:127.0.0.1:<porta> macmini`, abrir
`http://127.0.0.1:3188/` e colar o token (o humano pede a URL com token ao operador;
o script nunca a imprime sozinho). HMR do cliente só com `pnpm run dev:web` no
checkout do DSH; HMR do Host exige recomposição do perfil ou `restart`.

### 8.2 Política do token

- O `?token=` é **por processo** e sai **uma vez** no boot, no `server.log` (0600).
- Os scripts leem o log e nunca o imprimem: `e2e_redact` em toda mensagem, `DSH_URL`
  só no ambiente do **filho** do `with-server.sh`, sanitizador no `ui-e2e.mjs`
  (relatório, saída e `detail` de `check`), `TRACE`/crash sem query.
- `dev-instance.sh url --with-token` só imprime com stdout em terminal interativo
  (ou `DEV_INSTANCE_ALLOW_TOKEN_OUTPUT=1`) e **nunca grava o token em arquivo**.
- Nunca `cat`/`tail` cru do `server.log` (use `dev-instance.sh logs`, que redige) e
  nunca `set -x` nos scripts de E2E. PRs, relatórios e logs colados: sem URL com token.

### 8.3 E2E de browser (`scripts/e2e/…`)

```bash
E2E_ROOT=/Volumes/Ext2TB/State/dsh-plugin-btw/f0-06-a scripts/e2e/setup-isolated-home.sh --selftest
DSH_CHECKOUT=/Volumes/Ext2TB/Projects/deepseek-harness node scripts/e2e/mock-selftest.mjs
E2E_ROOT=/Volumes/Ext2TB/State/dsh-plugin-btw/f0-06-a PHASE=smoke scripts/e2e/with-server.sh node scripts/e2e/ui-e2e.mjs
E2E_ROOT=/Volumes/Ext2TB/State/dsh-plugin-btw/f0-06-a PHASE=discover scripts/e2e/with-server.sh node scripts/e2e/ui-e2e.mjs
```

`with-server.sh <comando>` sobe o `dsh web` efêmero (espera a URL com token por até
60 s, log 0600), exporta o contrato abaixo **só para o filho**, roda o comando a
partir da raiz do repo e derruba o servidor no `trap` (exit code do filho é
propagado; mensagem final `[with-server] comando saiu com <rc>; root=<E2E_ROOT>`).
Um `E2E_ROOT` já preparado é **reaproveitado** (sessões antigas permanecem; use root
novo para estado limpo). O servidor recebe apenas a *allowlist* de `common.sh`
(`PATH HOME USER LOGNAME SHELL LANG* LC_* TERM COLORTERM TZ TMPDIR XDG_*
NODE_OPTIONS DSH_HOME DSH_CHECKOUT DSH_PERMISSION_MODE E2E_*` + `E2E_PASS_ENV`);
o driver do teste vê o ambiente completo do chamador porque é código nosso.

**Contrato de ambiente do `with-server.sh`** (exportado para o filho):

| Variável | Papel |
|---|---|
| `DSH_URL` | URL autenticada do servidor efêmero. **Contém o token: nunca imprimir/gravar.** |
| `DSH_HOME` | `<E2E_ROOT>/home`, o home descartável (perfis web/headless + `e2e-mock`). |
| `E2E_ROOT` | Raiz da execução; reaproveitável entre comandos/execuções. |
| `E2E_WS` | `<E2E_ROOT>/ws`, repo git de brinquedo: `cwd` do servidor. |
| `E2E_SESSIONS_DIR` | `<DSH_HOME>/sessions`, onde os testes leem as sessões (`.jsonl[.zstd]`). |
| `E2E_MOCK_LOG` | `<E2E_ROOT>/mock-requests.jsonl`, JSONL do provider falso (esquema em 8.5). |
| `E2E_SERVER_LOG` | `<E2E_ROOT>/server.log` (0600, **tem o token**): só contagem, nunca `cat`/`tail` cru. |
| `E2E_PORT` | Só a porta do servidor. |
| `E2E_SERVER_PID` | pid do servidor (o filho pode usar, ex.: `ps eww -p "$E2E_SERVER_PID"`). |
| `DSH_CHECKOUT` | Checkout do DSH buildado (`apps/cli/lib/bin.js`). |
| `OUT_DIR` | `<E2E_ROOT>/out` (`mkdir -p`): relatórios JSON e screenshots. |
| `DSH_PERMISSION_MODE` | `workspace-write` (nunca herdado; via `E2E_PERMISSION_MODE`). |
| `PHASE` | Fase do `ui-e2e.mjs` (`smoke` default) — passa como veio do chamador. |
| `E2E_PASS_ENV` | Nomes extras (separados por espaço) que o **servidor** recebe; valores nunca impressos. |
| `E2E_PATCH` | Overlays YAML absolutos (separados por espaço) ⇒ `--patch <abs>` antes de `--no-open --port 0`. |
| `E2E_LLM` | `real` ⇒ o setup não instala o `e2e-mock` (modelo real via `E2E_PASS_ENV` + chave). |
| `E2E_SETTINGS_SOURCE` | `settings.yaml` copiado **verbatim** (0600) para o home; nunca reescrito por YAML. |
| `E2E_PERMISSION_MODE` | Preset de permissão do servidor (default `workspace-write`). |
| `E2E_ALLOW_ANY_ROOT` | `1` ⇒ aceita `E2E_ROOT` fora de `/Volumes/Ext2TB` (senão recusa). |
| `E2E_BROWSER_PATH` | Binário do browser para o `ui-e2e.mjs` (`executablePath`, `--no-sandbox`); fallback `CHROME_PATH`, Chromium do Playwright e `channel:'chrome'`. |
| `E2E_COLOR_SCHEME` | `dark` (default) ou `light` no contexto do Playwright. |

### 8.4 Sentinelas do provider falso `e2e-mock`

O modelo falso é keyless e determinístico: a sentinela é a **última ocorrência** de um
token `E2E_*` conhecido no **último** *user message*, e só vale no propósito do pedido
(`purpose` ausente = pai; `'btw'` = lateral; qualquer outro = auxiliar ⇒ `E2E-AUX`).
Tabela `BEHAVIORS = { parent, side, common }` de `scripts/e2e/mock-llm.mjs`.

| Propósito | Sentinela | Comportamento |
|---|---|---|
| pai | *(nenhuma)* | texto `PARENT-OK` |
| pai | `E2E_PARENT_SLEEP` | `tool-call bash {command:'sleep 12'}`; com última mensagem `role:'tool'` ⇒ `PARENT-FINISHED` |
| pai | `E2E_PARENT_ASK` | `tool-call ask_user_question`; após o resultado ⇒ `PARENT-ASK-DONE` |
| lateral | *(nenhuma)* | raciocínio (`BTW-REASONING-1…3`) + `BTW-ANSWER-<n>` em 5 deltas a 40 ms + `usage {inputTokens:40, cacheReadTokens:900, cacheWriteTokens:0, outputTokens:60}` + `finish stop` |
| lateral | `E2E_SLOW` | 60 deltas a 250 ms, abortável |
| lateral | `E2E_TOOL` | `tool-call bash {touch BTW_TOOL_RAN.marker}` + `finish tool-calls` (o marcador em `$E2E_WS` prova que a ferramenta NÃO rodou) |
| comum | `E2E_HANG` | abre um bloco de texto e espera o abort (⇒ `finish aborted`) |
| comum | `E2E_ERR429` / `E2E_ERR503` | falham **uma vez** por (propósito + sentinela + sha do texto) e depois respondem normal |
| comum | `E2E_ERR503_ALWAYS` / `E2E_ERR401` | falham sempre (`SERVER` 503 / `AUTH` 401) |

Sem a ferramenta em `options.tools`, o pai responde `E2E-NO-TOOL:<nome>`. Todo
comportamento respeita `options.signal` (espera abortável e, ao abortar, `finish
{kind:'aborted', failure:{code:'ABORTED'}}`).

### 8.5 Esquema do log do mock (`E2E_MOCK_LOG`)

Uma linha JSON por evento (`appendFileSync`), sempre com `event` e `at` (epoch ms).
Sem `E2E_MOCK_LOG`, não há log.

| `event` | Campos |
|---|---|
| `request` | `n, at, provider, model, purpose` (null se ausente)`, hasSessionId, reasoningEffort, maxTokens, toolCount, toolsSha, hasSystem, messageCount, messageShas, lastRole, lastUserText, sentinel` |
| `first-chunk` | `n, purpose, at` |
| `aborted` | `n, purpose, at` (quando `options.signal` aborta) |
| `finished` | `n, purpose, finish: stop\|tool-calls\|error\|aborted, at` (em `finally`) |

`toolsSha` e cada `messageShas` são 12 hex de sha256 de `JSON.stringify(…)`;
`messageShas.length === messageCount` e os primeiros `messageShas` do pedido pai e do
pedido `/btw` coincidem quando as mensagens são as mesmas — é a prova byte-a-byte de
prefixo (cache-safety).

### 8.6 Como acrescentar uma sentinela ou uma fase

- **Sentinela:** acrescente a chave em `BEHAVIORS.parent`, `BEHAVIORS.side` ou
  `BEHAVIORS.common` (`scripts/e2e/mock-llm.mjs`) com um `async function* (ctx)` que
  emite `StreamChunk`s (`ctx.n`, `ctx.options`, `ctx.signal`, `ctx.text`); a lógica de
  stream/log não muda. Documente a linha na tabela 8.4.
- **Fase:** acrescente a chave em `PHASES` (`scripts/e2e/ui-e2e.mjs`), crie a função e
  use os helpers exportados (`start`, `check`, `shot`, `trace`, `readMockLog`,
  `waitForMock`, `serverLogCount`, `composer`, `finish`, `crash`). A F2-08 é a dona
  de `PHASES` (e remove o check `STUB-ONLY` da fase `smoke`, do cliente-esqueleto).

### 8.7 Limpeza manual de `runs/`

**Nenhum script apaga `runs/`.** Confira a lista e remova você mesmo:

```bash
find /Volumes/Ext2TB/State/dsh-plugin-btw/runs -maxdepth 1 -mtime +7 -print
# depois de conferir cada caminho:
# find /Volumes/Ext2TB/State/dsh-plugin-btw/runs -maxdepth 1 -mtime +7 -exec rm -rf {} +
```

### 8.8 Limites

- **Desktop (Electron) fica fora da automação**: `dsh --profile desktop` não sobe pelo
  CLI do npm; valide o Desktop como *smoke* manual (F5-RC). A UI é a mesma Web UI.
- Todo estado novo no HD externo (`/Volumes/Ext2TB/State/dsh-plugin-btw/…`); nada novo
  no disco interno (≥ 50 GiB, portão G9). Playwright usa
  `PLAYWRIGHT_BROWSERS_PATH=/Volumes/Ext2TB/Caches/Library-Caches/ms-playwright`.
- Um `E2E_ROOT`/`DEV_ROOT` por servidor; execuções simultâneas usam roots diferentes.
