# External-plugin surfaces: client services, bundle artifact, Typert

**Category:** ideas.
**Related:** #4966, #11138 (cited only where their text is pertinent: client packaging and
third-party plugin surfaces). **Tested DSH:** `dsh-v0.2.3-alpha.3` = `841f76d3c5`.
**Context:** `dsh-btw-sidecar@0.1.0` is a fully external package: host half, browser half, build
and publish. Three surfaces are load-bearing for us yet not part of a public, versioned contract.

**1) Client services used by external plugins.** Our browser half injects `inputTriggers`, `remote`,
`remote.session`, `sidebarRight` and `shortcuts` (see `packages/client/ui-input-trigger/src/client/contract.ts:11`,
`packages/client/ui-sidebar-right/src/client/service.ts:317`). They work, but they are documented
only by source and tests; a public catalog entry with the stability tier would let external plugins
declare the contract they compiled against. Expected: a catalog row per service; obtained: the
services are reachable only through the internal client type namespace.

**2) The `__ModuleLoader__` bundle artifact.** An external browser plugin must reproduce the shell's
handoff contract itself (`packages/client/web/src/boot.ts:61`,
`packages/client/tsdown.client.ts:1342`); today "the package reproduces this build". Expected: a
public `clientBundle` preset/preset docs; obtained: the artifact format is internal to the shell.

**3) Typert for out-of-tree packages.** `findWorkspaceRoot`
(`packages/typert/generator/src/workspace.ts:187`) assumes a monorepo root, so an external package
cannot use the generator as-is; we generate the client half by hand. Expected: documented external
mode; obtained: workspace-only generation.

**Reproduction.** `repro/03-surfaces.mjs` — prints which of the three surfaces exist in the
checkout and which are exported publicly (expected: 3 present, 0 public). Manual step (not
automated): packaging an external bundle against the public docs only.
```
inputTriggers contract       present=true
sidebarRight face            present=true
client bundle handoff        present=true
typert workspace root        present=true
EXPECTED  all 3 surfaces exist in the checkout and are not in a public catalog
OBTAINED  surfaces_present=true public_catalog=false
REPRO 03 OK — the surfaces are load-bearing for external plugins but not catalogued
```

**Proposal:** document the two client services with their stability tier, publish the
`clientBundle`/`__ModuleLoader__` artifact format, and add a documented external mode to the
Typert generator.

**What we do not ask:** no PR, no priority, no new services — only a public contract for what
already works.
