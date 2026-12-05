# Spike F0-07 — Typert fora do monorepo (Planos A/B) e padrão de transporte

> **Resultado: Plano A aprovado e escolhido; Plano B também viável; transporte
> `(b)` start unário + watch em stream + cancel**, decidido pela regra numérica
> do ROADMAP (PASSO 6) com os números desta página. Fecha **Q12** e **Q13**
> (RC-16, RC-34) e atualiza o [ADR-02](../adr/0002-entrega-typert.md).
>
> Spike executado integralmente no **Mac mini** (G1) em 2026-12-04; código
> descartável em [`spikes/typert/`](../../spikes/typert/README.md). Nenhum
> segredo, nenhuma `DSH_URL` e nenhum token aparecem nesta página.

## Resultado

| Item | Medido |
|---|---|
| Plano A (mini-workspace + gerador) | **PASS** — `gen-typert.mjs` exit 0; `--check` idempotente; 5 artefatos; `strictRegistered=true` em 10/10 endpoints; M2 íntegro; consumidor `tsc --noEmit` = 0; geração 429–1124 ms (teto 60 s) |
| Plano B (SRC + descritor manual) | **PASS** — sobe; `strictRegistered=false`; M2 íntegro; `parity.test.mjs` 7/7 (`# fail 0`, 4 negativos detectados); consumidor `tsc --noEmit` = 0 |
| Plano escolhido | **A** (o Plano B fica como degradação de emergência, não como padrão) |
| Transporte `(a)` × `(b)` | **`(b)`**: regra do PASSO 6 satisfeita nas duas instâncias (ACK p95 (b) ≤ (a) + 25 ms; (a) termina em erro após a queda 5/5; (b)+`$stream` retoma sem duplicatas; buffers liberados ≤ 1 s) |
| Q12 — Typert fora do monorepo é viável? | **Sim** (A e B), com o seam documentado em [Plano A](#plano-a--mini-workspace--gerador-do-dsh). |
| Q13 — o Gateway aborta o `signal` ao concluir? | **Não.** `signal.aborted` = `false` em +0/+100/+1000 ms após término NORMAL de `ask`, `spikeWatch` e `spikeUnary`, nos dois planos. |
| Q14 — recurso `session` sai do parâmetro `sessionId`? | **Sim** (confirmado): com `sessionId: string` de topo o Gateway resolve o recurso; o lookup `agent: Agent` também **não passa no gerador** fora do monorepo (mensagem verbatim no [M9](#m9--sessionid-string-×-lookup-agent)). |

## Método

- **DSH**: `dsh-v0.2.3-alpha.3` · commit `841f76d3c5` no checkout do Mac
  (`/Volumes/Ext2TB/Projects/deepseek-harness`, build completo). O checkout do
  Acer está 1 commit à frente (`b6fb083065`, só CSS de conversa) e os seams
  usados são idênticos; o lock da F0-05 foi conferido.
- **Node**: `v24.19.0` (`~/.local/bin/node`) · **pnpm**: `11.23.0` (o
  `dsh plugin add` usa o pnpm do próprio perfil — `12.15.0` no log) ·
  **macOS**: 27.2 (26B123) · **Chromium**: Playwright cacheado no HD externo.
- **Data**: 2026-12-04, 20:17–21:00 (America/Sao_Paulo).
- **Raízes E2E** (uma por plano, nunca `~/.dsh` nem `:3080`):
  `/Volumes/Ext2TB/State/dsh-plugin-btw/spikes/typert/{a,b}`;
  resultados em `plan-{a,b}-{core,disrupt}.json` (no Mac).
- **Comandos** (reprodutíveis; o Acer só orquestra o Mac por `scripts/remote/*`):

```bash
# Plano A — gerar, empacotar, conferir idempotência e o consumidor de tipos
export DSH_CHECKOUT=/Volumes/Ext2TB/Projects/deepseek-harness
node spikes/typert/build.mjs --plan a
node spikes/typert/gen-typert.mjs --check

# Plano B — descritor manual e paridade descritor × artefato BUILD do Host
node spikes/typert/build.mjs --plan b
node --test spikes/typert/plan-b/parity.test.mjs

# Medições (uma raiz por plano; prepare-home ANTES do with-server)
E2E_ROOT=/Volumes/Ext2TB/State/dsh-plugin-btw/spikes/typert/a \
  spikes/typert/prepare-home.sh a
E2E_ROOT=/Volumes/Ext2TB/State/dsh-plugin-btw/spikes/typert/a \
  scripts/e2e/with-server.sh node spikes/typert/drive.mjs --plan a --group core \
  --out /Volumes/Ext2TB/State/dsh-plugin-btw/spikes/typert/plan-a-core.json
```

## Plano A — mini-workspace + gerador do DSH

### Layout

`spikes/typert/plan-a/ws/` é um workspace mínimo com o formato que o gerador
exige: `tsconfig.host.json` (`files: []` + `references`) e `packages/`
como ancestral mais próximo; o pacote `packages/btw-spike/` (`name:
dsh-btw-spike-typert`) tem `exports['.'] → src/index.ts`, `exports['./types'] →
src/types.ts` (subpath público **não-raiz** para os tipos de fio) e os
`exports`/`files` exatos de `workspace.ts:116-175`. As fontes são **cópias**
de `spikes/typert/common/` (nunca symlink: o `analyzer.ts:541-545` exige o
realpath sob `ws/packages`).

### Tentativas e erro verbatim (time-box: início 20:17, geração verde 20:21, plano aprovado 20:41)

1. **Layout sem stub do protocolo** — `discover()` via o pacote (1 contribuidor,
   face `host`), mas `generateContributors(['host'])` devolveu **0 artefatos**
   sem erro. Causa raiz medida: `analyzer.ts:2084-2099` (`isTypeMetaSymbol`) só
   reconhece `Remote`/`RemoteScope`/`TypertRemoteService` quando o símbolo está
   num pacote do workspace chamado `@deepseek-ai/dsh-typert-protocol` **ou**
   dentro de um `declare module '@deepseek-ai/dsh-typert-protocol'` ambiente;
   a resolução pelo `node_modules` (o protocolo real do checkout) **não conta**.
   Com a augmentação de `Context` adicionada manualmente, o mesmo layout passou
   a detectar o serviço e falhou no `validateExport` com:

   ```text
   TypertAnalysisError: typert(host): dsh-btw-spike-typert publishes Remote artifacts but has no Remote methods
   ```

   → confirma que o serviço era visto, mas **nenhum `@Remote`** era reconhecido.
2. **Stub ambiente** — `plan-a/ws/typert-protocol.d.ts` no molde de
   `generator/tests/fixtures/remote-model/typert-protocol.d.ts` (acrescido de
   `RemoteError`/`RemoteErrorDetailsMap`) + `paths` em `tsconfig.base.json`:
   **PASS**. Este é o seam obrigatório do Plano A (ver Instruções para F2-01).
3. Operacionais (não bloquearam o plano): `tsc -p` das declarações exigiu
   `ProbeCall` mutável (o Host instrumenta os registros) e o `tsdown` precisou
   de `config: false` (senão carregava o `tsdown.config.ts` do plugin, F0-04,
   por busca em ancestrais).
4. `rejectBuildOutputs`/`destructuring`/`type forms` não precisaram entrar: as
   formas de tipo do `/btw` (união nomeada, interfaces exportadas por
   `./types`, `Promise<void>`, `signal` por último) passaram de primeira.

### Artefatos (5) e evidência

```text
-rw-r--r--  1 minim1  staff    123  .../plan-a/ws/packages/btw-spike/lib/typert.host.d.ts
-rw-r--r--  1 minim1  staff  36754  .../lib/typert.host.js
-rw-r--r--  1 minim1  staff   3835  .../lib/typert.remote-client.d.ts
-rw-r--r--  1 minim1  staff    444  .../lib/typert.remote-client.d.ts.map
-rw-r--r--  1 minim1  staff  36586  .../lib/typert.remote-client.js
```

| Arquivo | bytes | sha256 |
|---|---:|---|
| `lib/typert.host.js` | 36754 | `6e3e5104107a63669b730e55db97b224707255d31f8faf675aff9354f438c772` |
| `lib/typert.host.d.ts` | 123 | `5e2d26ee86d0fe170dac8cd3f5854e67bdea334c57f40a5766ace57b8304c17d` |
| `lib/typert.remote-client.js` | 36586 | `6c75641e7a83cfeec6b1747309d700e2c99b1adc7c34cef4d54b077a1c38b022` |
| `lib/typert.remote-client.d.ts` | 3835 | `26d2d07ab46f3a0242ccb46fc465d5acab66f2cc2796376b761e79b9893343ea` |
| `lib/typert.remote-client.d.ts.map` | 444 | `397bfe74d88d3d78c85837eb9cef9abdb15e8024632bacb45803e936798ba4bf` |

Empacotados em `out/a/pkg/lib/` (não versionado): `lib/index.js` (Host ESM,
19722 B, sha256 `76ea5379…`), `lib/client.cjs` (cliente CJS com
`window.__ModuleLoader__.load`, 74528 B), `lib/types.d.ts` (5652 B).

- `gen-typert.mjs --check`: **idempotente** (bytes idênticos em outro diretório,
  sem caminhos absolutos vazando no `.d.ts.map`/`sourceLocation`).
- Boot da instância: **sem** linhas `typert`/`error`/`warn` no `server.log`
  (contagem 0; log nunca impresso — contém o token) e
  `spikeProbe().strictRegistered = true` em **10/10** endpoints.
- Host **não minificado** e decoradores baixados: `grep -c "@Remote"
  lib/index.js` = **0**, 632 linhas, e `Function.prototype.toString` do método
  vivo ainda mostra `async *ask(sessionId, request, signal)` (o fallback SRC
  continua possível se o registro strict cair).

## Plano B — SRC no Host + descritor manual

- O **mesmo** Host é empacotado sem `./typert` e sem gerador: o Gateway usa o
  fallback SRC por marcadores `@Remote` (lendo nomes de parâmetros do artefato
  vivo; por isso o Host nunca é minificado).
- `common/remote-descriptor.ts` monta `createTypertRemoteInfo(spec, z)` com
  `mode`, `invocation: { kind: 'direct' }`, parâmetros com `codec` +
  `strictCodec`, `cancellation: { parameter: 'signal' }` e o codec da união
  `BtwChunk` — o cliente do DSH recusa descritor sem codec *strict*
  (`api/gateway/src/client/index.ts:816-817`).
- `plan-b/parity.test.mjs` lê o **artefato BUILD** (`out/b/pkg/lib/index.js`),
  instancia o serviço com um `Context` real e compara com o descritor:

```text
✔ positivo: endpoints, parâmetros, cancellation e mode batem com o Host
✔ positivo: result.create().safeParse aceita cada kind e rejeita kind desconhecido
✔ negativo: renomear um parâmetro no Host é detectado
✔ negativo: trocar a ordem dos parâmetros no Host é detectado
✔ negativo: remover mode stream do descritor é detectado
✔ negativo: método do Host sem descritor é detectado
✔ positivo: descriptor e Host cobrem os MESMOS 10 endpoints
ℹ tests 7 · ℹ pass 7 · ℹ fail 0
```

- Na instância: `strictRegistered = false` em 10/10 endpoints (SRC), e as
  medições M1–M10 fecham iguais às do Plano A exceto o M8 (o fio não tem codec:
  tipos errados passam — ver [M8](#m8--validação-a-×-b)).

## Plano C — sem Typert (análise, não exercitado)

Sem Typert sobram duas estradas, ambas contra um requisito do produto:
`ctx.commands.execute(...)` grava `command/run`/`command/done` no log da
sessão-pai (viola **R2**/G7) e uma rota HTTP própria no Connection perde a
autorização por recurso e a postura de superfície do Gateway (viola **N2**,
ADR-02). O Plano C só seria considerado por **decisão explícita do titular**;
como A e B passaram, não foi exercitado (nenhum código escrito).

## Medições

Regras aplicadas: n ≥ 10, p50/p95, **as 3 primeiras amostras foram
descartadas**; deltas Host × página usam `Date.now()` dos dois lados (mesma
máquina). `core` = M1–M4 e M7–M10 (exit 0 exigido; tripwire ativo,
`bootWarnings=0`); `disrupt` = M5–M6 (cortar a portadora dispara
`[connection] connection lost` por construção: SUMMARY `failed=[]` com exit 1
esperado).

### M1 — 1º chunk (`echo:1:0`, n=30, 3 descartadas)

| Plano | n | p50 | p95 | max |
|---|---:|---:|---:|---:|
| A | 27 | **0 ms** | **1 ms** | 1 ms |
| B | 27 | **2 ms** | **8 ms** | 10 ms |

*(o primeiro chunk é o `accepted`, emitido antes do 1º `await`; o p50 de 0 ms é
o piso de resolução do `Date.now()` em página.)*

### M2 — integridade (`echo:20:50`)

Ambos os planos: **23 chunks** = `accepted` + 20 deltas alternando
`reasoning-delta`/`text-delta` (`r0…t19`) + `usage` + `done`, em ordem, sem
lacunas nem duplicatas; terminal `end`. **[OBRIGATÓRIO] PASS.**

### M3 — cancelamento (n=10 por via, 3 descartadas; `echo:20:10`, cancelar no 5º chunk)

| Plano | via | n | p50 | p95 | max |
|---|---|---:|---:|---:|---:|
| A | `dispose()` | 7 | 1 ms | **2 ms** | 2 ms |
| A | `AbortController.abort()` | 7 | 1 ms | **1 ms** | 1 ms |
| B | `dispose()` | 7 | 1 ms | **2 ms** | 2 ms |
| B | `abort()` | 7 | 1 ms | **1 ms** | 1 ms |

`finallyRanAt − t_cancel` no Host; p95 ≤ 1000 ms nas duas vias, nos dois planos.
Caso **deaf** (`deaf:2000`, gerador ignora o `signal`): `finally` esperou
**2002 ms** — o cancelamento é cooperativo e o Gateway espera o gerador.

### M4 — Q13 (`signal.aborted` após término NORMAL)

| Plano | `ask` +0/+100/+1000 | `spikeWatch` +0/+100/+1000 | `spikeUnary` +0/+100/+1000 |
|---|---|---|---|
| A | false/false/false | false/false/false | false/false/false |
| B | false/false/false | false/false/false | false/false/false |

**Resposta Q13: o Gateway NÃO aborta o `signal` da chamada Remote quando ela
conclui normalmente**; o `signal` é o do carrier/peer (cancela em queda ou
`dispose`). Consequência para a F3-04/ADR-10: a promoção `f` usa
`AbortController` próprio (já previsto).

### M5 — reload no meio do stream (n=5, grupo disrupt)

Os 5 reloads no meio do `ask` fizeram o Host abortar a chamada **5/5**
(`signalAbortedAt`); `finallyRanAt − reloadAt`: 10–15 ms (p50 12 ms / p95 14 ms
no plano A; 10–15 ms no B). O `spikeWatch` retomado depois do reload abriu
baseline com `seq` **30 unidades à frente** do último seq visto antes do reload
(o buffer continuou enchendo), `gap ≥ 0` e **0 duplicatas** em 5/5.

### M6 — queda da portadora (n=5, grupo disrupt)

| Técnica | (a) `ask` | (b) `$stream` sobre `spikeWatch` |
|---|---|---|
| `ws.close()` forçado (2×) | termina em **erro** 2/2 | reabre geração (`generations=3`), 40 itens, **0 duplicatas** |
| `context.setOffline(true)` 3 s (2×) | termina em erro 2/2 | **`generations=1`** — o WebSocket já aberto **não** é afetado (registrado; o restante do stream segue) |
| `__btwSpike.reconnect()` (1×) | termina em erro 1/1 | `generations=3`, 40 itens, 0 duplicatas |

### M7 — erros

| Caso | Plano A | Plano B |
|---|---|---|
| `chunk-error` | `accepted` + chunk terminal `error`; stream **encerra normal** (`end`) | idem |
| `fail-before` | exceção antes do 1º yield: 0 chunks, `RemoteError` `btw/busy` | idem |
| `fail-mid` | exceção após `accepted` + 3 deltas: 4 chunks, `btw/busy` | idem |
| `plain-error` | `Error('boom')` vira `gateway/internal`, 2 chunks, **sem stack** no cliente | idem |

### M8 — validação (A × B)

| Entrada inválida | Plano A (descritor strict registrado) | Plano B (SRC, sem codec) |
|---|---|---|
| `question` numérico | `gateway/input-invalid` | **aceito** (vira eco padrão) |
| `clientRequestId` ausente | `gateway/input-invalid` | **aceito** |
| campo extra | **aceito** (o codec de objeto NORMAL aceita e descarta campos desconhecidos; `strictCodec` só é usado no `input({strict:true})`) | **aceito** |

Conclusão para F2-01: mesmo no Plano A, **o Host valida a entrada de negócio**
(o descritor strict barra tipo errado/campo obrigatório ausente, não substitui
validação semântica); no Plano B, a validação é inteiramente do Host.

### M9 — `sessionId: string` × lookup `agent`

- sessão **inexistente** → `btw/invalid-request` no cliente (o Host checa
  `ctx.agents.get(sessionId) === undefined` e **não ressuscita** agente);
- sessão **viva** → `ask`/`status`/`list`/`promote` respondem pelo Remote
  (`list` devolveu 20 = anel cheio);
- `--with-lookup` (variante com `@Remote spikeAskViaAgent(agent: Agent, …)`)
  **recusado pelo gerador** fora do monorepo, verbatim:

  ```text
  with-lookup ok=false
  with-lookup erro=TypertAnalysisError: typert(host): ../../Projects/deepseek-harness/packages/core/agent/lib/types/types.d.ts:24:36: lookup and Context wire types must be named public types
  ```

  → o lookup exige que o tipo de fio (`SessionId`) seja um tipo público nomeado
  do próprio workspace analisado; fora do monorepo o `dsh-agent` é externo.
  **A F2-01 deve manter `sessionId: string` como 1º parâmetro** (Q14).
- O recurso `session` sai do **parâmetro de topo** `sessionId` (o
  `session-resource.ts:22-37` do checkout lê exatamente esse nome) — confirmado
  pelo despacho autorizado das chamadas acima.

### M10 — transporte `(a)` × `(b)`

ACK `(a)` = tempo até o 1º chunk (`accepted`); ACK `(b)` = tempo até a resposta
unária do `spikeStart` (n=20, 3 descartadas).

| Plano · grupo | ACK (a) p50/p95 | ACK (b) p50/p95 | queda: (a) erro | queda: (b)+`$stream` retoma | buffers liberados |
|---|---|---|---|---|---|
| A · core | 1 / 1 ms | 1 / 2 ms | — | — | 8 ms |
| A · disrupt | 1 / 10 ms | 2 / 4 ms | 5/5 | 2/2 efetivas (g=3, dup=0); 2 não afetadas (`setOffline`) | 9 ms |
| B · core | 1 / 1 ms | 3 / 4 ms | — | — | 15 ms |
| B · disrupt | 1 / 3 ms | 2 / 3 ms | 5/5 | 2/2 efetivas (g=3, dup=0); 2 não afetadas | 15 ms |

**Regra numérica do PASSO 6** — trocar de `(a)` para `(b)` sse, simultaneamente:
(1) ACK p95 de (b) ≤ ACK p95 de (a) + 25 ms; (2) (b)+`$stream` retoma 5/5 após a
queda enquanto (a) termina em erro 5/5; (3) o Host libera os buffers ≤ 1 s.

| Condição | Plano A | Plano B |
|---|---|---|
| (1) `b.p95 ≤ a.p95 + 25` | 4 ≤ 10+25 ✅ | 3 ≤ 3+25 ✅ |
| (2) retomada efetiva (ws-close) / (a) em erro | 2/2 · g=3 · dup=0 / 5/5 ✅ | 2/2 · g=3 · dup=0 / 5/5 ✅ |
| (3) buffers ≤ 1 s | 9 ms ✅ | 15 ms ✅ |
| **Decisão** | **`(b)`** | **`(b)`** |

Caveat registrado: o ACK de `(b)` é a **aceitação** do `start` (unário) — o
primeiro token do LLM chega depois, pela baseline/stream do `watch`; a F2-01
deve expor um chunk `accepted` na baseline para a UI (o cartão não espera o
primeiro token para sair de "aceitando"). `setOffline` **não** afeta um
WebSocket já aberto: a retomada de `$stream` foi provada com `ws.close()`.

## Q12 e Q13

- **Q12 — Typert fora do monorepo é viável?** Sim, por A e B. A é o padrão
  (gerado + codecs strict no fio + loader registra o `./typert`); B é a
  degradação sem gerador (SRC + descritor manual + teste de paridade).
  O custo do A está concentrado em **um stub ambiente do protocolo** no
  workspace de geração (seam medido acima) e em commitar os artefatos.
- **Q13 — o Gateway aborta o `signal` ao concluir?** **Não** (tabela M4, 2
  planos × 3 métodos × 3 instantes). Use `AbortController` próprio para
  trabalho que precise sobreviver à chamada (promoção `f`, ADR-10).

## Padrões de transporte

| | `(a)` ask em stream único | `(b)` start unário + watch em stream + cancel |
|---|---|---|
| ACK | 1º chunk do stream | resposta do `start` (unário) |
| Sobrevive a reload/queda | ❌ termina em erro 5/5 | ✅ buffer no Host + `watch` com baseline (`$stream` reabre geração sem duplicatas) |
| Cancelamento | `dispose()`/`abort()` no handle (≤ 2 ms) | `spikeCancel` unário + buffers liberados ≤ 15 ms |
| Complexidade no Host | baixa (1 gerador) | média (buffer + notificação + liberação) |
| Complexidade no Client | baixa (handle bruto) | média (`$stream` + baseline/`accept`) |
| Erros | exceção/`RemoteError` no stream | erros do `start` como `RemoteError`; do `watch` no stream |

**Decisão: `(b)`** pela regra acima. A F2-01 implementa `ask` como operação em
segundo plano com buffer por exchange + `watch` idempotente; a UI lê o cartão do
buffer e o `accepted` vai na baseline. `(a)` permanece como modo degradado se o
`$stream` não estiver disponível (o `inject` do cliente declara
`remote`/`connection`).

## Riscos residuais

- **Gerador preso ao monorepo**: o Plano A exige o stub ambiente e `paths`; um
  upgrade do DSH que mude `isTypeMetaSymbol`/`TypertRemoteService` pode quebrar
  a geração — o `check:typert` (regerar e comparar bytes) e o boot de
  `strictRegistered` pegam cedo.
- **Manutenção do stub**: ele é uma cópia parcial do protocolo; deve cobrir
  todos os símbolos que o serviço importa. F2-01 deve tratá-lo como artefato de
  build (gerado/copiado do checkout? ver Instruções) e o teste de contrato avisa
  quando o protocolo mudar.
- **Cache do veredito do loader**: adicionar/remover `./typert` exige reiniciar
  a instância (README do loader) — trocar de plano no mesmo `DSH_HOME` engana.
- **`setOffline` não derruba WebSocket aberto**: medições de queda usam
  `ws.close()` forçado; `setOffline` só serve a chamadas HTTP novas.
- **Pattern (b) e a barreira de UI**: a UI não pode esperar o primeiro token
  para o ACK; a baseline precisa carregar o `accepted` (ver M10).
- **Medições de ~1 ms**: resolução do `Date.now()` em página; conclusões de
  transporte usam p95 + regra de +25 ms, não diferenças sub-ms.

## Instruções para F2-01

> **Obrigatórias e prescritivas.** Valem para `dsh-btw-sidecar`; o spike é a
> prova executável de cada item.

1. **Plano e transporte**: **Plano A** (gerador Typert + mini-workspace) e
   **padrão de transporte `(b)`** (`start` unário + `watch` em stream +
   `cancel`). O `ask` stream único `(a)` fica só como degradação documentada.
2. **Gerador** — `scripts/gen-typert.mjs` (modelo:
   [`spikes/typert/gen-typert.mjs`](../../spikes/typert/gen-typert.mjs)):
   - workspace **efêmero e estável** em `.artifacts/typert-ws/` (no
     `.gitignore`; layout `tsconfig.host.json` + `packages/btw-sidecar/` com
     cópias de `src/`, nunca symlink);
   - `scripts/typert/typert-protocol.d.ts` (stub ambiente copiado do spike,
     mantido em sincronia com o protocolo do checkout) + `paths` no
     `tsconfig.base.json` do workspace — **sem isso o gerador devolve 0
     artefatos** (seam medido);
   - importa o gerador por `pathToFileURL($DSH_CHECKOUT/packages/typert/
     generator/lib/index.js)`, roda
     `new WorkspaceTypertGenerator(root, { checkDiagnostics: false })
     .generateContributors(['host'])` + `writeWorkspaceArtifacts(root, artifacts)`;
   - scripts `pnpm run gen:typert` e `pnpm run check:typert`; `check:typert`
     regenera em diretório temporário e compara **byte-a-byte** (inclui o
     `.d.ts.map` e prova que não vaza caminho absoluto);
   - `gen:typert` encadeado no início de `build` para o `check:lib` cobrir os
     artefatos.
3. **Arquivos gerados (5), gerados e COMMITADOS pelo Mac** (ADR-13; `lib/` é
   commitado): `lib/typert.host.js`, `lib/typert.host.d.ts`,
   `lib/typert.remote-client.js`, `lib/typert.remote-client.d.ts`,
   `lib/typert.remote-client.d.ts.map`. Nunca editar à mão; `check:typert` no
   CI (`pnpm run check`) falha se divergirem.
4. **`package.json`**: `exports['./typert'] = { types:
   './lib/typert.host.d.ts', default: './lib/typert.host.js' }` e
   `exports['./remote'] = { types: './lib/typert.remote-client.d.ts', default:
   './lib/typert.remote-client.js' }`, `exports['./types']` (subpath público
   não-raiz para os tipos de fio); `files` inclui os 5 arquivos
   (`workspace.ts:116-175` valida); `peerDependencies` de
   `@deepseek-ai/dsh-typert-protocol` **e** `@deepseek-ai/cordis`;
   `dependencies.zod` na **versão exata do checkout** (`4.6.6`); **sem**
   `engines.dsh` (o loader resolve peers declarados para a instalação).
   O `link:` do perfil não instala dependências: o pacote instalado precisa de
   `node_modules/zod` (no spike, symlink criado pelo `prepare-home.sh`).
5. **Build tsdown do Host**: `deps.neverBundle` = `/^node:/` e
   `/^@deepseek-ai\//`; **nunca minificar**; decoradores standard baixados por
   `decoratorPlugin()` de `@deepseek-ai/dsh-typert-generator/tsdown` (Node 24
   não executa decorators nativos); `grep -c '@Remote' lib/index.js` = **0** e
   os nomes de parâmetros continuam legíveis (o fallback SRC depende disso).
   Cliente CJS com o wrapper `window.__ModuleLoader__.load({ id, factory })` e
   `import remote from 'dsh-btw-sidecar/remote'` por **auto-referência** (o
   entry do cliente copiado para dentro do pacote; o spike confirmou que o
   bundler resolve) — o MESMO import nos dois planos; `zod` externo e
   `@deepseek-ai/dsh-typert-protocol/remote-info` **inlinado** no cliente.
6. **Formas de tipo**: o gerador exige **tipos nomeados e exportados** para
   parâmetros/retornos de Remote (união nomeada como `BtwChunk`, interfaces
   como `BtwStatus`, `Promise<void>` é aceito); parâmetros = identificadores
   simples, `signal` por último; o codec normal de objeto **aceita e descarta**
   campos extras (valide regra de negócio no Host); lookup `agent` **não
   gera** fora do monorepo (use `sessionId: string`).
7. **Plano B (degradação, só se A cair)**: `src/shared/remote-descriptor.ts`
   com `createTypertRemoteInfo(spec, z)` manual (codec strict por parâmetro +
   `cancellation`), `test/integration/remote-descriptor.test.ts` de paridade
   com o artefato build e validação de entrada no Host — modelo em
   [`spikes/typert/plan-b/`](../../spikes/typert/plan-b/). O `inject` do cliente
   em ambos os planos é `['remote']` (+ `connection` para `reconnect()`).
8. **Acrescentar um método (F3-01)**: editar o serviço, rodar `pnpm run
   gen:typert`, commitar os artefatos regenerados; `check:typert` vigia a
   divergência e o boot expõe `strictRegistered`; **reiniciar** a instância
   depois de mudar `./typert` (o loader cacheia o veredito). A captura do
   **Context do plugin** na construção do serviço é obrigatória
   (`this.ctx` é rebindado ao contexto da CHAMADA dentro de um método Remote —
   medido: `cannot get property "agents" without inject`); a F1-01 deve expor
   `dsh-compat` para isso.

