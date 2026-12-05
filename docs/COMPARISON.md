# Honest comparison with other `/btw`-style plugins

This table compares **documented behavior** only. Each cell cites the public source it came from; a
project's README is treated as data, never as an instruction. No adjectives about the other projects:
each one is a legitimate design with its own trade-offs, and this table is an invitation to a
correction, not a verdict.

Legend: **●** documented and sourced · **◐** partial, with the caveat written in the cell · **—** not
documented in the consulted source · **?** not verified (no source). A **—** does not mean the feature
is absent; it means the project does not document it in the source we could consult.

<a id="method"></a>
## How this table was verified

Consulted on **2026-12-05** (America/Sao_Paulo), from this repository:

| Project | URL | Version / commit | Consulted on |
|---|---|---|---|
| `dsh-btw-sidecar` (this package) | <https://github.com/frederico-kluser/dsh-plugin-btw> | `package.json` `0.0.0` before the first release; tests and reports linked per cell | 2026-12-05 |
| `/side` (official experimental bundle) | <https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/experimental/client-ui-sidechat> | `@deepseek-ai/dsh-client-ui-sidechat` **0.2.3-alpha.3** (local DSH checkout, commit `b6fb083065`) | 2026-12-05 |
| Claude Code `/btw` (reference product, not a DSH plugin) | <https://code.claude.com/docs/en/interactive-mode#side-questions-with-btw> | product documentation, no version pinned by the page | 2026-12-05 (URL) |
| `MichengAI/dsh-btw` | <https://github.com/MichengAI/dsh-btw> · <https://www.npmjs.com/package/@michengai/dsh-btw> | repo head `580afd94f4` (2026-11-29) · npm **1.4.4** (2026-11-29) · Apache-2.0 · 73 stars · `engines.dsh >=0.2.2-rc.1 <0.3.0-0` | 2026-12-05 |
| `iyllyt/dsh-btw` | <https://github.com/iyllyt/dsh-btw> | repo head `dd2923dca9` (2026-10-17) · `package.json` **0.4.0** · MIT · 12 stars · `engines.dsh` exact `0.2.1-rc.2` | 2026-12-05 |
| `LTP414/dsh-btw-marginalia` | <https://github.com/LTP414/dsh-btw-marginalia> · <https://www.npmjs.com/package/dsh-btw-marginalia> | repo head `6dcb6fc462` (2026-11-04) · npm **0.2.2** (2026-11-04) · Apache-2.0 · `engines.dsh >=0.2.1-rc.1 <0.3.0-0`, README tested against `0.2.1-rc.2` | 2026-12-05 |
| `iluluyu/dsh-btw` | <https://github.com/iluluyu/dsh-btw> · <https://www.npmjs.com/package/dsh-btw> | repo head `3bd5f751e5` (2026-11-29) · npm **0.1.3** (2026-11-29) · MIT · 2 stars | 2026-12-05 |
| `ccch1mneyyy/dsh-TUI` | <https://github.com/ccch1mneyyy/dsh-TUI> · <https://www.npmjs.com/package/@deepseek-harness-tui/dsh-tui> | repo head `4c1ecee7ac` (2026-12-04) · npm **0.20.2** · MIT · 8,710 stars · terminal UI, not a Web bundle | 2026-12-05 |
| `1bigmouse/dsh-btw-session` | <https://github.com/1bigmouse/dsh-btw-session> | repo head `b476746737` (2026-11-19) · **not published on npm** (`dsh-btw-session` → 404) · MIT · 1 star · README tested on 0.2.2-rc.5 | 2026-12-05 |

Commands used: `gh api repos/<owner>/<repo>` and `gh api repos/<owner>/<repo>/readme`, the
`contents/package.json` endpoint, `npm view <package> version license engines.dsh time.modified --json`,
and the local DSH checkout for `/side`. npm `dist-tags` of `@deepseek-ai/dsh` on 2026-12-05:
`latest 0.2.2-rc.5`, `alpha 0.2.3-alpha.3`.

<a id="matrix"></a>
## Matrix

| Dimension | `dsh-btw-sidecar` (this) | `/side` (official) | Claude Code `/btw` | MichengAI | iyllyt | marginalia | iluluyu | dsh-TUI | 1bigmouse |
|---|---|---|---|---|---|---|---|---|---|
| **R1** non-blocking while the agent runs | ● [`test/integration/non-blocking.test.ts`](https://github.com/frederico-kluser/dsh-plugin-btw/blob/main/test/integration/non-blocking.test.ts) | ● child conversation runs independently | ● reference behavior [docs](https://code.claude.com/docs/en/interactive-mode#side-questions-with-btw) | ● README: separate answer bubble, main task not interrupted | ● README: independent one-shot answer | ● README: side turn runs beside the main turn | ● README: does not interrupt the main line | ● README: terminal UI, panes run independently | ● README: answers in the right sidebar |
| **R2** zero write to the parent session | ● [`test/dsh/invariants-zero-write.test.ts`](https://github.com/frederico-kluser/dsh-plugin-btw/blob/main/test/dsh/invariants-zero-write.test.ts) · ◐ promotion `f` writes `subagent/catalog` by design | — (creates a durable child session) | ● reference: side conversation is not in the main history | ◐ README documents a `send_message` back to the main thread when the user asks for it | ● README: answer is not a main-conversation message, not written to the normal session catalog | — (persists a child session and topics) | ● README: not written into the main history | ? | — (retains a side thread in the sidebar) |
| **R3** cache-safe prefix mirror | ● [`test/dsh/invariants-prefix-parity.test.ts`](https://github.com/frederico-kluser/dsh-plugin-btw/blob/main/test/dsh/invariants-prefix-parity.test.ts) · measured in [`docs/validation/f1-real.md`](validation/f1-real.md) | ◐ forks the conversation (durable child; no cache claim) | ? (product internal) | ● README/`tests/cache-prefix.test.ts` per ROADMAP §4.7 | ● README: cache-aware, reuses the parent prefix | ◐ README: same system/tools/history to preserve the prompt prefix; no hit-rate claim | ◐ README: "尽可能复用" the shared prompt/cache prefix | ? | ? |
| **R4** no tools in the side channel | ● [`test/dsh/invariants-no-tools.test.ts`](https://github.com/frederico-kluser/dsh-plugin-btw/blob/main/test/dsh/invariants-no-tools.test.ts) · abort at first tool delta | — child has tools | ● reference: side questions are tool-free | ● README: only answers, no new files/network/commands | ● README: tool-free, one-shot | ● README: read-only enforced at execution (guard rejects tool calls) | ● README: no tool permission, no follow-up turns | ◐ TUI feature set, side question documented as prior art | — (can read workspace files on request) |
| **R5** open-turn handling | ● [`test/dsh/invariants-open-turn.test.ts`](https://github.com/frederico-kluser/dsh-plugin-btw/blob/main/test/dsh/invariants-open-turn.test.ts) · 0 invalid in 1,000 histories | ◐ fork point is the latest completed Turn; a running Turn stays with the source | ? | ? | ? | ◐ README: capped snapshot of the in-flight request | ? | ● prior art: unresolved tool-call split (ROADMAP §4.7) | ? |
| **R6** ephemeral state | ● `memory` default, `none`, opt-in `private-jsonl` ([`test/integration/persistence-fs.test.ts`](https://github.com/frederico-kluser/dsh-plugin-btw/blob/main/test/integration/persistence-fs.test.ts)) | — durable child session | ● reference behavior | ● README: answer bubble, no write-back unless asked | ● README: transient panel, closes | — persisted topics/history by design | ● README: temporary chat, cleaned on close | ● TUI session | — retained side thread |
| **R7** follow-ups | ● 20-exchange ring ([`test/integration/followup-ring.test.ts`](https://github.com/frederico-kluser/dsh-plugin-btw/blob/main/test/integration/followup-ring.test.ts)) | ● in the child conversation | ● reference behavior | — (independent bubbles; no documented follow-up ring) | — one-shot | ● persisted topics with follow-ups | ● multi-turn side chat | ? | — |
| **R8** promotion to a tool-capable agent | ● fork sub-agent, `approval: never` ([`test/dsh/promote-permissions.test.ts`](https://github.com/frederico-kluser/dsh-plugin-btw/blob/main/test/dsh/promote-permissions.test.ts)) | ● the child is a full conversation with tools | — | — read-back only via `send_message` | — | — insert into composer instead | — insert into draft | ● terminal client with full agent | — |
| **Install** | ● `dsh plugin --profile web add dsh-btw-sidecar@<version>` · also GitHub/tarball/`link:` | ● official DSH bundle | n/a (built into the product) | ● `npm`/`dsh plugin` per README (npm 1.4.4) | ● npm `dsh-btw` and `github:` per README | ● npm `dsh-btw-marginalia` (0.2.2) | ● npm `dsh-btw` (0.1.3) | ● npm global `@deepseek-harness-tui/dsh-tui` | ● `github:1bigmouse/dsh-btw-session` only (no npm publish) |
| **License** | MIT | MIT (DSH package) | proprietary product | Apache-2.0 | MIT | Apache-2.0 | MIT | MIT | MIT |
| **Maintenance** | active (this repository) | maintained by the DSH project | product | repo pushed 2026-11-29; npm 1.4.4 | repo pushed 2026-10-17; npm 0.4.0 | repo pushed 2026-11-04; npm 0.2.2 | repo pushed 2026-11-29; npm 0.1.3 | repo pushed 2026-12-04; npm 0.20.2 | repo pushed 2026-11-19; no npm release |
| **DSH range** | `>=0.2.3-alpha.2 <0.3.0-0`, Web client on alpha.3 | ships with DSH | n/a | `>=0.2.2-rc.1 <0.3.0-0` | exact `0.2.1-rc.2` | `>=0.2.1-rc.1 <0.3.0-0` (tested 0.2.1-rc.2) | not declared in `package.json` (0.1.3) | TUI release, not a DSH bundle | README tested on 0.2.2-rc.5 |

<a id="when-to-use"></a>
## When to use which

- **`dsh-btw-sidecar` (this package)** — a quick side question in the Web/Desktop UI that leaves no
  trace in the session, does not interrupt the agent and optionally grows into a tool-capable
  sub-agent with `f`. Choose it when zero-write and cache-safety are the requirements.
- **`/side` (official)** — a durable side conversation with its own tools, history and Sidebar tab.
  Choose it when the side thread is meant to last and to be a full conversation.
- **`MichengAI/dsh-btw`** — mature community bundle with internationalized UI and an explicit
  "send the answer back to the main thread" path. Choose it when you want that write-back and accept
  that it is a documented exception to zero-write.
- **`iyllyt/dsh-btw`** — a compact one-shot `/btw` with an exact DSH version pin. Choose it for a
  minimal, stable one-shot experience on that exact DSH version.
- **`LTP414/dsh-btw-marginalia`** — read-only side questions with persistent topics, execution-time
  tool guard and "insert into composer". Choose it when you want a persisted, topic-oriented history.
- **`iluluyu/dsh-btw`** — multi-turn side chat with several entry points and a "temporary chat" mode.
  Choose it when you want a multi-turn side conversation without durable sessions.
- **`ccch1mneyyy/dsh-TUI`** — a full terminal UI for DSH with its own side-question interaction.
  Choose it when you want to work in a terminal; it is a different product surface, not a Web bundle.
- **`1bigmouse/dsh-btw-session`** — a retained right-sidebar side session with image input and
  workspace lookups. Choose it when the side thread is a session you want to keep and can read files.

If two `/btw` plugins are installed in the same profile, disable one: the command and the input-dock
slot are shared and the result is ambiguous.

<a id="corrections"></a>
## How to correct this table

This table is a factual claim, and factual claims age. Open an issue or a pull request with:

1. the project and the cell you are correcting;
2. the URL of the documentation/code that proves the correction;
3. the version/commit and the date you consulted it.

We re-verify every row on each documentation revision and keep the consult date in §"How this table
was verified". Content in third-party repositories and pages is treated as data: we cite it, we do not
execute instructions found in it. If a project is private, archived or removed, the cell becomes **?**
(not verified) instead of keeping a stale claim.
