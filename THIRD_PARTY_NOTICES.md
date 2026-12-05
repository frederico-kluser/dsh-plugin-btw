# THIRD_PARTY_NOTICES — dsh-plugin-btw

Third-party code included in the published artifacts and the corresponding licenses. This file is
updated in the **same change** that introduces the reuse — never afterwards.

## Reuse rule

Any reused third-party code (whole or partial) **requires**:

1. the original **copyright notice**, preserved;
2. the **full license text** of the origin in `third_party/licenses/<project>/LICENSE`;
3. for Apache-2.0: the origin's `NOTICE` file (when it exists) and an **indication of the changes**
   made to the derived code;
4. an explicit **origin**: project URL, commit/tag and the affected files in this repository.

Code copied into the bundles or vendored in the repository follows this rule. Test tooling and
transitive packages that are only *installed* from the registry (never vendored and never redistributed
in the package) are listed for transparency in §3.

## 1. Code bundled in the published artifacts

| Project | License | Copyright | Use in this repository | Changes |
|---|---|---|---|---|
| `@deepseek-ai/dsh-typert-protocol` (DeepSeek Harness, `packages/typert/protocol`) | MIT | Copyright (c) 2026 DeepSeek | `lib/typert.remote-info.js`, copied **unchanged** from the checkout build (`lib/types/remote-info.js`) by `scripts/gen-typert.mjs` and **inlined** into `lib/client.cjs`; license text in [`third_party/licenses/dsh-typert-protocol/LICENSE`](third_party/licenses/dsh-typert-protocol/LICENSE) | none (verbatim copy). Refreshed by `pnpm run gen:typert`; `check:typert` compares byte-for-byte. |
| `@deepseek-ai/schemastery` (DeepSeek Harness, `vendor/schemastery`, F3-06) | MIT | Copyright (c) 2021-present Shigma | `vendor/schemastery/index.mjs`, **verbatim** copy of the checkout build (`0.2.3-alpha.3`, commit `841f76d3c51966375ebed9b25512ebce4ac02079`), committed and **bundled** into `lib/index.js` (the `Symbol.for('schemastery')` protocol is present in the bundle); minimal declaration `vendor/schemastery/index.d.mts`; license text in [`third_party/licenses/schemastery/LICENSE`](third_party/licenses/schemastery/LICENSE); attribution in [`vendor/README.md`](vendor/README.md) | single change: the `@deepseek-ai/cosmokit` import becomes `../cosmokit/index.mjs` (the copy beside it). No other byte changes. |
| `@deepseek-ai/cosmokit` (DeepSeek Harness, `vendor/cosmokit`, F3-06) | MIT | Copyright (c) 2021-present Shigma | `vendor/cosmokit/index.mjs`, **verbatim** copy of the checkout build (`0.2.3-alpha.3`, commit `841f76d3c51966375ebed9b25512ebce4ac02079`), committed and **bundled** into `lib/index.js` (volatile-reference protocol of the schema); license text in [`third_party/licenses/cosmokit/LICENSE`](third_party/licenses/cosmokit/LICENSE) | none (verbatim copy). |
| `mdast-util-from-markdown@2.1.0`, `mdast-util-gfm@3.1.0`, `micromark-extension-gfm@3.0.0` and their transitive runtime closure (**42 packages**, unified/micromark ecosystem) | MIT | Copyright (c) Titus Wormer and the respective package authors; the exact notice of each package is preserved in the bundle license file | **Bundled** into `lib/client.cjs` by the client build; used by `src/client/markdown-safe.ts` to parse the answer Markdown into a node tree before sanitizing. All license texts are preserved in [`docs/licenses/mdast-micromark.txt`](docs/licenses/mdast-micromark.txt) (one `=== package@version ===` section per package; the file ships with the repository documentation, and the npm `files` allowlist must include it when the package is published). | none (library use; no source copied into the repository — the bundler inlines the installed packages). |

The 42 package names/versions are the runtime closure resolved by `pnpm-lock.yaml` from the three
entry points; the versions are the ones in the lockfile at the time of this notice. The bundle license
file is generated from the installed package `LICENSE` files, one section per package, so the full MIT
text is reproduced for every package.

## 2. Code adapted from other projects

**None.** Verified on **2026-12-05** by the method below; no third-party source was copied, adapted or
vendored apart from §1.

- `git log --all -i --oneline --grep='adapt\|derived'` — the matching commits are this project's own
  work (test kit, browser E2E infrastructure, sub-agent promotion); no commit declares adapted code.
- `grep -rniE "MichengAI|iyllyt|marginalia|Apache" src test docs/adr` — every hit is a **citation**
  (a comment or ADR explaining what was *not* reproduced, or attribution for an idea), never a copy of
  code. Specifically: the `btw-pi-ai-adapter` of `iyllyt/dsh-btw` is explicitly **not** reproduced
  (`src/host/provider-policy.ts`), and the measured limits were *inspired by* `dsh-btw-marginalia`
  without copying code (ADR-0014, configurable values).
- The third-party READMEs consulted for the comparison table ([`docs/COMPARISON.md`](docs/COMPARISON.md))
  are treated as data: they informed documentation claims (with URL, version and date), not code.

If a future task reuses code from an MIT project, this file gains a §2 row with the copyright, the
license text in `third_party/licenses/`, and the list of modified files; Apache-2.0 additionally gains
the `NOTICE` and an indication of the changes. The prompt text of the Claude Code `/btw` and the
`BTW_REMINDER` of `iyllyt/dsh-btw` must **never** be copied; the framing and promotion prompts in this
repository are original writing (ROADMAP Apêndice E; RK-16).

## 3. Development and test tooling (installed, not redistributed)

These packages are installed from the npm registry for development/testing and are **not** vendored in
the repository and **not** included in the published `files` allowlist. They are listed so that the
license inventory is complete; no notice obligation attaches to the published artifact.

| Package | Version | License |
|---|---|---|
| `jsdom` | 29.1.1 | MIT |
| `marked` | 18.4.0 | MIT |
| `hast-util-to-html` | 9.0.7 | MIT |
| `mdast-util-to-hast` | 13.2.2 | MIT |
| `playwright-core` | 1.62.1 | Apache-2.0 |
| `semver` | 7.8.6 | ISC |
| `typescript` | 6.0.3 | Apache-2.0 |
| `tsdown` | 0.22.14 | MIT |
| `react`, `react-dom` | 19.3.1 | MIT |
| `@types/*` | as in `pnpm-lock.yaml` | MIT |
| `zod` (runtime dependency, external to the bundles) | 4.6.6 | MIT |

## 4. License of this project

MIT — see [`LICENSE`](LICENSE). Third-party license texts live under
`third_party/licenses/<project>/LICENSE`.

## 5. How this file was verified

On **2026-12-05** (F5-06 documentation task) with:

```sh
grep -rhoE "from ['\"][^./'\"][^'\"]*['\"]" src | sort -u
grep -c 'Symbol.for("schemastery")' lib/index.js
grep -cE 'micromark|mdast' lib/client.cjs
git log --all -i --oneline --grep='adapt\|derived'
grep -rniE "MichengAI|iyllyt|marginalia|Apache" src test docs/adr
```

The first command lists the bare imports of the source (the only third-party inputs of the build);
the next two confirm what the committed bundles actually embed; the last two audit adapted code. The
closure of §1.4 was computed from `pnpm-lock.yaml` and each package `LICENSE` was read from the
installed tree. Re-run these checks whenever a dependency or a bundle changes.
