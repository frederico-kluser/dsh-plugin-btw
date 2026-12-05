# Silent command lifecycle for `ctx.commands`

**Category:** ideas.
**Related:** #14014 (command lifecycle/waterfall).
**Tested DSH:** `dsh-v0.2.3-alpha.3` = `841f76d3c5`.
**Context:** our plugin registers a `/btw` command that must write nothing to the session
(`docs/adr/0003`, `docs/adr/0009`). The public `ctx.commands.register` API cannot express that:
every resolved command appends two session events.

**Problem.** `packages/interaction/commands/src/index.ts` appends `command/run` at line 373 and
`command/done` at line 380 (and line 436 for the fallback path), through the private
`appendLifecycle` at line 457. For a purely lateral command — one that asks a question in a side
channel, records nothing and returns quickly — those two events break the zero-write invariant and
also pollute replay/compaction. Our plugin routes `/btw` through a host-side path and documents the
fallback: when it had to use `ctx.commands`, the F4-01 test observed exactly those two events, so
we treat that path as explicitly non-silent (`docs/gates/F4-01.md`).

**Reproduction.** `repro/02-silent-command.mjs` — expected: a way to run a command without
session events; obtained: `command/run` + `command/done` are unconditional for every resolved
command, with the only escape being `recordInput: false`, which still records both events.
```
EXPECTED  command/run + command/done always written for resolved commands (2 events)
OBTAINED  command_run_refs=2 command_done_refs=3 private_appendLifecycle=true silent_option=false
REPRO 02 OK — both lifecycle events are unconditional; no silent registration exists
```

**Proposal (sketch):**

```ts
// Option A — registration flag
ctx.commands.register({ name: 'btw', silent: true, run: async (args) => { … } })

// Option B — lifecycle waterfall: interceptors return { handled: true, silent: true }
// and the registry skips appendLifecycle for that resolution.
```

Semantics: `silent` means no `command/run`/`command/done`; errors still surface to the UI; `silent`
commands are excluded from replay menus. This is the same goal as the community "shim" approach
without private APIs.

**Alternatives:** keep the private API (forces shims and drift); add a second commands namespace
(duplicates resolution); make the UI dispatch without a command (loses slash discoverability).

**Compatibility:** additive option, defaulting to today's behavior.
**What we do not ask:** no PR, no priority.
