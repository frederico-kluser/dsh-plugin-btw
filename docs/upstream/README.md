# Upstream proposals (drafts) — `dsh-btw-sidecar` v0.1.0

The DSH repository does not accept external PRs; Discussions are the channel. These drafts were
written after publishing `dsh-btw-sidecar@0.1.0` and are **not posted** — per `ROADMAP.md` F5-09
step [B], the maintainer posts them (or asks for changes) individually.

Tested DSH: `dsh-v0.2.3-alpha.3` = `841f76d3c5`, the exact target the plugin declares in
`engines.dsh` (`>=0.2.3-alpha.2 <0.3.0-0`). Every claim carries either a minimal reproduction
(`repro/*.mjs`, executed on macOS with `DSH_CHECKOUT` at that tag) or a permalink to our v0.1.0
release / DSH source at that tag. Runtime claims that need a model are covered by the plugin's
own test evidence at `v0.1.0`.

| # | Draft | Category | Related | Status |
|---|---|---|---|---|
| 00 | Update on #10753 — root-mounted tools and the fork cache | comment on existing discussion | #10753 | draft, not posted |
| 01 | Balanced-prefix API for `dsh-session` | ideas | #13790, dsh-TUI bug #968 | draft, not posted |
| 02 | Silent command lifecycle in `ctx.commands` | ideas | #14014 | draft, not posted |
| 03 | External-plugin surfaces: client services, bundle artifact, Typert | ideas | #4966, #11138 | draft, not posted |

Rules these drafts follow: no PR requests, no priority/ETA asks, no claim without a command or a
permalink, and honest limitations — the side channel's cache-hit claim is a measurement, not a
promise (`docs/validation/rc-report.md`).

How to re-run the reproductions (no API key, no network):

```bash
export DSH_CHECKOUT=/Volumes/Ext2TB/Projects/deepseek-harness   # dsh-v0.2.3-alpha.3
node docs/upstream/repro/00-10753.mjs
node docs/upstream/repro/01-balanced-prefix.mjs
node docs/upstream/repro/02-silent-command.mjs
node docs/upstream/repro/03-surfaces.mjs
```
