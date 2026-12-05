# ADR-0009 — Estado e superfícies não-web

- **Status:** ✅ Aceito
- **Fonte:** ROADMAP.md §5.1 (`ADR-09`)
- **Status no ROADMAP:** ✅
- **Tarefas afetadas:** F3-01/02, F4-01

## Contexto

RC-14, RC-24.

## Decisão

**Estado e superfícies não-web.** Padrão `persistence: 'memory'`; `'none'`; `'private-jsonl'` **opt-in** (`$DSH_HOME/btw-sidecar/`, 0700/0600, TTL 7 d, máx. 500 registros — **nunca** default: o Claude Code parou de gravar cópia da conversa em disco na 2.1.101); estado **fora do log** (sem `appendPluginRecord`, sem novos tipos de evento). `ctx.btw` é o serviço para TUI/CLI; o *fallback* em `ctx.commands` é **opt-in e desligado por padrão** (grava `command/run`/`command/done` ⇒ viola R2) e documentado como degradação.

## Alternativas

- `persistence: 'memory'` (padrão), `'none'` e `'private-jsonl'` **opt-in**.
- Fallback em `ctx.commands` — **opt-in e desligado por padrão** (grava `command/run`/`command/done` ⇒ viola R2), documentado como degradação.

## Consequências

Decisão firme (✅): as tarefas abaixo já a assumem; qualquer mudança exige atualizar este ADR e reabrir as tarefas afetadas (ROADMAP §5, preâmbulo).

## Regra de troca

Não aplicável — decisão aceita (✅); `private-jsonl` nunca é padrão.

## Tarefas

F3-01/02, F4-01

## Adendo de implementação — F3-02 (2026-12-04)

**A decisão acima fica INALTERADA**: `private-jsonl` continua opt-in e nunca é
o padrão (`memory`). Este adendo só registra como o modo foi implementado e
provado; nenhuma tarefa é reaberta.

- **Implementação:** `src/host/persistence.ts` (`createPrivateJsonlPort`)
  preenche a porta `ThreadPersistencePort` da F3-01; a composição em
  `src/index.ts` só cria a porta quando `persistence === 'private-jsonl'`
  (`memory`/`none` não tocam o disco). `$DSH_HOME` vem de `getHomeDir(ctx)`
  (F1-01), nunca de um caminho fixo.
- **Diretório/formato (D1–D3):** `$DSH_HOME/btw-sidecar/` 0700; um arquivo
  0600 por sessão (`sha256(sessionId)`, 32 hex + `.jsonl`); 1 linha JSON por
  troca (`v:1`, `sessionId` conferido contra o hash do nome); `reasoning`
  **nunca** é persistido; `question`/`answer` passam por `redactSecrets` só na
  cópia de disco (D4; melhor esforço, não é DLP).
- **Retenção (D5):** TTL `privateJsonl.ttlDays` (7 d padrão) e máximo global
  `privateJsonl.maxRecords` (500) com poda por `at` (desempate por `id`),
  relógio injetável e poda periódica de 1 h (scheduler injetável); `save`
  aplica o TTL e agenda a poda quando o total passa do máximo.
- **Segurança do FS (PASSO 3):** leitura `O_NOFOLLOW|O_NONBLOCK` + `fstat` no
  descritor (link/FIFO/diretório/arquivo > 8 MiB são recusados sem bloquear);
  escrita por temporário `wx` 0600 + `fchmod` + `rename`; poda só toca nomes
  `^[0-9a-f]{32}\.jsonl$` e temporários `...\.tmp` com `mtime` > 10 min;
  `win32` é recusado (D6) e a porta degrada para memória com 1 aviso por
  código (D7) — o `ask()` nunca é derrubado.
- **Prova (Mac, HD externo):** `test/unit/persistence.test.ts` (11 casos;
  `pass 11 · fail 0`) e `test/integration/persistence-fs.test.ts`
  (`TMPDIR=/Volumes/Ext2TB/tmp`; `pass 18 · fail 0 · skipped 0`), incluindo o
  *probe* de modos POSIX (falha ruidosa, nunca *skip*), permissões 0700/0600
  sob `umask 000`, *symlink* em `btw-sidecar`/arquivo/temporário com a vítima
  intacta, FIFO/diretório/arquivo gigante recusados em < 2 s, TTL/máximo com
  relógio falso, 50 `save` concorrentes sem `*.tmp`, degradação em diretório
  somente-leitura e canário provando que avisos/logs não têm texto de troca.
  Nenhum teste usa o `~/.dsh` do Mac (`mkdtemp`).

