/**
 * P12 — الخدمة والإشعارات المكتملة (B19/B20).
 *
 *  - B19: ردود من الحقائق، outbox مع إعادة محاولة لا تُعيد المال،
 *         ملخص دفعات، فشل ظاهر، وروابط إدارية مخوّلة.
 *  - B20: واتساب شبه تلقائي: رسالة/رقم صحيحان، وتنزيل/مشاركة يدوية
 *         مع إرفاق يدوي — دون أي ادعاء إرسال آلي.
 *
 * طبقة نطاق خالصة؛ لا شبكة، لا تليجرام، لا واتساب فعلي.
 */
import { MoneyError } from "./exact-money";

// ─────────────────────────────────────────────────────────────
// B19 — outbox with retry that never re-pays
// ─────────────────────────────────────────────────────────────

export type OutboxEvent = {
  id: string;
  /** نوع الحدث (payment.approved / invoice.approved ...). */
  type: string;
  /** مفتاح فريد يمنع المعالجة المزدوجة. */
  dedupeKey: string;
  attempts: number;
  state: "pending" | "sent" | "failed";
  /** حمولة نصية فقط (لا أسرار). */
  payload: Record<string, string | number | boolean>;
  lastError?: string;
};

export const MAX_ATTEMPTS = 5;

export function createOutboxEvent(input: {
  id: string;
  type: string;
  dedupeKey: string;
  payload: Record<string, string | number | boolean>;
}): OutboxEvent {
  if (!input.type) throw new MoneyError("INVALID_EVENT_TYPE");
  if (!input.dedupeKey || input.dedupeKey.length > 200)
    throw new MoneyError("INVALID_DEDUPE_KEY");
  return {
    id: input.id,
    type: input.type,
    dedupeKey: input.dedupeKey,
    attempts: 0,
    state: "pending",
    payload: { ...input.payload },
  };
}

/**
 * إضافة حدث للـoutbox: الأحداث المكررة (نفس dedupeKey) لا تُضاف مرتين.
 */
export class Outbox {
  private readonly byDedupe = new Map<string, OutboxEvent>();

  enqueue(event: OutboxEvent): { added: boolean; event: OutboxEvent } {
    const existing = this.byDedupe.get(event.dedupeKey);
    if (existing) return { added: false, event: { ...existing } };
    this.byDedupe.set(event.dedupeKey, event);
    return { added: true, event: { ...event } };
  }

  /**
   * محاولة إرسال. الفشل يزيد المحاولات ويُظهر الخطأ، ولا يمسّ أي أثر مالي.
   * تجاوز الحد الأقصى يحوّل الحالة إلى failed بلا مزيد من المحاولات.
   */
  attempt(
    dedupeKey: string,
    outcome: { ok: true } | { ok: false; error: string },
  ): OutboxEvent {
    const e = this.byDedupe.get(dedupeKey);
    if (!e) throw new MoneyError("EVENT_NOT_FOUND");
    if (e.state === "sent") return { ...e };
    const attempts = e.attempts + 1;
    if (outcome.ok) {
      const next = { ...e, attempts, state: "sent" as const };
      this.byDedupe.set(dedupeKey, next);
      return { ...next };
    }
    const next = {
      ...e,
      attempts,
      state: attempts >= MAX_ATTEMPTS ? ("failed" as const) : ("pending" as const),
      lastError: outcome.error.slice(0, 300),
    };
    this.byDedupe.set(dedupeKey, next);
    return { ...next };
  }

  pending(): OutboxEvent[] {
    return [...this.byDedupe.values()]
      .filter((e) => e.state === "pending")
      .map((e) => ({ ...e }));
  }

  all(): OutboxEvent[] {
    return [...this.byDedupe.values()].map((e) => ({ ...e }));
  }
}

/**
 * B19: إعادة المحاولة لا تُعيد المال — يتحقق أن أي حدث مالي لا يُكرر
 * إنشاء دفعة/استرداد حتى لو تكرر الإرسال.
 */
export function assertRetryDoesNotReapplyMoney(input: {
  event: OutboxEvent;
  moneyEffectsApplied: readonly string[];
}): true {
  const key = `${input.event.type}:${input.event.dedupeKey}`;
  const duplicates = input.moneyEffectsApplied.filter((k) => k === key);
  if (new Set(duplicates).size !== duplicates.length)
    throw new MoneyError("MONEY_REAPPLIED");
  if (duplicates.length > 1) throw new MoneyError("MONEY_REAPPLIED");
  return true;
}

/**
 * ملخص دفعات (B19) — من الحقائق فقط، لا تقدير.
 */
export function paymentSummaryLine(input: {
  currency: string;
  approvedMinor: string;
  invoiceNetMinor: string;
}): { text: string; excessMinor: string } {
  if (!/^\d+$/.test(input.approvedMinor) || !/^\d+$/.test(input.invoiceNetMinor))
    throw new MoneyError("INVALID_AMOUNT");
  const paid = BigInt(input.approvedMinor);
  const net = BigInt(input.invoiceNetMinor);
  const excess = paid > net ? (paid - net).toString() : "0";
  return {
    text: `المدفوع المعتمد ${input.approvedMinor} ${input.currency} من صافي ${input.invoiceNetMinor} ${input.currency}`,
    excessMinor: excess,
  };
}

// ─────────────────────────────────────────────────────────────
// B20 — semi-automatic WhatsApp (manual share, never auto-send)
// ─────────────────────────────────────────────────────────────

export const WHATSAPP_AUTO_SEND_FORBIDDEN = true as const;

export type WhatsAppShare = {
  /** رابط wa.me صالح بالرقم المطبع. */
  url: string;
  /** نص الرسالة كما ستُلصق. */
  message: string;
  /** إلزام الإرفاق اليدوي لأي ملف. */
  manualAttachment: true;
  /** لا ندّعي إرسالاً. */
  deliveryClaimed: false;
};

/**
 * يبني رابط مشاركة واتساب. لا يرسل شيئاً ولا يدّعي إرسالاً.
 * الرقم: أرقام فقط بصيغة دولية، بلا + أو مسافات.
 */
export function buildWhatsAppShare(input: {
  phone: string;
  message: string;
  hasAttachment: boolean;
}): WhatsAppShare {
  if (WHATSAPP_AUTO_SEND_FORBIDDEN !== true)
    throw new MoneyError("POLICY_VIOLATION");
  if (!/^[1-9][0-9]{7,14}$/.test(input.phone))
    throw new MoneyError("INVALID_PHONE");
  const msg = input.message?.trim() ?? "";
  if (msg.length < 1 || msg.length > 3000)
    throw new MoneyError("INVALID_MESSAGE");
  return {
    url: `https://wa.me/${input.phone}?text=${encodeURIComponent(msg)}`,
    message: msg,
    manualAttachment: true,
    deliveryClaimed: false,
  };
}

/**
 * حارس: أي محاولة لوصف المشاركة كإرسال آلي مرفوضة.
 */
export function assertNoDeliveryClaim(share: WhatsAppShare): true {
  if (share.deliveryClaimed !== false)
    throw new MoneyError("DELIVERY_CLAIM_FORBIDDEN");
  if (share.manualAttachment !== true)
    throw new MoneyError("MANUAL_ATTACHMENT_REQUIRED");
  return true;
}
