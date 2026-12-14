# Backend contract delta for ChatGPT's UI work

No route was removed/renamed. Original sessions, authorization, operation IDs, revisions, successful JSON field names and original business tables remain authoritative. Do not replace original authentication or call Supabase privileged tables directly from UI.

## Response handling

| Existing endpoint | Change | UI expectation |
| --- | --- | --- |
| `POST /api/operations/intelligence/analyze` | Same input and successful response. Full result now durably replayed on an exact operation retry. | Keep the same `operationId` for retrying the SAME intent/input. A fresh requested analysis uses a new ID. `OPERATION_REUSED` means input/key conflict, not a transient error. |
| same | Price/currency pair is filled from supplier only when BOTH existing fields are empty. | If either field is missing on a partially entered observation, ask for review instead of assuming currency from another price. |
| same | HTTP429 `{error:"RESOURCE_BUSY"}`, `Retry-After: 60`, for bounded analysis capacity/rate. In production existing Supabase account quota is 12 analyses/minute. Per instance: three active analyses total, one per actor, bounded rate state; no unbounded waiting queue. | Preserve the draft and operation ID; surface retry later. No automatic rapid retry loop or success display. |
| same | HTTP503 `{error:"RESOURCE_GATE_UNAVAILABLE"}` when the existing durable rate gate cannot be checked. | Keep draft; do not bypass or pretend analysis succeeded. |
| `POST /api/operations/intake/customer/upload/init` | HTTP429 `{error:"INTAKE_MEDIA_QUOTA"}` / `Retry-After: 60` if unconfirmed reservations reach 20 files or 100MiB for this intake request. Retrying an existing upload ID is allowed without additional reservation. | Archive/finish existing uploads before starting more. Time alone may not free storage. Do not delete pending originals or re-create new upload IDs in a retry loop. Confirmed archive cleanup releases quota. |
| `POST /api/upload` | Same multipart fields/success `{path,archived:true}`; bounded multipart 2,300,000 bytes and original file 2MiB; existing account rate RPC at 30/min; full allowed raster decode/pixel cap before Telegram. Validation failure 400, body limit 413, capacity/rate 429. | Keep original locally on any failure. A magic-byte header or MIME does not establish acceptance. No replacement upload flow is needed. |
| `GET /api/operations/purchase-journey` and purchase overview | Conflicted original orders have `eligible:false` and explanatory `blockedReason`. Structure unchanged. | Do not offer purchase navigation for blocked entries; direct to original-data reconciliation. |
| Existing JSON ingress / chunk/proof endpoints | Streaming byte/time limits enforced before parsing. Existing envelopes retained. | Do not send unbounded bodies; send the existing resumable image chunks. Original JSON limits now count UTF-8 BYTES rather than JS characters. |

No client schema migration required. Administrative engines still require original active admin authorization. Purchase/payment/discount approval remains explicit.

## OCR observation (same shape)

- Missing fields are empty strings; never coerce to zero. `needsReview`, `source`, `confidence`, `candidates` and `evidence` remain authoritative display hints, not approved invoice data.
- `12,34` or `12.345` is rejected rather than guessed/truncated. `1,234.50`, Arabic/Persian digits and Arabic decimal/grouping marks remain supported.
- Before/after labels come only from the same price's preceding context, not a neighbouring price. Conflicting labels and invalid confidence do not promote a price.
- A lone dollar symbol still needs currency review. Recognition confidence is not a trust boundary: the server re-parses submitted extraction text; all OCR values are unverified observations.
- dHash is 64-bit approximate similarity, not proof of identity. Alpha-channel handling corrected for NEW calculations only. Historical fingerprints are NOT rewritten; cross-version approximate comparisons may miss some matches and always require review.

## Public link observations

- Same `LinkObservation` fields. `evidence` now truthfully distinguishes public JSON-LD from Open Graph. Never branch UI logic on exact explanatory evidence strings.
- `referencePrice`/`referenceCurrency` absent if multiple/invalid offers, member-only price specifications, range-only prices, restricted access or missing data. The existing `warning` explains fallback.
- Fetched image URL is not an archived image. Display stored media only after the existing backend returns a confirmed scoped media URL; keep `imageWarning` visible on failure.
- Browser extension/manual visible-data import and image OCR are fallback inputs already supported. Do not send cookies, supplier account tokens, login credentials or access-control challenge data to our server.

## Portable backup compatibility

Workspace export adds optional `smart_notification_state` and `smart_notification_outbox` sections to the existing portable format. New restore tool accepts older required-table-only snapshots. Older tools may reject new section sets: use the restore tool from this same candidate. No change to production backup format/production schema is made here.

Restoration is only into a new isolated private local DB. Notifications disabled and pending/sending events marked uncertain on restore; sent history and IDs retained. Reactivation is an explicit later owner decision. A content hash is an integrity check, not an authenticity signature; only use trusted encrypted backup custody. This test does not authorize production restoration.
