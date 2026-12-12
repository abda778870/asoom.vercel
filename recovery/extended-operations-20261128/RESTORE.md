# ASOOM WORLDS — portable development restore

Checkpoint: 32ae53316b876cbed7bdfa716cda1ec08c21b858
Branch: arena/df1be345-asoom-vercel

This is a full operational SOURCE snapshot, including original files that were untracked in the working repository. The Git bundle alone is NOT the full working tree: use source/ as well. It contains no .env credentials, node_modules, database sessions, or production data. Supabase/Vercel/Telegram configuration has NOT been changed. Included .github workflows are reference only: do not push/enable them or deploy without separate authorization.

1. Verify archive SHA-256 against SHA256SUMS.txt supplied alongside it. Extract into a NEW directory, never over production or the existing working repository.
2. Verify source file hashes using MANIFEST.json. git bundle verify history/active-branch.bundle verifies the preserved branch history. Do not change the Arena working branch.
3. In source/: npm ci, then npm run build. No external migration or deployment is part of restore.
4. Run the local isolated preview with:
   ASOOM_INTEGRATION_PREVIEW=1 NEXT_PUBLIC_SUPABASE_URL='' NEXT_PUBLIC_SUPABASE_ANON_KEY='' npm run start -- --port 3000
5. Preview login only: preview / asoom-preview-2026. No real private/production data.
6. Read source/docs/extended-operations.md. To restore a separately downloaded private data backup, use scripts/restore-isolated-workspace.mjs with a NEW backups/restored-NAME directory. Restore preserves IDs, images and idempotency records but excludes login sessions/invitations and pauses scheduled jobs.

Tests: 654 passing, typecheck/lint/build passing. Android Chrome emulation and real encoded fixture image transfer/resume passed, not a physical phone. Extension popup/backend passed; actual desktop installation not verified because available headless-shell has no extension UI.

OFFSITE STATUS: private GitHub access denied (403); no push performed. This file must be downloaded/stored by the owner, or uploaded to the authorized private repository after permissions are repaired, before independently confirmed external retention can be claimed. The Arena preview URL is temporary, not a production deployment or permanent host.
