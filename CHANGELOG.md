# Changelog

All notable changes to **dsh-plugin-btw** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

- Versions are tagged as `v<MAJOR>.<MINOR>.<PATCH>` from `main`.
- Entries are generated from [Conventional Commits](https://www.conventionalcommits.org/)
  at release time with `oss-changelog.py` (ver ADR-13 em `docs/adr/`).
- Compare views: <https://github.com/frederico-kluser/dsh-plugin-btw/compare/>

## [Unreleased]

Nenhuma alteração registrada ainda — o bootstrap do repositório (governança, CI mínimo e
ADRs) é a entrega inicial.

<!--
  [Unreleased]: https://github.com/frederico-kluser/dsh-plugin-btw/compare/v0.1.0...HEAD
-->
## [0.2.0] - 2026-12-05

### Features
- **client:** redesign the side-question card to match the DSH dock (#61) ([1269ffa](https://github.com/frederico-kluser/dsh-plugin-btw/commit/1269ffa))

### Bug Fixes
- **client:** shorten the expanded tab title (#64) ([91d5052](https://github.com/frederico-kluser/dsh-plugin-btw/commit/91d5052))
- **client:** keep the card still under the pointer so clicks land (#63) ([e2af918](https://github.com/frederico-kluser/dsh-plugin-btw/commit/e2af918))
- **client:** stop repeating the dock frame's title in the expanded view (#62) ([a8fd392](https://github.com/frederico-kluser/dsh-plugin-btw/commit/a8fd392))

### Documentation
- **readme:** add the demo GIF, highlights and a screenshot walkthrough (#65) ([d401261](https://github.com/frederico-kluser/dsh-plugin-btw/commit/d401261))
- **f5-09:** add post-release monitoring, upstream drafts and repros (#60) ([f765e27](https://github.com/frederico-kluser/dsh-plugin-btw/commit/f765e27))

### Tests
- **f4-04:** add dsh-v0.2.3-alpha.4 to the compatibility matrix (#66) ([0dfa1b0](https://github.com/frederico-kluser/dsh-plugin-btw/commit/0dfa1b0))

## [0.1.0] - 2026-12-05

### Features
- **host:** resilience ux for 429/402/503/504 and queue indicators (#44) ([cc1c26d](https://github.com/frederico-kluser/dsh-plugin-btw/commit/cc1c26d))
- **client:** add promotion ui with f shortcut and sub-agent action (#40) ([6c1eb1d](https://github.com/frederico-kluser/dsh-plugin-btw/commit/6c1eb1d))
- **client:** add side thread ui, follow-up and local shortcuts (#38) ([f570d30](https://github.com/frederico-kluser/dsh-plugin-btw/commit/f570d30))
- **host:** per-route provider policy and opt-in tool_choice (#37) ([e9e9a17](https://github.com/frederico-kluser/dsh-plugin-btw/commit/e9e9a17))
- **examples:** headless TUI/CLI harness and integration guide (#36) ([1afd771](https://github.com/frederico-kluser/dsh-plugin-btw/commit/1afd771))
- **client:** non-blocking btw ask and end-to-end cancellation (#32) ([ff93d83](https://github.com/frederico-kluser/dsh-plugin-btw/commit/ff93d83))
- **live:** add nightly real job with paused-by-default schedule (#34) ([760ee81](https://github.com/frederico-kluser/dsh-plugin-btw/commit/760ee81))
- **host:** expose public ctx.btw api and opt-in fallback (#33) ([e5e8f7c](https://github.com/frederico-kluser/dsh-plugin-btw/commit/e5e8f7c))
- **client:** expanded sidebar float view and focus yield (#31) ([150d5ed](https://github.com/frederico-kluser/dsh-plugin-btw/commit/150d5ed))
- **client:** dock card with secure markdown, streaming and metrics (#30) ([0f8b7d9](https://github.com/frederico-kluser/dsh-plugin-btw/commit/0f8b7d9))
- **host:** config schema, i18n and plugin manager detail (#27) ([537d417](https://github.com/frederico-kluser/dsh-plugin-btw/commit/537d417))
- **client:** robust LAN ids, session authz and source order (#25) ([7040dda](https://github.com/frederico-kluser/dsh-plugin-btw/commit/7040dda))
- **host:** promote a side exchange to a fork sub-agent (#24) ([f164a98](https://github.com/frederico-kluser/dsh-plugin-btw/commit/f164a98))
- **client:** /btw input-trigger source with claim and ack-based submit (#23) ([93b7a2b](https://github.com/frederico-kluser/dsh-plugin-btw/commit/93b7a2b))
- **host:** add private-jsonl thread persistence (#22) ([f42a2a2](https://github.com/frederico-kluser/dsh-plugin-btw/commit/f42a2a2))
- **client:** add client scaffold, stores and bundle contract (#21) ([da0034e](https://github.com/frederico-kluser/dsh-plugin-btw/commit/da0034e))
- **host:** add side thread store with 20-exchange ring (#19) ([ccc273a](https://github.com/frederico-kluser/dsh-plugin-btw/commit/ccc273a))
- **host:** add typert remote service with start/watch/cancel (#18) ([5dd7600](https://github.com/frederico-kluser/dsh-plugin-btw/commit/5dd7600))
- **host:** add retry, limits and watchdog to ask() (#17) ([cbec098](https://github.com/frederico-kluser/dsh-plugin-btw/commit/cbec098))
- **host:** add BtwCore.ask() sidecar core (#16) ([1eebf9d](https://github.com/frederico-kluser/dsh-plugin-btw/commit/1eebf9d))
- **host:** add cache-safe side request builder and framing (#15) ([b6dd882](https://github.com/frederico-kluser/dsh-plugin-btw/commit/b6dd882))
- **spikes:** add cache viability spike and real OpenRouter results (#11) ([5704226](https://github.com/frederico-kluser/dsh-plugin-btw/commit/5704226))
- **spikes:** prove /btw client seams in the dev instance (#13) ([4dfc2c0](https://github.com/frederico-kluser/dsh-plugin-btw/commit/4dfc2c0))
- **host:** add in-flight activity tracker and summary (#9) ([00bdd64](https://github.com/frederico-kluser/dsh-plugin-btw/commit/00bdd64))
- **spikes:** add zero-write harness and ADR-04 evidence (#8) ([d76d57c](https://github.com/frederico-kluser/dsh-plugin-btw/commit/d76d57c))
- **host:** add balanced prefix cut and serializer-rule validator (#7) ([036be3d](https://github.com/frederico-kluser/dsh-plugin-btw/commit/036be3d))
- **host:** add dsh-compat feature detection and degradation (#6) ([0c78fb3](https://github.com/frederico-kluser/dsh-plugin-btw/commit/0c78fb3))
- **e2e:** isolated dev instance, server wrapper and e2e-mock LLM (#5) ([838dafa](https://github.com/frederico-kluser/dsh-plugin-btw/commit/838dafa))
- **contracts:** lock DSH contracts with T3/T4 tests and API lint (#4) ([e94fd30](https://github.com/frederico-kluser/dsh-plugin-btw/commit/e94fd30))
- **host:** add cost model and cache metrics (#3) ([ae015c3](https://github.com/frederico-kluser/dsh-plugin-btw/commit/ae015c3))
- **scaffold:** dual Host+Client package skeleton and build (#2) ([89e0cb7](https://github.com/frederico-kluser/dsh-plugin-btw/commit/89e0cb7))
- **scripts:** add Acer->Mac remote execution helpers (#1) ([3936eb6](https://github.com/frederico-kluser/dsh-plugin-btw/commit/3936eb6))

### Documentation
- **validation:** record the owner rc approval and autonomy mandate ([508ebd7](https://github.com/frederico-kluser/dsh-plugin-btw/commit/508ebd7))
- **validation:** re-check docs gate and tag state on the final head ([c909c12](https://github.com/frederico-kluser/dsh-plugin-btw/commit/c909c12))
- **validation:** record the rc instance browser smoke ([5a024ae](https://github.com/frederico-kluser/dsh-plugin-btw/commit/5a024ae))
- **validation:** note the release workflow and publication assets ([cb456d0](https://github.com/frederico-kluser/dsh-plugin-btw/commit/cb456d0))
- **validation:** record the release toolchain rehearsal ([a8f79a2](https://github.com/frederico-kluser/dsh-plugin-btw/commit/a8f79a2))
- **validation:** avoid the query token literal in the rc report ([2e6eb3c](https://github.com/frederico-kluser/dsh-plugin-btw/commit/2e6eb3c))
- **validation:** record the publication exposure review ([d35d5ab](https://github.com/frederico-kluser/dsh-plugin-btw/commit/d35d5ab))
- **validation:** per-item rc checklist with automated support ([42b2418](https://github.com/frederico-kluser/dsh-plugin-btw/commit/42b2418))
- **validation:** record the rc live evidence and checklist setup ([dab9de2](https://github.com/frederico-kluser/dsh-plugin-btw/commit/dab9de2))
- **validation:** add release candidate report for v0.1.0 ([4eb8559](https://github.com/frederico-kluser/dsh-plugin-btw/commit/4eb8559))
- **roadmap:** confirm wip on origin and new-machine steps (#54) ([ab1b6fb](https://github.com/frederico-kluser/dsh-plugin-btw/commit/ab1b6fb))
- **roadmap:** spell out exact resume point (#53) ([2d9b390](https://github.com/frederico-kluser/dsh-plugin-btw/commit/2d9b390))
- **roadmap:** record execution state and resume guide (#52) ([c1a9112](https://github.com/frederico-kluser/dsh-plugin-btw/commit/c1a9112))
- add final en/pt-BR documentation, architecture and linter (#51) ([ec85fd1](https://github.com/frederico-kluser/dsh-plugin-btw/commit/ec85fd1))
- **gate:** f4 gate report (#50) ([d7dab99](https://github.com/frederico-kluser/dsh-plugin-btw/commit/d7dab99))
- **gates:** record F3 gate evidence (#49) ([9b67a93](https://github.com/frederico-kluser/dsh-plugin-btw/commit/9b67a93))
- **gates:** record F2 gate evidence (#48) ([53d5162](https://github.com/frederico-kluser/dsh-plugin-btw/commit/53d5162))
- **gate:** record F1 gate evidence (#41) ([71b9e3a](https://github.com/frederico-kluser/dsh-plugin-btw/commit/71b9e3a))
- **validation:** refresh f1 real report after host changes (#39) ([0309d4c](https://github.com/frederico-kluser/dsh-plugin-btw/commit/0309d4c))
- **gate:** approve F0 after spikes and contract lock (#14) ([10737c1](https://github.com/frederico-kluser/dsh-plugin-btw/commit/10737c1))
- **spikes:** record F0-07 typert out-of-tree spike and ADR-02 (#12) ([5ca0d27](https://github.com/frederico-kluser/dsh-plugin-btw/commit/5ca0d27))

### Tests
- **security:** align timeout cases with the layered resilience clock (#57) ([f68a3de](https://github.com/frederico-kluser/dsh-plugin-btw/commit/f68a3de))
- **e2e:** add the f5 browser suite with a requirements matrix (#55) ([7c4a85a](https://github.com/frederico-kluser/dsh-plugin-btw/commit/7c4a85a))
- **perf:** add performance and soak suites for K6 (#47) ([c03a1a3](https://github.com/frederico-kluser/dsh-plugin-btw/commit/c03a1a3))
- **e2e:** add advanced browser e2e phases and stability runs (#46) ([99a19cd](https://github.com/frederico-kluser/dsh-plugin-btw/commit/99a19cd))
- **dsh:** add deterministic replay matrix and mock suites (#45) ([e558f00](https://github.com/frederico-kluser/dsh-plugin-btw/commit/e558f00))
- **security:** add adversarial review suite and threat model (#43) ([4ce67da](https://github.com/frederico-kluser/dsh-plugin-btw/commit/4ce67da))
- **e2e:** add browser e2e infrastructure and basic phases (#42) ([d882b8a](https://github.com/frederico-kluser/dsh-plugin-btw/commit/d882b8a))
- **client:** give markdown perf smoke load headroom (#35) ([c3bdc93](https://github.com/frederico-kluser/dsh-plugin-btw/commit/c3bdc93))
- **live:** add opt-in live suite with cache, cost and spend cap (#28) ([800f610](https://github.com/frederico-kluser/dsh-plugin-btw/commit/800f610))
- **compat:** dsh compatibility matrix and engines.dsh range (#29) ([2b0ceee](https://github.com/frederico-kluser/dsh-plugin-btw/commit/2b0ceee))
- **dsh:** add core invariants suite for R1-R5 and K4/K5 (#26) ([20591f2](https://github.com/frederico-kluser/dsh-plugin-btw/commit/20591f2))
- **live:** validate real btw cache hit, cost and K2 on the Mac (#20) ([643fec0](https://github.com/frederico-kluser/dsh-plugin-btw/commit/643fec0))
- **helpers:** add DSH host test kit for cache-safety scenarios (#10) ([168aa33](https://github.com/frederico-kluser/dsh-plugin-btw/commit/168aa33))

### Build & CI
- **pkg:** make the package publishable and install-checked (#56) ([8fb9355](https://github.com/frederico-kluser/dsh-plugin-btw/commit/8fb9355))

### Chores
- bootstrap repository governance ([4030264](https://github.com/frederico-kluser/dsh-plugin-btw/commit/4030264))

