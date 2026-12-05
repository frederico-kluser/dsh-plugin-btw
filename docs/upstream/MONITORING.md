# Monitoring after v0.1.0 — commands, cadence and rollback

No scheduled task was created (the maintainer asks for automation explicitly). Every command below
was executed once on 2026-12-05 15:33 -03 and the observed result is recorded.

## First run (baseline, 2026-12-05)

| Item | Command (Mac unless noted) | Observed |
|---|---|---|
| Production health | `curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:3080/` | **401** (alive, TOTP gate) |
| Public edge | `curl -s -o /dev/null -w "%{http_code}" https://mac.kluser.me/` | **401** |
| Plugin layer | `DSH_HOME=$HOME/.dsh node <DSH>/apps/cli/lib/bin.js --profile web --dump-config \| grep -c "# == dsh-btw-sidecar"` | **1** |
| Installed version | `node -e "console.log(require('~/.dsh/profiles/web/node_modules/dsh-btw-sidecar/package.json').version)"` | **0.1.0** |
| Restart path | `tail -4 ~/.local/state/kluserme/web-watch.log` | "DSH no ar (:3080)" at 15:23:16 |
| Nightly (F5-10) | `launchctl print-disabled system \| grep dsh-btw-nightly` | **disabled** (owner decision) |
| Nightly last report | `ls -t /Volumes/Ext2TB/State/dsh-plugin-btw/live/reports/*.json \| head -1` | `20261205T040808Z.json`: real, 14 requests, US$ 0.017582, k2 median 0.998787 pass, k3 pass, zeroWrite true, 4 scenarios |
| Nightly alert | `ls /Volumes/Ext2TB/State/dsh-plugin-btw/live/reports/FAILED-*` | none |
| Issues / PRs | `gh issue list -R frederico-kluser/dsh-plugin-btw --state open` / `gh pr list …` | 0 / 0 |
| Dependabot | `gh api repos/frederico-kluser/dsh-plugin-btw/dependabot/alerts --jq length` | 0 |
| Scorecard | `curl -s https://api.securityscorecards.dev/projects/github.com/frederico-kluser/dsh-plugin-btw` | 5.4 (2026-12-05T16:01:38Z) |
| npm `latest` | `npm view dsh-btw-sidecar dist-tags --json` | `0.1.0` |
| npm downloads | `curl -s https://api.npmjs.org/downloads/point/last-week/dsh-btw-sidecar` | "package not found" — expected for a package published hours ago; expect data after a week |
| Upstream tags | `gh api repos/deepseek-ai/deepseek-harness/tags --jq '.[0:5][].name'` | includes `dsh-v0.2.3-alpha.4` (newer than our tested alpha.3) |
| npm secret | `gh secret set/list` (Windows) | `NPM_TOKEN` present — kept for the release; rotate or remove after the maintainer's review |
| Branch hygiene | `git ls-remote --heads origin` | only `main` |
| Profile backups | `ls ~/.dsh/profiles/web/*.bak-pre-btw-*` | 5 files (`package.json`, `pnpm-lock.yaml`, `cordis.yml`, `cordis.patch.yml`, `pnpm-workspace.yaml`), sha256 recorded in F5-09 report |

## Cadence

| Cadence | What |
|---|---|
| Daily (optional) | Production health (HTTP 401 + `web-watch.log` last line), nightly report state, `FAILED-*` alert |
| Weekly | Issues/PRs/dependabot, npm `latest`/downloads, DSH upstream tag drift against `engines.dsh` |
| Per DSH alpha | Run `scripts/compat`/`test:dsh` against the new tag; update the compatibility matrix; only widen `engines.dsh` with evidence |
| Monthly | Scorecard, ruleset status (`gh api repos/.../rulesets`), npm token rotation |

## Rollback in production (validated in a copy)

1. Remove: `node <DSH>/apps/cli/lib/bin.js plugin --profile web remove dsh-btw-sidecar`
2. Restart the server: `kill <pid-3080>` — the orchestrator watchdog relaunches it within ~20 s
   (`~/.local/state/kluserme/web-watch.log` shows "DSH não responde — a arrancar" then "DSH no ar").
3. Verify: HTTP 401/200 and `grep -c "# == dsh-btw-sidecar"` in `--dump-config` = 0.

Rehearsal evidence (2026-12-05): in a copy of the profile, `remove` → `add` produced **0 removals,
3 added dump lines**, and `remove` restored the canonical `package.json` byte-for-byte
(`package_json_canonico_igual=sim`), `pnpm-lock.yaml` with 0 `dsh-btw-sidecar` entries, unchanged
`pnpm-workspace.yaml` and `cordis.patch.yml`, and an identical `--dump-config`. The copy was
deleted. If the profile is damaged instead, restore the `*.bak-pre-btw-20261205-153337` files.

## How to know monitoring failed

- `:3080` or the edge stops answering, or `web-watch.log` has no "DSH no ar" after a restart;
- the plugin layer count is 0 after a DSH upgrade (bundle dropped or incompatible-version);
- nightly report lacks a new date for > 48 h after unpausing, or `FAILED-*` exists;
- a new issue/alert appears, or dependabot count > 0;
- `npm view dsh-btw-sidecar version` is not the released version, or provenance disappears;
- `NPM_TOKEN` shows up outside a release window (credential hygiene).

## Owner action still pending (HITL)

Real use of `/btw` in the production UI (`mac.kluser.me`, TOTP) is the one checklist item that only
the maintainer can do; it is recorded as pending, not as passed.
