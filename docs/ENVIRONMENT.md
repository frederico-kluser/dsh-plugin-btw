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

## 8. Instância de desenvolvimento isolada

Ver **F0-06** (`scripts/dev-instance.sh`): `DSH_HOME` próprio em
`/Volumes/Ext2TB/State/dsh-plugin-btw/home`, porta própria (`--port 0`), chamando
`node <DSH_CHECKOUT>/apps/cli/lib/bin.js`. A instância de produção `:3080` e o `~/.dsh`
do Mac **nunca** são usados nos testes.
