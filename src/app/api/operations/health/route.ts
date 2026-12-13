import {
  productionOperationsEnabled,
  withProductionOperations,
} from "@/lib/operations/production-context";
import { operationsDb } from "@/lib/operations/store";
import { reply } from "@/lib/operations/http";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET() {
  if (!productionOperationsEnabled()) return reply({ status: "disabled" }, 404);
  try {
    return await withProductionOperations(undefined, async () => {
      const db = await operationsDb();
      const result = await db.query<{ ready: boolean }>(
        "select exists(select 1 from runtime_version where version=1) and to_regclass('asoom_operations.invoice_projection') is not null and exists(select 1 from information_schema.columns where table_schema='asoom_operations' and table_name='intake_uploads' and column_name='archived_path') and exists(select 1 from information_schema.columns where table_schema='asoom_operations' and table_name='intake_uploads' and column_name='image_hash') and to_regclass('asoom_operations.smart_notification_outbox') is not null and has_schema_privilege('anon','asoom_operations','usage')=false and has_schema_privilege('authenticated','asoom_operations','usage')=false as ready",
      );
      const ready = result.rows[0]?.ready === true;
      return reply(
        {
          status: ready ? "ready" : "unavailable",
          release: process.env.VERCEL_GIT_COMMIT_SHA || null,
          contracts: ready
            ? [
                "original-auth",
                "original-tables",
                "net-invoice",
                "confirmed-telegram-intake",
                "smart-assistance-metadata",
              ]
            : [],
        },
        ready ? 200 : 503,
      );
    });
  } catch (error) {
    const code = String((error as { code?: string }).code || "");
    const reason =
      code.includes("CERT") || code.includes("SELF_SIGNED")
        ? "DATABASE_TLS"
        : code === "28P01"
          ? "DATABASE_AUTHENTICATION"
          : (error as Error).message ===
              "OPERATIONS_DATABASE_CONFIGURATION_INVALID"
            ? "DATABASE_CONFIGURATION"
            : "DATABASE_CONNECTION";
    return reply({ status: "unavailable", reason }, 503);
  }
}
