# Review coverage, retained engines and acceptance boundaries

## Reviewed first; retained rather than rebuilt

| Area | Existing engine / decision |
| --- | --- |
| Global/customer/product pricing | `intake/smart-pricing.ts`, `operations/product-intelligence.ts`: BigInt exact decimals, explicit rates, markup vs margin, minimum profit, upward increments. Retained; fixed only cross-observation enrichment. |
| Financial allocation / supplier settlement | `operations/supplier-batch.ts`, `operations/advanced.ts`, `v2/exact-money.ts`, invoice/settlement engines: explicit approval, revision checks, one currency, largest-remainder allocation, atomic cloned work. Retained and included in complete suite. No speculative replacement ledger. |
| Purchase / ownership | `purchase-overview`, `purchase-journey`, `v2/purchase-*`: exact size/color/currency identity, original customer allocation. Targeted conflict and projection-cost fixes only. |
| Advisor | `business-overview`, `actionable-advisor`, `v2/advisor`: unknown cost stays unknown, no currency mixing, no autonomous advice execution, zero-margin discount is not a recommendation. Retained with stricter calendar/instant boundaries. |
| Telegram archive | Existing original/display independent confirmations, checksums, failure retry, lease/backoff, scoped bot-bound retrieval and dual-confirmed cleanup. Retained; new transport/raster validation supports it. |
| Supabase | Original relational bridge, auth profiles, metadata-only engine persistence, RLS migration004 already deployed historically, verified TLS/original project validation, bounded pool. No new SQL/migration or production read/write in this increment. |
| Recovery | Existing encrypted portable and full PostgreSQL tooling retained. Hardened portable manifest and extended isolated-workspace notification preservation; tested only against synthetic isolated databases. |

## SHEIN — what is actually feasible

Current engine fetches ordinary public HTTPS Product JSON-LD / product Open Graph only, with no cookies, login, paid scraping service, anti-bot bypass or invented price. This increment adds public simple unit specifications/CDN image selection and safe evidence deduplication. A reference observation can vary by region/time/account; never call it a final supplier charge.

The restricted execution environment permits shell egress only to approved development hosts, not SHEIN/Telegram/Supabase database sockets. A previous direct SHEIN attempt returned an honest unavailable result. Controlled HTTP fixtures prove parser/redirect/body/CDN behavior, **not live successful extraction**. No proxy was introduced to bypass this boundary.

Allowed fallback order:

1. Supplier public structured data, only when accessible and consistent.
2. Existing customer/admin browser-visible product fields through the existing authorized extension import, with user review; no session-cookie forwarding. Installed-extension acceptance is user-side and not observed here.
3. Existing image intake + on-device English/Arabic OCR BEFORE archive cleanup; preserve raw observations and ask for missing currency/current-vs-before price.
4. Explicit correction of genuinely missing fields. Do not reuse an old library price as a fresh quote.

An official supplier feed/API could be integrated only if the owner has a documented permission/contract and an actual endpoint specification. No such entitlement is assumed, no credentials requested in chat, and no mandatory subscription introduced. Unofficial hidden mobile APIs and challenge solving are excluded.

## Security and load limits — accurate scope

Implemented: authenticated authorization, existing CSRF/origin contracts, parameterized SQL, original-project/verified-TLS DB checks; bounded supplier/bot/body bytes, stream deadlines and fragment counts; decode validation of allowed single-frame raster formats, pixel/time budgets; process-level no-queue backpressure, reused durable account rate RPC on supplier analysis and original upload; row-locked temporary media reservations.

Not claimed: a complete antivirus engine, protection from every polyglot/exploit, a distributed DDoS/WAF/load-test certification, DNS-pinned supplier fetch, a production query-plan audit, or a production provider round-trip. Original bytes must remain exact in Telegram, so safe display uses a validated raster derivative rather than rewriting history. Keep dependencies/security updates current and use deployment/gateway controls at the final operational review. No production WAF policy was changed.

Performance evidence is deterministic: a 300-order purchase projection reads payment ownership once per payment, instead of 300 complete scans. Existing relational queries are not replaced by caches that could show stale financial state. No production-scale throughput number is inferred from this synthetic test.

## Recovery drill scope

Real synthetic source PGlite database exported with accounts/permissions/intake metadata and notification history, then restored by the actual CLI into new isolated databases. Current and old portable section sets checked. Existing recovery tests additionally cover encrypted snapshots, separate empty-DB restoration, Telegram references, currencies, historical names, byte-exact local intake image preservation, role restrictions and atomic rollback.

The new notification drill preserves sent history, disables config and marks pending/sending uncertain; original source remains enabled/unchanged. Existing destination refusal is tested. This is not a restore of private live customer backups, not a new offsite backup, and not Telegram byte recovery certification. Existing private recovery/key files are untouched and not committed.

## Cross-team release gate

1. Review the pushed backend commit and explicit file list, not unrelated untracked V2 work.
2. Integrate UI against `API-DELTA.md`; resolve shared API/type files deliberately.
3. Run full tests/types/lint/build for the combined candidate and restore into a fresh isolated DB.
4. Owner reviews authenticated workflows, representative actual supplier links and archive retrieval without exposing credentials.
5. Obtain explicit final approval before any merge, deployment, migration or production restoration.
