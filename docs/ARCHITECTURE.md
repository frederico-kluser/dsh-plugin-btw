# Architecture of `dsh-btw-sidecar`

This document describes how a `/btw` side question is served, field by field, and points to the
executable proof of each claim. It complements the [README](../README.md); the decisions behind the
choices are in [`docs/adr/`](adr/README.md). No diagram here is decorative: each one maps to a module
and to a test.

<a id="layers"></a>
## 1. Layers

```mermaid
flowchart TB
  subgraph client["Web / Desktop client"]
    trigger["ui-input-trigger source 'dsh-btw'"]
    card["dock card conversation.input.dock"]
    expanded["expanded view sidebar float"]
  end

  subgraph host["Host plugin scope"]
    remote["BtwSidecarService Remote (typert stream)"]
    compat["dsh-compat (only file touching DSH services)"]
    snapshot["snapshot: requestHeader / deriveMessages / toolHistory"]
    builder["request-builder: balanced cut + suffix"]
    inflight["inflight: agent/assistant-stream summary"]
    store["store: ring 20, memory | none | private-jsonl"]
    promote["promote: fork sub-agent"]
    cost["cost + framing (pure functions)"]
    watchdog["resilience: retry, watchdog, first-chunk timeout"]
  end

  session["Session (read-only)"]
  llm["ctx.llm (session route)"]
  provider["provider adapter and API"]
  subagents["ctx.subagents"]
  tui["ctx.btw (TUI / CLI / headless)"]

  trigger --> card
  card --> remote
  remote --> compat
  compat --> snapshot
  snapshot --> session
  snapshot --> builder
  inflight --> builder
  builder --> llm
  llm --> provider
  remote --> store
  remote --> promote
  promote --> subagents
  remote --> cost
  remote --> watchdog
  tui --> remote
  card --> expanded

  classDef readonly fill:#eef,stroke:#446;
  class session readonly;
```

- **The client owns presentation only.** It registers a `ui-input-trigger` source named `dsh-btw`,
  renders the card in `conversation.input.dock` and can move the same state to the expanded sidebar
  float. No Host state is kept in the page.
- **The Host service is the single entry point** (`src/host/service.ts`, published as `ctx.btw` and as
  the `btw` Typert Remote). `src/host/dsh-compat.ts` is the only module that touches DSH services
  (ADR-11); everything else receives plain data or injected dependencies.
- **The transport is one Typert Remote**: `start` is unary and returns the ACK (`exchangeId`, resolved
  route, `openTurn`), `watch` is a stream and carries the chunks, `cancel` is unary. Aborting a `watch`
  does not abort the exchange: the buffer stays in the Host and is resumable by `exchangeId`
  (ADR-02, transport b; asserted by `test/client/cancel.test.ts` and the browser `reload` phase).

<a id="ask"></a>
## 2. Sequence: a successful `ask()`

```mermaid
sequenceDiagram
  participant UI as client card
  participant R as btw Remote
  participant S as BtwSidecarService
  participant Sn as Session read-only
  participant L as ctx.llm
  participant P as provider

  UI->>R: start sessionId question clientRequestId
  R->>S: ask
  S->>S: admission and limits
  S->>Sn: requestHeader deriveMessages toolHistory
  Sn-->>S: prefix data
  S->>S: balanced cut and framing
  S->>L: prepareCall mirror of the parent request plus suffix
  L-->>S: prepared call resolved route
  S-->>R: ACK accepted exchangeId route openTurn
  R-->>UI: watch frame accepted
  S->>P: stream
  P-->>S: reasoning deltas and text deltas
  S-->>R: watch frames
  R-->>UI: reasoning and text deltas
  P-->>S: usage and finish
  S->>S: cost and cache hit ratio
  S-->>R: frame usage then frame done
  R-->>UI: usage then done
```

The ACK is produced after `prepareCall` and before the first token, which is why the composer is
released and the card switches to `streaming` before any provider latency arrives. The measured ACK
p95 is 53.7 ms (`docs/PERFORMANCE.md`). `usage` and `done` are the last two chunks; `done.exchange` is
the authoritative answer.

<a id="open-turn"></a>
## 3. Sequence: the parent is mid-turn

```mermaid
sequenceDiagram
  participant A as parent agent loop
  participant I as inflight tracker
  participant S as BtwSidecarService
  participant Sn as Session snapshot
  participant L as ctx.llm

  A-->>I: agent/assistant-stream frames
  I-->>S: pending calls and partial text
  S->>Sn: requestHeader deriveMessages toolHistory
  Sn-->>S: full history
  S->>S: largest balanced prefix
  S->>S: factual summary goes only in the suffix
  S->>L: prefix plus in-flight summary and question
  A-->>A: the parent turn continues untouched
```

When the parent is running, the history sent is the **largest balanced prefix** — the cut walks back
to before the pending assistant message so the serializer never sees an unresolved tool call. The
in-flight activity summary (pending tool names, arguments preview, partial text) goes **only** in the
appended user message; the parent's own request, its event log and its inbox are not touched
(R1/R2/R5; `test/dsh/invariants-open-turn.test.ts`, `test/dsh/invariants-property-1000.test.ts` and the
browser `parent-running`/`parent-edit` phases).

<a id="promotion"></a>
## 4. Sequence: promotion `f`

```mermaid
sequenceDiagram
  participant UI as client card
  participant R as btw Remote
  participant S as BtwSidecarService
  participant P as BtwPromoter
  participant Sub as ctx.subagents
  participant C as child agent

  UI->>R: promote sessionId exchangeId
  R->>S: validate exchange belongs to the session
  S->>P: promote
  P->>P: config exchange parent alive provider fork
  P->>P: build prompt from side exchange and snapshot
  P->>Sub: startActivation provider fork delivery parent
  Sub-->>P: childId name
  P-->>R: receipt childId name
  R-->>UI: receipt
  Sub->>C: child runs with tools and approval never
  C-->>Sub: result
  Sub-->>UI: completion notice when delivery is parent
```

The promoter checks, in order: config, idempotency (one child per exchange), live parent, non-sub-agent
origin, exchange ownership, fork provider availability, depth limit. There is no `await` between
reading the parent and calling `startActivation`, because the DSH requires the exact live parent object.
The child inherits `cwd`, sandbox and permissions and is fixed at `approval: never`. The promotion is
the only session-writing path in the package: `subagent/catalog` in the parent log plus, with
`delivery: parent`, one completion notice (`test/dsh/promote-log-effects.test.ts`,
`test/dsh/promote-permissions.test.ts`, `test/dsh/promote-header-parity.test.ts`).

<a id="degradation"></a>
## 5. Degradation

```mermaid
flowchart TB
  start["side question"] --> compat{"compat ok?"}
  compat -->|no| degraded["single terminal error btw/compat"]
  compat -->|yes| build{"request builds?"}
  build -->|no| invalid["btw/invalid-request or btw/too-long"]
  build -->|yes| provider{"provider failure before first chunk?"}
  provider -->|retryable 429 500 503 504| retry["status retrying then retry"]
  retry --> provider
  provider -->|non retryable| terminal["terminal error with reason and httpStatus"]
  provider -->|ok| stream{"model emits a tool call?"}
  stream -->|yes| tool["abort at first tool-call-delta, degraded tool-call-attempt"]
  stream -->|no| done["done with usage"]
  provider -->|silence| watchdog["status waiting then first-chunk-timeout"]
```

The retry policy is the Host's: only transient codes (429/500/503/504) before the first chunk, each
retry preceded by a `status { retrying }` frame; 400/401/402/422 fail immediately with a typed reason.
Silence produces a `status { waiting }` notice at `resilience.stalledNoticeMs` and, past
`resilience.firstChunkTimeoutMs`, a terminal `btw/provider` with `reason: first-chunk-timeout`
(`test/integration/resilience-*.test.ts`). A tool call is never executed: the stream aborts at the
first `tool-call-delta` and the UI offers `f` (`test/dsh/invariants-no-tools.test.ts`).

<a id="request-anatomy"></a>
## 6. Request anatomy

The side request is a mirror of the loop request (`packages/core/agent-loop/src/agent.ts`) plus one
appended user message. The plugin writes no prefix field and always dispatches through `prepareCall`.

| Field | Origin | Identical to the parent? | Test that proves it |
|---|---|---|---|
| `provider`, `model`, `reasoningEffort`, `temperature`, `maxTokens`, `stop` | `header.config` / `prepared.config` of the parent route; `model.sideEffort` only if configured (default `inherit`) and `maxTokens` capped by `model.maxTokens` | yes (default `inherit`); the only allowed change is the audited `sideEffort`/`maxTokens` cap | `test/unit/request-builder.test.ts`, `test/dsh/invariants-prefix-parity.test.ts` |
| `messages[0..cut-1]` (prefix) | `session.deriveMessages()` sliced at the largest balanced prefix (`src/host/snapshot.ts`) | yes, byte-for-byte, same message references | `test/dsh/invariants-prefix-parity.test.ts`, `test/dsh/matrix-c2-prefix.test.ts`, browser `basic`/`parent-running` prefix check |
| `messages[cut]` (suffix) | `src/host/framing.ts` (`renderFraming`) | no — the only intentional difference | `test/unit/request-builder.test.ts`, `test/integration/followup-suffix.test.ts` |
| `system` | not set by the plugin | yes (absent exactly as in the loop request) | `test/dsh/invariants-prefix-parity.test.ts` |
| `tools` | `header.tools` (same reference) | yes | `test/dsh/matrix-c2-prefix.test.ts`, browser mock `toolsSha` |
| `toolHistory` | `session.toolHistory()` (same reference) | yes | `test/unit/request-builder.test.ts`, `test/dsh/invariants-prefix-parity.test.ts` |
| `sessionId` | omitted by default (ADR-04 D1); present only with `sessionIdPolicy: pass-and-exclude` | opt-in difference, flagged by config warning | `test/dsh/matrix-c2-prefix.test.ts`, `test/unit/config.test.ts` |
| `purpose` | literal `'btw'` (declaration merging of `LlmRequestPurposeMap`) | no (new purpose tag) | `test/dsh/provider-wire.test.ts` |
| `signal` | the caller's signal, unchanged | n/a | `test/dsh/invariants-abort-retry.test.ts` |
| `tool_choice` | never set (ADR-05; the opt-in is experimental and off by default) | yes (absent) | `test/dsh/invariants-no-tools.test.ts`, `test/dsh/provider-wire.test.ts` |
| `cache_control` | never added | yes | `test/dsh/invariants-prefix-parity.test.ts` |

Before dispatch the builder validates the assembled message list against the real serializer rules and
fails closed with `btw/invalid-request` if the request would be rejected (a sanitized-orphan fallback
exists for closed-turn orphans); the guard is the serializer's own line number, not a reimplementation
(`src/host/snapshot.ts`, `test/unit/snapshot.test.ts`).

<a id="state"></a>
## 7. State and persistence

| Mode | Where | Lifetime | Notes |
|---|---|---|---|
| `memory` (default) | Host process heap (`src/host/store.ts`) | until restart | ring of `history.maxExchanges` (20) per session; bounded total size |
| `none` | nowhere | until the card closes | no retention at all |
| `private-jsonl` (opt-in) | `$DSH_HOME/btw-sidecar/` (`src/host/persistence.ts`) | TTL 7 days, max 500 records | dir `0700`, file `0600`, atomic write (`tmp` + `rename`), `O_NOFOLLOW` reads, reasoning never persisted |

In-flight state (`src/host/inflight.ts`) holds a bounded summary per session for the open-turn
snapshot; it is discarded on `agent/disposed` and never persisted. The store is keyed by session id;
there is no cross-session read path.

<a id="security-boundaries"></a>
## 8. Security boundaries

| Boundary | What crosses it | Control |
|---|---|---|
| browser → Host | the `btw` Remote methods over `/api` | DSH Gateway ACL derives the `session` resource from `sessionId`; owner never checked; non-owner needs a policy (`remote-access/denied` otherwise) |
| Host → provider | one `ctx.llm` request | adapter owns credentials, headers and retry; the plugin has no HTTP client |
| Host → disk | opt-in `private-jsonl` only | path derived from a hash of the session id; symlink/FIFO/traversal defended (`test/security/fs-hostile.test.ts`) |
| model text → framing | tool names, arguments, partial text, user data | escaped structural tags; a strict parser asserts the exact tag structure (`test/security/prompt-injection.test.ts`) |
| model text → UI | Markdown answer | pre-sanitized: no raw HTML, no images, no `data:`; links limited to `http(s)`/`mailto` (`test/security/xss-markdown.test.ts`) |
| plugin → parent session | nothing (promotion exempt) | R2 invariant, checked at the world level in `test/dsh/invariants-zero-write.test.ts` and in the browser JSONL oracles |

The threat model, the 34 STRIDE rows and the two fixed findings are in
[`docs/SECURITY-REVIEW.md`](SECURITY-REVIEW.md).

<a id="modules"></a>
## 9. Module → responsibility → tests

Source layout from `git ls-files src`; test layout from `git ls-files test`.

| Module | Responsibility | Tests |
|---|---|---|
| `src/index.ts` | Host plugin entry: builds `BtwSidecarService`, wires `ctx.btw`, registers the fallback when opted in | `test/integration/ctx-btw.test.ts`, `test/e2e/headless-ctx-btw.test.ts` |
| `src/host/service.ts` | Lifecycle orchestration: admission, snapshot, build, stream, usage, terminal chunks | `test/integration/service-core.test.ts`, `test/dsh/matrix-c1-idle.test.ts` |
| `src/host/remote.ts` | Typert Remote: `start`/`watch`/`cancel`/`list`/`clear`/`status`/`promote`; resumable buffer | `test/integration/remote-*.test.ts`, `test/client/*.test.ts` |
| `src/host/dsh-compat.ts` | The only module touching DSH services; feature detection and degradation | `test/unit/dsh-compat.test.ts`, `test/integration/compat-degradation.test.ts` |
| `src/host/snapshot.ts` | Balanced prefix, orphan sanitization, serializer validation | `test/unit/snapshot.test.ts`, `test/dsh/invariants-property-1000.test.ts` |
| `src/host/request-builder.ts` | Cache-safe mirror request + suffix; `applySideControls` | `test/unit/request-builder.test.ts`, `test/dsh/invariants-prefix-parity.test.ts` |
| `src/host/framing.ts` | Pure rendering and escaping of the suffix (`FRAMING_PREAMBLE`, limits) | `test/unit/framing.test.ts`, `test/fixtures/framing/` |
| `src/host/inflight.ts` | Open-turn summary from `agent/assistant-stream`; secret redaction | `test/unit/inflight.test.ts`, `test/integration/inflight-events.test.ts` |
| `src/host/store.ts` | Per-session ring of exchanges, bounded size | `test/unit/store.test.ts`, `test/integration/followup-*.test.ts` |
| `src/host/persistence.ts` | Opt-in `private-jsonl` store (permissions, TTL, atomic write) | `test/unit/persistence.test.ts`, `test/integration/persistence-fs.test.ts` |
| `src/host/promote.ts` | `f` promotion: prompt rendering, error mapping, idempotency | `test/unit/promote-prompt.test.ts`, `test/dsh/promote-*.test.ts` |
| `src/host/cost.ts` | Price table, hit ratio, estimated cost | `test/unit/cost.test.ts` |
| `src/host/limits.ts` | Admission and concurrency limits | `test/integration/resilience-limits.test.ts` |
| `src/host/retry.ts`, `src/host/watchdog.ts` | Retry classification and silence clocks | `test/integration/resilience-retry.test.ts`, `test/integration/resilience-watchdog.test.ts` |
| `src/host/authz.ts` | Pure authorization helpers (`BTW_REMOTE_ACTIONS`, `btwSessionRole`) | `test/integration/authz.test.ts`, `test/security/authz.test.ts` |
| `src/host/config.ts` | Cordis config schema (Schemastery, vendored) | `test/unit/config-schema.test.ts`, `test/unit/config.test.ts` |
| `src/host/provider-policy.ts` | Per-provider route policy and the audited `tool_choice` opt-in | `test/unit/provider-policy.test.ts`, `test/dsh/provider-*.test.ts` |
| `src/host/errors.ts`, `src/shared/errors.ts` | Typed errors, one-line diagnostics, terminal error chunk | `test/unit/wire.test.ts`, `test/client/error-ui.test.ts` |
| `src/host/fallback-command.ts` | Opt-in Host command for TUI/CLI (writes command lifecycle events) | `test/integration/ctx-btw.test.ts` |
| `src/shared/config.ts` | Single source of defaults, ranges, enums and `resolveConfig` | `test/unit/config.test.ts`, `test/unit/package-manifest.test.ts` |
| `src/shared/wire.ts` | Wire contracts: chunks, error codes, failure reasons, status | `test/unit/wire.test.ts`, `test/dsh/provider-wire.test.ts` |
| `src/shared/api.ts` | Public `ctx.btw` API types | `types/consumer-fixture.ts` (typecheck), `test/integration/ctx-btw.test.ts` |
| `src/client/index.ts` | Client entry: source, card, slots, locale, remote binding | `test/client/*.test.ts`, browser E2E |
| `src/client/BtwCard.tsx`, `BtwExpanded.tsx` | Card and expanded view rendering, keyboard shortcuts | `test/client/card.test.ts`, `test/client/expanded.test.ts`, E2E phases |
| `src/client/store.ts` | Client state machine and chunk consumption | `test/client/store.test.ts`, `test/client/thread.test.ts` |
| `src/client/source.ts` | `/btw` input-trigger source (adjudication and claim) | `test/client/source*.test.ts` |
| `src/client/markdown-safe.ts` | Markdown sanitization before rendering | `test/client/markdown-safe.test.ts`, `test/security/xss-markdown.test.ts` |
| `src/client/locales.ts` | `en`/`pt`/`zh` dictionaries and error/reason mapping | `test/client/locales.test.ts`, `test/unit/i18n-parity.test.ts` |
| `src/client/error-ui.ts`, `promote-ui.ts` | Resilience banner and promotion UI | `test/client/error-ui.test.ts`, `test/client/promote.test.ts` |
| `src/client/keys.ts`, `focus.ts`, `ids.ts`, `styles.ts`, `mount.ts`, `compat.ts` | Shortcuts, focus arbitration, LAN-safe ids, styles, mount and client feature detection | `test/client/keys.test.ts`, `test/client/ids.test.ts`, `test/client/compat.test.ts` |

Test layers by directory: `test/unit` (pure functions), `test/integration` (service with the real
composition), `test/client` (client logic in jsdom), `test/contract` (DSH source and runtime seams),
`test/dsh` (real loop, replay matrix C1–C8, invariants), `test/security` (adversarial), `test/compat`
(range), `test/e2e` (browser and headless), `test/live` (opt-in real model), `test/perf` (K6 and soak).

<a id="adrs"></a>
## 10. Architecture decisions

Status is the final status recorded in [`docs/adr/`](adr/README.md); each row links to the decision.

| ADR | Decision | Final status |
|---|---|---|
| [ADR-0001](adr/0001-nomes.md) | Names: repository/package/service/command | accepted |
| [ADR-0002](adr/0002-entrega-typert.md) | Delivery: dual Host + Client bundle, Typert Remote in stream, plan A generator | accepted (plan A) |
| [ADR-0003](adr/0003-pedido-cache-safe.md) | Side request mirrors the loop request (cache-safe) | accepted, confirmed by the real measurement |
| [ADR-0004](adr/0004-session-id.md) | `sessionId` policy: D1, omit | accepted (D1) |
| [ADR-0005](adr/0005-sem-ferramentas.md) | No tools: abort at the first tool-call; `tool_choice` opt-in only | accepted |
| [ADR-0006](adr/0006-enquadramento-sufixo.md) | Suffix framing: D0, append | accepted (D0) |
| [ADR-0007](adr/0007-superficies-ui.md) | UI surfaces: card in the input dock, expanded as sidebar float | accepted |
| [ADR-0008](adr/0008-turno-aberto.md) | Open turn: balanced prefix + suffix-only summary | accepted |
| [ADR-0009](adr/0009-estado-e-superficies.md) | State and non-Web surfaces; fallback command opt-in | accepted |
| [ADR-0010](adr/0010-promocao.md) | Promotion `f` by fork sub-agent; `delivery: parent` default | accepted |
| [ADR-0011](adr/0011-compat-dependencias.md) | Compatibility and peers; `engines.dsh` range | accepted |
| [ADR-0012](adr/0012-testes.md) | Test strategy and layers | accepted |
| [ADR-0013](adr/0013-distribuicao.md) | Distribution: npm + GitHub, `lib/` committed, conventional versioning | accepted |
| [ADR-0014](adr/0014-seguranca.md) | Security and privacy model | accepted |
| [ADR-0015](adr/0015-ambiente.md) | Validation environment | accepted |

**Decisions that changed since the plan** (all resolved in the spikes and recorded in the ADRs):

- **ADR-0002** went from a two-plan sketch to plan A: a Typert generator inside the project workspace,
  not depending on a second copy of the DSH singletons.
- **ADR-0004** chose D1 (omit `sessionId`): the measured difference was +0.015 p.p., below the 5 p.p.
  threshold.
- **ADR-0005** kept `tool_choice` omitted as the default: `none` cut the measured hit rate to 50.0%.
- **ADR-0006** chose D0 (append): the pooled difference was −0.14 p.p. across 28 pairs, below the
  10 p.p. threshold, even though the open-turn case favored D1 by 4.2 p.p.
- **ADR-0007** chose the sidebar float for the expanded view after the spike compared it with the
  overlay.
- **ADR-0011** settled `engines.dsh` at `>=0.2.3-alpha.2 <0.3.0-0` with the Web client declared only
  for `dsh-v0.2.3-alpha.3`; `alpha.2` is Host-only because its client is React 18.
- **ADR-0013** chose a pre-built `lib/` published to npm and GitHub without lifecycle scripts, and
  conventional-commit versioning without a release automation bot.

See also [`docs/COMPATIBILITY.md`](COMPATIBILITY.md) for the measured matrix and
[`docs/PERFORMANCE.md`](PERFORMANCE.md) for the latency decomposition.
