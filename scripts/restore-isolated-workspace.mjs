import { notificationSchema } from "../src/lib/operations/smart-notifications.ts";
// Requires node --import tsx. Only creates a NEW workspace-local database; never overwrites one.
import { readFile, mkdir, stat, lstat } from "node:fs/promises";
import { resolve, relative, sep } from "node:path";
import { verifyBackup } from "../src/lib/v2/backup-restore.ts";
import {
  RECOVERY_TABLES,
  ALL_RECOVERY_TABLES,
} from "../src/lib/operations/recovery.ts";
import { operationsDb } from "../src/lib/operations/store.ts";
import { intakeSchema } from "../src/lib/operations/intake.ts";
import { scheduleSchema } from "../src/lib/operations/scheduler.ts";
const args = process.argv.slice(2);
if (args.length !== 4 || args[0] !== "--input" || args[2] !== "--output")
  throw Error(
    "Usage: node --import tsx scripts/restore-isolated-workspace.mjs --input backup.json --output backups/restored-NAME",
  );
if (process.env.VERCEL || process.env.VERCEL_ENV === "production")
  throw Error("PRODUCTION_RESTORE_FORBIDDEN");
const file = resolve(args[1]),
  output = resolve(args[3]),
  root = resolve("backups");
if (
  !output.startsWith(root + sep) ||
  relative(root, output)
    .split(sep)
    .some((p) => p === "..") ||
  !/^restored-[A-Za-z0-9_-]+$/.test(relative(root, output))
)
  throw Error("OUTPUT_MUST_BE_NEW_BACKUPS_RESTORED_DIRECTORY");
// A fresh source restore has no ignored backups/ directory yet.
await mkdir(root, { recursive: true });
if ((await lstat(root)).isSymbolicLink())
  throw Error("BACKUPS_ROOT_MUST_NOT_BE_SYMLINK");
try {
  await stat(output);
  throw Error("OUTPUT_ALREADY_EXISTS");
} catch (e) {
  if (e.code !== "ENOENT") throw e;
}
if ((await stat(file)).size > 100 * 1024 * 1024)
  throw Error("BACKUP_FILE_TOO_LARGE");
const backup = JSON.parse(await readFile(file, "utf8"));
const checked = verifyBackup(backup);
if (!checked.valid)
  throw Error("BACKUP_INVALID: " + checked.problems.join(","));
const payload = JSON.parse(backup.payload);
if (
  payload.sections.some((s) => !ALL_RECOVERY_TABLES.includes(s.name)) ||
  !RECOVERY_TABLES.every((t) => payload.sections.some((s) => s.name === t))
)
  throw Error("TABLE_SET_MISMATCH");
await mkdir(output, { mode: 0o700 });
process.env.ASOOM_INTEGRATION_PREVIEW = "1";
process.env.ASOOM_OPERATIONS_LOCAL_PATH = output;
const db = await operationsDb();
try {
  await intakeSchema();
  await scheduleSchema();
  await notificationSchema();
  await db.transaction(async (tx) => {
    for (const table of [...ALL_RECOVERY_TABLES].reverse())
      if (table !== "audit") await tx.query("delete from " + table);
    for (const table of ALL_RECOVERY_TABLES) {
      const columns = (
        await tx.query(
          "select column_name from information_schema.columns where table_schema='public' and table_name=$1",
          [table],
        )
      ).rows.map((r) => r.column_name);
      for (const original of payload.sections.find((s) => s.name === table)
        ?.rows || []) {
        const row = { ...original };
        const keys = Object.keys(row);
        if (!keys.every((k) => columns.includes(k) && /^[a-z_]+$/.test(k)))
          throw Error("INVALID_COLUMN");
        if (table === "workspace") {
          row.body.customerLinks = [];
          row.body.grants = [];
        }
        if (table === "operation_jobs") row.enabled = false;
        if (table === "smart_notification_state" && row.id === "__config")
          row.body = { ...row.body, enabled: false };
        if (
          table === "smart_notification_outbox" &&
          ["pending", "sending"].includes(row.state)
        )
          row.state = "uncertain"; // Never resend an old notification after restore.
        const values = keys.map((k) => {
          const value = row[k];
          if (value && typeof value === "object" && value.encoding === "base64")
            return Buffer.from(value.data, "base64");
          return value && typeof value === "object" && !(value instanceof Date)
            ? JSON.stringify(value)
            : value;
        });
        await tx.query(
          `insert into ${table}(${keys.join(",")}) values(${keys.map((_, i) => "$" + (i + 1)).join(",")})`,
          values,
        );
      }
    }
    await tx.query(
      "insert into smart_notification_state values('__config','{\"enabled\":false}') on conflict do nothing",
    );
    await tx.query(
      "select setval(pg_get_serial_sequence('audit','seq'),greatest(coalesce((select max(seq) from audit),0),1))",
    );
    await tx.query(
      "select setval(pg_get_serial_sequence('intake_items','seq'),greatest(coalesce((select max(seq) from intake_items),0),1))",
    );
  });
  console.log(
    "RESTORE_VERIFIED_NEW_ISOLATED_DATABASE: sessions/invitations excluded; jobs paused; existing databases untouched.",
  );
} finally {
  await db.close();
}
