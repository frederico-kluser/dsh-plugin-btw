# Releasing

The release policy is **fixed by ADR-0013** ([`docs/adr/0013-distribuicao.md`](adr/0013-distribuicao.md)):
a pre-built `lib/` published to npm and GitHub, with the version **calculated** from Conventional
Commits and the changelog **generated**, never handwritten. There is no release-automation bot
(no release-please): the maintainer runs the documented commands and opens the release PR.

<a id="policy"></a>
## 1. What the release guarantees

- **Version is a calculation, never typing:** `feat` → MINOR, `fix` → PATCH, `!`/`BREAKING CHANGE` →
  MAJOR. A manual bump needs an explicit justification from the owner.
- **Changelog is generated:** `oss-changelog.py --write` inserts the next version's section below
  `## [Unreleased]`; running it twice would duplicate the section, so it runs exactly once per release.
- **The package has no lifecycle scripts** and publishes only the `files` allowlist. `lib/` is
  committed and the CI checks that it is byte-identical to a fresh build (`check:lib`).
- **Versions are immutable:** npm never accepts a republished version, and the tags `v*` are immutable
  by ruleset. A broken release is fixed by a **new** version, never by rewriting history.
- **Provenance policy:** after a version published with npm provenance, do not publish a later version
  without it. Users with `trustPolicy: no-downgrade` would reject the downgrade and their install would
  fail. The release workflow publishes with provenance.

<a id="version"></a>
## 2. Compute the version and the changelog

From the branch that will be merged (the working copy must be clean except the release files):

```sh
python3 ~/.dsh/skills/opensource-project/scripts/oss-version.py next
python3 ~/.dsh/skills/opensource-project/scripts/oss-version.py next --json
```

The JSON output also carries `counts.non_conventional`: it must be **0** before a release. If it is
not, the listed commits are fixed (or explicitly classified) first — a release never hides an
unclassifiable commit.

Apply the calculated value to the version field of `package.json` and generate the changelog once:

```sh
python3 ~/.dsh/skills/opensource-project/scripts/oss-changelog.py --write
git diff -- CHANGELOG.md package.json
```

Review the generated section: it is derived from the commit history and must not be edited by hand.
The changelog preview (without writing) is `oss-changelog.py` — always run it before deciding that a
release is ready.

<a id="pr"></a>
## 3. Release pull request and tag

1. Branch `release/v<MAJOR>.<MINOR>.<PATCH>` (or a documentation branch for a docs-only release),
   commit the calculated version and the generated changelog with a Conventional Commit
   (`chore(release): v<version>` is not accepted as a version marker — use the release commit type
   agreed with the owner, for example `build(release): v<version>`).
2. Open the PR against `main`, run the quality gate and merge with squash after the checks are green.
3. From the merged `main`, create the **annotated** tag and push it:

```sh
git tag -a v<version> -m "v<version>"
git push origin v<version>
```

The tag workflow (`release.yml`) stages the package; the owner publishes it with the 2FA approval
described below. npm publication of a version is irreversible; verify the tarball before tagging,
never after.

<a id="publish"></a>
## 4. Publishing

The `release` workflow runs `npm stage publish`; the owner then approves the staged version with
**2FA** (`npm stage approve <id>`), and the published package must carry provenance. The
`workflow_dispatch` input has two values: `dry-run` (the default; validates the pipeline without
sending anything) and `stage` (sends the tarball to npm staging). There is deliberately **no
direct-publish mode**: the npm account requires 2FA for direct publication and the release token is
*stage only*, so `npm publish` from the runner fails with `EOTP`. Publication is always the owner's
`npm stage approve`. A `dry-run` is a successful **no-op** when the tarball's version is already on
the registry: the rehearsal only applies to an unpublished version. Two practical constraints:

- **Staged publishing / trusted publishing:** `npm trust github` requires the package to **already
  exist** on the registry. A trusted-publishing configuration also **expires** if the first publish
  through it does not happen within two days. For the very first release, publish once with the
  owner's token/2FA and configure trusted publishing afterwards.
- **Never publish without provenance after a provenance release.** Check the registry entry after
  publishing: `npm audit signatures` must verify the package.

After the publish, create the GitHub Release from the tag with the generated changelog section as the
notes (`gh release create v<version> --verify-tag --notes-file <file>`) and attach nothing else: the
tarball is the registry's.

<a id="verify"></a>
## 5. Verify the release

```sh
npm view dsh-btw-sidecar version dist-tags --json
npm audit signatures
node docs/tools/check-docs.mjs --config --external --strict
```

Also verify, on a profile that installs from the registry:

- `dsh plugin --profile web add dsh-btw-sidecar@<version>` resolves the exact version;
- the Plugin Manager card shows the locale metadata (`meta.title`, `meta.description`) and the detail
  document;
- `dsh --profile web --dump-config` contains the plugin layer;
- the tarball contains only the `files` allowlist (`pnpm pack` and inspect, or `npm pack --dry-run --json`).

<a id="trusted"></a>
## 6. Trusted publishing notes

- `npm trust github` binds the package to the repository and workflow; it needs an existing package.
- The configuration expires if the first publish through it does not happen within **2 days** of
  creating it.
- The workflow must publish from the default branch rules (no long-lived npm token in the repository);
  the environment/secrets policy is the owner's.
- pnpm `trustPolicy: no-downgrade` is the reason a provenance downgrade breaks users: keep provenance
  on every release after the first one.

<a id="rollback"></a>
## 7. Rollback and hotfix

A published version is immutable and cannot be unpublished safely. To fix a release:

1. revert the offending change on `main` with a `revert:` commit (or add the minimal `fix:` commit);
2. calculate the next version (it is a new PATCH/MINOR/MAJOR, never the same number);
3. run the full gate (`DSH_CHECKOUT=… pnpm run check:all`) and the documentation linter;
4. publish the new version through the normal flow.

Never reuse a tag, never force-push a tag, and never rewrite the `main` history to hide a bad release.

<a id="related"></a>
## 8. Related documents

- [`docs/PUBLICATION.md`](PUBLICATION.md) — value sentence, topics, community post.
- [`docs/DEVELOPMENT.md`](DEVELOPMENT.md) — quality gate and test layers.
- [`CHANGELOG.md`](../CHANGELOG.md) — generated history (never edit by hand).
- [`docs/adr/0013-distribuicao.md`](adr/0013-distribuicao.md) — the decision record.
