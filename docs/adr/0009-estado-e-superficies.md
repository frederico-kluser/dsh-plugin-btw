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

## Adendo de implementação — F4-01 (2026-12-05)

**A decisão acima fica INALTERADA**: `ctx.btw` é a superfície para TUI/CLI e o
comando de fallback continua **opt-in, desligado por padrão** e documentado como
degradação que viola o R2. Este adendo só registra como a API pública e o
fallback foram implementados e provados; nenhuma tarefa é reaberta.

- **API pública (`src/shared/api.ts`, §5.3):**
  `BtwApi` (`ask`/`list`/`clear`/`promote`/`status`), `BtwAskOptions`
  (`signal`/`sideHistory`/`clientRequestId`) e `BtwApiStatus` = `BtwStatus` do
  fio + `apiVersion: 1` + `fallbackCommand`. O nome de fio dos Remotes **não
  mudou**: como uma classe não pode ter dois `ask`/`list`, o nome TS dos
  métodos `@Remote` conflitantes virou `remoteList`/`remoteClear`/
  `remoteStatus`/`remotePromote` com `@Remote('list'|'clear'|'status'|
  'promote')`; o descritor Typert continua `btw/*` (`lib/typert.*` gerado no
  Mac). Sem `sessionId`, `status()` devolve `busy: false` e
  `promotion: 'unavailable'`.
- **`sideHistory`:** indefinido ⇒ o STORE é dono do fio (fio lido na admissão,
  troca gravada no anel); definido ⇒ o CHAMADOR é dono (a lista entra no
  sufixo, nada vai ao anel — provado no caso (c) do teste F4-01).
- **Fallback (`src/host/fallback-command.ts`):** estados exatamente
  `disabled` (padrão) → `pending-settle` (antes de `loader.await()`) →
  `commands-unavailable` | `web-surface` | `name-conflict` | registrado; em
  `web-surface` e `name-conflict`, UM aviso `[dsh-btw] fallbackCommand
  ignorado: …`. A detecção é a PRESENÇA de `webApp`/`clientModules`
  (heurística declarada: o Host não vê serviços do Cliente; um perfil Web cujo
  cliente do plugin falhou não ativa o fallback, e um perfil custom que monte
  `clientModules` sem navegador o ativa). **Não existe opção `force`**
  (RC-27/R22).
- **R2 provado por design (caso f):** com o fallback LIGADO e sem superfície
  Web, `CommandRuntime.execute('/btw …')` acrescenta **exatamente**
  `['command/run','command/done']` ao log do pai — `command/run` SEM `args`
  (`recordInput: false`, a pergunta não é duplicada) e `command/done.text` com
  a resposta — porque o `CommandRuntime` grava sempre (RC-14). O caminho
  público (`ctx.btw.ask`) não grava NADA.
- **Config (`fallbackCommand`):** `{ enabled: false, name: 'btw',
  maxResultChars: 4000, showUsage: false }`; `name` casa
  `/^[a-z][a-z0-9_-]*$/`, `maxResultChars` é inteiro 200..100000 e `showUsage`
  booleano (validados por `resolveConfig` e pelo schema Cordis da F3-06; a
  paridade de chaves segue verde).
- **Tipos para consumidores:** `types/consumer-fixture.ts` tem o bloco
  `// BEGIN consumer-snippet … // END consumer-snippet` (compilado pelo
  `typecheck`, nunca executado) e `tsconfig.host.json` passou a incluir
  `types/**`. A geração de `lib/types/**/*.d.ts` a partir de `src/index.ts`
  foi **adiada** (escape hatch do PASSO 7b): a emissão de declaração arrasta
  os tipos internos de `@deepseek-ai/dsh-{agent,llm,session,subagent}`
  (importados por `src/host/dsh-compat.ts`) e o `vendor/schemastery` (`.mjs`
  sem declaração), que consumidores externos não instalam; publicar isso
  quebraria o `import type {} from 'dsh-btw-sidecar'` da F4-05. A limitação
  fica registrada para a F5-06/F5-07 (que já preveem `lib/types/**` *se* o
  build os gerar).
