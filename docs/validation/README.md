# Validation reports

The executable evidence for the product requirements. Each report records the environment, the
command, the pasted output and the residual risks; the gate reports in [`docs/gates/`](../gates/F4-GATE.md)
aggregate them into an acceptance verdict.

| Report | Task | What it proves | Date |
|---|---|---|---|
| [`f1-real.md`](f1-real.md) | F1-10 | Real-model measurement through the production service: cache hit-rate per scenario (idle 99.88%, open-turn 99.92%, follow-up 99.91%), K2/K3, zero-write on 20/20 questions, cost and spend ceiling. The K2 number is from the authorized OpenRouter route (`K2_OPEN`), not the official DeepSeek API. | 2026-12-05 |
| [`f2-smoke.md`](f2-smoke.md) | F2-08 + F2-09 | Browser E2E: 15 phases in isolated profiles, three consecutive stable runs, 136 checks per run, 0 page errors, 0 boot warnings; R1/R2/R3/R4 world oracles. | 2026-12-05 |
| [`f5-live.md`](f5-live.md) | F5-03 | The opt-in real-model suite (`pnpm run test:live`): contract, exit codes, report schema `dsh-btw-live/1`, acceptance run (`result=pass`, 14 requests, K2 median 99.88%, zero-write, US$ 0.017531 against a US$ 0.30 ceiling). | 2026-12-05 |
| [`f5-live-20261205.json`](f5-live-20261205.json) | F5-03 | The closed metrics report of the acceptance run (no prompt, no response, no key). | 2026-12-05 |
| [`nightly.md`](nightly.md) | F5-10 | The nightly job: architecture (SSH-local session for TCC/FDA), wrapper safety rules, the one real proof run and the **paused** schedule (recurring spend not authorized). | 2026-12-05 |

Related measured documents that are not reports: [`docs/PERFORMANCE.md`](../PERFORMANCE.md) (K6 and
soak, F5-05), [`docs/COMPATIBILITY.md`](../COMPATIBILITY.md) (DSH tag matrix, F4-04) and
[`docs/SECURITY-REVIEW.md`](../SECURITY-REVIEW.md) (threat model and adversarial suite, F5-04).

<a id="conventions"></a>
## Conventions for a new report

1. Name the task in the title and record the environment (machine, OS, Node, pnpm, DSH tag/commit,
   plugin commit, date) before the results.
2. Paste the command and its output; never paraphrase a measurement. Mark what is not a gate
   (informative) explicitly.
3. State the residual risks and limitations — a report that only lists successes is not a report.
4. No secret, no token, no `?token=` URL, no prompt/response content of the owner: only metrics,
   counts and hashes. The nightly and live runners enforce this with a canary check.
5. Link the report from this index and from the acceptance gate that consumes it.
