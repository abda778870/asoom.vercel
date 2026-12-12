/**
 * P11 — التوافق وانتقال القديم والنسخ (B01/B21/B25).
 *
 *  - B01: هوية UUID دائمة لكل بند (مُنجزة في P01/P02) — هنا يُحفظ إثبات
 *         التحويل وخريطة المصدر لكل طلب.
 *  - B21: إبقاء القديم سليماً — النسخة تحفظ الإصدارات القديمة كما هي.
 *  - B25: نسخة قابلة للتحقق والاسترجاع، ومصالحة، ومنع العودة إلى JSON
 *         بعد وجود عمليات جديدة دون مصالحة صريحة.
 *
 * لا اتصال شبكي ولا كتابة فعّالة. طبقة نطاق + تنسيق ملف خالص.
 */
import { createHash } from "node:crypto";
import { MoneyError } from "./exact-money";
import { canonicalJson } from "./legacy-line-preview";

export const BACKUP_FORMAT_VERSION = "asoom-v2-backup-1" as const;

export type BackupSection = {
  name: string;
  /** محتوى قابل للترميز JSON. */
  rows: readonly unknown[];
};

export type BackupManifest = {
  format: typeof BACKUP_FORMAT_VERSION;
  createdAt: string;
  /** hash لكل قسم، لحماية السلامة بعد النقل. */
  sections: { name: string; count: number; sha256: string }[];
  /** hash إجمالي للحِمل بأكمله. */
  contentSha256: string;
  /** إصدارات المصدر القديمة المحفوظة كما هي. */
  legacyPreserved: boolean;
};

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * يبني نسخة موقّعة بالبصمات. لا يفقد أي قسم ولا يدمج.
 */
export function createBackup(input: {
  sections: readonly BackupSection[];
  createdAt: string;
  legacyPreserved: boolean;
}): { manifest: BackupManifest; payload: string } {
  if (!/^\d{4}-\d{2}-\d{2}T/.test(input.createdAt))
    throw new MoneyError("INVALID_INSTANT");
  const names = new Set<string>();
  for (const s of input.sections) {
    if (!s.name || names.has(s.name)) throw new MoneyError("DUPLICATE_SECTION");
    names.add(s.name);
  }
  const sections = input.sections.map((s) => {
    const canonical = canonicalJson(s.rows as unknown as Record<string, unknown>);
    return { name: s.name, count: s.rows.length, sha256: sha256(canonical) };
  });
  const payload = canonicalJson({
    format: BACKUP_FORMAT_VERSION,
    createdAt: input.createdAt,
    sections: input.sections.map((s) => ({
      name: s.name,
      rows: s.rows,
    })),
  });
  const manifest: BackupManifest = {
    format: BACKUP_FORMAT_VERSION,
    createdAt: input.createdAt,
    sections,
    contentSha256: sha256(payload),
    legacyPreserved: input.legacyPreserved,
  };
  return { manifest, payload };
}

/**
 * يتحقق من نسخة قبل الاسترجاع: التنسيق، سلامة كل قسم، والبصمة الإجمالية.
 */
export function verifyBackup(input: {
  manifest: BackupManifest;
  payload: string;
}): { valid: boolean; problems: string[] } {
  const problems: string[] = [];
  if (input.manifest.format !== BACKUP_FORMAT_VERSION)
    problems.push("FORMAT_UNSUPPORTED");
  if (sha256(input.payload) !== input.manifest.contentSha256)
    problems.push("CONTENT_HASH_MISMATCH");
  if (!input.manifest.legacyPreserved) problems.push("LEGACY_NOT_PRESERVED");

  let parsed: unknown = null;
  try {
    parsed = JSON.parse(input.payload);
  } catch {
    problems.push("PAYLOAD_NOT_JSON");
  }
  if (parsed && typeof parsed === "object") {
    const sections = (parsed as { sections?: { name: string; rows: unknown[] }[] })
      .sections;
    if (!Array.isArray(sections)) {
      problems.push("SECTIONS_MISSING");
    } else {
      for (const m of input.manifest.sections) {
        const actual = sections.find((s) => s.name === m.name);
        if (!actual) {
          problems.push(`SECTION_MISSING:${m.name}`);
          continue;
        }
        if (actual.rows.length !== m.count)
          problems.push(`SECTION_COUNT_MISMATCH:${m.name}`);
        const h = sha256(canonicalJson(actual.rows as unknown as Record<string, unknown>));
        if (h !== m.sha256) problems.push(`SECTION_HASH_MISMATCH:${m.name}`);
      }
    }
  }
  return { valid: problems.length === 0, problems };
}

/**
 * B25: يُمنع الرجوع إلى JSON كمصدر بعد أن أنشأ V2 عمليات جديدة
 * إلا بمصالحة صريحة موثقة.
 */
export type SourceOfTruth = "legacy-json" | "v2";

export function assertSourceSwitchAllowed(input: {
  current: SourceOfTruth;
  target: SourceOfTruth;
  v2OperationsSinceSwitch: number;
  reconciliation: { by: string; at: string; note: string } | null;
}): true {
  if (input.target === "legacy-json") {
    if (input.v2OperationsSinceSwitch > 0) {
      if (!input.reconciliation) throw new MoneyError("RECONCILIATION_REQUIRED");
      if (!input.reconciliation.by) throw new MoneyError("RECONCILIATION_REQUIRED");
      const note = input.reconciliation.note?.trim() ?? "";
      if (note.length < 10) throw new MoneyError("RECONCILIATION_NOTE_REQUIRED");
    }
  }
  return true;
}

/**
 * مطابقة الأرصدة بعد الاسترجاع: مجموع الحركات محفوظ ولا يضيع أي مبلغ.
 */
export function reconcileRestore(input: {
  before: { orders: number; paymentsTotalMinor: string };
  after: { orders: number; paymentsTotalMinor: string };
}): { reconciled: boolean; problems: string[] } {
  const problems: string[] = [];
  if (input.before.orders !== input.after.orders)
    problems.push("ORDER_COUNT_MISMATCH");
  if (input.before.paymentsTotalMinor !== input.after.paymentsTotalMinor)
    problems.push("PAYMENTS_TOTAL_MISMATCH");
  return { reconciled: problems.length === 0, problems };
}

/**
 * خريطة المصدر لكل طلب (B01/B25): تُحفظ لتتبّع أي طلب جاء من أي مصدر.
 */
export type SourceMapEntry = {
  orderId: string;
  source: "legacy-json" | "v2";
  sourceHash: string;
  mappedAt: string;
  lineKeys: readonly string[];
};

export function buildSourceMap(
  entries: readonly SourceMapEntry[],
): { entries: readonly SourceMapEntry[]; byOrder: Map<string, SourceMapEntry> } {
  const byOrder = new Map<string, SourceMapEntry>();
  for (const e of entries) {
    if (!e.orderId) throw new MoneyError("INVALID_ORDER_ID");
    if (byOrder.has(e.orderId)) throw new MoneyError("DUPLICATE_SOURCE_ENTRY");
    if (!/^[0-9a-f]{64}$/.test(e.sourceHash))
      throw new MoneyError("INVALID_SOURCE_HASH");
    const dup = new Set<string>();
    for (const k of e.lineKeys) {
      if (dup.has(k)) throw new MoneyError("DUPLICATE_LINE_KEY");
      dup.add(k);
    }
    byOrder.set(e.orderId, e);
  }
  return { entries, byOrder };
}
