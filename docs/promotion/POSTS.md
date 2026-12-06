# Textos prontos a publicar

Rascunhos por canal, na língua de cada canal. Este ficheiro é a única origem dos textos de divulgação:
não inventar variantes noutro sítio. A ordem de submissão e o modo (autónomo vs HITL) estão em
`docs/promotion/SUBMISSION-CHANNELS.md`; o registo do que foi publicado está em
`docs/promotion/TRACKING.md`.

## 0. Regras comuns a todos os textos

- **Factos verificáveis apenas.** Nada de «melhor», «o único», «o mais rápido», «garantido». Não
  prometer cache hit nem poupança de custo: o cache é *best-effort*, o fornecedor decide, e os números
  medidos (99,88% de hit mediano em idle, n=10) só podem aparecer com a ressalva e a rota medidas.
- **Instalação canónica:** `dsh plugin --profile web add dsh-btw-sidecar@0.2.0`
  (Desktop usa `--profile desktop` gerido pela CLI do Desktop; ver README).
- **Links canónicos:** repositório <https://github.com/frederico-kluser/dsh-plugin-btw> · npm
  <https://www.npmjs.com/package/dsh-btw-sidecar> · release
  <https://github.com/frederico-kluser/dsh-plugin-btw/releases/tag/v0.2.0>.
- **Versão e compatibilidade:** `0.2.0`; `engines.dsh >=0.2.3-alpha.2 <0.3.0-0`; baseline Web
  `dsh-v0.2.3-alpha.3` (`alpha.2` é Host-only, `alpha.4` falha os checks S2/S3); Node `>=24`; MIT.
- **Limites honestos que podem ser citados:** zero escrita no caminho lateral (a promoção `f` escreve
  por desenho); sem ferramentas no canal lateral (`maxTurns = 1`); memória por omissão (thread não
  sobrevive ao reinício); sem anexos; `Desktop` validado manualmente; preview de developer.
- **Placeholders:** `<data>`, `<tag>` e números entre `<…>` são para preencher na hora. Não há
  placeholders de versão: a versão é `0.2.0`.
- **Revisão humana obrigatória em três canais:** Hacker News proíbe texto gerado (o titular reescreve
  o comentário por palavras próprias), o LINUX DO exige screenshot das partes geradas/polidas por IA,
  e o HelloGitHub recusa descrições copiadas. Os rascunhos abaixo são guiões factuais, não o texto
  final desses três.
- **Um texto por canal.** Copiar o mesmo bloco para vários canais é o caminho mais rápido para ser
  removido por spam.

## Parte EN

### 1. PR no `awesome-dsh-plugin/awesome-dsh-plugin`

A submissão inteira é **um ficheiro**. Não editar os READMEs gerados, não tocar em entradas de
terceiros, no máximo 3 entradas por PR.

#### 1.1 Ficheiro `data/plugins/frederico-kluser__dsh-plugin-btw.yml`

```yaml
url: https://github.com/frederico-kluser/dsh-plugin-btw
name: frederico-kluser/dsh-plugin-btw
category: session
description:
  en: 'Ask a side question with /btw: it sees the whole conversation, uses no tools, writes nothing to the session and never interrupts the agent.'
  zh: '用 `/btw` 提出一个侧问：它能看见完整对话、不使用任何工具、不向会话写入任何内容，也绝不打断智能体。'
```

- `description.en` é a **frase de valor canónica** de `docs/PUBLICATION.md` §1, escrita verbatim; tem
  `: ` pelo que vai entre aspas simples (regra explícita do `contributing.md`).
- `description.zh` é a frase canónica zh do mesmo §1. Mantém os backticks; o YAML suporta-os.
- **Sem `icon`** enquanto `assets/icon-180.png` não estiver publicado no GitHub; o campo é opcional e
  aceita apenas raster GitHub-hosted. Depois do merge do ícone, um PR de atualização pode acrescentar:
  `icon: https://raw.githubusercontent.com/frederico-kluser/dsh-plugin-btw/main/assets/icon-180.png`
- **Sem `tarball`**: o plugin tem `lib/` pré-construído e instala por npm, por isso o campo é
  desnecessário.
- **Sem comentários no YAML** — tudo o que lá está é dado e aparece na entrada.

#### 1.2 Título e corpo do PR

Título:

```text
Add frederico-kluser/dsh-plugin-btw (session)
```

Corpo (o template do repo é uma checklist; copiar os itens e acrescentar a justificação):

```markdown
- [x] I added **one file** at `data/plugins/frederico-kluser__dsh-plugin-btw.yml`
- [x] My repo's `package.json` declares **`dsh.bundle`** (`cordis.patch.yml`)
- [x] My repo is at least **1 day old**
- [x] `category` is `session`
- [x] Description states what the plugin does, no superlatives
- [x] My repo has the `dsh-plugin` topic

### Why this entry

`frederico-kluser/dsh-plugin-btw` is a Host + Web Client bundle for DSH 0.2.3 that adds a `/btw`
side-question card above the composer. It is published on npm as `dsh-btw-sidecar@0.2.0` (MIT),
declares `engines.dsh >=0.2.3-alpha.2 <0.3.0-0`, and the Web client is validated on
`dsh-v0.2.3-alpha.3`.

The list already documents two `/btw`-style plugins, so here is what this one documents that they do
not, stated only in terms of the other entries and of this repository:

- `JessenReinhart/dsh-plugin-btw` documents `/btw` and `/side` answered in an isolated forked
  sub-session. This plugin creates **no session** for a side question: it reads the parent request
  prefix through the DSH session services and sends one separate `ctx.llm` request with the same
  system prompt, `tools` and `toolHistory`, plus one appended user message. A fork sub-agent exists
  only behind the explicit `f` promotion.
- `MichengAI/dsh-btw` documents one-off side questions with independent answer bubbles. This plugin
  keeps a side thread of up to 20 follow-up exchanges per session, and offers the explicit promotion
  of an exchange to a tool-capable fork sub-agent.
- Zero-write on the side path is asserted by the test suite
  (`test/dsh/invariants-zero-write.test.ts`); the `f` promotion is the one documented write.
- Cache reuse is best-effort, not a promise. The README reports a real-model measurement made through
  the production service (99.88% median hit while idle, n=10) with the caveats: the provider decides,
  and the first question after a turn may miss.

Everything claimed above is checkable in the repository: `README.md`, `docs/COMPARISON.md`,
`docs/validation/` and `docs/PUBLICATION.md`. Corrections to the comparison are welcome as issues.
```

### 2. `dsh-plugin.org` — *listing statement* e issue opcional

O scan é automático **depois** de a statement estar no README. A statement é literal e linkada.

#### 2.1 Linha a acrescentar ao `README.md`

```markdown
> This project authorizes [DSH Plugin](https://dsh-plugin.org/) to list this repository and display
> its plugin information.
```

#### 2.2 Linha equivalente no `README.zh.md` (tradução nossa; manter o link e a intenção)

```markdown
> 本项目授权 [DSH Plugin](https://dsh-plugin.org/) 收录本仓库并展示其插件信息。
```

> A tradução zh é nossa, não é a statement oficial; a statement que o scan procura é a inglesa do
> §2.1. Manter as duas com o mesmo link.

#### 2.3 Issue opcional (template oficial)

Título:

```text
[Plugin submission] frederico-kluser/dsh-plugin-btw — /btw side questions that write nothing to the session
```

Corpo:

```markdown
### Repository
https://github.com/frederico-kluser/dsh-plugin-btw

### Listing statement (required)
Added to `README.md` and `README.zh.md`:
This project authorizes [DSH Plugin](https://dsh-plugin.org/) to list this repository and display its plugin information.

### One-line value
Ask a side question with `/btw` while the agent keeps working: the side request reuses the parent request prefix, answers above the composer, never interrupts the turn and writes nothing to the session.

### Category
Sessions & Messages (`session`)

### Subcategory
Message enhancements

### Install command
dsh plugin --profile web add dsh-btw-sidecar@0.2.0

### Compatibility
DSH `>=0.2.3-alpha.2 <0.3.0-0`; baseline `dsh-v0.2.3-alpha.3` with the Web client (`0.2.3-alpha.2` is Host-only; today's `0.2.3-alpha.4` fails the S2/S3 checks); Node >= 24. Web and Desktop share the UI; Desktop smoke testing is manual.

### License
MIT

### Screenshots / demo
![Demo: /btw asked mid-turn, the answer streams into the card above the composer](https://raw.githubusercontent.com/frederico-kluser/dsh-plugin-btw/main/docs/images/btw-demo.gif)
![The card above the composer while the agent is still running its tests](https://raw.githubusercontent.com/frederico-kluser/dsh-plugin-btw/main/docs/images/btw-hero.png)

### Notes
- Unofficial community project, not affiliated with DeepSeek.
- Permissions: no plugin-owned network calls, no credential handling; the side request goes through the session's own `ctx.llm` adapter. Disk is touched only with the opt-in `private-jsonl` mode, under `$DSH_HOME/btw-sidecar/`.
- Known limitations: cache reuse is best-effort (provider decides); the explicit `f` promotion writes `subagent/catalog` to the parent log by design; side questions do not support attachments; side threads live in memory by default.
- Host entry: `export default BtwSidecarService` (a Cordis service class, applied by the DSH); the Web client entry exports `apply(ctx)`. If the scanner expects a literal `apply` on the host entry, please say so in this issue and we will adjust.

### Pre-submission checklist
- [x] README includes the listing statement
- [x] Repository is public
- [x] GitHub topic `dsh-plugin` added
- [x] README includes the install command
- [x] Plugin follows the DSH/Cordis plugin spec (bundle patch + service entry)
- [x] Repository root includes a `package.json`
```

### 3. `dshopen.org` — issue `plugin-add.yml`

Título:

```text
[plugin-add] dsh-btw-sidecar
```

Corpo (campos do template oficial):

```markdown
### 插件地址 / Plugin link
npm `dsh-btw-sidecar@0.2.0` · https://github.com/frederico-kluser/dsh-plugin-btw

### 简短说明 / Summary
为 DeepSeek Harness（DSH）的 Web 客户端增加 `/btw` 侧问卡片：侧问请求复用父请求前缀，不运行工具、不写入主会话日志，也绝不打断当前回合。与已有的 `/btw` 类插件相比，本插件不创建用于侧问的子会话（只有显式按 `f` 提升时才创建 fork 子智能体），并支持每个会话最多 20 条交流的追问线程。

### 插件实际效果 / Plugin screenshots
1. 回合进行中提问：回答流式显示在输入框上方的卡片里，智能体继续运行 — https://raw.githubusercontent.com/frederico-kluser/dsh-plugin-btw/main/docs/images/btw-hero.png
2. 同一线程中的追问 — https://raw.githubusercontent.com/frederico-kluser/dsh-plugin-btw/main/docs/images/btw-thread.png
3. 展开视图停靠在右侧边栏 — https://raw.githubusercontent.com/frederico-kluser/dsh-plugin-btw/main/docs/images/btw-expanded.png

### 补充信息 / Additional details
- 许可证：MIT；仓库公开，源码与构建产物都在仓库里；无 install 生命周期脚本。
- 兼容性：`engines.dsh >=0.2.3-alpha.2 <0.3.0-0`；Web 客户端基线 `dsh-v0.2.3-alpha.3`；Node >= 24。
- 已测试：DSH `dsh-v0.2.3-alpha.3`（Web，基线）与 `dsh-v0.2.3-alpha.2`（仅 Host）；详见仓库 `docs/COMPATIBILITY.md`。
- 安全相关：插件不拥有网络请求、不读取凭据；`btw/*` Remote 方法都经过 DSH Gateway 的会话 ACL（`remoteAccess.decide`）；磁盘仅在可选启用的 `private-jsonl` 模式下写入 `$DSH_HOME/btw-sidecar/`，目录 0700 / 文件 0600。
- 已知限制：缓存复用是尽力而为（由提供方决定）；`f` 提升按设计会向父日志写入 `subagent/catalog`；侧问不支持附件；线程默认在内存中。
```

> O template pede no máximo 1–6 screenshots com legenda e sem segredos; as três acima são do próprio
> repositório. O rodapé automático do template pede um ⭐ no repositório do índice — **não** prometer
> nem pedir estrelas em nome do projeto.

### 4. `dshmarketplace.dev` — formulário `/submit`

O formulário pede o **URL do repositório** e faz a inspeção; a revisão é manual. Se já estiver listado
pelo sync do tópico, não re-submeter.

```text
Repository URL:
https://github.com/frederico-kluser/dsh-plugin-btw
```

Se aparecer um campo de notas/descrição, usar:

```text
/btw side-question card for the DSH Web client: the side request mirrors the parent request prefix, runs no tools, writes nothing to the session and never interrupts the running turn. Host + Web Client bundle, npm `dsh-btw-sidecar@0.2.0`, MIT, DSH >=0.2.3-alpha.2 <0.3.0-0. Cache reuse is best-effort, not a promise.
```

> Antes de enviar: confirmar que os tópicos `dsh-plugin` **e** `deepseek-harness` estão no repo (o
> segundo é recomendação explícita do sítio para um listing bom). Contacto do sítio para correções:
> `hello@dshmarketplace.dev` (não usar sem o titular).

### 5. `dshplugin.app` — formulário `/submit`

URL obrigatório; e-mail opcional (deixar vazio para manter a ação autónoma); notas opcionais.

```text
GitHub repository URL:
https://github.com/frederico-kluser/dsh-plugin-btw

Notes (optional):
Host + Web Client plugin for DeepSeek Harness: `/btw` side questions in a card above the composer,
with no tools, no session write and no interruption of the running turn. npm `dsh-btw-sidecar@0.2.0`
(MIT), DSH >=0.2.3-alpha.2 <0.3.0-0. Category suggestion: Developer Tools (fallback: UI & Productivity).
```

> O formulário tem uma verificação de segurança (captcha). Se bloquear o envio, passa a HITL e regista-se
> em `TRACKING.md` como pendente do titular.

### 6. `dshplugin.world` — issue `[dshplugin.world] list this` (no nosso repo)

Título:

```text
[dshplugin.world] list this
```

Corpo:

```markdown
Repository: https://github.com/frederico-kluser/dsh-plugin-btw
npm: https://www.npmjs.com/package/dsh-btw-sidecar

What it is: a Cordis plugin (Host + Web Client bundle) for DeepSeek Harness that adds a `/btw`
side-question card above the composer. The side request mirrors the parent request prefix, runs no
tools, writes nothing to the session and never interrupts the running turn; the explicit `f`
promotion starts a fork sub-agent when a question needs tools.

Install: `dsh plugin --profile web add dsh-btw-sidecar@0.2.0`
Topic: `dsh-plugin` is set. License: MIT.
Code that runs inside Harness is in the repository: `lib/` is committed, there are no lifecycle
scripts, and the DSH checkout is untouched (public DSH services only).

Not a skin, TUI or desktop client: it is a Cordis plugin that ships a Web client bundle.
The official discussion for this project is
https://github.com/deepseek-ai/deepseek-harness/discussions/14992 — please leave any discussion ping
there rather than opening a new one.
```

### 7. `AdamPlatin123/dsh-plugin-radar` — PR em `PLUGINS.md`

Título do PR:

```text
docs: register dsh-btw-sidecar in PLUGINS.md
```

Corpo:

```markdown
Adds one row for `dsh-btw-sidecar` to the `🔌 单插件` table. The repository has the `dsh-plugin`
topic and is published on npm as `dsh-btw-sidecar@0.2.0` (MIT, DSH >=0.2.3-alpha.2 <0.3.0-0).

The run-level column is intentionally `待测`: this project has not submitted a run-level verdict to
the radar, and the row should not claim one.

The description states only documented behavior from the project's README; corrections are welcome
in this PR.
```

Linha a acrescentar no fim da tabela `🔌 单插件` (uma linha, sem alterar as existentes):

```markdown
| dsh-btw-sidecar | [frederico-kluser/dsh-plugin-btw](https://github.com/frederico-kluser/dsh-plugin-btw) | DSH Web 客户端的 `/btw` 侧问插件（Host + Web Client bundle）：在主任务运行期间于输入框上方卡片中作答，镜像父请求前缀、不运行工具、不写入主会话、不打断当前回合；每个会话最多 20 条交流的追问线程，按 `f` 可提升为 fork 子智能体；npm dsh-btw-sidecar 0.2.0，MIT，`engines.dsh >=0.2.3-alpha.2 <0.3.0-0` | 待测 |
```

### 8. Show HN (Hacker News)

Regras: título factual sem hype nem número de versão, primeiro comentário escrito pelo autor, **nada
de texto gerado**, nada de pedir votos, não apagar para republicar. Regra prática (não literal do HN):
uma submissão por projeto. Publicar em dia útil; a recomendação de terça–quinta 9h–12h ET é prática da
comunidade, não regra.

#### 8.1 Título (78 caracteres, limite 80)

```text
Show HN: dsh-btw-sidecar – Cache-safe /btw side questions for DeepSeek Harness
```

Alternativa (se o enquadramento «DSH» for preferido):

```text
Show HN: dsh-btw-sidecar – Side questions that don't interrupt the agent
```

> O link do `Show HN` aponta para o repositório. Não usar «free», «best» nem exclamações; o HN
> desvaloriza hype e penaliza autopromoção agressiva.

#### 8.2 Primeiro comentário — guião para o titular reescrever

> **Este texto não deve ser publicado tal como está.** O HN proíbe conteúdo gerado; serve de guião
> factual. O titular reescreve por palavras próprias, com a sua voz, e responde na thread.

```text
I'm the author of dsh-btw-sidecar, a small `/btw` side-question plugin for DeepSeek Harness (DSH).

The problem I had: during a long agent run I kept wanting to ask a question about what was happening
(how does withRetry treat a 429 here?), and every option was bad. Typing it in the main thread queues
work for the agent and interrupts the turn. Opening a new session loses the context. Leaving the
question for later loses the question.

So `/btw` in the composer sends a separate request that copies the parent request prefix unchanged
(the same system prompt, `tools` array and tool history) and appends one user message with the
question. The answer streams into a card above the composer. No tool runs, nothing is written to the
session log, and the running agent is not interrupted. Pressing `f` promotes the exchange to a fork
sub-agent with tools, which is the one path that writes to the parent log by design.

Two design choices that were not obvious:

- The side channel inherits the parent's tools but never executes them (`maxTurns = 1`). If the model
  tries a tool call, the stream stops at the first tool-call delta and the card says so.
- Cache reuse is best-effort. The plugin preserves an already-reusable prefix; it cannot create one.
  On one real route (OpenRouter/Wafer, deepseek-v4.1-flash) I measured a median 99.88% hit while idle
  (n=10), but the first question after a turn can miss, and the provider decides eviction. It is not
  a cost promise.

What it does not do: no attachments on side questions, no durable side session (in-memory by
default), Desktop smoke testing is manual, and it targets a DSH developer preview, so versions move.

I'm interested in two things: whether the "copy the prefix, append one message" approach holds up on
providers other than the one I measured, and whether people want the zero-write guarantee (and the
promotion escape hatch) or prefer a durable side conversation like DSH's experimental `/side`. The
code is MIT at github.com/frederico-kluser/dsh-plugin-btw.
```

### 9. Reddit — r/DeepSeek (texto com disclosure)

Regras: conta com histórico orgânico, regras do sub lidas antes, disclosure de autor, sem pedir
votos. Post como texto com o link no corpo (não como link-post) reduz o filtro de autopromoção.

Título:

```text
I built a /btw side-question card for the DSH Web client that writes nothing to the session
```

Corpo:

```text
**Disclosure: I maintain this plugin.**

I use DeepSeek Harness for long agent runs, and the thing that kept bothering me was asking a
question mid-run: typing it in the main thread queues work for the agent, and a new session loses
the context. So I built `dsh-btw-sidecar`, a `/btw` side-question plugin for the Web client.

What it does: `/btw <question>` in the composer opens a card above it and streams an answer while the
agent keeps working. The side request mirrors the parent request prefix (same system prompt, tools
array and tool history) and appends one user message, so a warm cache can reuse the prefix. It runs
no tools, writes nothing to the session log and does not interrupt the turn. A side thread keeps up
to 20 exchanges per session, and `f` promotes an exchange to a fork sub-agent when the question needs
tools.

Honest limits:
- Cache reuse is best-effort. The provider decides; the first question after a turn can miss. I
  measured 99.88% median idle hit (n=10) on one real route, not on every route.
- The promotion writes `subagent/catalog` to the parent log by design; the side path itself doesn't.
- In-memory by default (the thread does not survive a restart), no attachments on side questions.
- DSH is a developer preview; it targets `>=0.2.3-alpha.2 <0.3.0-0`, Web client validated on alpha.3.

Repo (MIT): https://github.com/frederico-kluser/dsh-plugin-btw
Install: `dsh plugin --profile web add dsh-btw-sidecar@0.2.0`

If you try it, tell me your DSH tag and what you wanted to ask mid-run — those use cases are what I
would build next. Corrections to the comparison table in the repo are welcome.
```

### 10. X (Twitter) — thread de 6 tweets

Cada tweet ≤280 caracteres; GIF no primeiro, link no último; sem pedir votos nem mencionar
mantenedores à procura de destaque.

```text
1/6
Your agent is 20 minutes into a migration and you have a question.
Typing it in the main thread queues work for it. A new session loses the context.
Third option for DeepSeek Harness: /btw.
[GIF: asked mid-turn, answer streams into the card]
```

```text
2/6
`/btw <question>` in the composer opens a card above it while the agent keeps running.
No tools run. Nothing is written to the session. The current turn is not interrupted.
The agent's inbox never receives the question.
```

```text
3/6
How: the side request copies the parent request prefix unchanged — same system prompt, same `tools`
array, same tool history — and appends one user message.
So a warm provider cache can reuse the prefix instead of re-reading the context.
```

```text
4/6
Cache is best-effort, and I won't pretend otherwise: the provider decides eviction, and the first
question after a turn can miss.
On one real route I measured a median 99.88% idle hit (n=10). Not a cost promise.
```

```text
5/6
Follow-ups live in a side thread: up to 20 exchanges per session, copy, insert into the draft, expand
next to the conversation.
When an answer needs a tool, press `f`: the exchange becomes a fork sub-agent with tools. That
promotion is the one write, by design.
```

```text
6/6
MIT, developer preview, DSH >=0.2.3-alpha.2 <0.3.0-0 (Web client validated on alpha.3).
Install: `dsh plugin --profile web add dsh-btw-sidecar@0.2.0`
Repo: github.com/frederico-kluser/dsh-plugin-btw
What would you ask mid-run?
```

### 11. Console.dev — e-mail

Para `hello@console.dev` (o sítio aceita sugestões apenas por e-mail). Enviar do endereço do titular.

```text
Subject: Suggestion: dsh-btw-sidecar — /btw side questions for DeepSeek Harness

Hi Console.dev team,

I'd like to suggest a developer tool for a future issue: dsh-btw-sidecar, a `/btw` side-question
plugin for the DeepSeek Harness (DSH) developer preview.

What it is: while a coding agent is mid-turn, you type `/btw <question>` in the composer and the
answer streams into a card above it. The side request mirrors the parent request prefix (system
prompt, tools, tool history) plus one appended user message, so a warm provider cache can reuse the
prefix. It runs no tools, writes nothing to the session log and never interrupts the turn. An
optional `f` promotion turns the exchange into a fork sub-agent when the question needs tools.

Why it might fit Console.dev: DSH is a plugin-only agent harness, so this is a concrete example of
what its plugin API can build — a Host service plus a Web client bundle, installed with one CLI
command, MIT licensed, no account or signup beyond npm.

Honest limits: DSH is a developer preview and the plugin targets one alpha window
(`>=0.2.3-alpha.2 <0.3.0-0`, Web client validated on alpha.3); cache reuse is best-effort and not a
cost promise; Desktop smoke testing is manual.

Repo: https://github.com/frederico-kluser/dsh-plugin-btw
npm: https://www.npmjs.com/package/dsh-btw-sidecar
Screenshots/GIF: https://github.com/frederico-kluser/dsh-plugin-btw#readme

No reply needed if it is not a fit.

[nome do titular] (maintainer)
```

> Substituir «[nome do titular]» pelo nome e endereço do titular. Não enviar de um endereço descartável; não
> insistir em duas semanas seguidas.

## Parte ZH（中文）

Termos fixos (alinhados com `README.zh.md`): 侧问 · 智能体 · 回合 · 卡片 · 输入框上方 · 零写入 ·
缓存安全（尽力而为）· 会话日志 · 提升 · fork 子智能体 · 追问线程。

### 12. HelloGitHub — issue `submit-cn.yaml`

O template aplica o prefixo `[开源推荐] ` ao título da issue; os campos abaixo são os do formulário.
A descrição tem de ser original (texto copiado é motivo de recusa) e o campo `项目标题` deve ficar em
torno de 20 字.

```text
项目地址：https://github.com/frederico-kluser/dsh-plugin-btw
类别：人工智能
项目标题：为 DSH 增加不打断主任务的 /btw 侧问卡片
```

`项目描述`（32–256 字符; este rascunho tem **177 caracteres** — contar antes de enviar):

```text
dsh-btw-sidecar 是 DeepSeek Harness（DSH）的 Web 客户端插件：在智能体继续工作时，用 /btw 在输入框上方卡片里提出侧问。侧问请求复用父请求前缀，不运行工具、不写入会话日志，也不打断当前回合；每个会话支持最多 20 条交流的追问，并可按 f 把交流提升给 fork 子智能体。缓存复用是尽力而为，不构成成本承诺。
```

`亮点`:

```text
- 侧问通道零写入：不向主会话日志追加任何事件，也不创建子会话；唯一的写入是用户显式按 f 的提升。
- 缓存安全的设计：复用父请求的系统提示词、tools 数组和 toolHistory，只追加一条用户消息。
- 真正的追问线程：每个会话最多 20 条交流，可复制、插入草稿、在对话右侧展开。
- 需要工具时不将就：按 f 把这次交流提升为可调用工具的 fork 子智能体，并回报主线程。
- 已经在真实模型上测量过：空闲时缓存命中中位数 99.88%（n=10；尽力而为，由提供方决定），并有 20/20 的零写入验证；报告和限制都写在仓库里。
```

`示例代码`（可选）:

````text
```sh
dsh plugin --profile web add dsh-btw-sidecar@0.2.0
```
````

`截图或演示视频`（可选，直接贴仓库里的公开图片）:

```text
https://raw.githubusercontent.com/frederico-kluser/dsh-plugin-btw/main/docs/images/btw-hero.png
https://raw.githubusercontent.com/frederico-kluser/dsh-plugin-btw/main/docs/images/btw-demo.gif
```

> Antes de enviar: confirmar que o projeto nunca foi recomendado (buscar o URL em
> <https://hellogithub.com>) e que o `README.zh.md` já está publicado no GitHub.

### 13. `ruanyf/weekly` — issue `【开源自荐】`

Não há template fixo verificado; a convenção observável é o prefixo no título. Publicação semanal às
sextas, seleção editorial.

Título:

```text
【开源自荐】dsh-btw-sidecar：给 DSH 加一个不打断智能体的 /btw 侧问
```

Corpo:

```markdown
项目名称：dsh-btw-sidecar
项目地址：https://github.com/frederico-kluser/dsh-plugin-btw
npm：https://www.npmjs.com/package/dsh-btw-sidecar

一句话介绍：DeepSeek Harness（DSH）Web 客户端的 `/btw` 侧问插件——智能体继续工作时，在输入框上方的卡片里提问，侧问不运行工具、不写入会话日志、不打断当前回合。

为什么值得一看：
- 长任务里最常见的需求是「我就问一句，但不想打断它」。在主线程里提问会排队给智能体，新开会话会丢上下文，这个插件给第三种选择。
- 实现上只做一件事：复用父请求的前缀（系统提示词、tools 数组、toolHistory），追加一条用户消息；因此缓存可以复用，但命中由提供方决定，是尽力而为、不是成本承诺。
- 零写入有测试断言（侧问路径不追加会话事件、不创建子会话）；按 `f` 提升为 fork 子智能体是唯一按设计的写入。

安装：
`dsh plugin --profile web add dsh-btw-sidecar@0.2.0`

限制（写清楚更好用）：
- DSH 是开发者预览，插件只针对 `>=0.2.3-alpha.2 <0.3.0-0`，Web 客户端在 alpha.3 上验证；
- 侧问不支持附件，线程默认只在内存里（重启即失）；
- Desktop 为手动验证。

许可证：MIT。仓库里有对比表、测量报告与安全审查，欢迎指正。
```

### 14. LINUX DO — tópico `开源推广`

Pré-requisitos (ver `SUBMISSION-CHANNELS.md` §5): conta própria; README do repo **a ligar/reconhecer
o LINUX DO** (友链) antes de publicar; tag `开源推广`; declaração de 5 pontos inserida pelo template do
editor; screenshot das partes de introdução geradas/polidas por IA.

Título:

```text
dsh-btw-sidecar：给 DSH Web 端加一个不打断主任务的 /btw 侧问卡片
```

Declaração (inserir pelo botão `+` → 插入模版 → 开源推广; **usar a redação que o template do editor
inserir, não redigir à mão**; conteúdo dos 5 pontos, com `是` marcado):

```text
本帖使用社区开源推广，符合推广要求。我申明并遵循社区要求的以下内容：
- 我的帖子已经打上 #开源推广 标签：是
- 我的开源项目完整开源，无未开源部分：是
- 我的开源项目已链接认可 LINUX DO 社区：是
- 我帖子内的项目介绍，AI生成、润色内容部分已截图发出：是
- 以上选择我承诺是永久有效的，接受社区和佬友监督：是
```

Corpo:

```markdown
## 这是什么

`dsh-btw-sidecar` 是 DeepSeek Harness（DSH）的 Web 客户端插件。智能体还在跑长任务时，你在输入框里打
`/btw <问题>`，回答会流式显示在输入框上方的卡片里，而主回合、收件箱和会话日志都保持原样。

## 解决什么问题

长任务里想问一句「这里 withRetry 怎么处理 429」，但三种做法都别扭：在主线程问会排队给智能体；新开会话
会丢上下文；记下来又问就忘了。这个插件给第三种选择：一条独立的侧问请求。

## 怎么做的

- 侧问请求复用父请求的前缀：同一套系统提示词、`tools` 数组和 `toolHistory`，只在后面追加一条用户消息，
  所以提供方的热缓存可以复用前缀。
- 侧问通道不运行工具（`maxTurns = 1`）：模型如果尝试调用工具，流会在第一个 tool-call delta 处停止，卡片
  会提示按 `f` 提升。
- 侧问路径零写入：不追加会话事件、不创建子会话、不产生会话文件；按 `f` 提升是唯一按设计的写入。
- 追问：每个会话最多 20 条交流，可复制、插入草稿、在右侧边栏展开。

![回合进行中提问，回答流式显示在输入框上方](https://raw.githubusercontent.com/frederico-kluser/dsh-plugin-btw/main/docs/images/btw-hero.png)

## 安装

```sh
dsh plugin --profile web add dsh-btw-sidecar@0.2.0
```

要求 DSH `>=0.2.3-alpha.2 <0.3.0-0`（Web 客户端在 `dsh-v0.2.3-alpha.3` 上验证）和 Node >= 24。

## 诚实的限制

- 缓存复用是尽力而为：提供方决定是否命中与淘汰，回合后的第一个问题可能未命中。实测数据（空闲时中位命中
  99.88%，n=10）用的是 OpenRouter/Wafer 路由，不是成本承诺。
- 侧问不支持附件；线程默认只在内存里，重启即失。
- DSH 是开发者预览，版本几天一变；插件只承诺声明的版本范围。
- Desktop 复用同一套 Web UI，但冒烟测试是手动的。

## 求反馈

想听听大家的场景：长任务里你最想中途问什么？另外如果你在 `dsh-v0.2.3-alpha.4` 或其他版本上试，告诉我
结果和报错，我会尽快修。仓库里还有与其它 `/btw` 类插件的对比表，欢迎指正。

仓库：https://github.com/frederico-kluser/dsh-plugin-btw
npm：https://www.npmjs.com/package/dsh-btw-sidecar
```

> Antes de publicar: (1) acrescentar o link ao LINUX DO no README do repo; (2) fazer screenshot do
> corpo acima (parte polida por IA) e anexar conforme a declaração; (3) confirmar a categoria
> `开发调优`. Sem estes três passos a declaração fica falsa — não publicar.

### 15. V2EX — nó `分享创造`

Gate: conta com **30 dias**; contas novas não aparecem na homepage. Texto factual, sem promoção.

Título:

```text
dsh-btw-sidecar：给 DSH 加 /btw 侧问，不打断正在跑的智能体
```

Corpo:

```markdown
分享一个自己写的 DSH 插件。背景：用 DeepSeek Harness 跑长任务时，经常想中途问一句关于当前代码的问题，
但在主线程问会排队给智能体、打断当前回合，新开会话又丢上下文。

于是写了 `dsh-btw-sidecar`：在输入框里打 `/btw <问题>`，回答流式显示在上方卡片里，主回合继续跑。

实现上比较克制：
- 侧问请求复用父请求前缀（系统提示词、tools、toolHistory），只追加一条用户消息，缓存命中由提供方决定，
  是尽力而为，不是成本承诺。
- 侧问不运行工具（maxTurns = 1）；需要工具时按 `f` 把这次交流提升为 fork 子智能体。
- 侧问路径零写入，不追加会话事件、不创建子会话；提升是唯一按设计的写入。
- 每个会话最多 20 条交流的追问，可复制、插入草稿、右侧边栏展开。

安装：
dsh plugin --profile web add dsh-btw-sidecar@0.2.0

限制：DSH 是开发者预览，插件只支持 >=0.2.3-alpha.2 <0.3.0-0（Web 客户端在 alpha.3 验证）；侧问不支持
附件；线程默认在内存里；Desktop 手动验证。MIT。

仓库里有对比表、真实模型测量报告（空闲中位命中 99.88%，n=10，附路由和限制）和安全审查。欢迎试用后告诉
我 DSH 版本和遇到的问题。
https://github.com/frederico-kluser/dsh-plugin-btw
```

### 16. Juejin (掘金) — esboço de artigo técnico

Regra: conteúdo **técnico**, não promocional; sem CTA de marketing. O link do repo entra só no fim,
como referência de código.

Título proposto:

```text
在 Agent 长任务里做只读侧问：一个字节级保留请求前缀的 /btw 插件实现
```

Estrutura (título de secção + o que escrever, sem encher de produto):

1. **问题：长任务中的「我就问一句」** — 三种现有做法（主线程提问、新开会话、记下来）的取舍；为什么
   侧问需要独立请求而不是新消息。
2. **DSH 的插件面：一个 bundle，两层** — Host 服务 + Web Client bundle；`cordis.patch.yml` 如何把包挂进
   profile；`ctx.llm.prepareCall/stream`、`session.requestHeader/deriveMessages/toolHistory` 这几个公开
   接缝各自负责什么（引用官方文档，不写内部实现）。
3. **设计目标** — 不打断、零写入、缓存友好、诚实的降级；四个目标互相拉扯的地方。
4. **实现细节（核心）** — 前缀镜像与平衡截断；suffix framing（只追加一条用户消息）；`maxTurns = 1` 与
   首个 tool-call delta 中止；用 `agent/assistant-stream` 快照生成 in-flight 摘要；为什么不能用
   `tool_choice: none` 当默认（实测命中率会掉）。
5. **零写入怎么证明** — 断言路径：无 `session.append`、无 `command/run|done`、无子会话、日志哈希前后一致；
   唯一例外是显式 `f` 提升写入的 `subagent/catalog`。
6. **测量与代价** — 真实模型测量（idle 中位 99.88%，n=10；OpenRouter/Wafer 路由）；best-effort 的边界；
   Host 开销 p95 0.484 / 2.061 / 4.317 ms；浏览器 E2E 15 个阶段×3 次。
7. **不适用场景** — 需要持久侧边会话和工具时，用官方 `/side`；需要多轮持久话题时用其他插件；这个插件
   只解决「临时、只读、零写入」的问题。
8. **参考** — 仓库、`docs/ARCHITECTURE.md`、`docs/validation/`、`docs/COMPARISON.md`（写明「欢迎指正」）。

> Sem números de marketing, sem «最强/唯一». Os números acima vêm dos relatórios do repo e devem ser
> citados com a mesma ressalva que o README usa.

### 17. Bilibili — guião de vídeo (2–3 min)

Formato: gravação de ecrã + voz; sem números inventados no ecrã; dados medidos só com a ressalva.

| Tempo | Plano | Voz (zh) |
|---|---|---|
| 0:00–0:15 | Ecrã do DSH Web com um agente a correr um teste longo | 「智能体正在跑长任务，我突然想问一句：这段重试逻辑怎么处理 429？在主线程问会打断它，新开会话又丢上下文。」 |
| 0:15–0:40 | Digita `/btw …` no composer; cartão abre; resposta em stream; chip «Asked while the agent was working» | 「用 `/btw` 在输入框里直接问。回答流式显示在上方卡片里，主回合继续跑，收件箱和会话日志都不变。」 |
| 0:40–1:10 | Mostra o cartão escondido e o transcript limpo | 「按 Esc 隐藏卡片，会话保持干净：没有多出来的消息、没有工具调用、没有额外回合。」 |
| 1:10–1:40 | Segunda pergunta a partir do próprio cartão; mostra o thread | 「可以在卡片里继续追问，每个会话最多 20 条交流；追问会带上之前的交流作为上下文。」 |
| 1:40–2:10 | Pergunta que precisa de ferramenta → cartão avisa → `f` → sub-agente devolve relatório | 「侧问通道不跑工具。需要工具时按 `f`，把它提升为 fork 子智能体，结果回到主线程。这是唯一按设计的写入。」 |
| 2:10–2:30 | Slides finais: comando de instalação + repo + ressalva | 「安装一条命令：`dsh plugin --profile web add dsh-btw-sidecar@0.2.0`。要求 DSH 0.2.3 alpha 线和 Node 24。缓存复用是尽力而为——我在一条真实路由上测到空闲中位命中 99.88%（n=10），但命中由提供方决定，不是成本承诺。仓库和测量报告在简介里，MIT。」 |

Nota de produção: não mostrar diretórios locais nem chaves; usar o demo do repo como plano B se a
gravação falhar; legendar em zh; descrever o vídeo com honestidade (incluir «尽力而为» na descrição).

### 18. Xiaohongshu (小红书) — nota curta

Formato curto, sem link cru (a plataforma desencoraja links externos); dizer o nome do repo e pedir
para procurar no GitHub. Sem prometer custo/cache.

Título (≤20 字):

```text
给 AI 智能体加一个侧问按钮
```

Corpo:

```text
用 DeepSeek Harness 跑长任务时，最难受的是「我就想问一句」：
在主线程问，会排进智能体的队列；新开会话，上下文全丢。

我装了这个开源插件 dsh-btw-sidecar：
- 输入框打 /btw + 问题，回答显示在上方卡片里，智能体继续跑
- 侧问不跑工具、不写会话日志、不打断当前回合
- 卡片里能继续追问，最多 20 条交流
- 需要工具时按 f，把这次交流提升给 fork 子智能体

安装（一条命令）：
dsh plugin --profile web add dsh-btw-sidecar@0.2.0

注意：DSH 是开发者预览，插件只支持 0.2.3 alpha 线；缓存复用是尽力而为，命中由提供方决定，不是省钱承诺。
MIT 开源，GitHub 搜 dsh-btw-sidecar 就能找到。
```

Hashtags sugeridos:

```text
#DeepSeek #AI编程 #开源项目 #程序员工具 #智能体
```

> 小红书 exige `实名认证`/telefone chinês e é o canal de menor prioridade: só publicar depois de
> LINUX DO/V2EX, e sem promessas de custo.

## Apêndice — números autorizados e a ressalva obrigatória

| Número | Contexto | Ressalva que tem de acompanhar |
|---|---|---|
| 99,88% (mediana, n=10) | hit de cache em idle, medida no serviço de produção | rota `deepseek/deepseek-v4.1-flash` via OpenRouter/Wafer; best-effort; o fornecedor decide |
| 99,92% (n=5) / 99,91% (n=5) | open-turn / follow-up | idem |
| 20/20 | perguntas reais com zero escrita | medido no mesmo relatório; não é promessa para todos os caminhos |
| 1.022 testes (1.008 pass, 14 skip) | suite offline no commit RC `f68a3de` | `main` já avançou; o número é do commit citado |
| p95 0,484 / 2,061 / 4,317 ms | overhead Host em históricos pequeno / ~50K / ~200K | LLM falso; latência do fornecedor excluída |
| p95 53,7 ms | ACK do cliente | limite 150 ms |
| 15/15 fases, 3 runs | browser E2E | UI Web; Desktop é manual |

Nunca citar 99,88% como «taxa garantida» nem converter em «economia de X%». Se o canal não permitir a
ressalva (ex.: título curto), o número não entra.
