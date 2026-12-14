import { notificationSchema } from "./smart-notifications";
/** Offline-portable isolated workspace backup. Never includes login sessions or usable invitation grants. */
import { operationsDb } from "./store";
import { intakeSchema } from "./intake";
import { scheduleSchema } from "./scheduler";
import {
  createBackup,
  verifyBackup,
  type BackupSection,
} from "../v2/backup-restore";
import type { Profile } from "../domain";
export const RECOVERY_TABLES = [
  "workspace",
  "commands",
  "audit",
  "private_media",
  "intake_requests",
  "intake_items",
  "intake_uploads",
  "intake_chunks",
  "intake_allocations",
  "operation_jobs",
  "operation_runs",
] as const;
// Optional for compatibility with snapshots exported before notification support.
export const OPTIONAL_RECOVERY_TABLES = [
  "smart_notification_state",
  "smart_notification_outbox",
] as const;
export const ALL_RECOVERY_TABLES = [
  ...RECOVERY_TABLES,
  ...OPTIONAL_RECOVERY_TABLES,
] as const;
export async function exportWorkspace(actor: Profile) {
  if (!actor.active || actor.role !== "admin") throw Error("FORBIDDEN");
  await intakeSchema();
  await scheduleSchema();
  await notificationSchema();
  const db = await operationsDb();
  const sections: BackupSection[] = await db.transaction(async (tx) => {
    const sections: BackupSection[] = [];
    for (const name of ALL_RECOVERY_TABLES) {
      const records = await tx.query<Record<string, unknown>>(
        "select * from " + name,
      );
      const rows = records.rows.map((original) => {
        const row = structuredClone(original);
        if (name === "workspace") {
          const s = row.body as import("./store").State;
          s.customerLinks = [];
          s.grants = [];
        }
        if (name === "commands") {
          const result = row.result as Record<string, unknown>;
          if (
            typeof result.message === "string" &&
            /token=|رمز إقران|لمرة واحدة/.test(result.message)
          )
            result.message =
              "منحة وصول سابقة أُبطلت من نسخة الاستعادة؛ أصدري منحة جديدة.";
        }
        if (name === "operation_jobs") row.enabled = false;
        for (const [key, value] of Object.entries(row))
          if (value instanceof Date) row[key] = value.toISOString();
          else if (value instanceof Uint8Array)
            row[key] = {
              encoding: "base64",
              data: Buffer.from(value).toString("base64"),
            };
        return row;
      });
      sections.push({ name, rows });
    }
    return sections;
  });
  const backup = createBackup({
    sections,
    createdAt: new Date().toISOString(),
    legacyPreserved: true,
  });
  if (!verifyBackup(backup).valid) throw Error("BACKUP_VERIFICATION_FAILED");
  return backup;
}
