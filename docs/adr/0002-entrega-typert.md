# ADR-0002 — Entrega — plugin dual Host + Client e Typert Remote em stream

- **Status:** ✅ **Aceito — Plano A** (gerador Typert no mini-workspace) e
  **transporte `(b)`** (`start` unário + `watch` em stream + `cancel`),
  decididos pelo spike **F0-07**
- **Fonte:** ROADMAP.md §5.1 (`ADR-02`)
- **Status no ROADMAP:** 🟡 (Plano A→B) → **atualizado por F0-07**
- **Tarefas afetadas:** **F0-07**, F2-01, F2-02, F2-06, F3-01, F5-07

## Contexto

RC-14, RC-16, RC-26, RC-27, RC-34. O Gateway do DSH só monta descritor
Remote com codecs *strict* (`api/gateway/src/client/index.ts:816-817`), o
despacho *strict* vem do artefato `./typert` registrado pelo loader e, sem
ele, há o fallback **SRC** por marcadores `@Remote` que lê os nomes dos
parâmetros de `Function.prototype.toString` (`api/gateway/src/index.ts:
855-894,1563-1597`). O gerador Typert (`packages/typert/generator`) foi escrito
para o monorepo do DSH: exige `tsconfig.host.json` + `packages/` num ancestral
(`workspace.ts:187-195`) e reconhece os símbolos do protocolo apenas quando o
pacote `@deepseek-ai/dsh-typert-protocol` é do workspace ou declarado num
`declare module` ambiente (`analyzer.ts:2084-2099`). O spike F0-07 mediu os dois
empacotamentos e o transporte num serviço Remote de eco com a mesma forma do
Remote real (`sessionId: string` de topo, Q14).

## Decisão

**Entrega: plugin dual Host + Client; gatilho de cliente + Typert Remote.**
*Sem* comando Host (grava `command/run`/`command/done`), *sem* `commandUi`
(só token nu), *sem* fork/sessão-filha, *sem* rotas HTTP ad-hoc.

**Typert fora do monorepo = resolvido: Plano A.** O build do plugin gera os
artefatos com o MESMO gerador do DSH, num **mini-workspace efêmero** em
`.artifacts/typert-ws/` (`tsconfig.host.json` + `packages/btw-sidecar/`) e um
**stub ambiente do protocolo** (`declare module
'@deepseek-ai/dsh-typert-protocol'`) mapeado por `paths`; os 5 artefatos
(`lib/typert.host.{js,d.ts}`, `lib/typert.remote-client.{js,d.ts,d.ts.map}`)
são **gerados e commitados** pelo Mac (ADR-13), com `gen:typert` encadeado no
início de `build` e `check:typert` (regera e compara byte-a-byte) no `check`.
O Host continua **sem minificação** (o fallback SRC e os nomes de parâmetros
sobrevivem) e o cliente importa `dsh-btw-sidecar/remote` por auto-referência.

**Transporte = `(b)` start unário + `watch` em stream + `cancel`.** O `ask` roda
em segundo plano no Host com buffer por exchange; o cliente lê um `watch`
idempotente (baseline + ao vivo, retomável por `$stream`) e cancela pelo
`cancel` unário. O `(a)` ask em stream único fica como modo degradado.

**O Plano B** (SRC no Host + `createTypertRemoteInfo(spec, z)` manual + teste
de paridade) foi implementado e **também passou**; fica como degradação de
emergência caso um upgrade do DSH quebre o gerador. O **Plano C** (sem Typert)
continua descartado — só por decisão do titular — porque `commands.execute`
viola R2 e rota HTTP própria viola N2.

## Alternativas

- **Plano A — mini-workspace para o gerador Typert.** ✅ escolhido: 5 artefatos,
  `strictRegistered=true` em 10/10 endpoints, M2 íntegro, consumidor
  `tsc --noEmit` = 0, geração 429–1124 ms (teto 60 s), `--check` idempotente.
  Custo: um stub ambiente do protocolo no workspace de geração (seam medido).
- **Plano B — SRC no Host + `createTypertRemoteInfo` manual, com teste de
  paridade.** ✅ também viável (7/7 no teste de paridade, `strictRegistered=false`,
  M2 íntegro, consumidor = 0). Não escolhido: o fio sem codec strict deixa a
  validação de entrada inteiramente no Host e perde o registro/`hasSeen` do
  loader; mantido como degradação.
- **Plano C — não usar Typert, só por decisão do titular.** Não exercitado:
  `commands.execute` grava `command/run`/`command/done` (viola R2) e rota HTTP
  própria perde a autorização por recurso (viola N2).
- Descartados: comando Host (grava `command/run`/`command/done`), `commandUi` (só token nu — RC-27), fork/sessão-filha e rotas HTTP ad-hoc.

## Consequências

- **Positivas**: codecs *strict* no fio gerados do próprio tipo; o loader
  registra/retira o `./typert` junto com o plugin; o cliente ganha declarações
  precisas (`TYPERT_REMOTE.methods['btw/ask']`) sem escrever descritor à mão;
  o transporte `(b)` sobrevive a reload/queda (retomada por baseline) e o
  cancelamento explícito libera buffers ≤ 15 ms.
- **Negativas/custos**: gerar/commitar artefatos e manter o **stub ambiente**
  (cópia parcial do protocolo) em sincronia; `gen:typert` encadeado no build;
  trocar `./typert` exige reiniciar a instância (o loader cacheia o veredito);
  o padrão `(b)` exige buffer + notificação no Host e `$stream` no cliente; a
  UI não pode esperar o 1º token para o ACK (baseline carrega o `accepted`).
- **Riscos residuais**: upgrade do DSH que mude `isTypeMetaSymbol`/protocolo
  quebra a geração (o `check:typert` e o `strictRegistered` no boot pegam cedo);
  `setOffline` não derruba WebSocket já aberto (medição de queda usa
  `ws.close()`).

## Regra de troca

Medível, com os números da F0-07:

- **Transporte**: manter `(b)` enquanto, num E2E de referência (F5-05/F2-09),
  o ACK p95 de `(b)` ficar **≤ ACK p95 de `(a)` + 25 ms**, `(b)`+`$stream`
  retomar **5/5** após queda efetiva da portadora sem duplicatas, `(a)`
  terminar em erro **5/5** na mesma queda e o Host liberar buffers em **≤ 1 s**;
  se qualquer condição falhar, reabrir este ADR e voltar a `(a)`.
- **Plano A → B**: se `gen:typert`/`check:typert` deixarem de passar num
  upgrade do DSH e a correção não for possível em 1 dia, cair para o Plano B
  (`strictRegistered=false` é aceito, com validação de entrada no Host) e
  atualizar este ADR. **Plano C** só por decisão explícita do titular.
- **Reabertura por perda de desempenho**: se o ACK p95 do cartão `/btw` (do
  início do pedido até o `accepted` na UI) passar de **150 ms** (portão K6,
  F5-05), o transporte `(b)` volta a ser comparado com `(a)`.

## Evidência (F0-07)

Spike completo em
[`docs/spikes/typert-out-of-tree.md`](../spikes/typert-out-of-tree.md) e
[`spikes/typert/`](../../spikes/typert/README.md); executado no Mac mini
(`dsh-v0.2.3-alpha.3` @ `841f76d3c5`, Node 24.19.0, 2026-12-04).
Os números que fecham esta decisão:

| Evidência | Plano A | Plano B |
|---|---|---|
| Artefatos gerados | 5 (`typert.host.{js,d.ts}`, `typert.remote-client.{js,d.ts,d.ts.map}`) | — (descritor manual) |
| `gen-typert.mjs --check` (idempotência) | ✅ bytes idênticos | — |
| Instância sobe sem warn/erro do typert-loader | ✅ (`server.log`: 0 linhas `typert`/`error`/`warn`) | ✅ |
| `spikeProbe().strictRegistered` | ✅ `true` em 10/10 endpoints | ✅ `false` em 10/10 (SRC) |
| M2 (20 deltas + usage + done, em ordem) | ✅ 23 chunks | ✅ 23 chunks |
| Consumidor `tsc --noEmit` | ✅ 0 erros | ✅ 0 erros |
| Paridade descritor × Host | — | ✅ 7/7 (`# fail 0`, 4 negativos detectados) |
| Geração | 429–1124 ms (teto 60 s) | — |
| M3 cancelamento p95 (`dispose`/`abort`) | 2/1 ms | 2/1 ms |
| M4 (Q13) `signal.aborted` após término normal | false/false/false nos 3 métodos | idem |
| Transporte: ACK p95 (a)×(b) | 1 ms × 2 ms (core) · 10 ms × 4 ms (disrupt) | 1 ms × 4 ms (core) · 3 ms × 3 ms (disrupt) |
| Transporte: queda | (a) erro 5/5; (b)+`$stream` retoma sem duplicatas | idem |
| Transporte: liberação de buffers | 9 ms | 15 ms |
| Decisão | **Plano A + transporte (b)** | degradação |

## Tarefas

**F0-07** (fechada) · **F2-01** (segue o Plano A e o transporte `(b)`; ver
“Instruções para F2-01” no spike) · **F2-02** (cliente monta `./remote` por
auto-referência) · **F2-06** (cancelamento explícito via `cancel` unário) ·
**F3-01** (regenerar e commitar artefatos ao acrescentar método) · **F5-07**
(tarball inclui os 5 artefatos e o `dependencies.zod` exato).

### Adendo (F2-01) — Q14 e evidência de implementação

**Q14 — `sessionId: string` de topo, nunca o *lookup* `agent`.** Motivos medidos:
(1) o *lookup* faz *cold-resume* (writer + preset, `agent.ts:286-319`);
(2) ele recusa subagente com `session/agent-busy` **antes** do nosso código;
(3) o nome literal do parâmetro faz o Gateway derivar o recurso `session` da ACL
(`session-resource.ts:22-25`). O teste **S2**
(`test/integration/remote-surface.test.ts`) trava `[sessionId, request]`,
`[sessionId, exchangeId, signal]` etc. e proíbe `agent`/`session`; renomear o
parâmetro desligaria a autorização por sessão em silêncio.

**Evidência de implementação (Plano A + transporte `(b)`).**
`scripts/gen-typert.mjs` gera `lib/typert.host.{js,d.ts}`,
`lib/typert.remote-client.{js,d.ts,d.ts.map}` e `lib/types.d.ts` (subpath
`./types`), commitados; `check:typert` regenera em diretório temporário e compara
byte-a-byte. O `BtwSidecarService` (default class) expõe `start` (unário, ACK
`{ exchangeId, route, openTurn }`), `watch` (stream retomável por baseline),
`cancel` e os 4 unários do §5.3; `pnpm run check` no Mac é a prova executável.
