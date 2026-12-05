# FAQ — `dsh-btw-sidecar`

Short answers, each with the evidence that backs it. The evidence is a test, an ADR or a measured
report in this repository — no answer relies on prose alone.

<a id="what-is-a-side-question"></a>
## What exactly is a side question?

A second, independent model request over the conversation you already have. It receives the same
prefix as the parent request plus one appended user message with your question, and its answer is
shown in a card above the composer. It is not a message in the conversation and it is not a new
session. (ADR-0003 in [`docs/adr/0003-pedido-cache-safe.md`](adr/0003-pedido-cache-safe.md);
`test/dsh/matrix-c2-prefix.test.ts`.)

<a id="interrupts-agent"></a>
## Does `/btw` interrupt the running agent?

No. The request is independent of the parent turn: a running agent keeps running, its inbox does not
receive anything and its event log does not change. The browser phase `parent-running` sees the side
answer finish in about 0.3 s while the parent turn is still executing a long tool call.
(`docs/validation/f2-smoke.md`, phase `parent-running`; `test/integration/non-blocking.test.ts`.)

<a id="writes-session"></a>
## Does `/btw` write anything to the session?

Nothing. The session log and its hash are identical before and after, no `command/run`/`command/done`
is emitted and no child session is created. The only exception is the explicit promotion `f`, which by
design writes `subagent/catalog` and, with `delivery: parent`, one completion notice. (`R2` in
[`README.md`](../README.md#known-limitations-and-deferred-work);
`test/dsh/invariants-zero-write.test.ts`; browser phases check the JSONL sha256.)

<a id="uses-tools"></a>
## Does it use tools?

No. The `tools` array is inherited from the parent (removing it would break the cache) but nothing can
execute: `maxTurns = 1`, no dispatch to `ctx.tools`, and the first `tool-call-delta` aborts the stream
with `degraded: tool-call-attempt`. The card then offers `f` to continue in a sub-agent. (`R4`;
`test/dsh/invariants-no-tools.test.ts`; browser phase `tool-attempt` asserts the world file marker does
not exist.)

<a id="cache"></a>
## How does `/btw` preserve the KV cache?

It sends exactly the parent's prefix — system prompt, `tools`, `toolHistory`, messages up to the
balanced cut — and appends only the suffix. No new `cache_control`, no `system` override, no
`tool_choice`, the same model, provider and effort. Measured hit-rate medians: 99.88% idle, 99.92%
open-turn, 99.91% follow-up, zero-write on 20/20 questions. (`R3`;
[`docs/validation/f1-real.md`](validation/f1-real.md#f1-10--validação-real-do-núcleo-no-mac--cache-pelo-serviço-custo-e-k2);
`docs/spikes/cache-viability.md`.)

<a id="adds-prompt"></a>
## Does the package add a system prompt or a tool schema?

No. It adds neither. The only model-facing text it owns is the preamble inside the appended user
message and the promotion prompt. (`test/dsh/invariants-prefix-parity.test.ts` asserts `system` is
absent and `tools` is the parent's exact reference; the [README](../README.md#model-experience) quotes
the verbatim texts.)

<a id="new-session"></a>
## Why does the first question in a blank session fail?

Because there is no parent request to mirror and therefore no prefix to reuse. The service refuses with
`btw/no-header` and the message `There is no history to consult yet: send the agent a message first.`
Send one message to the agent and try again. (`src/host/request-builder.ts`; the real text is in
`src/client/locales.ts`; browser phase `hero`.)

<a id="footer"></a>
## What does the card footer show?

The token usage returned by the provider: input, output, cache hit percentage and the estimated cost,
e.g. `{in} in · {out} out · cache {hit}% · ≈ ${cost}`. The cost is computed from the verified price
table (`PRICE_SOURCE` in `src/host/cost.ts`); a model outside the table shows no cost instead of an
invented number. (`src/client/locales.ts` key `btw.footer.usage`; `test/unit/cost.test.ts`.)

<a id="limits"></a>
## What are the hard limits?

Question 8,000 characters; answer 262,144 bytes; one side question in flight per session and four
globally (an extra request gets `btw/busy` immediately, no queue); 10-minute watchdog; 180-second
first-chunk ceiling; 20-exchange follow-up ring. (`DEFAULT_BTW_CONFIG` in `src/shared/config.ts`;
`test/integration/resilience-limits.test.ts`; `test/security/dos-limits.test.ts`.)

<a id="providers"></a>
## Which providers are supported?

Every route reachable through the DSH `ctx.llm`: the request is built with the parent's own route, and
the adapter owns credentials, headers and retry. DeepSeek official routes get automatic server-side
cache; `pi-ai` routes (Anthropic/OpenAI) are mirrored without adding `cache_control`; the experimental
`tool_choice: none` opt-in exists only for the audited DeepSeek case and is off by default.
(`ADR-0005`; `test/dsh/provider-wire.test.ts`; `test/dsh/provider-pi-ai.test.ts`.)

<a id="promotion"></a>
## What does `f` do and why can it not ask for approvals?

It creates a fork sub-agent anchored on the parent session, with the side exchange as its initial
context, so it can use tools. The child inherits `cwd`, sandbox and permissions and is fixed at
`approval: never`; any operation that needs approval fails rather than widening permissions. With
`promotion.delivery: parent` the result comes back to the main thread; `caller` keeps it in the child.
(`R8`; `test/dsh/promote-permissions.test.ts`; `ADR-0010`.)

<a id="persistence"></a>
## Is anything persisted by default? How do I make it durable?

By default, no: `persistence: memory` keeps the thread in the Host process and it disappears on
restart. `none` retains nothing. The opt-in `private-jsonl` mode writes under `$DSH_HOME/btw-sidecar/`
with `0700`/`0600`, a 7-day TTL and a 500-record cap. (`ADR-0009`;
`test/integration/persistence-fs.test.ts`; `test/security/fs-hostile.test.ts`.)

<a id="tui"></a>
## Can a TUI or CLI use it?

Yes, through the public Host service `ctx.btw` (the same core as the Remote, without transport). A
client that can only type commands can use the opt-in `fallbackCommand`, but that command writes
`command/run`/`command/done` to the session log and therefore violates the zero-write requirement by
design. (`N1`; [`docs/INTEGRATION.md`](INTEGRATION.md); `test/integration/ctx-btw.test.ts`.)

<a id="desktop"></a>
## Is Desktop supported?

Desktop runs the same Web UI in its Electron shell, but the automated browser suite targets Web; the
Desktop smoke test is manual and belongs to the release gate. The Desktop profile is managed by
Desktop's own installed CLI (Manage dsh Command… → Install), not by the npm `dsh` command; open and
fully quit the app once before running the plugin command. (DSH
`apps/desktop/README.md#bundled-command-runtime`; [`README.md`](../README.md#install).)

<a id="dsh-versions"></a>
## Which DSH versions are supported?

`>=0.2.3-alpha.2 <0.3.0-0`. `dsh-v0.2.3-alpha.3` is the supported baseline (Host and Web client);
`dsh-v0.2.3-alpha.2` is Host-only because its client is React 18; `dsh-v0.2.2-rc.5` is outside the
range (Host green, client incompatible). (`engines.dsh` in [`package.json`](../package.json);
[`docs/COMPATIBILITY.md`](COMPATIBILITY.md); `test/compat/host-compatibility-range.test.ts`.)

<a id="telemetry"></a>
## Is there any telemetry or network call from the plugin?

No. The plugin makes no `fetch`/HTTP/WebSocket/DNS call and writes no storage or cookie in the browser;
the only outbound request is the model call through `ctx.llm`. (`N4`;
`test/security/surface-egress.test.ts`; `docs/SECURITY-REVIEW.md` §7.)

<a id="two-plugins"></a>
## What happens if another `/btw` plugin is installed?

Both may try to register a `/btw` command and overlapping UI slots. Disable the other plugin in the
Plugin Manager: two side-question handlers for the same command are ambiguous and can double-charge
tokens. (`docs/COMPARISON.md`; the client source registers one adjudicator per command.)

<a id="not-loaded"></a>
## What happens if the plugin is not loaded?

Nothing intercepts the text: `/btw …` is sent to the model as an ordinary user message. The same
happens with the plugin disabled in the Plugin Manager or with the page not reloaded after an
installation. (`docs/TROUBLESHOOTING.md`; browser phase `hero` documents the no-header case.)

<a id="low-hit"></a>
## Why is the cache hit sometimes low?

Expected causes: the first request right after a turn (the provider may not have persisted the prefix),
a compaction or `request/header` change, a model/provider/effort change, or provider eviction. Cache is
best-effort; the plugin preserves the prefix, the provider decides reuse. (`docs/validation/f1-real.md`
"Riscos e limitações"; `docs/spikes/cache-viability.md` Q3.)

<a id="pnpm"></a>
## Why does the install recommend pinning the version?

pnpm 11 applies `minimumReleaseAge` (default 1440 minutes, non-strict when not configured explicitly),
so an unpinned install right after a release can resolve the previous release. Pinning
`dsh-btw-sidecar@<version>` removes the ambiguity; a profile with an explicit `minimumReleaseAge` is
strict and needs a `minimumReleaseAgeExclude` entry.
(<https://pnpm.io/settings/dependency-resolution>; [`README.md`](../README.md#install).)

<a id="verify"></a>
## How can I verify these claims myself?

Run the offline suite (`pnpm test`), the DSH-gated suites (`pnpm run test:contract`,
`pnpm run test:dsh`, both need a built DSH checkout), the browser E2E (`pnpm run test:e2e:ui`) and the
documentation linter (`node docs/tools/check-docs.mjs --config --external`). The gates in
[`docs/gates/`](gates/F4-GATE.md) record the commands and pasted output of the acceptance runs; the
measured reports are in [`docs/validation/`](validation/README.md). ([`docs/DEVELOPMENT.md`](DEVELOPMENT.md).)

<a id="images"></a>
## Can I attach images to a side question?

No. The side request reuses the parent's text and tool data; attachments are refused with
`Side questions don't accept attachments.` Use the main conversation or a promoted sub-agent.
(`src/client/locales.ts` key `btw.error.attachments`; `src/host/limits.ts`.)
