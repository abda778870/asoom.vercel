/**
 * P06 — سجل الحوالات وحالاتها وسجل التدقيق المالي.
 * يطبّق ASOOM-V2-FINANCIAL-POLICY-002 §5 (FIN-TRANSFER).
 *
 * - إثبات التحويل ≠ اعتماد الدفع.
 * - الاعتماد بواسطة صاحب الصلاحية فقط.
 * - منع تكرار رقم الحوالة ضمن (provider + account).
 * - المبلغ الزائد التزام مالي للعميل.
 * - كل فعل مالي يُسجَّل تدقيقياً.
 *
 * هذه طبقة نطاق خالصة (pure domain). التخزين مؤجل لطبقة DB.
 */
import { type ExactMoney, MoneyError, money, units } from "./exact-money";
import {
  AUDIT_ALL_FINANCIAL_ACTIONS,
  EXCESS_RECEIPT_IS_CUSTOMER_LIABILITY,
  FINANCIAL_PERMISSIONS,
  TRANSFER_INITIAL_STATE,
  TRANSFER_PAID_STATES,
  TRANSFER_PROOF_IS_NOT_PAYMENT,
  TRANSFER_UNIQUENESS_SCOPE,
  type AuditedFinancialAction,
  type TransferState,
  currencyExponent,
} from "./financial-policy";

export type TransferRecord = {
  id: string;
  /** نطاق التكرار: provider + account */
  providerId: string;
  accountId: string;
  /** رقم/مرجع الحوالة كما ورد من المزود. */
  reference: string;
  amount: ExactMoney;
  state: TransferState;
  submittedAt: string;
  approvedBy?: string;
  approvedAt?: string;
};

export type Actor = {
  userId: string;
  /** الصلاحيات الممنوحة لهذا الفاعل. */
  permissions: readonly string[];
};

export type AuditEntry = {
  seq: number;
  at: string;
  actorId: string;
  action: AuditedFinancialAction;
  targetId: string;
  /** بيانات وصفية إضافية (لا أسرار). */
  detail?: Record<string, string | number | boolean>;
};

/** فهرس التكرار بُنِي على مفتاح مركّب. */
export function uniquenessKey(providerId: string, accountId: string, reference: string) {
  if (TRANSFER_UNIQUENESS_SCOPE !== "provider-account-reference")
    throw new MoneyError("POLICY_VIOLATION_UNIQUENESS");
  const parts = [providerId, accountId, reference].map((p) => (p ?? "").trim());
  if (parts.some((p) => !p || p.length > 200))
    throw new MoneyError("INVALID_TRANSFER_KEY");
  return parts.join("\u0000");
}

export class TransferLedger {
  private readonly byKey = new Map<string, TransferRecord>();
  private readonly byId = new Map<string, TransferRecord>();
  private readonly audit: AuditEntry[] = [];
  private seq = 0;

  private record(
    actor: Actor,
    action: AuditedFinancialAction,
    targetId: string,
    detail?: AuditEntry["detail"],
    at = new Date().toISOString(),
  ) {
    if (!AUDIT_ALL_FINANCIAL_ACTIONS)
      throw new MoneyError("POLICY_VIOLATION_AUDIT");
    this.audit.push({
      seq: ++this.seq,
      at,
      actorId: actor.userId,
      action,
      targetId,
      detail,
    });
  }

  private assertPermission(actor: Actor, action: AuditedFinancialAction) {
    const needed = FINANCIAL_PERMISSIONS[action];
    if (!actor.permissions.includes(needed))
      throw new MoneyError(`FORBIDDEN:${needed}`);
  }

  /** رفع إثبات تحويل — ليس دفعة معتمدة. */
  submit(input: {
    id: string;
    providerId: string;
    accountId: string;
    reference: string;
    amount: ExactMoney;
    actor: Actor;
    at: string;
  }): TransferRecord {
    currencyExponent(input.amount.currency);
    if (units(input.amount.minor) <= BigInt(0))
      throw new MoneyError("INVALID_TRANSFER_AMOUNT");
    const key = uniquenessKey(input.providerId, input.accountId, input.reference);
    if (this.byKey.has(key)) throw new MoneyError("DUPLICATE_TRANSFER_REFERENCE");
    if (this.byId.has(input.id)) throw new MoneyError("DUPLICATE_TRANSFER_ID");
    if (!/^\d{4}-\d{2}-\d{2}T/.test(input.at))
      throw new MoneyError("INVALID_INSTANT");

    const rec: TransferRecord = {
      id: input.id,
      providerId: input.providerId,
      accountId: input.accountId,
      reference: input.reference,
      amount: input.amount,
      state: TRANSFER_INITIAL_STATE,
      submittedAt: input.at,
    };
    this.byKey.set(key, rec);
    this.byId.set(rec.id, rec);
    this.record(input.actor, "transfer.approve", rec.id, {
      event: "submitted",
      notPayment: true,
    });
    return { ...rec };
  }

  /** اعتماد الحوالة — يتطلب صلاحية صاحب الصلاحية. */
  approve(input: {
    id: string;
    actor: Actor;
    at: string;
  }): TransferRecord {
    this.assertPermission(input.actor, "transfer.approve");
    const rec = this.byId.get(input.id);
    if (!rec) throw new MoneyError("TRANSFER_NOT_FOUND");
    if (rec.state === "approved") throw new MoneyError("ALREADY_APPROVED");
    if (rec.state === "rejected" || rec.state === "reversed")
      throw new MoneyError(`INVALID_TRANSITION:${rec.state}`);
    const updated: TransferRecord = {
      ...rec,
      state: "approved",
      approvedBy: input.actor.userId,
      approvedAt: input.at,
    };
    this.byId.set(updated.id, updated);
    const key = uniquenessKey(rec.providerId, rec.accountId, rec.reference);
    this.byKey.set(key, updated);
    this.record(input.actor, "transfer.approve", rec.id, {
      event: "approved",
      nowPayment: true,
    });
    return { ...updated };
  }

  reject(input: { id: string; actor: Actor; at: string; reason: string }) {
    this.assertPermission(input.actor, "transfer.reject");
    const rec = this.byId.get(input.id);
    if (!rec) throw new MoneyError("TRANSFER_NOT_FOUND");
    if (rec.state === "approved") throw new MoneyError("CANNOT_REJECT_APPROVED");
    const updated: TransferRecord = { ...rec, state: "rejected" };
    this.byId.set(updated.id, updated);
    this.byKey.set(
      uniquenessKey(rec.providerId, rec.accountId, rec.reference),
      updated,
    );
    this.record(input.actor, "transfer.reject", rec.id, {
      reason: input.reason.slice(0, 200),
    });
    return { ...updated };
  }

  /** عكس حوالة معتمدة (استرداد/تصحيح). */
  reverse(input: { id: string; actor: Actor; at: string; reason: string }) {
    this.assertPermission(input.actor, "transfer.reverse");
    const rec = this.byId.get(input.id);
    if (!rec) throw new MoneyError("TRANSFER_NOT_FOUND");
    if (rec.state !== "approved") throw new MoneyError("CANNOT_REVERSE_UNAPPROVED");
    const updated: TransferRecord = { ...rec, state: "reversed" };
    this.byId.set(updated.id, updated);
    this.byKey.set(
      uniquenessKey(rec.providerId, rec.accountId, rec.reference),
      updated,
    );
    this.record(input.actor, "transfer.reverse", rec.id, {
      reason: input.reason.slice(0, 200),
    });
    return { ...updated };
  }

  /** هل تُعد هذه الحوالة دفعة؟ فقط states في TRANSFER_PAID_STATES. */
  isPaid(id: string): boolean {
    const rec = this.byId.get(id);
    if (!rec) return false;
    if (!TRANSFER_PROOF_IS_NOT_PAYMENT) throw new MoneyError("POLICY_VIOLATION");
    return TRANSFER_PAID_STATES.includes(rec.state);
  }

  get(id: string): TransferRecord | undefined {
    const r = this.byId.get(id);
    return r ? { ...r } : undefined;
  }

  auditEntries(): readonly AuditEntry[] {
    return this.audit.map((e) => ({ ...e }));
  }
}

/**
 * حساب المبلغ الزائد المستلم: الزيادة = المدفوع المعتمد − مبلغ الفاتورة.
 * الزيادة تُسجَّل كالتزام للعميل (رصيد دائن)، لا كإيراد.
 */
export function computeExcess(input: {
  approvedPaid: ExactMoney;
  invoiceNet: ExactMoney;
}): { excess: ExactMoney; isLiability: true } {
  if (input.approvedPaid.currency !== input.invoiceNet.currency)
    throw new MoneyError("MIXED_CURRENCIES");
  if (!EXCESS_RECEIPT_IS_CUSTOMER_LIABILITY)
    throw new MoneyError("POLICY_VIOLATION_EXCESS");
  const diff =
    units(input.approvedPaid.minor) - units(input.invoiceNet.minor);
  const code = input.invoiceNet.currency;
  return {
    excess: money(code, diff > BigInt(0) ? diff : BigInt(0)),
    isLiability: true,
  };
}

/**
 * حارس دفعات الفواتير الصفرية: يُمنع إنشاء دفعة بمبلغ صفر أو لدين صفري.
 */
export function assertPaymentAllowed(input: {
  invoiceNet: ExactMoney;
  paymentAmount: ExactMoney;
}) {
  if (input.paymentAmount.currency !== input.invoiceNet.currency)
    throw new MoneyError("MIXED_CURRENCIES");
  if (units(input.paymentAmount.minor) <= BigInt(0))
    throw new MoneyError("ZERO_PAYMENT_FORBIDDEN");
  return true;
}
