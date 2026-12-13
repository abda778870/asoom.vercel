# Smart assistance release

## Scope and safety
- Extends the original Arabic application, original authentication and original financial engines. No automatic purchase, payment confirmation, invoice approval or uncertain product merge.
- Pricing is prospective: a saved global policy, customer/product overrides, explicit exchange rates, per-unit shipping/fees, markup or margin, minimum profit and upward rounding. Intake suggestions remain editable and require explicit review.
- SHEIN observation reads only publicly available Product JSON-LD or identified product Open Graph metadata. Supports name, code, category, unambiguous reference price/currency and supplier CDN image. No cookies, login, scraping bypass or invented current price. Regional/account prices may differ. Public supplier availability is not guaranteed.
- CDN images use a strict HTTPS domain allowlist, validated redirects, bounded reads, raster decoding/pixel/page limits. Saved into the existing intake lifecycle, not hotlinked as supposedly archived media.
- Original plus display media are separately confirmed in the existing Telegram archive. Temporary database bytes/chunks are cleared only after both durable references exist. SHA/dHash metadata survives cleanup. Scoped server readback hides bot credentials. No new Supabase Storage bucket or permanent image upload.
- Bounded archive retry includes ready abandoned/unpriced uploads, with backoff and administrative/manual processing. Incomplete chunked uploads are retained, not discarded as if archived. Existing media, bot/account/settings and recovery assets remain intact.
- Metadata library matches URL/code/exact image/perceptual similarity/name, with variant warnings and human review. Original order-product history remains available.
- Purchase journey keeps the per-admin cursor/review progress on the server. Only approved, fully paid eligible lines appear. Review/opening a supplier link does not purchase or charge.
- Telegram operational notifications are owner-opt-in and disabled on migration. Enable establishes a baseline without a historical flood; background processing after mutations plus existing daily cron/manual tick drains a durable outbox. Uncertain/sending results are not automatically resent. Recipient is the EXISTING administrative archive chat, not an unregistered customer Telegram identity. WhatsApp is explicit manual sharing, not a new paid API.
- Customer status answers use only the authenticated order's factual invoice/payment/proof/shipment/return data, without supplier costs or promised dates. Recommendations explain their evidence and next action; never execute discounts/financial decisions.

## Rollout
`supabase/production/004_smart_assistance.sql` is additive and is the ONLY new production migration. Do not replay 001–003. It adds optional fingerprint/retry metadata and private notification tables with RLS/revoked browser-role access. Original orders/payments/accounts/Telegram references are not rewritten. Code rollback should retain these additive fields and all newly created business records.

## Validation and limits
Automated tests use actual durable HTTP engines and real offline Chromium at 360/768/1280, with synthetic accounts/business data. Provider-confirmation and failure/readback tests use controlled Telegram/CDN transports, never pretend a mock is a live upload. Original production owner login and installed Chrome extension acceptance are not claimed. The sandbox's outbound policy does not allow a real SHEIN/CDN request; live success varies by public supplier availability, and fallback remains functional.

Final exact-candidate checks, original-production data verification and release identifiers are recorded in the release evidence accompanying this document. No backup/deployment is considered complete merely because a workflow skipped it.
