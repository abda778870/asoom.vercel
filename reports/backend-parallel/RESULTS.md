# Backend candidate — final local validation

## Candidate identity and isolation

- Branch: `arena/df1be345-asoom-vercel`.
- Based on local `65f4dac2e0f7bfdd872ec04f9fa24fd1b0599288`; no merge from/to another branch.
- Candidate exported with `git checkout-index` from the explicit reviewed index into an ignored clean directory. Pre-existing untracked V2/portal/private recovery assets excluded and left untouched.
- Validated non-handoff index manifest SHA256: `9e38448a3a88cf1e77174bde35b14192e060e0c9567710d142695c1ff49a12ad`. Computed from sorted `git ls-files --stage`, excluding only `reports/backend-parallel/` to permit adding this validation report after execution. No executable/test/config change follows final validation.
- Locked/runtime versions checked: Node22.22.3, Next15.5.29, Sharp0.35.6. GitHub CI installs from the existing unchanged lockfile.

## Complete validation, not only focused tests

| Check | Result |
| --- | --- |
| `npm test` in clean candidate | **591 tests / 85 suites / 591 PASS / 0 FAIL / 0 skipped**, 316.8s |
| `npm run typecheck` in clean candidate | PASS |
| `npm run lint` in clean candidate | PASS |
| `npm run build` in clean candidate | PASS; original route set built, no unrelated untracked routes |
| Original compatibility boundary | 11 tests PASS; immutable 150-file manifest unchanged; four explicit backend/config overlays added with hashes/reasons |
| `git diff --cached --check` | PASS |
| `npm audit --omit=dev --json` | 0 reported runtime dependency advisories at check time; not a guarantee of absence of vulnerabilities |
| UI/style file changes | NONE |
| Production SQL/data/environment changes | NONE |
| Merge/deployment requests | NONE |

The full suite includes existing Chromium interface regressions at mobile/tablet/desktop sizes, real local Tesseract screenshot recognition, the complete local intake/financial cycle, existing purchase/group/settlement/returns/advisor/currency/authorization/rollback tests, original-table protections and multiple isolated restore tests. No tests/assertions were removed or skipped to obtain this result.

New regression coverage: 5 OCR parser tests, 16 backend hardening tests, 1 durable intake quota test and 1 actual current/legacy notification restore drill. The pricing sweep inside one hardening test exercises over 500 policy/price combinations. The 300-order projection test verifies bounded payment-owner reads, not an invented production throughput number.

## Honest validation history

A first complete run had 589/590 passing because the new shared transport surfaced `RESPONSE_BODY_LIMIT` where the existing customer-image contract required `MEDIA_TOO_LARGE`. The implementation was corrected to preserve the old public code and sanitize failed download URLs; the original test was NOT weakened. Added an additional truncation/secret-sanitization test, then reran the **entire suite**, obtaining 591/591 above. This result supersedes preliminary focused runs and the historical first-increment record in `VALIDATION.md`.

## Recovery/provider evidence boundaries

- New notification restore drill uses the actual CLI to restore a synthetic source DB into two new isolated databases (current and legacy section sets), with overwrite refusal, session exclusion, sent-ID/history preservation, config disabled and pending/sending events uncertain. Source state remains unchanged.
- Other complete-suite restore tests cover encrypted synthetic portable snapshots into an empty database, archived metadata/currencies/historical names and byte-exact local intake media.
- No live private production backup restored or newly exported. No fresh offsite backup or real Telegram byte-recovery drill claimed. Existing private backup/key files are not committed.
- Public SHEIN parsers/CDN and Telegram transports have controlled success/failure fixtures. Real OCR uses the existing public screenshot crops. No successful live SHEIN fetch, real new Telegram send, owner-account production login or installed-extension acceptance is inferred.
- Process-level backpressure and local deterministic scaling tests are not distributed DDoS/load certification. Supabase account-rate checks are wired to the existing RPC but not exercised against production in this increment.

## Publication gate

The user now authorizes **pushing this backend branch for review only**. `vercel.json` explicitly disables automatic Git deployment for this exact branch. GitHub deployment workflow is main-only. Do not merge, call deployment hooks, dispatch migrations or publish this candidate before combined UI/backend review and explicit final approval.

After push, use the commit's GitHub Actions result as remote exact-commit evidence. This file does not pre-claim a remote run that had not completed when it was written.
