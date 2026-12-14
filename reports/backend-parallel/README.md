# ASOOM WORLDS — backend integration handoff (current increment)

**Status: backend candidate for cross-team review; NOT merged or deployed.** Supersedes the first-increment-only status in `VALIDATION.md`. The current user instruction explicitly authorizes pushing this branch, but not merging, publishing previews/production, or changing the production database.

- Branch: `arena/df1be345-asoom-vercel` (fixed session branch).
- Previous local base: `65f4dac2e0f7bfdd872ec04f9fa24fd1b0599288`; previous production merge `368f6bde361ec6a7f561fe514ecc3b963af76755` is historical, not this release.
- UI ownership: ChatGPT. No pages, layouts, CSS, UI components, visual assets, browser transports or OCR worker/UI edited in this increment.
- Entrypoint for cross-team review: this file, then `API-DELTA.md` and `REVIEW.md`. `HANDOFF.md` records the original ownership/API agreement.
- All server changes are additive/conservative validation or targeted engine fixes. No new dependency, paid subscription, storage bucket, bot, account, schema migration or production mutation.

## Implemented changes

1. **Public supplier observation:** bounded page parser and transport; simple public `UnitPriceSpecification` support, accurate Open Graph provenance, protocol-relative allowed CDN images, equivalent decimal-price deduplication. Missing/invalid/variant/member/range prices are not promoted. HTTPS supplier/CDN allowlists and redirect checks remain. No cookies, browser impersonation, private endpoint scraping or anti-bot bypass.
2. **OCR and matching:** whole-amount validation, Arabic/Persian normalization, scoped before/after labels, invalid-confidence rejection. Alpha-safe perceptual hash. Strict numeric product IDs; supplier query parameters preserved in non-SHEIN match identities. No uncertain auto-merge.
3. **Pricing integrity:** source amount/currency enrichment is atomic, not assembled from separate observations. Existing exact BigInt pricing/margin/minimum-profit/rounding engines retained and exercised by a property sweep (over 500 combinations).
4. **Analysis lifecycle:** early operation-key validation; complete durable analysis result replayed under the same operation key. Reusing a key with different input fails before supplier work. Repeated known commands do not re-fetch/re-archive. Existing older confirmation-only command records remain readable via legacy fallback.
5. **Purchase projection:** conflicted originals never become eligible despite apparent full payment. Payments, customer names, line prices and reservations indexed per projection to avoid repeated full scans. Customer ownership and currency separation retained; no ledger rewrite or purchase/payment automation.
6. **Advisor periods:** reject nonexistent calendar dates; ISO instant bounds are not silently extended by another day. Date-cohort bounds still include the final day. Recommendations remain factual and non-executing.
7. **Security/backpressure:** shared bounded streaming reads with cancellation/deadlines/chunk-count cap; shared single-frame raster decoding with format/pixel/time limits before archiving, including legacy upload. Per-instance bounded analysis/decode gates; existing Supabase rate-limit RPC reused for account-level supplier analysis and legacy upload across instances. Temporary intake storage reserves at most 20 unconfirmed uploads / 100MiB per request under the existing row lock. No unconfirmed files deleted to enforce quota.
8. **Telegram/retrieval:** positive/valid confirmation fields and bounded bot JSON; bounded media readback, reject missing/truncated/inconsistent file size. Original/display confirmations and cleanup stages retained; exact original bytes are never rewritten by the decoder.
9. **Database sessions:** retain verified TLS, original-project pinning, max-three connection pool, statement/lock limits; additionally bound idle transaction locks to 60 seconds, transaction-local only. No DDL or session-global setting change.
10. **Backup/restore:** strict malformed/duplicate/unlisted-section validation in portable verifier. Isolated snapshots now include notification state/history; older snapshots without those sections still restore. A restored DB disables notifications and marks pending/sending history uncertain, rather than sending old messages. Atomic creation of a new private restore directory; no overwrite. Sessions/grants remain excluded and jobs paused.

## Deployment safety for the requested push

`vercel.json` contains `git.deploymentEnabled["arena/df1be345-asoom-vercel"] = false`. This blocks automated Vercel Git deployments of **this branch only**, without changing `main` policy or the live project. The setting follows the [official Git configuration reference](https://vercel.com/docs/project-configuration/git-configuration#git.deploymentenabled). Existing GitHub deploy workflow is main-only. No deployment hook/workflow dispatch or migration command should be invoked for this candidate.

Preserve this branch gate during UI integration. It does not protect against a human explicitly requesting a deployment: do not do that before final approval.

## Integration and limits

See `API-DELTA.md` for throttling and OCR display requirements. See `REVIEW.md` for retained healthy modules, realistic provider alternatives and test scope. Production recovery, live provider acceptance and gateway/WAF behavior are not established by local fixtures. No claim of complete malware detection or immunity to attacks is made.
