# Publication kit

The single source of the value sentence, the repository description, the release topics and the
community post draft. Copy from here — do not re-invent the wording in another file.

<a id="value-sentence"></a>
## 1. Canonical value sentence

**English (canonical, used verbatim in the README opening and, by F5-07, in `package.json#description`):**

> Ask a side question with `/btw`: it sees the whole conversation, uses no tools, writes nothing to the session and never interrupts the agent.

**Português (Brasil) (used verbatim in the Portuguese README opening):**

> Faça uma pergunta lateral com `/btw`: ela enxerga a conversa inteira, não usa ferramentas, não escreve nada na sessão e nunca interrompe o agente.

The sentence states only verifiable behavior (R1–R4): it sees the conversation, it uses no tools, it
writes nothing to the session, it does not interrupt the agent. It makes **no cost promise** — the
cache is best-effort and measured numbers live in the README and in `docs/validation/`.

<a id="install-command"></a>
## 2. Install command

```sh
dsh plugin --profile web add dsh-btw-sidecar@<version>
```

Desktop uses `--profile desktop` through the CLI that Desktop installs (see the README **Install**
section). The repository stays private until the release task publishes it: while private, the
`github:` install and the npm registry links are expected to fail, and the documentation linter treats
them as warnings (`docs/INSTALL.md` is the pending page owned by the release documentation task).

<a id="topics"></a>
## 3. Repository topics

`dsh-plugin`, `deepseek-harness`, `btw`, `cordis`, `side-question`, `kv-cache`, `nodejs`,
`typescript`.

The first four are mandatory; the rest are descriptive. Do not add a topic about a feature the package
does not have (for example `tools` or `subagents` alone: promotion is documented, but the side
question itself is tool-free).

<a id="draft-post"></a>
## 4. Draft post for "Show Your Plugins!"

Objective, ≤ 250 words, no promise of result. The table is the honest summary, not a scoreboard.

```markdown
### Show Your Plugins! — `dsh-btw-sidecar`

**Ask a side question with `/btw`: it sees the whole conversation, uses no tools, writes nothing to
the session and never interrupts the agent.**

Install: `dsh plugin --profile web add dsh-btw-sidecar@<version>`

**What it does.** Type `/btw <question>` in the composer while the agent keeps working. The request
mirrors the parent request prefix — same system prompt, `tools` and `toolHistory` — and appends one
user message, so the provider can reuse the cached prefix instead of re-reading the context. The
answer streams into a card above the composer. Nothing is written to the session, no tool runs, and a
running agent is not interrupted.

**What it adds beyond a plain message.** Follow-ups up to 20 exchanges, copy, insert into the draft,
an expanded view, and `f` to promote the exchange to a fork sub-agent that can use tools but cannot
ask for approvals.

**What it does not do.** It does not run tools in the side channel, does not write to the session log
(except the explicit promotion), does not create a durable side session and does not promise a cache
hit — the provider decides cache reuse. It is a developer-preview plugin against a moving DSH target
(`engines.dsh >=0.2.3-alpha.2 <0.3.0-0`).

**Evidence instead of claims.** Offline suite, DSH contract/runtime suites, browser E2E, a real-model
measurement (idle median hit 99.88%, zero-write 20/20) and the security review are all in the
repository: `docs/validation/`, `docs/gates/` and `docs/SECURITY-REVIEW.md`.

MIT licensed. Feedback and corrections welcome — including to the comparison table in
`docs/COMPARISON.md`.
```

<a id="communities"></a>
## 5. Community directories (optional)

Optional, and only after the maintainer's review: DSH plugin lists/awesome lists and the project's
Discussions. Each submission uses the same value sentence and the same honest limitations. Do not
submit to a directory whose rules require a public release before the repository is public; do not
create accounts, tokens or calendar entries for publication without an explicit request from the
maintainer.

<a id="checklist"></a>
## 6. Pre-publication checklist

- [ ] Repository description equals the English value sentence (without the trailing period variants).
- [ ] `package.json#description` equals the English value sentence.
- [ ] README/README.pt-BR openings match §1 verbatim.
- [ ] Topics from §3 applied; no duplicates.
- [ ] npm package name `dsh-btw-sidecar` is the repository's package name (checked in the manifest).
- [ ] `node docs/tools/check-docs.mjs --config --external --strict` passes on the release commit.
- [ ] The release itself follows `docs/RELEASING.md`.
