# Integração do `/btw` em TUI/CLI (superfícies não-Web)

> Guia para autores de TUI, CLI e harnesses headless que querem oferecer a
> **pergunta lateral** do `dsh-btw-sidecar` sem a UI Web/Desktop (N1; ADR-09;
> ROADMAP F4-01/F4-05). A fonte da verdade dos tipos é
> [`src/shared/api.ts`](../src/shared/api.ts); a forma do fio é
> [`src/shared/wire.ts`](../src/shared/wire.ts).

## 1. Visão geral: quando usar `ctx.btw`, gatilho Web e fallback

O `/btw` é uma pergunta **efêmera e sem ferramentas** sobre a sessão-pai: ela
herda o prefixo do pedido (system, `tools`, `toolHistory`) e monta um sufixo —
por isso preserva o KV-cache (R3) — e **não escreve nada** no log da sessão-pai
(R2/G7).

| Superfície | O que acontece | Recomendação |
|---|---|---|
| **Web/Desktop** | a UI do plugin registra o gatilho `/btw` no compositor (`ui-input-trigger`) e desenha o cartão | use o plugin como está; nada a integrar |
| **TUI/CLI/harness headless** | a UI/CLI **chama `ctx.btw`** (serviço Cordis público, F4-01) e renderiza os chunks | **caminho recomendado** deste guia |
| **Cliente SDK** | o `run()` do SDK só roteia `/compact`, `/permission`, `/plan` e `/goal`; um comando de terceiro vira prompt comum | um cliente SDK **não** alcança `ctx.btw`; o consumidor é um plugin Host (ver §13) |
| **Fallback opt-in** | o Host registra um comando `/btw` em `ctx.commands`; o `CommandRuntime` grava `command/run`/`command/done` no log do pai | desligado por padrão; **viola o R2 por design** (§12) |

`ctx.btw` é o serviço público (`BtwApi`): `ask`, `list`, `clear`, `promote`,
`status`. Ele compartilha o MESMO núcleo/gerador de chunks do Remote, sem
transporte e sem gravar na sessão.

## 2. Compatibilidade e versões

- **`engines.dsh`**: `>=0.2.3-alpha.2 <0.3.0-0` ([`package.json`](../package.json)).
  O DSH é alvo móvel; a matriz medida está em [COMPATIBILITY.md](COMPATIBILITY.md).
  O `plugin add` recusa um DSH fora da faixa com `incompatible-version` (a CLI imprime a
  exceção exata `allow-version … --accept-risk` para um caso consciente).
- **`status().compat`**: `'ok'` quando todos os *seams* essenciais existem;
  `'degraded'` quando algum falta. Em `degraded`, `ask()` devolve um único chunk
  terminal `error` com `code: 'btw/compat'` — **nunca** lance nem ignore.
- **`status().apiVersion`**: hoje `1`. Campos novos são compatíveis; remoção ou
  renomeação exige `apiVersion` novo (§14).
- **Serviço opcional**: em código que pode rodar sem o plugin, use
  `ctx.get('btw')` (pode ser `undefined`) em vez de exigir o `inject`. Com
  `inject = ['btw']` o Cordis só ativa o seu plugin quando o serviço existe.

## 3. Instalação no perfil da sua TUI/CLI

Instale a **versão exata** no perfil que a sua superfície usa:

```sh
dsh plugin --profile <perfil> add dsh-btw-sidecar@<versão exata>
```

- o DSH resolve o pacote pelo manifesto e aplica a camada de bundle
  (`cordis.patch.yml`) do plugin no perfil;
- **Desktop é manual**: o perfil `desktop` é gerenciado pelo app Electron; siga
  o caminho de instalação do Desktop e reinicie-o;
- a instalação no perfil **não** liga o fallback em `ctx.commands` — ele é
  opt-in (§12).

## 4. Consumir `ctx.btw` (o contrato)

O consumidor declara `inject = ['btw']` e usa os tipos públicos. Para a
augmentação de `Context` valer, importe o tipo do pacote:

```ts
import type {} from 'dsh-btw-sidecar'
```

O bloco abaixo é **verbatim** de
[`types/consumer-fixture.ts`](../types/consumer-fixture.ts) (ele é compilado
pelo `typecheck` do projeto, nunca executado): copie-o e adapte.

```ts
// BEGIN consumer-snippet
import type {} from '../src/index.ts'
import type { BtwErrorCode, BtwChunk } from '../src/shared/api.ts'
import type { Context } from '@deepseek-ai/cordis'

/** Plugin de TUI/CLI: o serviço público é injetado pelo Cordis. */
export const inject = ['btw']

/** `true` para o chunk terminal (o consumidor para de ler depois dele). */
export function isTerminal(chunk: BtwChunk): boolean {
  return chunk.kind === 'done' || chunk.kind === 'error'
}

/**
 * Consome UMA pergunta lateral e devolve a resposta final.
 * @param ctx - contexto do plugin de TUI/CLI (com `ctx.btw`).
 * @param sessionId - sessão-pai viva.
 * @param question - pergunta lateral.
 * @param signal - `AbortSignal` do consumidor (cancela a pergunta).
 * @returns a resposta final (`''` quando não houve `text-delta`/`done`).
 */
export async function askOnce(
  ctx: Context,
  sessionId: string,
  question: string,
  signal: AbortSignal,
): Promise<string> {
  let answer = ''
  for await (const chunk of ctx.btw.ask(sessionId, question, { signal })) {
    switch (chunk.kind) {
      case 'text-delta':
        answer += chunk.text
        break
      case 'done':
        answer = chunk.exchange.answer
        break
      case 'error':
        throw new Error(`${chunk.code}: ${chunk.message}`)
      default:
        // NÃO faça switch exaustivo: kinds novos no fio são compatíveis.
        break
    }
  }
  return answer
}

/** Fotografia da API pública para a barra de estado da TUI/CLI. */
export interface BtwTuiSnapshot {
  readonly apiVersion: number
  readonly compat: 'ok' | 'degraded'
  readonly fallbackRegistered: boolean
  readonly total: number
  readonly lastAnswer: string | undefined
}

/**
 * Lê `status`/`list` e usa `clear` quando o fio está vazio (tecla "x" da TUI).
 * @param ctx - contexto do plugin de TUI/CLI (com `ctx.btw`).
 * @param sessionId - sessão-pai.
 * @returns o snapshot da barra de estado.
 */
export function tuiSnapshot(ctx: Context, sessionId: string): BtwTuiSnapshot {
  const status = ctx.btw.status(sessionId)
  const exchanges = ctx.btw.list(sessionId)
  if (exchanges.length === 0) ctx.btw.clear(sessionId)
  return {
    apiVersion: status.apiVersion,
    compat: status.compat,
    fallbackRegistered: status.fallbackCommand.registered,
    total: exchanges.length,
    lastAnswer: exchanges.at(-1)?.answer,
  }
}

/**
 * Promove a última troca a subagente (tecla "f"); `undefined` sem troca.
 * A promoção rejeita com `Error & { code: BtwErrorCode }` — o consumidor
 * apresenta `error.code`/`error.message` e NÃO repete sozinho.
 * @param ctx - contexto do plugin de TUI/CLI (com `ctx.btw`).
 * @param sessionId - sessão-pai viva.
 * @param signal - reservado (a promoção tem `AbortController` próprio).
 * @returns `{ childId, name }` do subagente, ou `undefined` sem troca.
 */
export async function promoteLast(
  ctx: Context,
  sessionId: string,
  signal: AbortSignal,
): Promise<{ readonly childId: string; readonly name: string } | undefined> {
  const last = ctx.btw.list(sessionId).at(-1)
  if (last === undefined) return undefined
  try {
    return await ctx.btw.promote(sessionId, last.id, { signal })
  } catch (error) {
    const code = (error as Error & { code?: BtwErrorCode }).code
    throw new Error(`promoção recusada (${code ?? 'btw/internal'}): ${(error as Error).message}`)
  }
}
// END consumer-snippet
```

Resumo da semântica (a documentação completa está em
[`src/shared/api.ts`](../src/shared/api.ts)):

- **`ask(sessionId, question, options?)`** devolve `AsyncIterable<BtwChunk>`; o
  corpo só roda no primeiro `next()`. **Nunca lança por falha esperada**: toda
  falha vira o ÚNICO chunk terminal `{ kind: 'error', code, message,
  retryable }`. `options.signal` cancela; `options.sideHistory` só é necessário
  quando a SUA superfície é dona do fio (sem ele, o STORE interno é dono e o
  `list()` reflete as trocas concluídas);
- **`list(sessionId)`**: trocas guardadas (cópia congelada, mais antiga → mais
  nova); `[]` sem fio;
- **`clear(sessionId)`**: descarta o fio e aborta trocas em voo — nunca lança;
- **`promote(sessionId, exchangeId)`**: promoção `f` a subagente (§10) — é o
  único método que **rejeita** (`Error & { code: BtwErrorCode }`);
- **`status(sessionId?)`**: fotografia síncrona (`enabled`, `compat`, `busy`,
  `persistence`, `promotion`, `history`, `promotionDelivery`, `apiVersion`,
  `fallbackCommand`); nunca lança.

## 5. Renderização dos `BtwChunk`

Trate o stream como **extensível**: **nunca** faça `switch` exaustivo (um
`kind` novo é compatível e um `default` silencioso é o comportamento correto).

| `kind` | Conteúdo | Como renderizar |
|---|---|---|
| `accepted` | `exchangeId`, `openTurn`, `route` | abre o painel/aba; mostra a rota (`provider/model`) |
| `reasoning-delta` | `text` | opcional: área de raciocínio recolhida (nunca no corpo da resposta) |
| `text-delta` | `text` | acrescenta ao corpo da resposta (streaming) |
| `status` | aditivo previsto pela F4-03 (indicador de retry do Host) | se aparecer, mostre “aguardando o provedor…” e continue lendo |
| `degraded` | `reason: 'tool-call-attempt' \| 'max-tokens'` | aviso discreto; ofereça a promoção `f` (§10) |
| `usage` | `inputTokens`, `cacheReadTokens`, `cacheWriteTokens`, `outputTokens`, `cacheHitRatio`, `costUsd` | rodapé do painel (hit-ratio/custo quando disponíveis) |
| `done` | `exchange` (troca completa) | estado final; **pare de ler** |
| `error` | `code`, `message`, `retryable` | mostra `code`/`message`; botão manual de “tentar de novo” (§7) |

Regra: pare no chunk **terminal** (`done`/`error`). `done.exchange.answer` é a
resposta completa; `text-delta` serve para o efeito de digitação.

## 6. Cancelamento

- passe um `AbortSignal` seu (`AbortController.abort()`); o Host aborta a
  tentativa em curso e termina o stream com o chunk terminal `error`
  `{ code: 'btw/aborted' }` — ou o iterador acaba sem chunk terminal (aceite as
  duas rotas e trate `done` como ausência de resposta);
- **nunca lança por abortar**; o tempo até o término é < 1 s (medido no E2E da
  F4-05: ~14 ms);
- a tecla/atalho de cancelar deve ser **local** à sua UI: nunca envie
  `command/run` para cancelar (isso escreveria na sessão-pai);
- cancelar não “envenena” o serviço: um novo `ask()` pode começar em seguida
  (o slot é liberado no `finally`).

## 7. Política de erros

Códigos estáveis (`BtwErrorCode`): `btw/no-header`, `btw/subagent-unsupported`,
`btw/busy`, `btw/too-long`, `btw/aborted`, `btw/provider`, `btw/invalid-request`,
`btw/compat`, `btw/disabled`, `btw/internal`.

- **`retryable`** diz se um novo `ask()` (manual, por ação do usuário) pode
  funcionar; **não repita sozinho** — o Host já faz o retry próprio **antes do
  primeiro chunk** (allowlist de código de provedor, teto de tentativas). Repetir
  de fora duplicaria custo e poderia duplicar o pedido lateral;
- `btw/no-header`: o pai ainda não enviou nenhum pedido, então não há prefixo de
  cache a preservar — espere o 1.º turno e ofereça “tentar de novo”;
- `btw/busy`/`btw/too-long`: erros de uso (§9), não são “problema de rede”;
- se a F4-03 estiver integrada, o stream pode trazer chunks `status` (ex.:
  `{ retrying: … }`) antes do terminal: use-os para mostrar o estado, não para
  decidir retry; o chunk de erro pode então trazer também `reason` (ex.:
  `'rate-limit'`) — mostre-o como detalhe do diagnóstico, sem mudar a decisão de
  retry (que continua sendo do Host + botão manual);
- sempre mostre `code` + `message` e um botão **manual** de nova tentativa.

## 8. O que NÃO fazer

- **Não** use `ctx.commands`/`commands.execute('/btw …')` no caminho quente: o
  `CommandRuntime` grava `command/run`/`command/done` no log do pai (RC-14) —
  use `ctx.btw` (§1);
- **não** passe `sessionId` de subagente (`ask` recusa com
  `btw/subagent-unsupported`; a config `allowSubagentSessions` existe mas não é
  para uma TUI) nem de uma sessão que não está VIVA (o Host recusa com
  `btw/invalid-request`); não invente ids;
- **não** chame `ctx.llm` direto nem monte `system`/`tools`/histórico: o Host
  espelha o prefixo do pai por você (R3/G6) e mudar qualquer coisa no prefixo
  mata o cache;
- **não** grave a resposta na sessão (`session.append`, `agent.inject`, eventos
  novos): ela é efêmera (R2/G7); a promoção `f` (§10) é a ÚNICA escrita
  permitida, e por ação explícita do usuário;
- **não** use `crypto.randomUUID` em HTTP de LAN — indefinido fora de contexto
  seguro (RC-38/N6); o Host já gera `clientRequestId` com `crypto.getRandomValues`;
- **não** faça `switch` exaustivo sobre `chunk.kind` (§5).

## 9. Concorrência e limites

- **1 pergunta ativa por sessão-pai** (`limits.maxActivePerSession = 1`); uma
  segunda tentativa concorrente recebe `btw/busy` (retryable: `false` — espere a
  atual terminar, não faça poll agressivo);
- até `limits.maxActiveGlobal = 4` no total do processo;
- `limits.maxQuestionChars = 8000`: acima disso ⇒ `btw/too-long` antes de
  qualquer chamada ao provedor;
- teto de duração do pedido (`limits.watchdogMs`, 10 min) ⇒ terminal
  `btw/aborted`;
- o `list()` é a sua fila local de histórico (anel `history.maxExchanges = 20`).

## 10. Promoção a subagente (`f`)

`promote(sessionId, exchangeId, options?)` promove a troca a um subagente **fork
do pai** (ADR-10; F3-04): o filho herda contexto e tem `approval: never` (ele
não abre canal de aprovação). É a **única escrita na sessão-pai** (R8) e só pode
ser disparada por ação explícita do usuário (ex.: tecla “f”).

- o método **rejeita** com `Error & { code: BtwErrorCode }` (`btw/disabled` sem
  promotor; `btw/invalid-request` para troca/sessão inválida);
- `status().promotion` informa `'available' | 'unavailable'` — esconda a tecla
  quando indisponível;
- o `signal` NÃO cancela a promoção (o filho tem `AbortController` próprio).

## 11. Pseudo-código de uma TUI

Inspirado em `src/dsh-adapter/sideQuestion.ts` do `ccch1mneyyy/dsh-TUI`: a TUI
monta o pedido por conta própria e **só renderiza chunks** — aqui, ela também
delega o pedido ao Host.

```ts
import type {} from 'dsh-btw-sidecar'

export const inject = ['btw']

/** Tecla "?" do usuário: abre o painel e consome o stream. */
export async function openSideQuestion(ctx: Context, sessionId: string, question: string, ui: Tui) {
  const controller = new AbortController()
  ui.onKey('escape', () => controller.abort())
  ui.panel.open('btw', { question })

  let answer = ''
  try {
    for await (const chunk of ctx.btw.ask(sessionId, question, { signal: controller.signal })) {
      switch (chunk.kind) {
        case 'accepted':
          ui.panel.setState('streaming')
          ui.panel.setRoute(chunk.route)
          break
        case 'text-delta':
          answer += chunk.text
          ui.panel.append(chunk.text) // efeito de digitação
          break
        case 'usage':
          ui.panel.setUsage(chunk.usage) // hit-ratio/custo
          break
        case 'degraded':
          ui.panel.warn(`resposta degradada: ${chunk.reason}`)
          break
        case 'done':
          answer = chunk.exchange.answer
          ui.panel.setState('done')
          return answer
        case 'error':
          ui.panel.error(`${chunk.code}: ${chunk.message}`, { retryable: chunk.retryable })
          return answer
        default:
          break // NUNCA switch exaustivo: kinds novos são compatíveis
      }
    }
  } catch (error) {
    // O contrato promete não lançar; isto é rede de segurança da SUA UI.
    ui.panel.error(String(error))
  }
  return answer
}

/** Tecla "x": descarta o fio local; tecla "f": promove a última troca. */
export function tuiActions(ctx: Context, sessionId: string) {
  return {
    clear: () => ctx.btw.clear(sessionId),
    promoteLast: async () => {
      const last = ctx.btw.list(sessionId).at(-1)
      if (last === undefined) return
      await ctx.btw.promote(sessionId, last.id) // rejeita com Error & { code }
    },
  }
}
```

## 12. Fallback opt-in (e por que ele viola o R2)

O fallback existe para superfícies que **não conseguem** chamar `ctx.btw`
(ex.: um cliente que só digita comandos). Ele é **desligado por padrão** e só é
registrado quando `fallbackCommand.enabled: true` **e** o perfil não tem
superfície Web (ver [`src/host/fallback-command.ts`](../src/host/fallback-command.ts)):

```yaml
# config do plugin no perfil (ou overlay --patch do perfil)
- id: dsh-btw-sidecar
  config:
    fallbackCommand:
      enabled: true
      name: btw            # /^[a-z][a-z0-9_-]*$/
      maxResultChars: 4000
      showUsage: false
```

- **efeito no log**: o `CommandRuntime` grava `command/run` (SEM `args`, por
  `recordInput: false`) e `command/done.text` com a resposta **na sessão-pai** —
  R2 violado por design; use só se a sua superfície aceitar isso;
- **estados observáveis** (`status().fallbackCommand`): registrado, ou
  `reason: 'disabled' | 'pending-settle' | 'commands-unavailable' |
  'web-surface' | 'name-conflict'`; em `web-surface`/`name-conflict` o Host
  emite UM aviso;
- **inalcançável pelo SDK**: o `run()` do SDK não roteia comandos de terceiro;
- **custo/privacidade**: a resposta fica no log persistido da sessão (e pode ser
  enviada ao `session-log-deepseek` conforme a config do Host). Sem o fallback,
  nada disso acontece.

## 13. Como testar a integração

Há um harness headless executável e `keyless` em
[`examples/headless/`](../examples/headless/README.md): um plugin de Host que
consome `ctx.btw` dentro de um turno, um LLM falso (`e2e-mock`) e um driver.

```sh
# 1. driver didático: resposta + usage + zero-write, sem UI e sem chave
node examples/headless/run.mjs --dsh-root /Volumes/Ext2TB/Projects/deepseek-harness   --question "o que mudou?"

# 2. E2E completo (E1–E7); SEM `--` antes da flag (o pnpm 11 o repassa ao script)
pnpm run test:e2e --dsh-root /Volumes/Ext2TB/Projects/deepseek-harness
```

O E2E roda o `dsh` real (`--profile headless --json`, `DSH_HOME` isolado,
`DSH_PERMISSION_MODE=danger-full-access` só no filho descartável) e prova:
`--dump-config` mostra o plugin, o turno do pai conclui, `ask()` responde com
`usage` exato, `seqBefore === seqAfter`/`eventsDuringAsk` vazio (R2), o JSONL
persistido do pai é idêntico ao controle, aborto < 1 s, erro `btw/*` tipado e o
pacote distribuído montado pela camada de bundle. Para integrar o SEU consumidor,
o molde é
[`examples/headless/btw-probe.mjs`](../examples/headless/btw-probe.mjs): a
ferramenta registra o plugin por escopo de agente, chama `ctx.btw.ask` e devolve
o relatório no `final` do headless.

## 14. Versionamento da API pública

- a superfície pública é o **tipo** `BtwApi` de
  [`src/shared/api.ts`](../src/shared/api.ts) + o serviço `ctx.btw`;
- **semver** do pacote + **`apiVersion`** (hoje `1`) de
  `status().apiVersion`;
- **adicionar** campo/método/`kind` é compatível (não muda `apiVersion`) — por
  isso o consumidor nunca faz `switch` exaustivo nem assume campos exatos;
- **remover/renomear** campo/método, ou mudar a semântica de um `kind`, exige
  `apiVersion` novo + nota no `CHANGELOG.md`;
- o `BtwStatus` do FIO (`wire.ts`) é separado do `BtwApiStatus` público: campos
  só-Host (`apiVersion`, `fallbackCommand`) nunca entram no Remote.
