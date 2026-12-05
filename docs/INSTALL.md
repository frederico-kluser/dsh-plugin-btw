# Installing `dsh-btw-sidecar`

This page is the installation guide for the `/btw` side-question plugin for the
[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH). The package is a Host +
Web Client bundle: it ships pre-built `lib/` files, declares **no lifecycle scripts** and needs **no
build step** on the machine that installs it. `lib/` is committed to the repository and guarded by
the `check:lib` script, so a Git install uses the same pre-built code as the registry tarball.

The commands below were verified on 2026-12-05 against DSH `0.2.3-alpha.3` with Node 24.19.0 and
pnpm 11.23.0. The verification matrix (which method was executed and what it proved) is in the
release report of the packaging task; this page only states what was measured.

## Requirements

- A running DSH whose version satisfies `engines.dsh` (`>=0.2.3-alpha.2 <0.3.0-0`). The range was
  measured against `dsh-v0.2.3-alpha.2` and `dsh-v0.2.3-alpha.3`; see the
  [compatibility matrix](COMPATIBILITY.md). DSH is a developer preview: a version outside the range
  is refused at install time, not silently activated.
- Node `>=24` on the machine that runs DSH.
- pnpm 11 for the profile (DSH manages the profile's package manager; you do not need to install the
  package by hand).
- Web surface (the same UI is used by Desktop). Desktop is managed separately; see
  [Desktop](#desktop).

## Choose an installation method

| Method | Command (profile `web`) | Network | Build approval | Verified as |
|---|---|---|---|---|
| npm registry | `dsh plugin --profile web add dsh-btw-sidecar@<version>` | registry only | none | not verified here: the package is not published yet; the release task (F5-08) publishes it and re-runs this row |
| Tarball | `dsh plugin --profile web add file:/absolute/path/dsh-btw-sidecar-<version>.tgz` | none for the package | none | executed on 2026-12-05: `verdict=PASS`, installed content equals the tarball listing (24 files) |
| Git commit or tag | `dsh plugin --profile web add github:frederico-kluser/dsh-plugin-btw#<tag-or-sha>` | clone/fetch | none (`lib/` is committed; there is no `prepare`) | executed against a local Git repository (`git+file:`) on 2026-12-05; the `github:` form needs the repository to be readable by your credentials (it is private before the release task) |
| Local checkout | `dsh plugin --profile web add link:/absolute/path/to/dsh-plugin-btw` | none for the package | none (build the checkout once) | executed on 2026-12-05: `verdict=PASS`, `link_src=yes` |
| Offline | any row above after the profile was initialized once (DSH initializes a new profile with a registry install) | none after the first initialization | none | inferred from the tarball/link rows; a fully offline first-time profile was not exercised |

Always install the exact version in the profile you launch. A bare `dsh-btw-sidecar` follows the
release channel and may resolve a different version than the one you tested.

```sh
dsh plugin --profile web add dsh-btw-sidecar@<version>
```

### Build a tarball from a checkout

```sh
pnpm install --frozen-lockfile
pnpm pack --pack-destination /absolute/path
node scripts/check-tarball.mjs --tarball /absolute/path/dsh-btw-sidecar-<version>.tgz
```

`check-tarball` fails if the tarball carries anything outside `package.json#files` (source, tests,
spikes, lockfile), if an entrypoint or the Plugin Manager metadata is missing, or if the manifest
would run a lifecycle script. Packing is deterministic enough for CI: the committed `lib/` is what a
fresh build produces.

### Local checkout (`link:`)

```sh
pnpm install --frozen-lockfile
DSH_CHECKOUT=/absolute/path/to/deepseek-harness pnpm run setup:dev
DSH_CHECKOUT=/absolute/path/to/deepseek-harness pnpm run build
dsh plugin --profile web add link:/absolute/path/to/dsh-plugin-btw
```

A `link:` install is live: the profile runs the checkout itself, so `files` does **not** filter
anything (`src/`, `test/` and `docs/` stay visible to DSH). This was measured (`link_src=yes`); the
tarball is the only proof of the published content. A stale `lib/` is a stale plugin — rebuild before
installing.

## Web profile, step by step

1. Install the plugin into the profile that will run it (`web` here):

   ```sh
   dsh plugin --profile web add dsh-btw-sidecar@<version>
   ```

   The first plugin command initializes the profile if it does not exist yet.

2. Confirm the bundle layer is part of the resolved configuration:

   ```sh
   dsh --profile web --dump-config
   ```

   The output must contain the plugin layer comment `# == dsh-btw-sidecar` and its effective
   `config`. After installation the verification script measured `layer=1`.

3. Start or restart DSH, then **reload the page** in the browser. The Host bundle and the page
   bundle are served by different builds; a page already open does not pick up the new plugin
   version.

4. Type `/btw <question>` in the composer. With the plugin inactive (not installed, disabled in the
   Plugin Manager, or not loaded), `/btw ...` is sent to the model as an ordinary message.

## Desktop

Desktop is an Electron shell around the same Web application, and it owns its own `desktop` profile.
The npm `dsh` command refuses that profile with
`error: profile "desktop" is managed exclusively by the Electron application`; only the command that
Desktop itself installs accepts it.

1. Launch Desktop once so it initializes the profile.
2. Quit the application completely.
3. Run the command installed by **Manage dsh Command… → Install**:

   ```sh
   dsh plugin --profile desktop add dsh-btw-sidecar@<version>
   ```

   The **Plugins** page of the Desktop UI is the alternative to the command line.
4. Reopen Desktop.

This flow is **not verified in this task**: the Desktop profile cannot be driven by the CLI used for
the automated checks. It is part of the manual smoke test of the release candidate. The plugin's
Host and page code is the same as in the Web; only the profile ownership differs.

## Verify the installation

```sh
dsh --profile web --dump-config
dsh plugin --profile web list
```

Expect the layer `# == dsh-btw-sidecar` in the resolved configuration and the bundle in the profile's
installed list (the exact `list` output depends on the DSH version). The verification script treats
`layer=1` plus a successful headless boot (`boot.http` 200/401/302/303 and `boot.errors=0`) as the
pass condition.

## Update and remove

Update to another exact version with the same command:

```sh
dsh plugin --profile web add dsh-btw-sidecar@<new-version>
```

Remove:

```sh
dsh plugin --profile web remove dsh-btw-sidecar
```

Removal restores the profile manifest, its patch layer and the lockfile (the verification script
compares a canonical snapshot before and after). One pnpm 11 detail: for a dependency installed with
`link:`, `pnpm remove` leaves the `node_modules/dsh-btw-sidecar` **symlink** behind even though the
dependency, the lockfile and the layer are gone. This was reproduced with pnpm 11.7.0 and 11.23.0 on
a minimal project; it is not plugin residue and the plugin is not loaded. Remove the leftover symlink
manually if you want a pristine `node_modules`.

## pnpm 11 notes

- `minimumReleaseAge` (default **1440 minutes**, not strict when the setting is not configured
  explicitly) can make an unpinned install resolve the previous release for up to a day after a new
  one ships. Pin the exact version. A profile that configures `minimumReleaseAge` explicitly is
  strict; add the release you want to `minimumReleaseAgeExclude` in the profile's
  `pnpm-workspace.yaml`:

  ```yaml
  minimumReleaseAgeExclude:
    - dsh-btw-sidecar@<version>
  ```

  With the built-in default, pnpm installs the younger version and records that exclusion itself,
  with a notice.
- `strictDepBuilds` / `allowBuilds`: the package declares **no** `preinstall`, `install`,
  `postinstall`, `prepare` or publish lifecycle script, so pnpm never asks for a build approval and
  no dependency script runs at install time. The verification scenarios measured `pending=0` and
  `allowBuilds=0` in the profile's `pnpm-workspace.yaml`.
- The profile's own pnpm version is managed by DSH; the repository's `packageManager` pins pnpm
  11.23.0 for development and CI.

## What the tarball contains

The published package is exactly the allowlist of `package.json#files` (24 files in the verified
tarball; 220.9 KiB packed, 870.9 KiB unpacked):

- **runtime**: `lib/index.js` (Host), `lib/client.cjs` (Web client bundle), the Typert artifacts
  `lib/typert.host.{js,d.ts}`, `lib/typert.remote-client.{js,d.ts,d.ts.map}`, `lib/typert.remote-info.js`
  and `lib/types.d.ts`;
- **bundle layer**: `cordis.patch.yml`;
- **Plugin Manager display**: `locale/{en,pt,zh}.json`, `icon.svg`, `docs/DETAIL.md`,
  `docs/DETAIL.pt.md`, `docs/DETAIL.zh.md`, `docs/preview.svg`;
- **documents**: `README.md`, `README.pt-BR.md`, `LICENSE`, `CHANGELOG.md`,
  `THIRD_PARTY_NOTICES.md`, `package.json`.

Nothing from `src/`, `test/`, `spikes/`, `scripts/`, the lockfile or the repository's process
documents is published. `check-tarball` prints `fora do allowlist: 0` and
`scripts de ciclo de vida: 0` for a good tarball.

## Verify the supply chain

The release workflow publishes the tarball that its verification job built, with npm provenance.
After a release, check the registry entry and the release asset:

```sh
npm view dsh-btw-sidecar@<version> dist.integrity dist.attestations
npm audit signatures
sha256sum dsh-btw-sidecar-<version>.tgz
```

The workflow attaches a `SHA256SUMS` file next to the tarball artifact; `sha256sum --check
SHA256SUMS` (or `shasum -a 256 -c SHA256SUMS` on macOS) must succeed for the file you downloaded.
Provenance requires a public repository and a publish from CI; the first release is handled by the
release task, and a local `npm publish` fails on purpose because `publishConfig.provenance` is set.
The package's own dependencies are pinned in the lockfile; runtime dependencies are the exact `zod`
version plus the DSH peers provided by the running installation — the package never installs a second
copy of `@deepseek-ai/*`.

## Reproduce the installation checks

`scripts/install-check.sh` installs a spec into a fresh disposable `DSH_HOME`, checks the layer with
`--dump-config`, boots the Web server headless (`--port 0`), checks HTTP liveness and the absence of
plugin errors, then removes the plugin and compares the profile state. It prints `key=value` lines
and a final `verdict=PASS|FAIL`; it never touches the user's real profile or the production port.
It is the script the release candidate and the publication tasks reuse.

```sh
bash scripts/install-check.sh a-link "link:/absolute/path/to/dsh-plugin-btw"
bash scripts/install-check.sh b-tgz "file:/absolute/path/dsh-btw-sidecar-<version>.tgz"
bash scripts/install-check.sh c-git "git+file:///absolute/path/to/repository#<full-sha>"
bash scripts/install-check.sh d-bad-link "link:/absolute/path/to/bad-checkout" --expect-refuse
```

With `--expect-refuse`, the only accepted outcome is a refusal whose output names `incompatible with
dsh` while the profile stays identical. The script prints the per-scenario directory it used, so each
run is reproducible.

## Troubleshooting

- **Install rejected with `incompatible with dsh`**: the running DSH is outside `engines.dsh`. Install
  a compatible DSH or a plugin version built for it. A local path or registry spec is refused
  **before** pnpm runs ("nothing was installed"); a git or tarball spec needs the fetch and is
  judged after installation, when DSH restores the profile manifest, the lockfile and `node_modules`.
  The command `dsh plugin --profile web allow-version ... --accept-risk` is a user decision that
  accepts the risk of crashes or data loss — do not run it just to silence the check.
- **`/btw` behaves like an ordinary message**: the plugin is not active (profile layer missing,
  plugin disabled, or the page not reloaded). Check `dsh --profile web --dump-config` for
  `# == dsh-btw-sidecar` and reload the page.
- **`dsh plugin --profile desktop` refused by the npm CLI**: Desktop owns that profile; use the
  command installed by Desktop, or the Plugins page, as described in [Desktop](#desktop).
- **`node_modules` still lists the plugin after removal**: see the `link:` note in
  [Update and remove](#update-and-remove).
- **No request reaches the model after an update**: restart DSH and reload the page; a running page
  keeps the previous client bundle.

## Related documents

- [Compatibility matrix](COMPATIBILITY.md) — the measured DSH versions and the `engines.dsh` range.
- [Releasing](RELEASING.md) — version calculation, staged publishing and provenance policy.
- [Publication kit](PUBLICATION.md) — value sentence and repository description.
- [Security policy](../SECURITY.md) — how to report a vulnerability (never in a public issue).
