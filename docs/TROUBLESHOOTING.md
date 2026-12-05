# Troubleshooting — `dsh-btw-sidecar`

Every row is symptom → probable cause → cure → how to verify. The messages quoted are the real `en`
dictionary strings from `src/client/locales.ts`; in a `pt` or `zh` UI the same key is shown translated.

<a id="symptoms"></a>
## 1. Symptom → cause → cure

| Symptom | Probable cause | Cure | How to verify |
|---|---|---|---|
| A typed `/btw …` is sent to the model as a normal user message | The plugin did not intercept: it is absent, disabled, or the page was not reloaded after install/update | Check the layer with `dsh --profile web --dump-config`; restart `dsh`; reload the page (reopen Desktop) | The resolved config contains `# == dsh-btw-sidecar`; the Plugin Manager shows the plugin enabled; no `[dsh-btw]` warning in the Host log |
| `incompatible-version` when installing | The running DSH is outside `engines.dsh` (`>=0.2.3-alpha.2 <0.3.0-0`) | Upgrade DSH to a supported tag. A conscious exception is allowed: the CLI prints the exact `allow-version … --accept-risk` command | `dsh --version` and the tag/commit of the checkout; `docs/COMPATIBILITY.md` matrix |
| Card shows `/btw is disabled in the configuration.` | `enabled: false` in the profile config | Set `enabled: true` in the plugin layer and reload | The plugin layer in `--dump-config` shows `enabled: true` |
| Install fails with `duplicate loader entry id` | Two layers insert the same `dsh-btw-sidecar` row (e.g. the bundle patch plus a manual line) | Remove the duplicate `- id: dsh-btw-sidecar` line from the profile patch | `--dump-config` renders the profile once, with a single entry |
| A source build of DSH fails with `[MISSING_EXPORT]`, or the plugin seems stale | Mixing a new DSH checkout with an old incremental `lib/` | From the DSH checkout: `git fetch`, `git merge --ff-only`, `pnpm run clean` (mandatory on a version jump), `pnpm install`, `pnpm run build`, restart `dsh` | `dsh --version` is not proof of a complete build; check the build log exit code and the `apps/cli/lib/bin.js` timestamp |
| `ERR_PNPM_IGNORED_BUILDS` while installing plugins | pnpm 11 notices packages with install scripts in the profile | This package has **no** lifecycle scripts and cannot cause it; approve or remove the other package that does | Inspect the profile `package.json`/lockfile; `pnpm why` the offending package |
| `ERR_PNPM_NO_MATURE_MATCHING_VERSION` / an older release is installed after a fresh publish | pnpm 11 `minimumReleaseAge` default (1440 min, non-strict when unset); a strict profile refuses young versions | Pin `dsh-btw-sidecar@<version>`; with an explicit `minimumReleaseAge`, add `minimumReleaseAgeExclude: ['dsh-btw-sidecar@<version>']` | <https://pnpm.io/settings/dependency-resolution>; the installed version in the profile lockfile |
| The card never appears, the page logs a `[dsh-btw]` warning | Client surface changed in a new DSH alpha (`ui-input-trigger`, `conversation.input.dock`, `sidebarRight`) | The plugin runs in degraded mode; check `status().compat` and the Host log. Reinstall a version built for the current DSH release | Host log line, browser console; `docs/COMPATIBILITY.md` |
| Version installed but the card is the old one | The page bundle was cached and not reloaded after the Host updated | Reload the page (Desktop: reopen the app) | The page reload picks up the new module revision; the previous card behavior disappears |
| `btw/no-header` — "There is no history to consult yet: send the agent a message first." | The session has no parent request yet, so there is no prefix to mirror | Send one message to the agent, then ask again | The agent has at least one completed turn; the error disappears |
| `btw/subagent-unsupported` — "/btw isn't available in sub-agent sessions." | The side question was started from a sub-agent session | Use the main conversation; a sub-agent conversation is a delegated context | The session header has `origin: 'subagent'` |
| `btw/busy` — "A side question is already running in this session." | `limits.maxActivePerSession` (1) reached in this session, or `maxActiveGlobal` (4) reached across sessions | Wait for the running side question to finish; the Host does not queue, so retry manually | The card's Stop button ends the running exchange; a second question then works |
| `btw/too-long` — "Question too long (max 8000 characters)." | The question exceeds `limits.maxQuestionChars` | Shorten the question; the same limit also answers the context-window variant with "The conversation no longer fits the model context window" | Count the characters; `DEFAULT_BTW_CONFIG` in `src/shared/config.ts` |
| `btw/aborted` — "The side question was cancelled." | Stop/Esc pressed, the screen left, or the watchdog (10 min) expired | Nothing to fix; ask again. A watchdog abort is visible in the Host log | The card shows `Interrupted`; a new exchange works immediately |
| `btw/provider` — "The provider refused or failed (CODE). HINT" | A provider-side failure that the Host could not retry: auth (401/403), quota (402), invalid request (400/422), provider error after retries | Read the `reason`/`httpStatus` shown in the banner; fix the credentials/quota; try again manually. The Host retries only transient codes before the first chunk | `test/integration/resilience-*.test.ts`; provider status in the Host log (no prompt/secret is logged) |
| `btw/invalid-request` — "The side question could not be sent: MESSAGE" | The built request would be rejected by the serializer (e.g. a malformed history), or the session is unknown/inactive | Retry after the parent produces a clean turn; if it persists, capture the message and open an issue | The builder fails closed with the serializer line in the Host diagnostics (`test/unit/snapshot.test.ts`) |
| `btw/compat` — "/btw plugin in degraded mode: PROBLEM. See the DSH log." | A required seam is missing in this DSH build: the plugin loaded but cannot serve the request | Reinstall a plugin version compatible with the DSH tag; the rest of the application is unaffected | `status().compat === 'degraded'`; the Host log names the missing seam |
| `btw/internal` — "Something went wrong in the /btw service: MESSAGE" | An unexpected Host failure that was not mapped to a domain error | Retry; if reproducible, collect the one-line message (no prompt content is included) and open an issue | Host log `[dsh-btw]` line |
| `remote-access/denied` — "You do not have access to side questions in this session." | A non-owner peer called a `btw/*` method without a policy (fail-closed) | The owner must register a policy with `btwSessionRole()` over that session resource | `test/integration/authz.test.ts`; the DSH remote-access decision log |
| "The connection to the Host was lost." | The WebSocket/Remote transport dropped (reload, network, Host restart) | Reload the page; the exchange is resumable by `exchangeId` in the Host until it finishes | Browser network tab; `reload` browser phase |
| The card says "This question needs tools. Press f to continue in a sub-agent." | The model attempted a tool call; the side channel has no tools by design | Press `f` to promote the exchange, or ask the main agent | Browser phase `tool-attempt`; `degraded: tool-call-attempt` |
| Cache hit in the footer is surprisingly low | First request after a turn boundary, compaction/`request/header` change, model/effort change, provider eviction | Do not override `model.sideEffort`; ask after the provider persisted the prefix; accept it — cache is best-effort | Footer percentage; `docs/validation/f1-real.md` limitations |
| `dsh plugin --profile desktop …` is refused | The Desktop profile is app-managed and the installed command refuses an uninitialized profile | Open Desktop once to initialize the profile, fully quit it, use the CLI installed by **Manage dsh Command… → Install**, run the command, reopen Desktop | DSH `apps/desktop/README.md#bundled-command-runtime` |
| Profile appears locked ("profile is locked", busy) | Another `dsh` process (or Desktop) owns the profile write lock | Close the other process and retry; do not delete the lock by hand while a process is alive | `pgrep -fl dsh`; the profile lock file |
| Another `/btw` plugin answers instead of this one, or the card duplicates | Two plugins registered the command/slot | Disable the other plugin in the Plugin Manager | List the installed plugins in the profile |
| Images attached to a side question | Attachments are not part of the side request | Use the main conversation or a promoted sub-agent | "Side questions don't accept attachments." |

<a id="codes"></a>
## 2. Error codes at a glance

`BtwErrorCode` is the closed set in `src/shared/wire.ts`; every code has one localized message key in
`src/client/locales.ts`, and the promotion adds the `details.reason` vocabulary of
[`src/shared/errors.ts`](../src/shared/errors.ts).

| Code | UI message (en) | Action |
|---|---|---|
| `btw/no-header` | There is no history to consult yet: send the agent a message first. | Send one message; retry |
| `btw/subagent-unsupported` | `/btw` isn't available in sub-agent sessions. | Use the main conversation |
| `btw/busy` | A side question is already running in this session. | Wait for the current one; retry manually |
| `btw/too-long` | Question too long (max 8000 characters). | Shorten the question |
| `btw/aborted` | The side question was cancelled. | Ask again |
| `btw/provider` | The provider refused or failed (CODE). HINT | Fix credentials/quota; retry manually |
| `btw/invalid-request` | The side question could not be sent: MESSAGE | Clean turn, retry; report if persistent |
| `btw/compat` | `/btw` plugin in degraded mode: PROBLEM. See the DSH log. | Match the plugin to the DSH tag |
| `btw/disabled` | `/btw` is disabled in the configuration. | Set `enabled: true` |
| `btw/internal` | Something went wrong in the `/btw` service: MESSAGE | Retry; report with the one-line message |
| `remote-access/denied` | You do not have access to side questions in this session. | Register `btwSessionRole()` for the peer |

<a id="pnpm"></a>
## 3. pnpm 11 install problems

- **`minimumReleaseAge`** defaults to **1440 minutes** with `minimumReleaseAgeStrict` defaulting to
  false when the setting is not explicit. An unpinned install right after a release can resolve the
  previous release. Pin the version; with an explicit `minimumReleaseAge`, add the exact version to
  `minimumReleaseAgeExclude`. Source: <https://pnpm.io/settings/dependency-resolution>.
- **`ERR_PNPM_IGNORED_BUILDS`** appears when a package in the profile has install scripts that were not
  approved. `dsh-btw-sidecar` declares **no** lifecycle scripts (`node-gyp`, `postinstall`, …): the
  warning always points to another package. (`test/security/deps-supply-chain.test.ts::S8`.)
- **Tarball install** — `pnpm pack` produces the published file list; `dsh plugin --profile web add
  file:/absolute/path/dsh-btw-sidecar-<version>.tgz` installs it without touching the registry.

<a id="source-dsh"></a>
## 4. Plugin against a DSH built from source

A DSH source install and a pre-built plugin can get out of sync. The build contract: `pnpm run clean`
on a version jump, then `pnpm install`, then `pnpm run build`; a running `dsh web` does not pick up a
new build and must be restarted. `dsh --version` answers even with an inconsistent tree, so it is not a
validity check. Web and packaging tests reject partial build artifacts. The contract lock in this
repository (`docs/CONTRACTS.md`) fails the contract suite by naming the seam that changed when the DSH
checkout moves.

<a id="support"></a>
## 5. Before opening an issue

Collect: DSH tag/commit, plugin version (`package.json`), Host log lines starting with `[dsh-btw]`,
the `status().compat` field, the browser console output and the failing step from
[`docs/FAQ.md`](FAQ.md). Never paste a server URL containing its token, an API key, or conversation
content. Security issues go through [`SECURITY.md`](../SECURITY.md), not the public issue tracker.
