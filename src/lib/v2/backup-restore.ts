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
  if (
    !/^\d{4}-\d{2}-\d{2}T/.test(input.createdAt) ||
    !Number.isFinite(Date.parse(input.createdAt))
  )
    throw new MoneyError("INVALID_INSTANT");
  const names = new Set<string>();
  for (const s of input.sections) {
    if (!s.name || names.has(s.name)) throw new MoneyError("DUPLICATE_SECTION");
    names.add(s.name);
  }
  const sections = input.sections.map((s) => {
    const canonical = canonicalJson(
      s.rows as unknown as Record<string, unknown>,
    );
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
export function verifyBackup(input: unknown): {
  valid: boolean;
  problems: string[];
} {
  const problems: string[] = [];
  const object = (v: unknown): v is Record<string, unknown> =>
    !!v && typeof v === "object" && !Array.isArray(v);
  if (
    !object(input) ||
    !object(input.manifest) ||
    typeof input.payload !== "string"
  )
    return { valid: false, problems: ["BACKUP_SHAPE_INVALID"] };
  const manifest = input.manifest,
    payload = input.payload;
  if (Buffer.byteLength(payload, "utf8") > 100 * 1024 * 1024)
    return { valid: false, problems: ["BACKUP_SIZE_LIMIT"] };
  if (manifest.format !== BACKUP_FORMAT_VERSION)
    problems.push("FORMAT_UNSUPPORTED");
  if (sha256(payload) !== manifest.contentSha256)
    problems.push("CONTENT_HASH_MISMATCH");
  if (manifest.legacyPreserved !== true) problems.push("LEGACY_NOT_PRESERVED");
  if (
    typeof manifest.createdAt !== "string" ||
    !Number.isFinite(Date.parse(manifest.createdAt))
  )
    problems.push("INVALID_INSTANT");
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return { valid: false, problems: [...problems, "PAYLOAD_NOT_JSON"] };
  }
  if (!object(parsed))
    return { valid: false, problems: [...problems, "PAYLOAD_SHAPE_INVALID"] };
  if (parsed.format !== manifest.format)
    problems.push("PAYLOAD_FORMAT_MISMATCH");
  if (parsed.createdAt !== manifest.createdAt)
    problems.push("PAYLOAD_INSTANT_MISMATCH");
  const sections = parsed.sections;
  if (
    !Array.isArray(sections) ||
    !Array.isArray(manifest.sections) ||
    sections.length > 1000 ||
    manifest.sections.length > 1000
  )
    return { valid: false, problems: [...problems, "SECTIONS_MISSING"] };
  const actual = new Map<string, Record<string, unknown>>();
  for (const section of sections) {
    if (
      !object(section) ||
      typeof section.name !== "string" ||
      !/^[a-zA-Z0-9_-]{1,128}$/.test(section.name) ||
      !Array.isArray(section.rows)
    ) {
      problems.push("SECTION_SHAPE_INVALID");
      continue;
    }
    if (actual.has(section.name)) problems.push("DUPLICATE_SECTION");
    actual.set(section.name, section);
  }
  const seen = new Set<string>();
  for (const m of manifest.sections) {
    if (
      !object(m) ||
      typeof m.name !== "string" ||
      !/^[a-zA-Z0-9_-]{1,128}$/.test(m.name) ||
      !Number.isSafeInteger(m.count) ||
      Number(m.count) < 0 ||
      typeof m.sha256 !== "string" ||
      !/^[a-f0-9]{64}$/.test(m.sha256)
    ) {
      problems.push("MANIFEST_SECTION_INVALID");
      continue;
    }
    if (seen.has(m.name)) problems.push("DUPLICATE_MANIFEST_SECTION");
    seen.add(m.name);
    const section = actual.get(m.name);
    if (!section) {
      problems.push(`SECTION_MISSING:${m.name}`);
      continue;
    }
    const rows = section.rows as unknown[];
    if (rows.length !== m.count)
      problems.push(`SECTION_COUNT_MISMATCH:${m.name}`);
    try {
      if (sha256(canonicalJson(rows)) !== m.sha256)
        problems.push(`SECTION_HASH_MISMATCH:${m.name}`);
    } catch {
      problems.push(`SECTION_SHAPE_INVALID:${m.name}`);
    }
  }
  if (
    actual.size !== seen.size ||
    [...actual.keys()].some((name) => !seen.has(name))
  )
    problems.push("SECTION_SET_MISMATCH");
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
      if (!input.reconciliation)
        throw new MoneyError("RECONCILIATION_REQUIRED");
      if (!input.reconciliation.by)
        throw new MoneyError("RECONCILIATION_REQUIRED");
      const note = input.reconciliation.note?.trim() ?? "";
      if (note.length < 10)
        throw new MoneyError("RECONCILIATION_NOTE_REQUIRED");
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

export function buildSourceMap(entries: readonly SourceMapEntry[]): {
  entries: readonly SourceMapEntry[];
  byOrder: Map<string, SourceMapEntry>;
} {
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
