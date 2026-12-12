# Original-admin interface delivery correction

## Verified gap

The original production alias served runtime `2a55fc8`, but GitHub main remained
`60f74cc` (the prior PR18 merge). There was no open integration PR. Therefore the
previous statements did not establish main/source parity. The original SalesApp
had a single operations navigation item; intake/advanced screens were nested and
Chrome download instructions/link existed only in the isolated-preview banner.
No authenticated live owner browser was available to the agent; do not invent a
successful owner login or assert an unobserved browser-cache cause.

## Correction

- Existing original-auth SalesApp now exposes center, intake, advisor, wallets,
  purchase, shipping and Chrome as first-class navigation and dashboard entries.
- Existing engines, forms, permission enforcement and original Auth are reused,
  not replaced. Purchase/shipping/advisor select the intended engine section when
  an order is opened; wallet/intake entries mount the existing admin desk.
- `/operations` is a direct entry into the SAME original login/app. The `workspace`
  query selects the destination and survives refresh. No preview account/session
  or alternative admin authorization was introduced.
- Chrome ZIP and unpacked-install instructions are available within original
  production UI, alongside original server-authorized, short-lived pairing.
- Preview-only recovery controls are hidden in production, instead of showing a
  dead endpoint. Runtime confirmation text no longer labels real work as preview.
- Original layout, styles, invoice design and engine logic are retained. Sidebar
  remains scrollable with logout reachable. The deployed SHA is visible.

## Verification, precisely scoped

- New Chromium360 and Chromium1280 regressions render the actual SalesApp with
  `productionOperations=true`, no WorkspaceConnection. Synthetic provider stands
  in ONLY for original Auth and HTTP. Tests use real panelFor/advancedPanel output,
  navigate all seven entries, create a synthetic intake invite, open a wallet
  form, open Chrome pairing, check download URL and refresh destination.
- All operations HTTP requests carry the original-mode bearer, never a preview
  workspace/login/session. No remote calls/production data writes occur in tests.
- Both original-mode browser tests PASS. Production auth companion tests3/3 PASS,
  immutable-original boundary tests11/11 PASS; typecheck/scoped lint PASS.
- The older pending-button browser regression is timing-sensitive (350ms fixture)
  under concurrent load; targeted re-run PASS. It is not skipped or suppressed.
- GitHub CI, main merge and original-project deployment are required next; this
  document is not a claim those pending steps have already completed.

No migration, backup, restore, environment/key change or production financial
mutation was needed for this UI/source-parity correction.
