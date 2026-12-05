# Compatibilidade com as versões do DeepSeek Harness (F4-04)

> **Medido no Mac mini** (ROADMAP §1.4/G1: editar no Acer, executar no Mac).
> Este documento é a fonte humana da matriz; a fonte executável é
> `scripts/compat/matrix.json` e os resultados estão em
> `<state>/compat/results/<tag>.json` (diretório de estado do runner).
> O bloco entre `<!-- compat:matrix:start/end -->` é **gerado** por
> `node scripts/compat/test-compat.mjs run` — não edite à mão.

## 1. Resumo

O `dsh-btw-sidecar` usa **somente serviços públicos** do DSH, isolados em
`src/host/dsh-compat.ts` (ADR-11), com detecção de recursos e degradação com
diagnóstico no boot. Mesmo assim o DSH é um **alvo móvel** (1 release a cada
2–7 dias): a compatibilidade precisa ser *medida* contra tags reais, não inferida.

Plano de medição (K7 / N3, ROADMAP §7.6 e §7.3):

- **Eixo Host** (S1–S4: contrato de fonte, contrato de runtime T4, suíte do
  plugin via T4 e fumaça de boot headless com o pacote empacotado) medido nas
  tags da matriz. O **K7-Host** exige **duas versões consecutivas** no *train*
  (par adjacente: `alpha.2` + `alpha.3`).
- **Eixo cliente Web** (S5: `__DSH_BOOT__` contém a entrada `dsh-btw-sidecar`, o
  módulo servido é 200/JavaScript com `__ModuleLoader__`) exigido **só no
  baseline `alpha.3`**; tags com Host verde e cliente incompatível ficam
  **Host-only** (o `/btw` digitado no Web vai ao modelo como mensagem comum;
  não há UI Web).
- O **checkout principal do DSH nunca é alterado**: ele só serve a tag em que
  já está (hoje `dsh-v0.2.3-alpha.3`, já buildado); as demais tags rodam em
  `git worktree` próprias sob `<checkout>.worktrees/`.
  O runner prova `HEAD`, contagem de `git status --porcelain` e mtime/size de
  `apps/cli/lib/bin.js` idênticos antes×depois.

## 2. Matriz medida (tag × Host/Cliente)

<!-- compat:matrix:start -->
<!-- gerado por `node scripts/compat/test-compat.mjs run` em 2026-12-05T19:07:29.353Z (carimbo 20261205-155949); NÃO edite à mão -->

| Tag | Versão | Canal | Node | S1 range | S2 contrato | S3 runtime | S4 boot | S5 cliente | Veredito | Ressalvas |
|---|---|---|---|---|---|---|---|---|---|---|
| `dsh-v0.2.2-rc.5` | 0.2.2-rc.5 | npm-latest | >=24.9.0 | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ não suportada | Host S1–S4 ✔; fora do range (exceção npm latest: cliente React 18); boot: allow-version (degradação); React ^18.2.0 (<19) em packages/client/web/package.json |
| `dsh-v0.2.3-alpha.1` | 0.2.3-alpha.1 | alpha | >=24.9.0 | — | — | — | — | — | ⏳ pendente | — |
| `dsh-v0.2.3-alpha.2` | 0.2.3-alpha.2 | alpha | ^24.22.3 \|\| >=26.13.1 | ✅ | ✅ | ✅ | ✅ | ✅ | 🟡 **Host-only** | React ^18.2.0 (<19) em packages/client/web/package.json |
| `dsh-v0.2.3-alpha.3` | 0.2.3-alpha.3 | alpha | ^24.22.3 \|\| >=26.13.1 | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ suportada | — |
| `dsh-v0.2.3-alpha.4` | 0.2.3-alpha.4 | alpha | ^24.22.3 \|\| >=26.13.1 | ✅ | ❌ | ❌ | ✅ | ✅ | ⏳ pendente | — |

<!-- compat:matrix:end -->

Legenda: ✅ passou · ❌ falhou · ⛔ bloqueado (ambiente) · ➖ pulado · — não rodou.
**Host** = S1–S4; **Cliente** = S5. O veredito segue o `matrix.json`:
`suportada` (Host+cliente verdes), **Host-only** (Host verde, cliente não),
`não suportada` (Host não comprovado/fora do range declarado) ou `⏳ pendente`
(decisão não gravada).

> **S5 é estrutural**: ele confere o grafo de boot e o módulo servido, **não**
> renderiza a UI. Por isso `alpha.2`/`rc.5` mostram S5 ✅ e ainda assim são
> **Host-only**: o cliente real é React 18 com `ui-slots` sem `dsh.client`
> (evidência em §4) e a renderização só é validada no `alpha.3` (pela UI E2E da
> F2-08). O `rc.5` é **não suportada** porque o passo 9 o exclui do range
> (exceção do canal npm `latest`) mesmo com o Host verde.

## 3. Decisão do `engines.dsh`

**Decidido: `>=0.2.3-alpha.2 <0.3.0-0`** (em `package.json` e no `matrix.json`).

A regra do ROADMAP F4-04 passo 9 foi aplicada com a matriz medida:

- **Piso = `0.2.3-alpha.2`** — menor versão do *train* com **S1–S4 verdes** tal que
  todas as versões entre ela e o baseline (`alpha.3`) também estejam
  Host-verdes. O par adjacente `alpha.2` + `alpha.3` fecha o **K7-Host**.
  `alpha.1` está **abaixo do piso** e não é interpolada (não testada): a matriz a
  mantém `supported:null` com a nota “só entraria se o piso fosse `rc.5`”.
- **Teto `<0.3.0-0`** — exclui todo `0.3.0-*` (mesmo critério do ADR-11).
- **Piso copiado com o sufixo de prerelease** (`0.2.3-alpha.2`, nunca `0.2.3`):
  `^0.2.3` não aceitaria o prerelease (`0.2.3-alpha.2 < 0.2.3`) e a comparação do
  DSH usa `semver.satisfies(…, { includePrerelease: true })`
  (`packages/boot/app-boot/src/plugin-compatibility.ts` no checkout).
- **Cliente Web só no `alpha.3`**: `clientSupported:true` apenas no baseline.
  `alpha.2` (e `rc.5`, se medido) fica **Host-only** — a UI Web só existe a partir
  do `alpha.3`; abaixo disso `/btw …` digitado no compositor vai ao modelo como
  mensagem comum e o `/btw` só está disponível via `ctx.btw`/headless.
- **`rc.5` (npm `latest`) fora do range** pela exceção do passo 9, com a matriz
  medida: o Host (`rc.5`) é **S1–S4 verde** (S2 com as 2 variantes de seam +
  range puladas; S3 com 26 suítes puladas pela ausência de
  `tool-registry-native`), mas o cliente é React 18/`ui-slots` sem `dsh.client`.
  Incluir o canal `latest` prometeria uma UI que não funciona; usuários do npm
  `latest` precisam de `npm i -g @deepseek-ai/dsh@alpha`. O veredito da matriz
  fica **não suportada** (declarada) com a nota “Host verde, fora do range”.
- **Peers alinhados ao piso** (passo 10: nenhum peer `@deepseek-ai/dsh*` mais
  estreito que `engines.dsh`): `@deepseek-ai/dsh-typert-protocol` passa de
  `^0.2.3-alpha.3` para `>=0.2.3-alpha.2 <0.3.0-0`; `@deepseek-ai/cordis` passa
  de `~4.2.0-alpha.2` para `~4.2.0-alpha.1` (o `alpha.2` traz
  `vendor/cordis@4.2.0-alpha.1`). Extensões declaradas — o `package-manifest.test.ts`
  mudou só as três asserções correspondentes.
- **Prova executável**: `test/compat/host-compatibility-range.test.ts` (aceita
  `alpha.2`/`alpha.3`/`0.2.3`/`0.2.9`, recusa `< 0.2.3-alpha.2`, `rc.5`,
  `0.3.0-*` e `1.0.0`, e cruza com o `evaluatePluginCompatibility` real). Sem a
  decisão gravada, `test:compat` sai **2** (pendente); com ela, sai **0** quando
  as tags `supported:true` estão verdes em S1–S4 e as `clientSupported:true` em S5.

> **Pendência do titular (registrada):** o padrão aplicado foi “piso = `alpha.2`
> Host-only”. A alternativa oferecida é subir o piso para `alpha.3` (a 1ª tag com
> cliente verde), para o manifesto nunca admitir uma versão sem a UI Web —
> custo: perde-se o Host no `alpha.2` e o K7 de duas versões adjacentes fica sem
> o par natural.

## 4. O que quebra e por quê (evidência no DSH do tag)

### Host (S1–S4)

- Os *seams* Host usados pelo plugin (`requestHeader`, `deriveMessages`,
  `toolHistory`, `startActivation`, `LlmRequestPurposeMap`, registro em
  `deepseekLlmApiExtensions`, `plugin-compatibility.ts`) existem nas tags do
  train; o T3 (S2) falha **nomeando o seam** quando um deles muda. Referência:
  `contracts/dsh-contract.lock.json` (78 seams em 11 grupos, gerado no `alpha.3`).
- **Duas variantes legítimas** do TEXTO dos seams no `alpha.2` (e anteriores),
  registradas como **SKIP explícito** no T3 quando `BTW_COMPAT_TAG` aponta uma
  tag não-baseline; nenhuma delas é importada por `src/`:
  - `session.SessionHeader` (`packages/core/session/src/types.ts`) —
    `origin?: SessionOrigin` virou o literal `origin?: 'subagent'` no `alpha.3`:
    mudança de **tipo**, mesmos valores de runtime;
  - `llm.retry-defaults` (`packages/llm/llm/src/retry-policy.ts`) — o `alpha.3`
    acrescentou `'INVALID_TOOL_ARGUMENTS'` a `DEFAULT_RETRYABLE_CODES`; o plugin
    **delega o retry ao DSH** (`prepareCall`), então a lista é do Host.
  O contrato do baseline continua exato: sem `BTW_COMPAT_TAG`, o T3 não pula
  nada. A prova comportamental é o T4 (S2: 15 casos de runtime) e a suíte
  `test:dsh` (S3).
- **S3 no `alpha.2`** roda 80 casos: 54 passam e **26 suítes são puladas
  explicitamente** porque o kit de testes carrega o pacote
  `packages/core/tool-registry-native`, que **não existe** no `alpha.2` (lá o
  executor é `packages/core/tool-executor-native`, com outro contrato). O
  T4-runtime (15 casos) roda no `alpha.2` via S2 e passa; a suíte S3 completa
  (180 casos) é medida no baseline. Isto está no `results/<tag>.json`
  (`counts.skipped`) e no TAP bruto — nenhum skip silencioso.
- **Degradação segura (N3)** — medida de verdade no `alpha.2` na 1ª rodada (com
  o `engines.dsh` antigo, `^0.2.3-alpha.3`): o `plugin add` foi **recusado**
  (`incompatible-version`), o runner executou o comando `allow-version … --accept-risk`
  que a CLI imprimiu, repetiu a instalação e a tarefa headless com o LLM falso
  terminou com **exit 0**, evento `final`, **nenhum** `[plugin] … failed` e **0**
  linhas `[dsh-btw]`. Com a faixa decidida (`>=0.2.3-alpha.2 <0.3.0-0`), o
  `alpha.2` passa a instalar direto (`route=direct`) e a variante de degradação
  fica exercitada no `rc.5` (npm `latest`, fora do range).
- Quando um seam some, o `dsh-compat` **degrada** em vez de derrubar o `dsh web`
  (feature detection + diagnóstico; provas em `test/unit/dsh-compat.test.ts`).

### Cliente Web (S5)

Fatos verificados nas tags (somente leitura, `git show <tag>:<arquivo>`):

| Fato | `alpha.2` / `rc.5` / `alpha.1` | `alpha.3` (baseline) |
|---|---|---|
| React do cliente | `packages/client/web/package.json:39` → `"react": "^18.2.0"` | `packages/client/web/package.json:36` → `"react": "^19.3.1"` |
| `ui-slots` como plugin de cliente | `packages/client/ui-slots/package.json` **sem** a chave `dsh` | `packages/client/ui-slots/package.json:29` → `"dsh": { "client": { "platform": "web", … } }` |
| `PLATFORM_MODULES` | lista do cliente antigo | `packages/client/web/src/platform.ts` |

O bundle do cliente do plugin (`lib/client.cjs`) é construído contra a
plataforma do `alpha.3` (React 19, `ui-slots` plugin, `dsh.client`). Nas tags
anteriores o S5 **estrutural** ainda pode passar (ele só confere o grafo de boot
e o módulo servido), mas a **renderização** no navegador é do `alpha.3` — por
isso essas tags ficam **Host-only** e a UI Web só é declarada a partir do
`alpha.3`. A UI E2E que confirma a renderização é a F2-08. Nenhum empacotamento
condicional por React 18/19 é feito (fora do escopo; registrado como proposta).

## 5. Como reproduzir (Mac mini)

Tudo no HD externo do Mac (`TMPDIR` apontando para o volume externo), **um build por vez**
(o build do DSH usa até ~8 GiB de heap) e sem VMs ligadas:

```bash
# 0) da worktree do plugin no Mac, com Node que satisfaça ^24.22.3 (ex.: nvm v24.23.0)
export PATH="$HOME/.nvm/versions/node/v24.23.0/bin:$PATH"
node scripts/compat/test-compat.mjs preflight

# 1) builds das tags que não são o checkout principal (alpha.2 e rc.5; ~dezenas de min cada)
node scripts/compat/build.mjs --tag dsh-v0.2.3-alpha.2   # rode em background: mac-bg.sh
node scripts/compat/build.mjs --tag dsh-v0.2.2-rc.5
#    (alpha.3 é servido pelo checkout principal já buildado: build.mjs só valida bin.js --version)

# 2) matriz completa (S1–S5 por tag, K7, tabela e prova do principal intacto)
node scripts/compat/test-compat.mjs run --no-build
node scripts/compat/k7.mjs; echo "k7=$?"

# 3) suíte pura da faixa (sem DSH, segura no CI) + check:all
node scripts/compat/test-compat.mjs preflight
pnpm run test:compat:range
DSH_CHECKOUT=<checkout-do-DSH> pnpm run check:all
```

Worktrees: `node scripts/compat/worktree.mjs list` (o principal + as tags).
Remover uma worktree criada por esta tarefa: `node scripts/compat/worktree.mjs remove <tag>`
(só atua sob `worktreeRoot`; nunca no principal). Estado/resultados em
`<state>/compat/` (logs TAP em `logs/<tag>/`).

## 6. Política para novas tags

1. No checkout principal (somente leitura para o plugin): `git fetch --tags origin`;
   registrar tag/commit novos em `scripts/compat/matrix.json` com
   `supported:null`/`clientSupported:null` (decisão pendente).
2. `node scripts/compat/test-compat.mjs run --tags <nova-tag> --no-build` (ou sem
   `--no-build`, que builda a worktree da tag). Sem `--` antes das flags: o pnpm
   11 repassa um `--` literal ao script (o runner o descarta, mas o uso canônico
   é sem `--`).
3. **Verde** (S1–S4; S5 no baseline): estender a matriz e atualizar
   `docs/COMPATIBILITY.md` + `matrix.json` + a faixa `engines.dsh` se o piso
   subir/descer.
4. **Vermelho**: **não** ampliar a faixa sem linha verde; se for o novo
   baseline, estreitar o teto (`<X.Y.0-0`) e documentar a quebra com
   arquivo:linha do DSH. Custo esperado: ~1 h por tag (build + suítes).

O agendamento automático no Mac esbarra no TCC do `launchd` (F5-03): por ora a
matriz é manual. O workflow de CI opcional (F5-07 é a dona de
`.github/workflows/`; aqui é só documentação) usaria o padrão `DSH_REF` do
`dsh-worktree-jump` — checkout do DSH na tag + `pnpm install --frozen-lockfile` +
`pnpm run build:artifacts` e as actions fixadas por SHA; é **caro** (build de
dezenas de minutos por tag) e não substitui o Mac.

Abordagem alternativa (precedente `MichengAI/dsh-btw`, leitura): instalar o
pacote `@deepseek-ai/dsh` do npm em `.cache/compatibility/<versão>` e rodar
testes de Host contra ele. Não é a principal aqui porque **não roda o CLI `dsh`
real** (`dsh web`/`dsh plugin`) nem a composição de perfis, e instala uma
segunda cópia dos singletons (`Context`/`LlmAdapter`/`Session`) que o ADR-11
proíbe no repo do plugin.

## 7. Limitações conhecidas

- **`alpha.2` (e `rc.5`, `alpha.1`) são Host-only**: React 18 e `ui-slots` sem
  `dsh.client`; ver §4. O `/btw` na UI Web não existe nessas versões — a
  mensagem vai ao modelo como mensagem comum.
- **`rc.5` foi buildado e medido** (opcional no HITL, viável no Mac): Host
  S1–S4 verde, cliente React 18 → **fora do range** pela exceção do passo 9.
  Usuários do npm `latest` (que hoje é `0.2.2-rc.5`) precisam de
  `npm i -g @deepseek-ai/dsh@alpha`.
- **`alpha.1` não foi testada** (`required:false` em `matrix.json`): ela só
  entraria na matriz se o piso fosse o `rc.5`; com o piso no `alpha.2` ela fica
  abaixo e não é interpolada (a faixa não a alcança).
- **S5 não renderiza**: valida o grafo de boot e o módulo servido; a renderização
  real (React/slots) é da UI E2E F2-08. Um S5 verde no baseline vale junto dela.
- **Node do Mac**: o build do `alpha.2`/`alpha.3` exige `engines.node`
  `^24.22.3 || >=26.13.1`; use o Node lado a lado (`$HOME/.nvm/versions/node/v24.23.0`)
  no PATH — o Node global (v24.19.0) fica abaixo do piso da F0-01.
- **S4 usa o pacote empacotado** (`pnpm pack`, sem `node_modules` do repo) com
  `@deepseek-ai/dsh-typert-protocol`/`zod` ligados ao checkout SOB TESTE; é
  isso que evita a 2ª cópia dos singletons.
