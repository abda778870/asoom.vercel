# Validation record

- Clean candidate exported from the explicitly reviewed Git index, excluding unrelated untracked recovery/experimental files.
- `npm run typecheck`: PASS.
- `npm test`: **568 tests, 85 suites, 568 pass, 0 fail, 0 skipped**. Includes actual durable HTTP, real screenshot OCR, real Chromium at mobile/tablet/desktop widths and original-table regression/rollback tests.
- `npm run lint`: PASS.
- `npm run build`: PASS on the clean candidate (original routes only; no unrelated experimental routes).
- New smart-assistance Chromium cycle: policy -> automatic suggestion -> explicit saved review -> library search -> purchase cursor recovery -> notification opt-in/off. No invoice/payment mutation by suggestions or cursor movement.
- Telegram/CDN transports in archive tests are controlled fixtures: exact original bytes, separate derivative confirmation, partial failure/retry, corruption refusal, temporary cleanup, scoped readback, abandoned-ready-upload retry and preserving an existing image. No mock is counted as a live provider upload.
- SHEIN live outbound attempt in this restricted sandbox returned the honest unavailable fallback; successful live extraction is NOT claimed. Public Product JSON-LD/Open Graph parsing, CDN download validation, ambiguity and SSRF/body/MIME/redirect controls are tested. Actual provider prices/images remain conditional on public access.

## Production data protection

Before migration004, created encrypted metadata recovery point `smart_assistance_pre_004_001` in the original database. Its 31,609-byte ciphertext hash was read back and verified; encryption key ID matches the existing separately-held recovery key. RLS enabled; anon/authenticated/service_role cannot read the recovery table. This is **not** a new offsite or locally restore-tested backup. The earlier external recovery package is retained unchanged. New recovery excludes temporary media bytes to preserve Telegram as permanent media store; existing source temporary bytes were not deleted.

Applied only additive `operations_004_smart_assistance`. Compared complete ordered-row fingerprints before/after for original orders, payments, profiles, customers, Telegram archive and integration settings: **all unchanged**. Notification tables have RLS and no browser-role read access; notifications remain disabled until owner opt-in. No account, credential, original bot, original archive reference or business row was replaced.

Cron timeout budget was increased for its existing legacy jobs plus bounded intake retries/notifications; no new cron service or paid dependency. The exact committed candidate is revalidated in GitHub before merge. Final commit/deployment identifiers and post-deploy checks belong to the pull request delivery record, not a fabricated local acceptance statement.

Owner-account interactive production acceptance and installed Chrome extension acceptance remain unobserved; not claimed.
