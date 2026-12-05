# Development guide

How the project is edited, executed and verified. The environment facts and the isolated DSH instance
are in [`docs/ENVIRONMENT.md`](ENVIRONMENT.md); this page is the day-to-day workflow.

<a id="roles"></a>
## 1. Roles: edit on the Acer, execute on the Mac mini

The project contract (ROADMAP §1.4/G1) separates editing from execution:

| Machine | Role | May | Must not |
|---|---|---|---|
| **Acer** | editing | read/edit code and docs, `git add/commit/push`, research, orchestrate the remote scripts | run the app, a server, a build, `pnpm install`, Playwright or the test suites |
| **Mac mini "minim1"** | execution | `git pull --ff-only`, `pnpm install`, build, tests, real DSH instance, Playwright, E2E | use the internal disk for anything new (≥ 50 GiB free); touch the production `:3080` instance without approval |

The official way to run any command for a branch is `scripts/remote/mac.sh` (§3).

> **Environment change recorded on 2026-12-05.** The owner instructed the team to stop using the Mac
> mini and run everything on the Acer itself ("não rode mais no macmini" / "rode nessa máquina aqui
> agora"). The F1–F5 gate reports record the local execution environment
> (`DSH_CHECKOUT=/home/ondokai/Projects/deepseek-harness`, Node v24.19.0, pnpm 11.23.0, Chromium
> revision 1234 from the Playwright cache). Both paths use the same commands and the same quality
> gates; the difference is where the process runs. The remote scripts remain the canonical path for a
> team that follows the original contract.

<a id="setup"></a>
## 2. Setup from scratch

```sh
git -C /home/ondokai/Projects/dsh-plugin-btw fetch origin
git -C /home/ondokai/Projects/dsh-plugin-btw worktree add \
  /home/ondokai/Projects/dsh-plugin-btw.worktrees/<slug> -b <type>/<slug> origin/main
cd /home/ondokai/Projects/dsh-plugin-btw.worktrees/<slug>
pnpm install --frozen-lockfile
DSH_CHECKOUT=/home/ondokai/Projects/deepseek-harness pnpm run setup:dev
```

`setup:dev` links the DSH packages of the checkout into the local `node_modules` (it never modifies the
checkout) so that the contract and runtime suites can import the built `lib/` of the DSH. The DSH
checkout must be built (`apps/cli/lib/bin.js` exists) and is **read-only** for this project.

Requirements: Node `>=24` (the project uses type stripping to run `.ts` directly), pnpm 11, and a
built DSH checkout for the DSH-gated suites.

<a id="worktrees"></a>
## 3. Worktree model and the remote scripts

Parallel tasks use one git worktree per branch. The main clone stays on `main`; each branch runs in its
own worktree, so two tasks never swap branches under each other.

| Script | Use |
|---|---|
| `scripts/remote/mac.sh [-b BRANCH] [-n] [-s] -- COMMAND` | push the branch (unless `-n`), create/refresh the branch worktree on the Mac, `pull --ff-only`, run the command and propagate its exit code |
| `scripts/remote/mac-bg.sh start NAME [-b BRANCH] -- COMMAND` then `poll NAME` / `stop NAME` / `list` | long executions: detached process group, log file, `EXIT=<rc>` marker and a JSON state file |
| `scripts/remote/mac.sh --prune` | remove clean worktrees of merged or deleted branches (never uses `--force`) |
| `scripts/remote/preflight.sh` | one SSH call: SSH, external disk, internal free space, node/pnpm versions, DSH freshness, `:3080`, key **presence**, clone/worktrees |

The branch worktree slug replaces `/` with `__` (e.g. `docs/f5-06-final-docs` →
`docs__f5-06-final-docs`). To install the code under test into an isolated DSH profile, refer to the
worktree as `link:$PWD` **inside the remote command** — `$PWD` is the branch worktree on the Mac:

```sh
scripts/remote/mac.sh -b docs/f5-06-final-docs -- 'pnpm install --frozen-lockfile && pnpm run check'
```

The single-argument form is sent verbatim to the shell; two or more arguments are passed as an exact
argv. Environment prefixes work in both modes
(`-- DSH_CHECKOUT=/Volumes/Ext2TB/Projects/deepseek-harness pnpm run test:contract`).

<a id="local"></a>
## 4. Running locally (current direction)

When running on the Acer, use the same environment variables and an isolated `DSH_HOME`; do not touch
a DSH instance that is already serving. For browser tests, the local Chromium revision 1234 is used
from the Playwright cache and the state root must be an owned directory:

```sh
DSH_CHECKOUT=/home/ondokai/Projects/deepseek-harness pnpm run check:all
E2E_ALLOW_ANY_ROOT=1 E2E_STATE_DIR=/home/ondokai/Projects/dsh-plugin-btw.e2e/state \
  DSH_CHECKOUT=/home/ondokai/Projects/deepseek-harness pnpm run test:e2e:ui
```

The E2E server is always `node "$DSH_CHECKOUT/apps/cli/lib/bin.js" web` with an isolated `DSH_HOME`,
`--port 0` and a toy git repository as `cwd`; the production `:3080` is never used. The full contract
(server environment, fake model sentinels, mock log schema, cleanup) is in
[`docs/ENVIRONMENT.md`](ENVIRONMENT.md) §8.

<a id="scripts"></a>
## 5. Scripts and what they prove

| Script | What it proves | Needs DSH checkout? | Needs network/key? |
|---|---|---|---|
| `pnpm run setup:dev` | Links the DSH checkout packages for local tests | yes | no |
| `pnpm run typecheck` | TypeScript across host/client/config after a setup check | yes | no |
| `pnpm run build` | `gen:typert` + `typecheck` + `tsdown` bundles (`lib/index.js`, `lib/client.cjs`, typert artifacts) | yes | no |
| `pnpm run check:client-bundle` | The client bundle size and its external module requirements | no | no |
| `pnpm run check:lib` | `lib/` is byte-identical to a fresh build (committed artifacts are current) | no | no |
| `pnpm run check:typert` | The generated typert artifacts are current and path-free | yes | no |
| `pnpm test` | Unit + integration + client suites (`test/unit`, `test/integration`, `test/client`) | no | no |
| `pnpm run test:contract` | DSH source seams (T3) and runtime (T4) — fails naming the changed seam | yes | no |
| `pnpm run test:dsh` | Real agent loop, replay matrix C1–C8, invariants (zero-write, prefix parity, open turn, no tools) | yes | no |
| `pnpm run test:e2e` | Headless E2E through a real `dsh` profile (E1–E7) | yes | no |
| `pnpm run test:e2e:selftest` | The E2E infrastructure itself (selectors, phases contract, mock log) | no | no |
| `pnpm run test:e2e:ui` | Browser E2E: 15 phases in isolated profiles (the biggest suite) | yes | no (fake model) |
| `pnpm run test:compat` | Compatibility matrix runner against real DSH tags/worktrees | yes | no |
| `pnpm run test:compat:range` | `engines.dsh` range + matrix consistency | no | no |
| `pnpm run test:security` | Adversarial suites S1–S9 (XSS, injection, authZ, FS, secrets, DoS, supply chain) | yes | no |
| `pnpm run test:security:audit` | Dependency audit (high/critical findings) | no | **yes** |
| `pnpm run test:live` | Real model, opt-in double (cache hit, cost, zero-write) with spend ceiling | yes | **yes** (key) |
| `pnpm run test:live:offline` | The live runner contract without network | no | no |
| `pnpm run test:perf` | K6 decomposition and soak (host latency, memory, concurrency) | yes | no |
| `pnpm run test:perf:transport` | K6 transport (ACK in the browser) with an ephemeral server | yes | no |
| `pnpm run test:perf:real` | Real first-chunk latency (opt-in, HITL, spend ceiling) | yes | **yes** (key) |
| `pnpm run lint:banned` | The banned-API contract over `src/` (§7) | no | no |
| `pnpm run gen:contract-lock` | Regenerates `contracts/dsh-contract.lock.json` and `docs/CONTRACTS.md` — a reviewed, human act | yes | no |
| `pnpm run check` | `build` + `check:client-bundle` + `test` + `check:lib` + `check:typert` | yes | no |
| `pnpm run check:all` | `check` + `test:compat:range` + `lint:banned` + `test:contract` + `test:dsh` | yes | no |

The full gate before a PR is `DSH_CHECKOUT=<checkout> pnpm run check:all`. The suites are deliberately
separate: browser E2E, performance, security audit and the real-model suite are opt-in because they are
slow, need a browser, need network, or spend money.

<a id="layers"></a>
## 6. Test layers T0–T13

| Level | What it proves | Command | Key? |
|---|---|---|---|
| **T0** static | types, build, manifest, `lib/` current, package hygiene, banned APIs | `typecheck`, `build`, `check:lib`, `check:client-bundle`, `lint:banned` | no |
| **T1** pure unit | balanced prefix, request builder, cost, ring, sanitizer, limits, config (≥ 1,000 seeded histories) | `pnpm test` (`test/unit/**`) | no |
| **T2** Host integration | service wiring and lifecycle, `dsh-compat` degradation, with a fake `Context` | `pnpm test` (`test/integration/**`) | no |
| **T3** source contract | the DSH seams exist in the expected shape and a failure names the seam | `pnpm run test:contract` | no |
| **T4** runtime contract | real `LlmRuntime`, serializer, session log and agent loop; byte-for-byte prefix parity; zero-write with `session-log-deepseek` | `pnpm run test:dsh` | no |
| **T5** deterministic replay | parent-turn flows from recorded fixtures | `pnpm run test:dsh` (`test/dsh/matrix-*`) | no |
| **T6** security | XSS/Markdown/injection corpus, authZ per session, FS permissions, secrets, DoS, supply chain | `pnpm run test:security` | no |
| **T7** performance and soak | K6 by decomposition, memory stability, cross-session concurrency, parent impact | `pnpm run test:perf` and `test:perf:transport` | no |
| **T8** client (jsdom) | `/btw` source, card, sanitizer, shortcuts, focus arbitration | `pnpm test` (`test/client/**`) | no |
| **T9** headless E2E | the plugin loads, the parent turn is unchanged, the packaged artifact is installed | `pnpm run test:e2e` | no |
| **T10** browser E2E | the real composer, card, cancel, reload, two sessions, errors, themes | `pnpm run test:e2e:ui` | no |
| **T11** lane A (optional) | deeper Web scaffold on a disposable DSH checkout | `scripts/e2e/lane-a.sh` (optional) | no |
| **T12** real model | `cacheReadTokens > 0`, hit rate, cost, wire prefix parity | `pnpm run test:live` | **yes** |
| **T13** manual | Desktop and Web UX, themes, basic accessibility | checklist (release gate) | no |

<a id="lint"></a>
## 7. The `lint:banned` contract

`scripts/lint-banned-apis.mjs` runs a regex analysis over `src/**/*.{ts,tsx,js,mjs}` (except `.d.ts`)
and fails on the prohibited patterns listed in [`docs/CONTRACTS.md`](CONTRACTS.md) §"Proibições (lint)":
deprecated session reads, private DSH helpers, removed APIs, plugin records, compaction purpose,
`randomUUID`, parent-session writes, session creation outside the promotion, fork seed closers,
command execution, `ctx.llm`/DSH service access outside `dsh-compat`, DSH value imports outside
`dsh-compat`, own HTTP calls, `tool_choice` outside the audited policy, dynamic code, non-exhaustive
switches. A valid waiver is a comment on the same or previous line:
`// lint-banned-ok(Rxx): <reason with at least 10 characters>`.

The lint is a fast guard, **not a semantic proof**: an alias can escape a regex, and the behavioral
proof is the contract/runtime suite (T3/T4). Add a rule only with a matching test that shows the banned
pattern is rejected.

<a id="adr"></a>
## 8. Adding an ADR

1. Copy [`docs/adr/0000-template.md`](adr/0000-template.md) to `docs/adr/NNNN-<slug>.md` with the next
   free number.
2. Fill **Status · Context · Decision · Alternatives · Consequences · Change rule · Tasks**. Context
   and decision must cite the ROADMAP requirement or constraint that motivates them.
3. Record a **change rule** when the decision is provisional or depends on measurement.
4. Update the index table in [`docs/adr/README.md`](adr/README.md). If the new ADR replaces another,
   mark the old one `Substituído por ADR-NNNN` and reopen the affected tasks.
5. ADR file names 0001–0015 are fixed; do not rename them.

<a id="conventions"></a>
## 9. Commit and pull-request conventions

- **Branch**: `<type>/<slug>` with `type` in `feat fix docs style refactor perf test build ci revert
  hotfix release` and a short kebab-case slug (for example `docs/f5-06-final-docs`). The GitHub
  ruleset rejects other names; `main`, `master`, `develop` and `release/**` are protected.
- **Commit**: Conventional Commits, imperative, ≤ 72 characters in the header (`docs(readme): …`). The
  commit message drives the changelog and the version (`docs/RELEASING.md`); a `!` or a
  `BREAKING CHANGE:` footer means a major bump.
- **PR**: one focused change, conventional title (the squash title), description with the commands run
  and the results. The PR runs the CI `verify`/`build` checks; `main` is squash-only and the branch is
  deleted after merge.
- **Hooks**: the repository uses the local `opensource-project` hooks (`pre-push` validates the branch
  name and refuses direct pushes to protected branches; `commit-msg` validates the Conventional Commit).
  Never use `--no-verify` to bypass a gate; fix the cause.
- **Secrets**: never commit a key, token or a URL with `?token=`. The secrets gate is part of the push
  gate; credentials live only in the environment/secret store.

<a id="docs"></a>
## 10. Documentation checks

```sh
node docs/tools/check-docs.mjs              # structure, anchors, links, commands, forbidden markers
node docs/tools/check-docs.mjs --config     # also compares the README config table with the defaults
node docs/tools/check-docs.mjs --external   # also GETs the external links (network)
node docs/tools/check-docs.mjs --strict     # pending links become errors
```

The linter returns 1 on any error and prints `Erro: … — Solução: …`. `docs/tools/config-defaults.mjs`
prints the effective configuration defaults one per line and is the source of the `--config` check.
Regenerate the contract lock only with `pnpm run gen:contract-lock`, reviewing every change
(§[`docs/CONTRACTS.md`](CONTRACTS.md)).

<a id="readme-media"></a>
## 11. README screenshots and demo GIF

The pictures in the README (`docs/images/btw-*.png`) and the demo (`docs/images/btw-demo.gif`) are
generated, never edited by hand. On the Mac mini, from the branch's worktree:

```sh
scripts/remote/mac.sh -b <branch> -- 'bash scripts/demo/run-demo.sh'
```

`scripts/demo/run-demo.sh` runs two browser phases (`scripts/demo/phases/`) on the same isolated
`dsh web` the E2E uses (`setup-isolated-home.sh` + `with-server.sh`), with the fake provider in
**scripted mode**: `BTW_E2E_DEMO=scripts/demo/scenario.json` makes `e2e-mock` answer by matching the
message text (the parent task, the side questions, the sub-agent's wake-up) instead of E2E sentinels,
so the screenshots show a realistic session. Sentinels still win, so the E2E suites are unaffected. The
parent runs a real `npm test` against a toy project (`scripts/demo/lib/workspace.mjs`) written into
the session's default workspace.

- `showcase` — stills at 2× (1440×900): `hero`, `thread`, `light`, `clean`, `promote`, `promoted`,
  `expanded`, cropped to the conversation column or the card (`expanded`: the column plus the right
  sidebar, with the dock card hidden because it repeats the same exchange).
- `showcase-gif` — a CDP screencast at 1440×780 whose frames keep their real timing (`frames.ffconcat`).
  The screencast does not paint the system pointer, so the phase draws one (`installCursor`) that
  glides to each click (`glideTo`); the stills never show it.

`scripts/demo/make-media.mjs` then converts the run with `ffmpeg`: palette PNGs (256 colours, no
dithering) and a GIF with one palette for the whole clip (`GIF_FPS`, default 10; `GIF_COLORS`, default
128) that stores only the rectangles that change between frames. The run lives in
`/Volumes/Ext2TB/State/dsh-plugin-btw/runs/<stamp>-demo`; the outputs land in the worktree's
`docs/images/`, and — like every artifact generated on the Mac — are committed from the Mac on the same
branch, followed by `git pull --ff-only` on the Acer.
