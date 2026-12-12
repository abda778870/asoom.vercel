/**
 * A5 — الحملات والقياس.
 *
 * قيود إلزامية:
 *  - الموافقة والجمهور والقوالب صريحة.
 *  - انسحاب فعّال: من انسحب لا يُستهدف لاحقاً.
 *  - الإسناد لا يعدّ مرتين: كل تحويل يُنسب لحملة واحدة فقط.
 *  - لا ادعاء تسليم مجهول: التسليم يُقاس فقط من إشعار مزود فعلي.
 */
import { MoneyError } from "../exact-money";

export type Campaign = {
  id: string;
  name: string;
  /** موافقة صريحة قبل أي تشغيل. */
  approvedBy: string;
  approvedAt: string;
  templateId: string;
  audience: readonly string[];
};

export function assertCampaignReady(c: Campaign): true {
  if (!c.approvedBy) throw new MoneyError("CAMPAIGN_NOT_APPROVED");
  if (!/^\d{4}-\d{2}-\d{2}T/.test(c.approvedAt))
    throw new MoneyError("INVALID_INSTANT");
  if (!c.templateId) throw new MoneyError("TEMPLATE_REQUIRED");
  if (c.audience.length === 0) throw new MoneyError("EMPTY_AUDIENCE");
  if (new Set(c.audience).size !== c.audience.length)
    throw new MoneyError("DUPLICATE_AUDIENCE");
  return true;
}

/**
 * يرشّح الجمهور باحترام الانسحاب. أي عميل انسحب يُزال نهائياً.
 */
export function eligibleAudience(input: {
  campaign: Campaign;
  optedOut: readonly string[];
}): string[] {
  assertCampaignReady(input.campaign);
  const out = new Set(input.optedOut);
  return input.campaign.audience.filter((id) => !out.has(id));
}

// ─────────────────────────────────────────────────────────────
// الإسناد — لا تعدّ مرتين
// ─────────────────────────────────────────────────────────────

export type Attribution = {
  conversionId: string;
  campaignId: string;
  /** قيمة التحويل إن معروفة. */
  valueMinor?: string;
  currency?: string;
};

/**
 * يقوم بإسناد التحويلات لحملة واحدة فقط. التحويل المُسند مسبقاً يُرفض.
 */
export class AttributionLedger {
  private readonly byConversion = new Map<string, Attribution>();

  attribute(a: Attribution): { recorded: boolean; existing?: Attribution } {
    const existing = this.byConversion.get(a.conversionId);
    if (existing) return { recorded: false, existing: { ...existing } };
    if (!a.conversionId || !a.campaignId)
      throw new MoneyError("INVALID_ATTRIBUTION");
    this.byConversion.set(a.conversionId, { ...a });
    return { recorded: true };
  }

  totalsByCampaign(): Record<string, { count: number; byCurrency: Record<string, string> }> {
    const out: Record<string, { count: number; byCurrency: Record<string, string> }> = {};
    for (const a of this.byConversion.values()) {
      const c = (out[a.campaignId] ??= { count: 0, byCurrency: {} });
      c.count += 1;
      if (a.valueMinor && a.currency) {
        if (!/^\d+$/.test(a.valueMinor)) throw new MoneyError("INVALID_VALUE");
        c.byCurrency[a.currency] = (
          BigInt(c.byCurrency[a.currency] ?? "0") + BigInt(a.valueMinor)
        ).toString();
      }
    }
    return out;
  }
}

// ─────────────────────────────────────────────────────────────
// التسليم — لا ادعاء مجهول
// ─────────────────────────────────────────────────────────────

export type DeliveryReceipt = {
  /** معرّف الرسالة من المزود (إثبات فعلي). */
  providerMessageId: string;
  state: "queued" | "sent" | "delivered" | "failed";
};

/**
 * يُصنّف التسليم من إيصالات مزود فعلية فقط. غياب الإيصال ⇒ غير معروف،
 * وليس "تم التسليم".
 */
export function classifyDelivery(
  receipts: readonly DeliveryReceipt[],
): { delivered: number; failed: number; unknown: number; claimedDeliveredWithoutProof: 0 } {
  let delivered = 0,
    failed = 0,
    unknown = 0;
  for (const r of receipts) {
    if (!r.providerMessageId) {
      unknown += 1;
      continue;
    }
    if (r.state === "delivered") delivered += 1;
    else if (r.state === "failed") failed += 1;
    else unknown += 1;
  }
  return {
    delivered,
    failed,
    unknown,
    claimedDeliveredWithoutProof: 0,
  };
}
