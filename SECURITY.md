# Security Policy

Security is a first-class concern for **dsh-plugin-btw** (`frederico-kluser/dsh-plugin-btw`). Thank you for
helping keep the project and its users safe.

## Supported Versions

Only the latest release line receives security fixes. Please upgrade before reporting issues that
may already be fixed.

| Version            | Supported          |
| ------------------ | ------------------ |
| Latest release (`main`) | :white_check_mark: |
| Previous minor (n-1) | :white_check_mark: (best effort) |
| Older versions     | :x:                |

## Reporting a Vulnerability

**Do not report security vulnerabilities through public issues, discussions, or pull requests.**

We use GitHub **Private Vulnerability Reporting**:

1. Open the repository's **Security** tab → **Advisories** → **Report a vulnerability**
   (<https://github.com/frederico-kluser/dsh-plugin-btw/security/advisories/new>).
2. Alternatively, email **kluserhuu@gmail.com** with a descriptive subject, a detailed report, and your
   preferred credit name.

Please include, whenever possible:

- Description of the vulnerability and its potential impact.
- Step-by-step reproduction or a proof of concept.
- Affected versions/commit hashes and, if known, the introducing commit.
- Any suggested fix or mitigation.

> **Owner step (not yet done):** GitHub *Private vulnerability reporting* must be enabled in the
> repository settings when the repository becomes public. Until then the email channel above is the
> active one. This is tracked as a release-checklist item in the ROADMAP (F5-08); it is recorded here
> rather than assumed.

### Our SLA

| Milestone                                | Target                      |
| ---------------------------------------- | --------------------------- |
| Acknowledgement of your report           | **48 hours**                |
| Triage and initial severity assessment   | **3 business days**         |
| Status updates                           | every **7 days**            |
| Fix or mitigation for critical findings  | **30 days**                 |
| Fix or mitigation for other findings     | **90 days**                 |

If a report is out of scope or not accepted, we will explain why and, where relevant, point you to
the appropriate channel.

## Coordinated Disclosure

- Please keep the vulnerability **confidential** until a fix is released and a public advisory is
  published.
- We will work with you on a disclosure date, credit you in the advisory (unless you prefer to
  remain anonymous), and notify you when the fix ships.
- **Embargo**: up to **90 days** from acknowledgement; we will never extend an embargo without your
  agreement and will always aim to disclose as soon as a fix is available.
- Once a fix is released, we publish a GitHub Security Advisory (CVE when applicable) and a release
  note referencing the fix.

## Security model

The full threat model, assets, trust boundaries, STRIDE table and findings live in
**[`docs/SECURITY-REVIEW.md`](docs/SECURITY-REVIEW.md)** (reviewed in F5-04 with the adversarial suite
`test/security/`). In short, the plugin guarantees:

- **No XSS through the card.** Answer, reasoning and every other rendered sink receive
  pre-sanitized Markdown: raw HTML, image syntax (remote/`data:`/`blob:` trackers) and non
  `http`/`https`/`mailto` destinations never reach the DSH renderer
  (`test/security/xss-markdown.test.ts`).
- **No lateral content written to the parent session (R2).** `/btw` never appends session events,
  command lifecycle records or child sessions; the only exception is the explicit promotion (`f`),
  which the user triggers (`test/security/prompt-injection.test.ts`, `test/security/authz.test.ts`).
- **Per-session authorization (ADR-14).** Every Remote method takes a top-level `sessionId`; a
  non-owner peer needs an explicit `remoteAccess` policy, an `exchangeId` from another session is
  refused before any content is echoed, and there is no existence oracle
  (`test/security/authz.test.ts`).
- **No tool execution.** A lateral model that emits a tool call is aborted on the first
  `tool-call-delta` and degrades to `tool-call-attempt`; zero tools run and zero `tool/call` events
  are written (`test/security/prompt-injection.test.ts`).
- **No secrets in logs/wire messages.** Diagnostics are one-liners with the `[dsh-btw]` prefix;
  provider error text is scrubbed of the question/history and obvious secrets before it reaches the
  wire or the log (`test/security/secrets-in-logs.test.ts`).
- **Private sidecar storage is opt-in and owner-only.** `persistence: 'private-jsonl'` writes one
  0600 file per session inside a 0700 `$DSH_HOME/btw-sidecar`, never follows symlinks, applies TTL
  (7 d) and a global record cap, and never persists reasoning
  (`test/security/fs-hostile.test.ts`). The default is `memory`.
- **No telemetry and no ad-hoc egress.** The Host only talks to the provider through `ctx.llm`; the
  client performs no network requests and no browser storage writes
  (`test/security/surface-egress.test.ts`).

What it does **not** guarantee:

- The DSH sandbox/permission system is **not** a security boundary against a malicious plugin or a
  compromised Host; it is a usability/defence-in-depth layer.
- Redaction (`redactSecrets`) is a heuristic for labelled secrets, not a DLP engine; unknown formats
  or secrets split across messages may survive in user-visible data.
- The side question and the shared conversation prefix (already sent by the parent loop, including
  tool results) are sent to the model provider by design — that is the feature, not a leak.
- Readable log/monitoring pipelines configured by the operator are outside the plugin's control.

## Scope

In scope:

- **XSS in the card**: Markdown, raw HTML, images (remote/`data:`/`blob:`/`file:`), CSS `url()`,
  autolinks and reference links in the card or expanded mode.
- **Lateral content leaking into the parent session**: any `/btw` path that writes session events,
  command lifecycle records, child sessions or `dsh_session_log` data (R2 violation).
- **Session authorization bypass**: a non-owner peer invoking `btw/*` without a policy, an
  `exchangeId`/`sessionId` from another session, or an existence oracle in the refusal.
- **Writes outside `$DSH_HOME/btw-sidecar`**: traversal, symlink escapes, TOCTOU on the atomic
  temp file, or sidecar files readable by other users (non-0700/0600 modes).
- **Tool execution by `/btw`**: the lateral channel executing or fabricating a tool call, or
  writing `tool/call` into the parent log.
- **Secrets in logs**: API keys/tokens/prompt text in the plugin's stdout/stderr/console output,
  diagnostic lines, wire `error.message` or reports.
- **Denial of service / cost abuse**: unbounded question/answer, unbounded concurrency, missing
  watchdog, unbounded client/store/inflight retention, dependency or supply-chain compromise
  (`pnpm audit --prod`, lifecycle scripts, lockfile integrity).

Out of scope (report to the relevant vendor instead):

- Vulnerabilities in the **DSH core** (`@deepseek-ai/*`) — report them to the DeepSeek Harness
  project; this plugin consumes only public DSH services.
- Vulnerabilities in **third-party plugins** installed in the same profile.
- Vulnerabilities in third-party dependencies with an existing upstream advisory (we still want to
  hear about how they affect this plugin).
- Issues exclusively affecting unsupported versions.
- Social engineering, physical attacks, and denial of service against GitHub or third-party
  infrastructure.
- **The DSH sandbox is not a security boundary**; assumed-broken isolation is out of scope.

## Hardening

The project maintains the following supply-chain protections; keep them enabled:

- **Secret scanning** and **push protection** (GitHub secret scanning) to prevent credential leaks.
- **Dependabot** alerts and version updates for vulnerable dependencies.
- **Branch protection / rulesets** on `main`: single-maintainer profile (0 required approvals,
  code-owner review off until a second maintainer joins), required status check `build`,
  squash-only merges, linear history, and immutable `v*` tags.
- **OpenSSF Scorecard** monitoring (`scorecard.yml`) with published results.
- **Pinned GitHub Actions** (`owner/repo@<full-commit-sha>`) so that third-party action tags cannot
  be moved underneath us.
- **No install-time code**: `package.json` has no `preinstall`/`install`/`postinstall`/`prepare`
  scripts, runtime dependencies are pinned to exact versions and the lockfile carries `integrity`
  for every resolution — enforced by `test/security/deps-supply-chain.test.ts` and, with network, by
  `DSH_SECURITY_AUDIT=1 pnpm run test:security:audit` (`pnpm audit --prod` with 0 high/critical).
- **Reproducible adversarial suite**: `pnpm run test:security` runs 10 offline suites (XSS corpus,
  prompt injection, authorization, hostile filesystem, secrets, DoS limits, surface/egress,
  supply chain, remote fuzz, policy check) and does not need network or an API key.

## Contact

- Security contact: **kluserhuu@gmail.com**
- Public non-security questions: use GitHub issues/discussions in `frederico-kluser/dsh-plugin-btw`.
