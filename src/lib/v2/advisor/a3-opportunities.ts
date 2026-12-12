/**
 * A3 — الاقتراحات والفرص.
 *
 * قيود إلزامية:
 *  - كل اقتراح مُفسَّر بأدلته وإصداره وصلاحيته الزمنية.
 *  - لا ازدواج: مفتاح اقتراح فريد يمنع تكرار نفس الاقتراح.
 *  - إمكانية الامتناع: عند نقص البيانات لا يُولَّد اقتراح، بل امتناع صريح.
 *  - لا تطبيق آلي: كل اقتراح يحتاج قراراً بشرياً مسجلاً.
 *
 * قراءة فقط؛ لا تعديل أسعار ولا إرسال.
 */
import { MoneyError } from "../exact-money";

export type Evidence = {
  /** مرجع الحدث/الصف الذي بُني عليه الاقتراح. */
  ref: string;
  kind: "sales" | "margin" | "rfm" | "returns" | "delivery";
  /** وصف مقروء للدليل. */
  detail: string;
};

export type OpportunityKind =
  | "discount-safe"
  | "restock-reserved"
  | "reactivate-customer"
  | "review-margin";

export type Suggestion = {
  /** مفتاح فريد يمنع الازدواج. */
  key: string;
  kind: OpportunityKind;
  customerId?: string;
  productId?: string;
  /** إصدار الخوارزمية/القاعدة. */
  version: string;
  /** دقة الاقتراح كنسبة (بلا ادعاء يقين). */
  confidenceBasisPoints: number;
  evidence: readonly Evidence[];
  /** تاريخ انتهاء صلاحية الاقتراح. */
  validUntil: string;
  /** لا تطبيق آلي. */
  autoApplied: false;
};

export type Decision = {
  suggestionKey: string;
  action: "accepted" | "rejected" | "deferred";
  by: string;
  at: string;
  note?: string;
};

/**
 * مُنشئ اقتراحات يتطلب حداً أدنى من الأدلة ويمتنع عند نقصها.
 */
export function propose(input: {
  key: string;
  kind: OpportunityKind;
  version: string;
  confidenceBasisPoints: number;
  evidence: readonly Evidence[];
  validUntil: string;
  customerId?: string;
  productId?: string;
  minEvidence?: number;
}): Suggestion | { abstained: true; reason: string } {
  const minEvidence = input.minEvidence ?? 2;
  if (input.evidence.length < minEvidence)
    return { abstained: true, reason: "INSUFFICIENT_EVIDENCE" };
  if (!input.key || input.key.length > 200) throw new MoneyError("INVALID_KEY");
  if (!input.version) throw new MoneyError("VERSION_REQUIRED");
  if (
    !Number.isSafeInteger(input.confidenceBasisPoints) ||
    input.confidenceBasisPoints < 0 ||
    input.confidenceBasisPoints > 10000
  )
    throw new MoneyError("INVALID_CONFIDENCE");
  if (!/^\d{4}-\d{2}-\d{2}T/.test(input.validUntil))
    throw new MoneyError("INVALID_VALIDITY");
  return {
    key: input.key,
    kind: input.kind,
    version: input.version,
    confidenceBasisPoints: input.confidenceBasisPoints,
    evidence: [...input.evidence],
    validUntil: input.validUntil,
    autoApplied: false,
    customerId: input.customerId,
    productId: input.productId,
  };
}

/**
 * سجل اقتراحات يمنع الازدواج، ويسجّل قراراً بشراً لكل اقتراح مقبول.
 */
export class SuggestionLedger {
  private readonly byKey = new Map<string, Suggestion>();
  private readonly decisions = new Map<string, Decision>();

  add(s: Suggestion): { added: boolean } {
    if (this.byKey.has(s.key)) return { added: false };
    if (s.autoApplied !== false) throw new MoneyError("AUTO_APPLY_FORBIDDEN");
    this.byKey.set(s.key, s);
    return { added: true };
  }

  decide(d: Decision): true {
    if (!this.byKey.has(d.suggestionKey))
      throw new MoneyError("SUGGESTION_NOT_FOUND");
    const trimmed = d.note?.trim() ?? "";
    if (trimmed.length < 5 && d.action === "accepted")
      throw new MoneyError("DECISION_NOTE_REQUIRED");
    if (!/^\d{4}-\d{2}-\d{2}T/.test(d.at)) throw new MoneyError("INVALID_INSTANT");
    this.decisions.set(d.suggestionKey, { ...d });
    return true;
  }

  isExpired(key: string, nowIso: string): boolean {
    const s = this.byKey.get(key);
    if (!s) throw new MoneyError("SUGGESTION_NOT_FOUND");
    return Date.parse(nowIso) > Date.parse(s.validUntil);
  }

  accepted(): string[] {
    return [...this.decisions.values()]
      .filter((d) => d.action === "accepted")
      .map((d) => d.suggestionKey);
  }
}
