// Real isolated DB -> portable snapshot -> fresh isolated DB. No production credentials or bot calls.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { PGlite } from "@electric-sql/pglite";
import { operationsDb, readState } from "../src/lib/operations/store";
import {
  exportWorkspace,
  OPTIONAL_RECOVERY_TABLES,
} from "../src/lib/operations/recovery";
import { notificationSchema } from "../src/lib/operations/smart-notifications";
import { createBackup, verifyBackup } from "../src/lib/v2/backup-restore";

const directory = mkdtempSync(join(tmpdir(), "asoom-backend-restore-"));
process.env.ASOOM_INTEGRATION_PREVIEW = "1";
process.env.ASOOM_OPERATIONS_LOCAL_PATH = join(directory, "source");
after(async () => {
  await (await operationsDb()).close();
  rmSync(directory, { recursive: true, force: true });
});

test(
  "restore preserves notification history but disables sends; older portable snapshots remain restorable",
  { timeout: 60000 },
  async () => {
    const db = await notificationSchema();
    const state = await readState(),
      actor = state.data.profiles[0];
    await db.query(
      "update smart_notification_state set body=$1 where id='__config'",
      [JSON.stringify({ enabled: true, by: actor.id })],
    );
    for (const delivery of ["sent", "pending", "sending", "uncertain"])
      await db.query(
        "insert into smart_notification_outbox(id,body,state,message_id) values($1,$2,$3,$4)",
        [
          delivery,
          JSON.stringify({
            message: "Synthetic notification",
            orderId: "synthetic",
          }),
          delivery,
          delivery === "sent" ? 7 : null,
        ],
      );
    const sourceRows = (
      await db.query(
        "select id,body,state,message_id from smart_notification_outbox order by id",
      )
    ).rows;
    const backup = await exportWorkspace(actor);
    assert.equal(verifyBackup(backup).valid, true);
    const payload = JSON.parse(backup.payload);
    assert.ok(
      OPTIONAL_RECOVERY_TABLES.every((name) =>
        payload.sections.some((s: { name: string }) => s.name === name),
      ),
    );
    const legacy = createBackup({
      sections: payload.sections.filter(
        (s: { name: string }) =>
          !OPTIONAL_RECOVERY_TABLES.includes(
            s.name as (typeof OPTIONAL_RECOVERY_TABLES)[number],
          ),
      ),
      createdAt: backup.manifest.createdAt,
      legacyPreserved: true,
    });
    for (const [kind, bundle] of [
      ["current", backup],
      ["legacy", legacy],
    ] as const) {
      const input = join(directory, kind + ".json");
      const output = "backups/restored-backend-" + randomUUID();
      writeFileSync(input, JSON.stringify(bundle), { mode: 0o600 });
      try {
        const log = execFileSync(
          process.execPath,
          [
            "--import",
            "tsx",
            "scripts/restore-isolated-workspace.mjs",
            "--input",
            input,
            "--output",
            output,
          ],
          { encoding: "utf8", timeout: 25000 },
        );
        assert.match(log, /RESTORE_VERIFIED_NEW_ISOLATED_DATABASE/);
        const restored = new PGlite(output);
        try {
          const config = (
            await restored.query<{ body: { enabled: boolean } }>(
              "select body from smart_notification_state where id='__config'",
            )
          ).rows[0];
          assert.equal(config.body.enabled, false);
          const rows = (
            await restored.query<{
              id: string;
              state: string;
              message_id: number;
            }>(
              "select id,state,message_id from smart_notification_outbox order by id",
            )
          ).rows;
          if (kind === "current") {
            assert.equal(rows.length, 4);
            assert.equal(rows.find((r) => r.id === "sent")?.state, "sent");
            assert.equal(
              Number(rows.find((r) => r.id === "sent")?.message_id),
              7,
            );
            for (const id of ["pending", "sending", "uncertain"])
              assert.equal(rows.find((r) => r.id === id)?.state, "uncertain");
          } else assert.equal(rows.length, 0);
          assert.equal(
            (
              await restored.query<{ n: number }>(
                "select count(*)::int n from sessions",
              )
            ).rows[0].n,
            0,
          );
        } finally {
          await restored.close();
        }
        assert.throws(() =>
          execFileSync(
            process.execPath,
            [
              "--import",
              "tsx",
              "scripts/restore-isolated-workspace.mjs",
              "--input",
              input,
              "--output",
              output,
            ],
            { stdio: "pipe" },
          ),
        );
      } finally {
        rmSync(output, { recursive: true, force: true });
      }
    }
    assert.deepEqual(
      (
        await db.query(
          "select id,body,state,message_id from smart_notification_outbox order by id",
        )
      ).rows,
      sourceRows,
    );
    assert.equal(
      (
        await db.query<{ body: { enabled: boolean } }>(
          "select body from smart_notification_state where id='__config'",
        )
      ).rows[0].body.enabled,
      true,
    );
  },
);
