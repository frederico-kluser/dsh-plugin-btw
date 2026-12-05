# Public balanced-prefix API for `dsh-session`

**Category:** ideas.
**Related:** #13790 (pending tool-call breaks the session; a closed turn with an orphan call is not
covered), dsh-TUI bug #968 (same failure mode in a community plugin).
**Tested DSH:** `dsh-v0.2.3-alpha.3` = `841f76d3c5`.
**Context:** we maintain `dsh-btw-sidecar@0.1.0` (release: https://github.com/frederico-kluser/dsh-plugin-btw/releases/tag/v0.1.0).
The side channel mirrors the parent request prefix and appends one user message; a hostile parent
history (pending tool call, partial result) makes the provider reject the request before the model
sees it.

**Problem.** `packages/llm/llm-deepseek/src/serialize.ts:131-142` tracks pending tool calls and
throws `INVALID_REQUEST` when the tail keeps a call without its immediate result:
"DeepSeek Messages tool calls need immediate results". Every plugin that builds a request from
`deriveMessages()` must re-implement its own cut, and three divergent implementations exist today
(`balancedMessagePrefix` in iyllyt, `splitUnresolvedToolCalls` in dsh-TUI, our
`balancedPrefixLength` in `src/host/snapshot.ts`, v0.1.0). They disagree on whether to drop the
assistant call, the partial result, or both — a per-plugin decision that silently changes session
semantics.

**Reproduction.** `repro/01-balanced-prefix.mjs` — expected: a public "largest serializable prefix"
helper; obtained: the guard is private to the serializer and the cut logic is duplicated outside.
```
EXPECTED  INVALID_REQUEST guard at the serializer, public balancedPrefix in dsh-session
OBTAINED  guard_line=142 public_balanced_prefix=false
REPRO 01 OK — the denial is serializer-private; plugins must reimplement the cut
```
Runtime evidence for the cut we chose: property test over 1,000 generated histories with zero
`INVALID_REQUEST` at v0.1.0 (`docs/validation/rc-report.md` §F1-02; test
`test/dsh/invariants-property-1000.test.ts` at `v0.1.0`).

**Proposal (sketch, additive and read-only):**

```ts
// dsh-session: the largest prefix of deriveMessages() that the serializer accepts.
export function balancedPrefixLength(events: readonly SessionEvent[]): number
// Optional convenience: slice the projected messages, keeping tool results paired.
export function balancedMessages(events: readonly SessionEvent[]): readonly RequestMessage[]
```

Rules: never inject synthetic results; drop an open assistant turn and its partial results only;
idempotent; O(tail), not O(history). Complementary to `buildForkSeed`/`*closers`, which close the
turn in the log rather than projecting a request.

**Alternatives:** keep it per plugin (three divergent copies today); sanitize silently inside the
serializer (hides the problem and changes what the model sees); inject synthetic error results
(violates zero-write and misrepresents the session).

**Compatibility:** additive export; no behavior change for existing callers.
**What we do not ask:** no PR, no priority, no change to `serialize.ts` semantics.
