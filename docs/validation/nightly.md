# F5-10 — job noturno real (`test:live --scheduled`) — operação e validação

> **Estado: ✅ instalado e provado com 1 execução real · agendamento PAUSADO
> (HITL de gasto recorrente pendente).**
> EM 2026-12-05 o LaunchDaemon `com.ondokai.dsh-btw-nightly` do Mac mini e a
> chave SSH local com *forced command* foram instalados e provados com **uma**
> execução real: `LIVE_RESULT … result=pass exit=0` · `totalCostUsd=0,017582`
> (teto US$ 0,30) · `k2.median=0,998787` · `scenariosRun=4` · `requests=14` ·
> `peak=false` · `launchctl print` → `state = not running`, `last exit code = 0`;
> em seguida o agendamento foi **desativado** (`--disable`) porque o **gasto
> recorrente noturno não está autorizado** — ver §1.3 (HITL) e §7 (ativação). A
> suíte é a da **F5-03**
> ([`f5-live.md`](./f5-live.md)); esta tarefa não altera o runner.
>
> Arquivos: `scripts/live/nightly.sh` (wrapper), `scripts/live/install-nightly.sh`
> (instalador que roda no Acer e só orquestra SSH),
> `.github/workflows/nightly-live.yml` (opção B, **manual**; `schedule:`
> comentado) e este documento. `pnpm run check:all` verde no Mac.

## 1. Visão geral e decisões

### 1.1 Arquitetura

O job não roda "no launchd": **roda dentro de uma sessão SSH local**. O motivo
é TCC: um job de `launchd` — mesmo root — **não lê `/Volumes/Ext2TB`** (volume
removível); a sessão SSH herda a *Full Disk Access* do interruptor
**Remote Login → "Allow full disk access for remote users"**. É o mesmo padrão
dos serviços `mac-kluser-web` e `ai-memory` do titular.

```text
launchd (system/com.ondokai.dsh-btw-nightly, UserName minim1)
  └─ /usr/bin/ssh -F /dev/null -i ~/.ssh/dsh-btw-nightly_ed25519 … -T minim1@127.0.0.1 run
       │   authorized_keys: command="/bin/bash $STATE/live/bin/nightly.sh",restrict,from="127.0.0.1,::1"
       └─ nightly.sh (sessão SSH, com FDA)
            ├─ source ~/.zshenv (set -a) · lock · preflight da CHAVE (só presença)
            ├─ clone DEDICADO $STATE/live/repo: fetch origin/<ref> → checkout --detach
            ├─ pnpm install --frozen-lockfile --prefer-offline + setup:dev
            ├─ modo run: pnpm run check (offline) ANTES de gastar
            └─ modo run: with-keys.mjs --key-env <NOME> -- run-live.mjs --scheduled
                          (teto US$ 0,30; relatório dsh-btw-live/1; log do filho 0600)
```

| Peça | Caminho/valor |
|---|---|
| LaunchDaemon | `/Library/LaunchDaemons/com.ondokai.dsh-btw-nightly.plist` (`root:wheel 644`, `UserName minim1`, `StartCalendarInterval` 02:17 local = **05:17 UTC**, `RunAtLoad=false`, **sem** `KeepAlive`) |
| Wrapper instalado | `/Volumes/Ext2TB/State/dsh-plugin-btw/live/bin/nightly.sh` (0755; cópia conferida por sha256; muda só com `--apply`) |
| Clone dedicado | `/Volumes/Ext2TB/State/dsh-plugin-btw/live/repo` (HEAD destacado em `origin/<ref>`; **nunca** uma worktree de branch) |
| Estado | `/Volumes/Ext2TB/State/dsh-plugin-btw/live/{ref,keyvar,mode,history.jsonl,reports/,logs/,alerts/,lock/,bin/}` |
| Chave dedicada | `~/.ssh/dsh-btw-nightly_ed25519` (ed25519, 0600, comentário `dsh-btw-nightly-fda`) + linha *forced command* em `~/.ssh/authorized_keys` |
| Log do launchd | `~/.local/state/dsh-btw-nightly/launchd.log` — **exceção ao G2**: o launchd abre o arquivo antes de existir a sessão SSH e não lê o HD externo |
| DSH checkout | `/Volumes/Ext2TB/Projects/deepseek-harness` (somente leitura; o job **não** builda o DSH) |

### 1.2 Fuso e janela de preço

- `StartCalendarInterval` usa **hora local**; o instalador lê `date +%z` do Mac
  (hoje **-0300**, `America/Sao_Paulo`) e converte o alvo **05:17 UTC** (dentro
  da janela **fora do pico 04:00–06:00 UTC**) para **02:17 local**. O plano e o
  `--check` imprimem os dois horários e recusam UTC fora da janela.
- Horário de verão desloca a hora UTC em ±1 h: **reaplique** (`--apply`) após a
  mudança de fuso/horário de verão; o `--check` recalcula o equivalente UTC.
- Com o Mac dormindo, o launchd **coalesce** e roda ao acordar — possivelmente
  no pico: o relatório marca `peak=true` e o teto de US$ 0,30 continua valendo
  (o pior caso do perfil, US$ 0,2597, cabe até no preço de pico).

### 1.3 HITL (duas decisões do titular)

| # | Decisão | Situação |
|---|---|---|
| 1 | Instalar o LaunchDaemon (chave dedicada + forced command restrito a localhost), **sem** tocar em sshd/TCC/FDA | **AUTORIZADA** pelo titular (roadmap + gasto de 1 prova); serviço instalado e **pausado** |
| 2 | Gastar **recorrentemente** a cada noite (teto US$ 0,30/execução ≈ US$ 9,00/mês no máximo; típico ≈ US$ 0,6–1,5/mês) | **PENDENTE** — o agendamento está desativado; ative com `--enable` (§7) **somente** após o "sim" |

Citação da autorização recebida pelo agente F5-10 (Agent Teams), em
**2026-12-05 ~00:56 BRT**: *"O titular autorizou o roadmap e o gasto de até
US$ 0,30 por execução da suíte real. Você PODE: instalar o serviço no Mac
(LaunchDaemon no padrão `ssh -T <user>@127.0.0.1` com chave dedicada + forced
command, como os serviços `mac-kluser-web`/`ai-memory`), rodar **UMA** execução
real de prova e gerar o relatório. Gasto recorrente noturno NÃO está autorizado
automaticamente: instale o serviço de forma desativada/pausada (…) e documente o
passo exato de ativação; registre isso como decisão pendente do titular."*

A prova real desta tarefa (§6) é a **única** execução paga; nenhuma chamada
paga foi feita antes dela, e o agendamento ficou **desligado** ao fim.

### 1.4 `--ref`: sempre `main`

O serviço roda **exclusivamente** de `origin/<ref>` do **clone dedicado e fixo**
`$STATE/live/repo` (HEAD destacado), nunca do clone de desenvolvimento nem de
`dsh-plugin-btw.worktrees` (o plist e o wrapper instalado têm **0 ocorrências**
de `dsh-plugin-btw.worktrees`). `ref` fica em `$STATE/live/ref` e é `main`; o
`--check` dá **WARN** enquanto `ref ≠ main` — `--ref <branch>` existe só para
uma validação pré-merge explícita e provisória; reaplique `--apply` (sem `--ref`)
depois do merge.

## 2. Operação

```bash
# (Acer) plano: imprime fuso/horas, plist, linha do authorized_keys, arquivos e sudo — NÃO altera nada
scripts/live/install-nightly.sh --plan

# (Acer) instalar/atualizar (idempotente; a 2ª execução só imprime OK)
scripts/live/install-nightly.sh --apply \
  --ref main --mode run --hour-utc 05:17 --key-var OPENROUTER_API_KEY

# (Acer) saúde: 6 seções (estado/clone, wrapper/chave, plist, launchd, SSH-local, última execução)
scripts/live/install-nightly.sh --check ; echo "check=$?"

# (Acer) forçar UMA execução agora (gasta!) — ou --dry para custo zero
scripts/live/install-nightly.sh --run-now
scripts/live/install-nightly.sh --run-now --dry

# (Acer) últimas 7 execuções, alertas 7d e mediana do K2 (10 últimas reais)
scripts/live/install-nightly.sh --status

# (Acer) pausar / reativar / rollback
scripts/live/install-nightly.sh --disable      # bootout + disable + marcador live/disabled
scripts/live/install-nightly.sh --enable       # gasto recorrente: só com o HITL nº 2
scripts/live/install-nightly.sh --uninstall    # remove plist + linha da chave (dados ficam)
scripts/live/install-nightly.sh --uninstall --purge   # remove também a chave e o wrapper

# (Mac, à mão — o wrapper instalado)
bin=/Volumes/Ext2TB/State/dsh-plugin-btw/live/bin/nightly.sh
"$bin" status                                  # modo local/teste
sudo launchctl print system/com.ondokai.dsh-btw-nightly | grep -E 'state =|last exit code|next run'
```

O `install-nightly.sh` aceita também os aliases `--install` (= `--apply`) e
`--dry-run` (= `--plan`). **Nada do serviço é editado à mão**: o plist e o
wrapper instalado são gerados/conferidos por sha256 pelo instalador.

### 2.1 O que o wrapper faz (modos)

| Modo | O que roda | Custo |
|---|---|---|
| `run` | preflight da chave (presença) → fetch/checkout/install → **`pnpm run check` offline** → `with-keys.mjs --key-env <NOME> -- run-live.mjs --scheduled --report … --log …` | pago (teto US$ 0,30) |
| `dry` | fetch/checkout/install → `run-live.mjs --scheduled --dry-run` (mock do checkout) | **zero** |
| `status` | `node=`, `pnpm=`, `ref=`, `key=set|missing`, `fda=ok|denied`, `git=ok|denied`, `dsh=built|stale|missing`, `last=<ts> result=<r> exit=<n>`, `alerts7d=<n>` | zero |

Regras de segurança/custo do wrapper:

- **Forced command** só aceita `SSH_ORIGINAL_COMMAND ∈ {run, dry, status}`;
  qualquer outro comando ⇒ **exit 2 sem executar nem criar nada**. Em *modo
  local/teste* (argumento `$1`) as variáveis `NIGHTLY_STATE`, `NIGHTLY_REPO`,
  `NIGHTLY_NO_FETCH` e `NIGHTLY_LOCK_MAX_AGE` são honradas; sob o *forced
  command* são **descartadas** (o cliente SSH nunca consegue passar `$1`).
- **Preflight antes de gastar**: sem a chave (`$STATE/live/keyvar` ou
  `DSH_LIVE_KEY_VAR`) ⇒ `result=preflight`, exit **2**, alerta local e **nenhum
  relatório**. Verifica só *presença*, nunca lê/imprime o valor.
- **Lock** atômico (`mkdir $STATE/live/lock`): concorrente com lock recente ⇒
  `result=busy`, exit **7**, **sem** alerta; lock mais velho que 180 min é
  quebrado com aviso.
- **`pnpm run check` antes da suíte paga** (modo `run`): vermelho ⇒
  `result=offline-red`, exit **1**, alerta, **nada gasto**.
- **`--scheduled`**: pular a suíte é erro (exit 2) — o wrapper nunca transforma
  "sem chave / sem cenários" em verde.
- Saída do runner vai para `logs/<ts>.out` e é repassada ao stdout do wrapper;
  a última linha é o `LIVE_RESULT` (contrato da F5-03).
- Toda execução (menos `busy`) grava **uma** linha em `history.jsonl` (só
  métricas) e, se o exit ≠ 0, um alerta local `alerts/FAILED-<ts>.txt` — nunca
  notificação externa. Rotação: 30 relatórios, 30 dias de logs, 90 dias de
  alertas; o log do launchd é truncado acima de 1 MiB.
- Nada de segredo em arquivo: `$STATE/live/keyvar` guarda só o **nome** da
  variável; o valor entra pela sessão (`.zshenv`) e vai ao filho pelo
  `with-keys.mjs` (allowlist da F5-10/F1-10).

## 3. Como ler o relatório

### 3.1 Linha final `LIVE_RESULT` (contrato da F5-03)

```text
LIVE_RESULT mode=<real|dry|skipped> result=<pass|fail|inconclusive|aborted-cost|skipped|leak|config>
  exit=<0-5> cost_usd=<0.0000> requests=<n> scenarios=<n> k2_median=<0.000|na>
  peak=<true|false|na> report=<caminho|none>
```

**Sucesso do job** = `result=pass` **e** exit 0 (com `--scheduled`,
`skipped` nunca aparece: vira exit 2).

### 3.2 Códigos de saída e o que fazer

| exit | `result` | Significado | Ação |
|---|---|---|---|
| **0** | `pass` (ou `skipped` fora de `--scheduled`) | tudo verde | nada |
| **1** | `fail` | asserção/relatório/execução "vazia" (anti falso-verde) | leia relatório + log; é regressão provável |
| **1** | `offline-red` (só wrapper) | `pnpm run check` vermelho **antes** de gastar | corrija a regressão; nada foi gasto |
| **2** | `config` / `preflight` | opt-in/chave/DSH_CHECKOUT/ref/clone/teto inválidos | corrija a causa; **nada** foi gasto |
| **3** | `inconclusive` | provedor não entregou / sem veredito / timeout | **não é regressão**; repetir na próxima noite |
| **4** | `aborted-cost` | teto de gasto atingido (aborto a 90 %) | alerta de orçamento; investigue antes de repetir |
| **5** | `leak` | valor da chave achado em artefato (runner apaga) | **incidente de segredo**; não repita sem investigar |
| **7** | `busy` (só wrapper) | outra execução segura o lock | nenhum alerta; nada a fazer |
| — | `crash` (só wrapper) | runner morreu sem `LIVE_RESULT` | leia o `launchd.log` e o log do runner |

### 3.3 Campos do relatório `dsh-btw-live/1`

O relatório é fechado e só tem métricas (schema completo em
[`f5-live.md` §1.5](./f5-live.md)). Os campos usados pelo histórico do job:

| Campo | Uso no job noturno |
|---|---|
| `result` / `exit` | veredito; entram em `history.jsonl` e no alerta |
| `totalCostUsd` | custo medido (deve ser ≤ `ceilingUsd` = 0,30) |
| `requests` / `scenariosRun` | pisos anti falso-verde (≥ 8 req, ≥ 3 cenários em modo real) |
| `k2.median` | hit-rate de cache (alvo ≥ 0,90); o `--status` mostra a **mediana das últimas 10 execuções reais** |
| `peak` | `true` se caiu na janela de pico (preço dobra) |
| `mode` | `real` (pago) ou `dry` (mock) |
| `startedAt` / `durationMs` | data/hora e duração |

`k2Median` no histórico é `null` em `dry`; o `--status` ignora execuções dry no
cálculo do K2. **K2 é estatístico**: com `n < 10` execuções reais a mediana é
informativa (`--status` avisa "amostra insuficiente"); abaixo de 0,90 dá
**aviso**, não falha do job.

## 4. Custo

| Item | Valor |
|---|---|
| Teto duro por execução | **US$ 0,30** (o runner aborta a 90 %; `DSH_LIVE_MAX_USD` só **baixa**) |
| Típico por noite (F5-03) | **US$ 0,02–0,05** (a execução de aceite custou US$ 0,017531) |
| Pior caso estrutural do perfil | ≈ US$ 0,1298 fora do pico ≈ US$ 0,2597 no pico (cabe no guarda de 90 %) |
| Máximo mensal | ≈ **US$ 9,00** (30 × 0,30); típico ≈ US$ 0,6–1,5/mês |
| Janela-alvo | 05:17 UTC (02:17 local) — fora do pico; se o Mac dormir, o launchd roda ao acordar (`peak` registrado) |

## 5. Solução de problemas

| Sintoma | Causa provável | Solução |
|---|---|---|
| `Erro: … sem acesso a /Volumes/Ext2TB na sessão SSH (fda=denied)` / `Operation not permitted` | interruptor **Remote Login → "Allow full disk access for remote users"** desligado | correção **manual** no Mac (Ajustes → Geral → Compartilhamento → Remote Login → ⓘ). Não dá para contornar por SSH |
| `--check` §5: `Permission denied (publickey)` | chave dedicada ausente/errada, linha do `authorized_keys` removida ou permissões da `~/.ssh` | `--apply` (recria chave + linha, idempotente) |
| `--check` §5: `key=missing` | a variável da chave não é exportada em `~/.zshenv` para sessões não interativas | exporte o **nome** configurado (`--key-var`); valor nunca no repo |
| `--check` §5: `git=denied` | clone dedicado sem credencial para o repositório privado | **NÃO crie credenciais**; use o procedimento da skill `macmini` (`setup-deploy-key.sh`) com o titular e repita `--apply` |
| `--check` §5: `dsh=stale` | checkout do DSH mais novo que o `apps/cli/lib/bin.js` | reconstrua o DSH no Mac quando quiser (a suíte usa o `lib/` existente); é aviso, não falha |
| `--check` §6: `última execução há Xh (> 26 h)` | serviço pausado ou agendamento quebrado | se pausado é esperado (WARN); senão `--run-now`/`--enable` |
| `Erro: execução noturna em curso (lock …)` no `--apply/--disable/--uninstall` | lock recente (< 180 min) | aguarde o fim (≤ 30 min); se o processo morreu, `rmdir $STATE/live/lock` após confirmar que ninguém roda |
| `result=offline-red` | `pnpm run check` vermelho na ref | **nada foi gasto**; corrija a regressão e deixe o gate verde |
| `result=preflight` | chave ausente, `origin/<ref>` inexistente, fetch/install falhou | leia o alerta local e o `launchd.log`; corrija; nada foi gasto |
| `--check` §3: plist difere do renderizado | fuso/horário mudou (horário de verão) ou plist editado à mão | reaplique `--apply` (regenera o plist) |
| `--check` §4: job não carregado | `--disable`/`--uninstall` ou reboot sem persistência | `--enable` (HITL nº 2) ou `--apply` |
| Relatório `totalCostUsd` acima do teto | não deveria acontecer (aborto a 90 %) | incidente: guarde o relatório e reporte (G11) |
| Qualquer ocorrência do **valor** da chave em arquivo/log | vazamento (G3) | apague o artefato, **não** imprima o valor, reporte como incidente (= `leak`, exit 5) |

## 6. Validação (registro)

Tudo executado no **Mac mini** pela worktree da branch
(`feat/f5-10-nightly-job`, via `scripts/remote/mac.sh`/`mac-bg.sh`) em
**2026-12-05**; saídas coladas em §9. `shellcheck` **não está instalado** no Mac
(`command -v shellcheck` → vazio): a prova de sintaxe é `/bin/bash -n` com o
**bash 3.2** do macOS.

### 6.1 Provas gratuitas do wrapper (modo local, estado em diretório de teste)

| # | Prova | Resultado |
|---|---|---|
| P1 | `/bin/bash -n` nos 2 scripts (bash 3.2) | `bash-n-ok` em ambos |
| P2 | comando desconhecido (modo local) | exit **2**, nada criado |
| P3 | `SSH_ORIGINAL_COMMAND=id` (forced command) | exit **2**, nada criado (`CREATED=no`) |
| P4 | `dry` em estado limpo | exit **0** · `LIVE_RESULT mode=dry result=pass exit=0` · relatório `dry-20261205T040358Z.json` com `mode=dry` · **1** linha de histórico · **0** alertas |
| P5 | `status` | `node=v24.19.0 · pnpm=11.23.0 · ref=main · key=missing · fda=ok · git=ok · dsh=built · last=… result=pass exit=0 · alerts7d=0` (sem segredo; `key=missing` porque o nome default é `DEEPSEEK_API_KEY` — depois do `--apply --key-var OPENROUTER_API_KEY`, o §5 do `--check` dá `key=set`) |
| P6 | `DSH_LIVE_FORCE_FAIL=1` + `dry` | exit **1** · `result=fail` · alerta `FAILED-20261205T040435Z.txt` |
| P7 | lock ocupado | exit **7** · `result=busy` · **sem** alerta |
| P8 | lock velho (`touch -t 202001010000`) | aviso `lock antigo (3643265 min > 180 min) — quebrando` e executa: exit **0** |
| P9 | chave ausente em `run` (`DSH_LIVE_KEY_VAR=BTW_NIGHTLY_NO_SUCH_KEY`, estado novo) | exit **2** · `result=preflight` · alerta · **0 relatórios** (nada gasto) |
| P10 | `install-nightly.sh --plan` | rc **0** · `authorized_keys` sha256 igual antes/depois (`698ddd4b…`) · `grep -c dsh-btw-nightly` em `/Library/LaunchDaemons` = **0** antes/depois |

### 6.2 Instalação (HITL nº 1) e idempotência

- `--apply --key-var OPENROUTER_API_KEY --mode run --hour-utc 05:17`
  (2026-12-05 01:07 BRT): diretórios criados, clone dedicado clonado
  (`gh repo clone`, sem credencial nova), chave ed25519 criada e `0600`,
  wrapper `0755` sha256 `f3c44ab0…`, `authorized_keys` regravado (backup
  `.bak-20261205-040721`), plist `root:wheel 644`, job carregado com
  `state=not running`, agendamento **02:17 local = 05:17 UTC**.
- 2.ª execução do `--apply`: **só linhas `OK`** (nenhum `ACT`), incluindo
  "plist byte-idêntico ao renderizado" e "job já carregado; nada a fazer".

### 6.3 Execução real de prova (HITL nº 2 — **uma** execução autorizada)

- 2026-12-05 01:08 BRT (`20261205T040808Z` UTC): `--run-now` →
  `sudo launchctl kickstart system/com.ondokai.dsh-btw-nightly`.
- `LIVE_RESULT mode=real result=pass exit=0 cost_usd=0.0176 requests=14
  scenarios=4 k2_median=0.999 peak=false
  report=/Volumes/Ext2TB/State/dsh-plugin-btw/live/reports/20261205T040808Z.json`
- Relatório `dsh-btw-live/1`: `totalCostUsd=0,017582` ≤ `ceilingUsd=0,30`
  (5,9 % do teto) · `k2.median=0,998787` · `k2.pass=true` · `k3.pass=true` ·
  `zeroWrite=true` · `requests=14` · `scenariosRun=4` · `peak=false`.
- `launchctl print`: `state = not running` · `last exit code = 0` · `runs = 1`.
- Uma linha nova em `history.jsonl` (colada em §9); **0** alertas novos;
  **0** ocorrências do **valor** da chave no relatório, no `.out` e no log do
  runner (contagem `grep -cF`, sem imprimir o valor).

### 6.4 `--check` (6 seções) e `--status`

- Pós-execução: **6 seções sem ERR**, rc **0** — §1 OK (só WARN "HEAD ≠
  origin/main" porque a `main` avançou; a próxima execução atualiza o clone),
  §2 OK, §3 OK (plist byte-idêntico, `plutil -lint`, `root:wheel 644`, sem
  `KeepAlive`, `RunAtLoad=false`, 02:17 local = 05:17 UTC), §4 OK
  (`state = not running`, `last exit code = 0`), §5 OK (`key=set`, `fda=ok`,
  `git=ok`, `dsh=built` **dentro da sessão SSH-local**), §6 OK (`result=pass`,
  há 0 h).
- `--status`: `ref=main` · 7 últimas execuções · `k2_median=0.999 (n=1 < 10 —
  amostra insuficiente, K2 é estatístico)` · `alerts7d=0`.

### 6.5 Forced command e restrição de origem

| Prova | Resultado |
|---|---|
| `ssh -i ~/.ssh/dsh-btw-nightly_ed25519 … -T minim1@127.0.0.1 id` | **rc 2** — o `id` NÃO executa (o wrapper recusa comando fora de `run|dry|status`) |
| mesmo SSH com `status` | **rc 0** (`key=set`, `fda=ok`, `git=ok`, `dsh=built`) |
| `authorized_keys` (linha `dsh-btw-nightly-fda`) | `command="/bin/bash /Volumes/…/live/bin/nightly.sh",restrict,from="127.0.0.1,::1"` · chave `0600` |
| conexão pela LAN (`minim1@192.168.100.93`) com a mesma chave | **rc 255** — a chave não serve fora de `127.0.0.1`/`::1` |
| plist/wrapper/authorized_keys | **0** ocorrências de `dsh-plugin-btw.worktrees` |

### 6.6 Rollback e estado final

- `--uninstall`: `job descarregado` · `plist removido` · linha da chave removida
  (backup `.bak-20261205-041232`) · chave/wrapper/dados preservados.
- `--check` depois do rollback: **rc 1** com `plist ausente … (não instalado)`,
  `linha … ausente em authorized_keys`, `job não carregado` e `SSH-local
  status falhou (rc=255)`; **relatórios = 1 e histórico = 1 preservados**.
- `--apply` de novo: reinstala e o `--check` volta a **rc 0**.
- **Estado final PAUSADO**: `--disable` → `bootout` + `disable` + marcador
  `paused 2026-12-05T04:12:47Z`; `sudo launchctl print …` →
  `Could not find service`; `sudo launchctl print-disabled system` →
  `"com.ondokai.dsh-btw-nightly" => disabled`; plist continua instalado;
  relatórios/histórico preservados. `--apply` com o serviço pausado **não
  reativa** ("serviço PAUSADO … agendamento continua desligado"). **Nenhum
  gasto recorrente acontece nesse estado** — a ativação é o passo pendente do
  titular (§1.3/§7).

### 6.7 Suíte padrão

`DSH_CHECKOUT=/Volumes/Ext2TB/Projects/deepseek-harness pnpm run check:all` na
worktree da branch **após o merge da `main`** (HEAD `e5e8f7c` da main + esta
branch): verde — **966 + 22 + 99 + 184** testes, 0 falhas;
`check-lib: lib/ == build fresco`, `check:typert` 7 artefatos em dia, client
bundle OK, `CHECKALL=0`. Saída colada em §9.

## 9. Saídas coladas (verbatim, sem segredos)

Provas gratuitas (Mac mini, estado em `/Volumes/Ext2TB/tmp/nightly-t1` e `-t2`):

```text
=== A1: comando desconhecido (modo local) ===
Erro: comando não permitido: 'bogus' — Solução: o forced command só aceita run, dry ou status
A1_rc=2
=== A2: SSH_ORIGINAL_COMMAND=id (forced command) ===
Erro: comando não permitido: 'id' — Solução: o forced command só aceita run, dry ou status
A2_rc=2
CREATED=no
=== A3: dry (estado limpo) ===
fetch/checkout/pnpm install pulados (NIGHTLY_NO_FETCH=1)
dry: execução de custo zero (llm-mock-server; sem chave)
offline: pass (tests=86 pass=86 fail=0 skipped=0)
LIVE_RESULT mode=dry result=pass exit=0 cost_usd=0.0000 requests=15 scenarios=4 k2_median=na peak=false report=…/live/reports/dry-20261205T040358Z.json
A3_rc=0
reports: dry-20261205T040358Z.json
alerts_count=0
history_lines=1
{"ts":"20261205T040358Z","mode":"dry","ref":"main","commit":"1b8c3f39bdf2f4c19a5f8951cebb0c7eb373bdd3","result":"pass","exit":0,"costUsd":0,"requests":15,"k2Median":null,"peak":false,"report":"…/live/reports/dry-20261205T040358Z.json"}
report_mode=dry report_result=pass
=== A4: status ===
node=v24.19.0 / pnpm=11.23.0 / ref=main / key=missing / fda=ok / git=ok / dsh=built
last=20261205T040358Z result=pass exit=0
alerts7d=0
=== A5: DSH_LIVE_FORCE_FAIL=1 ===
LIVE_RESULT mode=dry result=fail exit=1 …
alerta local: …/live/alerts/FAILED-20261205T040435Z.txt
A5_rc=1
=== A6: lock ocupado ===
outra execução em curso (lock de 0 min) — result=busy exit=7
A6_rc=7
=== A7: lock velho (quebrado) ===
aviso: lock antigo (3643265 min > 180 min) — quebrando …/live/lock
LIVE_RESULT mode=dry result=pass exit=0 …
A7_rc=0
=== B1: chave ausente em run (estado NOVO) ===
Erro: a chave da API não está presente: variável BTW_NIGHTLY_NO_SUCH_KEY ausente/vazia no ambiente do wrapper — Solução: exporte BTW_NIGHTLY_NO_SUCH_KEY em ~/.zshenv (o wrapper só checa presença; nunca imprima o valor)
alerta local: …/live/alerts/FAILED-20261205T040557Z.txt
B1_rc=2
B1_reports=0
```

`--apply` idempotente (2.ª execução — só `OK`):

```text
  OK   clone dedicado /Volumes/Ext2TB/State/dsh-plugin-btw/live/repo
  OK   git fetch origin/main
  OK   ref instalada: main
  OK   keyvar instalado: OPENROUTER_API_KEY
  OK   chave 0600
  OK   wrapper em dia (/Volumes/Ext2TB/State/dsh-plugin-btw/live/bin/nightly.sh)
  OK   linha dsh-btw-nightly-fda presente e correta
  OK   plist instalado e byte-idêntico ao renderizado
  OK   job já carregado; nada a fazer (idempotente)
  OK   state=not running (agendado para run em hora local)
```

Execução real (`--run-now`) e `launchctl print`:

```text
== resultado
LIVE_RESULT mode=real result=pass exit=0 cost_usd=0.0176 requests=14 scenarios=4 k2_median=0.999 peak=false report=/Volumes/Ext2TB/State/dsh-plugin-btw/live/reports/20261205T040808Z.json
report=/Volumes/Ext2TB/State/dsh-plugin-btw/live/reports/20261205T040808Z.json
cost guard: teto US$ 0,30 (exit 4 = aborted-cost)
    state = not running
    last exit code = 0

$ sudo launchctl print system/com.ondokai.dsh-btw-nightly | grep -E 'state =|last exit code|program =|runs ='
	state = not running
	program = /usr/bin/ssh
	runs = 1
	last exit code = 0
```

Relatório (`dsh-btw-live/1`, somente métricas):

```text
{"schema":"dsh-btw-live/1","mode":"real","result":"pass","exit":0,
 "totalCostUsd":0.017582,"ceilingUsd":0.3,"requests":14,"scenariosRun":4,
 "k2median":0.998787,"k2pass":true,"k3pass":true,"zeroWrite":true,"peak":false}
```

Histórico (uma linha nova, só métricas):

```text
{"ts":"20261205T040808Z","mode":"real","ref":"main","commit":"150d5ed49f2be9c59ae25e9e61e480cbb6b6848f","result":"pass","exit":0,"costUsd":0.017582,"requests":14,"k2Median":0.998787,"peak":false,"report":"…/reports/20261205T040808Z.json"}
```

`--check` final (pausado; WARN esperado na §4) e serviço pausado:

```text
== 4. launchd
  WARN serviço PAUSADO intencionalmente (--disable): sem agendamento ativo; ative com --enable
== 6. Última execução (< 26 h)
  OK   última execução há 0h: ts=20261205T040808Z result=pass exit=0
  OK   result=pass
== Resumo
  OK   6 seções sem ERR (WARN/ACT aceitáveis)
CHECK_FINAL_RC=0

$ sudo launchctl print system/com.ondokai.dsh-btw-nightly
Bad request.
Could not find service "com.ondokai.dsh-btw-nightly" in domain for system
$ sudo launchctl print-disabled system | grep dsh-btw-nightly
		"com.ondokai.dsh-btw-nightly" => disabled
$ cat /Volumes/Ext2TB/State/dsh-plugin-btw/live/disabled
paused 2026-12-05T04:12:47Z
```

Forced command / canary:

```text
$ ssh -F /dev/null -i ~/.ssh/dsh-btw-nightly_ed25519 … -T minim1@127.0.0.1 id
Erro: comando não permitido: 'id' — Solução: o forced command só aceita run, dry ou status
forced_id_rc=2
$ ssh … -T minim1@127.0.0.1 status
node=v24.19.0 / pnpm=12.15.0 / ref=main / key=set / fda=ok / git=ok / dsh=built
last=20261205T040808Z result=pass exit=0
alerts7d=0
forced_status_rc=0
$ ssh … -T minim1@192.168.100.93 status   # LAN, fora do loopback
fora_do_127_0_0_1_rc=255

canary (contagem apenas, valor nunca impresso):
20261205T040808Z.json key_occurrences=0
20261205T040808Z.out   key_occurrences=0
20261205T040808Z.log   key_occurrences=0
```

`check:all` (Mac, após o merge da `main`):

```text
$ pnpm run check:all
$ pnpm run check && pnpm run test:compat:range && pnpm run lint:banned && pnpm run test:contract && pnpm run test:dsh
$ pnpm run build && pnpm run check:client-bundle && pnpm test && pnpm run check:lib && pnpm run check:typert
…
OK dsh-btw-sidecar client bundle: 289.3 KiB, requires: react, react/jsx-runtime, zod
check-lib: lib/ == build fresco
check:typert: 7 artefatos em dia (bytes idênticos, sem caminho absoluto)
…
ℹ tests 966 · ℹ pass 966 · ℹ fail 0 · ℹ skipped 0
ℹ tests 22  · ℹ pass 22  · ℹ fail 0 · ℹ skipped 0
ℹ tests 99  · ℹ pass 99  · ℹ fail 0 · ℹ skipped 0
ℹ tests 184 · ℹ pass 184 · ℹ fail 0 · ℹ skipped 0
CHECKALL=0
```
