import { formatExact } from "./format-exact";
import { fulfilledLineQuantity, fullyFulfilled } from "./fulfillment";
/** Application wiring only. Financial/advisor rules come from the imported pure engines. */
import { randomUUID } from "node:crypto";
import { hash, type State, type Flow } from "./store";
import type { Profile, Order } from "../domain";
import type { OperationAction } from "../operations-ui";
import { getOrder, text, exact, display } from "./service";
import {
  money,
  units,
  moneyToDecimal,
  allocateLargestRemainder,
} from "../v2/exact-money";
import {
  CurrencyWallet,
  matchSupplierInvoice,
  allocateSharedCost,
  type WalletMovement,
  type SupplierInvoice,
} from "../v2/settlement";
import {
  convertApproved,
  type ApprovedFx,
  computeRefund,
} from "../v2/fx-refund";
import { currencyExponent } from "../v2/financial-policy";
import { computeExcess, uniquenessKey } from "../v2/transfer-ledger";
import {
  propose,
  SuggestionLedger,
  type Suggestion,
  type Decision,
} from "../v2/advisor/a3-opportunities";
import {
  assertTarget,
  targetProgress,
  analyzeLiquidityVsProfit,
  explainLoss,
  type Target,
} from "../v2/advisor/a4-targets";
import {
  eligibleAudience,
  assertCampaignReady,
  AttributionLedger,
  classifyDelivery,
  type Campaign,
  type Attribution,
} from "../v2/advisor/a5-campaigns";
import { computeRecognition } from "../v2/recognition";
import { buildWhatsAppShare } from "../v2/notifications";
export type AdvancedData = {
  movements: {
    id: string;
    customerId: string;
    currency: string;
    kind: WalletMovement["kind"];
    minor: string;
    at: string;
    by: string;
    reference: string;
    orderId: string;
    consent: string;
  }[];
  fx: (ApprovedFx & { id: string })[];
  receipts: {
    orderId: string;
    key: string;
    sourceMinor: string;
    sourceCurrency: string;
    fxId: string;
    convertedMinor: string;
    reference?: string;
  }[];
  settlements: {
    orderId: string;
    invoice: SupplierInvoice;
    result: ReturnType<typeof matchSupplierInvoice>;
    shared: { key: string; minor: string }[];
    costMinor: string;
  }[];
  discharges: {
    orderId: string;
    minor: string;
    kind: "wallet" | "refund";
    reference: string;
    by: string;
    at: string;
  }[];
  refunds: {
    orderId: string;
    returnId: string;
    reference: string;
    result: ReturnType<typeof computeRefund>;
    consent: string;
  }[];
  suggestions: Suggestion[];
  decisions: Decision[];
  targets: (Target & { orderId: string })[];
  campaigns: (Campaign & { message: string; orderId: string })[];
  consents: {
    customerId: string;
    scope: "marketing";
    granted: boolean;
    reference: string;
    at: string;
  }[];
  attributions: (Attribution & { evidence: string; by: string; at: string })[];
};
export function advanced(s: State): AdvancedData {
  return (s.advanced ??= {
    movements: [],
    fx: [],
    receipts: [],
    settlements: [],
    discharges: [],
    refunds: [],
    suggestions: [],
    decisions: [],
    targets: [],
    campaigns: [],
    consents: [],
    attributions: [],
  });
}
const instant = () => new Date().toISOString();
function admin(p: Profile) {
  if (p.role !== "admin" || !p.active) throw Error("FORBIDDEN");
}
function wallet(a: AdvancedData, customerId: string, currency: string) {
  const w = new CurrencyWallet(currency);
  for (const m of a.movements.filter(
    (m) => m.customerId === customerId && m.currency === currency,
  )) {
    const amount = money(currency, units(m.minor));
    if (m.kind === "withdrawal")
      w.withdraw({
        amount,
        at: m.at,
        approval: { by: m.by, permission: "wallet.withdraw.approve" },
      });
    else if (m.kind === "refund") w.refundIn(amount, m.at);
    else w.deposit(amount, m.at);
  }
  if (!w.reconcile().balanced) throw Error("WALLET_UNBALANCED");
  return w;
}
/** Only a scoped balance; portal callers must bind customerId/currency to their server-authenticated order. */
export function customerWalletBalance(
  s: State,
  customerId: string,
  currency: string,
) {
  return wallet(advanced(s), customerId, currency).balance();
}
function referenceUnused(s: State, ref: string) {
  const a = advanced(s);
  if (
    Object.values(s.flows).some((f) =>
      f.transfers.some((t) => t.reference === ref),
    ) ||
    a.receipts.some((x) => x.reference === ref) ||
    a.movements.some((x) => x.reference === ref) ||
    a.discharges.some((x) => x.reference === ref) ||
    a.refunds.some((x) => x.reference === ref) ||
    Object.values(s.flows).some((f) =>
      f.returns.some((r) => r.reference === ref),
    )
  )
    throw Error("REFERENCE_REUSED");
}
function move(
  s: State,
  p: Profile,
  o: Order,
  kind: WalletMovement["kind"],
  minor: string,
  reference: string,
  consent = "",
) {
  const a = advanced(s),
    w = wallet(a, o.customerId, o.currency),
    amount = money(o.currency, units(minor));
  if (kind === "withdrawal")
    w.withdraw({
      amount,
      at: instant(),
      approval: { by: p.id, permission: "wallet.withdraw.approve" },
    });
  else if (kind === "refund") w.refundIn(amount, instant());
  else w.deposit(amount, instant());
  a.movements.push({
    id: randomUUID(),
    customerId: o.customerId,
    currency: o.currency,
    kind,
    minor,
    at: instant(),
    by: p.id,
    reference,
    orderId: o.id,
    consent,
  });
}
export function approvedPaidFor(s: State, o: Order) {
  return s.data.payments
    .filter((p) => p.orderId === o.id)
    .reduce((n, p) => n + units(exact(o.currency, p.amount).minor), BigInt(0))
    .toString();
}
export function recognizedRevenue(o: Order, f: Flow, approvedPaid: string) {
  const shares = new Map(
    allocateLargestRemainder(
      approvedPaid,
      f.price.lines.map((l) => ({ key: l.lineId, weight: l.net.minor })),
    ).map((s) => [s.key, s.minor]),
  );
  return f.price.lines.reduce(
    (s, l) =>
      s +
      units(
        computeRecognition({
          approvedNetTotal: f.approved ? l.net : money(o.currency, BigInt(0)),
          deliveredQuantity: fulfilledLineQuantity(f, l.lineId),
          orderedQuantity: l.quantity,
          advancesReceived: money(
            o.currency,
            units(shares.get(l.lineId) || "0"),
          ),
        }).recognizedRevenue.minor,
      ),
    BigInt(0),
  );
}
export function advancedFacts(s: State, id: string) {
  const { order: o, flow: f } = getOrder(s, id),
    a = advanced(s),
    revenue = recognizedRevenue(o, f, approvedPaidFor(s, o));
  const full = fullyFulfilled(f);
  const refunds = f.returns
    .filter((r) => r.state === "settled")
    .reduce((n, r) => n + units(r.amountMinor), BigInt(0));
  const profit =
    o.cost === null || !full
      ? null
      : (revenue - refunds - units(exact(o.currency, o.cost).minor)).toString();
  return {
    revenue: revenue.toString(),
    refunds: refunds.toString(),
    netRevenue: (revenue - refunds).toString(),
    profit,
    liquidity: analyzeLiquidityVsProfit({
      cashMinor: s.data.payments
        .filter((p) => p.orderId === id)
        .reduce(
          (n, p) => n + units(exact(o.currency, p.amount).minor),
          BigInt(0),
        )
        .toString(),
      profitMinor: profit,
      currency: o.currency,
      asOf: instant(),
    }),
    wallet: wallet(a, o.customerId, o.currency).balance(),
    loss:
      profit !== null && BigInt(profit) < BigInt(0)
        ? explainLoss({
            currency: o.currency,
            totalLossMinor: (-BigInt(profit)).toString(),
            drivers: [],
          })
        : null,
  };
}
function action(
  id: string,
  label: string,
  fields: [string, string][],
  selects: Record<string, { value: string; label: string }[]> = {},
): OperationAction {
  return {
    id,
    label,
    explanation: "تسجيل ومراجعة بشرية على الخادم. لا إرسال مال أو حملة حية.",
    confirmation:
      "راجعت البيانات والصلاحية والموافقة، وأؤكد الحفظ في مساحة العمل الحالية.",
    fields: fields.map(([id, label]) => ({
      id,
      label,
      required: true,
      kind: selects[id] ? "select" : "text",
      ...(selects[id] ? { options: selects[id] } : {}),
    })),
  };
}
export function advancedPanel(s: State, p: Profile, id: string) {
  admin(p);
  const { order: o, flow: f } = getOrder(s, id),
    a = advanced(s),
    facts = advancedFacts(s, id);
  const actions: OperationAction[] = [
    action("wallet.deposit", "توثيق إيداع خارجي بالمحفظة", [
      ["amount", "المبلغ بعملة الطلب"],
      ["reference", "مرجع إيداع خارجي فريد"],
      ["consent", "مرجع موافقة العميلة على الإيداع بالمحفظة"],
    ]),
    action("wallet.withdraw", "اعتماد سحب من المحفظة", [
      ["amount", "المبلغ"],
      ["reference", "مرجع الصرف الفعلي الفريد"],
      ["consent", "طلب العميلة / سبب الموافقة"],
    ]),
    action("wallet.pay", "تطبيق المحفظة على رصيد الفاتورة", [
      ["amount", "المبلغ"],
      ["reference", "مرجع التخصيص الفريد"],
      ["consent", "مرجع موافقة العميلة على الاستخدام لهذا الطلب"],
    ]),
    action("excess.wallet", "تحويل فائض الالتزام للمحفظة", [
      ["amount", "مبلغ من الفائض المتاح"],
      ["reference", "مرجع التحويل الداخلي"],
      ["consent", "مرجع موافقة العميلة الصريحة لهذا المبلغ والعملة"],
    ]),
    action("excess.refund", "توثيق رد فائض للعميلة", [
      ["amount", "مبلغ من الفائض"],
      ["reference", "مرجع الرد الفعلي الفريد"],
    ]),
    action("fx.freeze", "اعتماد لقطة صرف مجمدة", [
      ["to", "عملة المصدر التي ستتحول إلى عملة الفاتورة"],
      ["numerator", "بسط السعر — وحدات عملة الفاتورة لكل وحدة مصدر"],
      ["denominator", "مقام السعر"],
      ["reference", "مرجع الاعتماد والمصدر اليدوي"],
    ]),
    action("supplier.match", "مطابقة فاتورة المورد وتوزيع التكاليف", [
      ["reference", "رقم فاتورة المورد الفريد"],
      [
        "lines",
        'JSON: [{"lineId":"مفتاح البند","amount":"100.00"}] لجميع البنود',
      ],
      ["total", "صافي فاتورة المورد بعملة الطلب"],
      ["coupon", "الكوبون الفعلي بعملة الطلب (0 عند عدمه)"],
      ["shared", "تكلفة مشتركة فعلية مثبتة (0 عند عدمها)"],
    ]),
    action("opportunity.generate", "A3 — توليد فرصة مراجعة من الأدلة", []),
    action(
      "target.create",
      "A4 — إضافة هدف بفترة ومصدر",
      [
        ["kind", "نوع الهدف"],
        ["amount", "الهدف بعملة الطلب"],
        ["from", "من YYYY-MM-DD"],
        ["to", "إلى YYYY-MM-DD"],
      ],
      {
        kind: [
          { value: "sales", label: "إيراد مسلم" },
          { value: "profit", label: "هامش من تكلفة معلومة بعد التسليم" },
          { value: "expenses", label: "تكلفة مورد مثبتة — لا سيولة" },
        ],
      },
    ),
    action(
      "consent.marketing",
      "A5 — توثيق موافقة أو انسحاب تسويقي",
      [
        ["granted", "الحالة"],
        ["reference", "مرجع إثبات الموافقة / طلب الانسحاب"],
      ],
      {
        granted: [
          { value: "yes", label: "موافقة صريحة على التسويق" },
          { value: "no", label: "انسحاب / غير موافقة" },
        ],
      },
    ),
    action("campaign.approve", "A5 — اعتماد مسودة حملة لهذا العميل فقط", [
      ["name", "اسم الحملة"],
      ["template", "معرف القالب"],
      ["message", "نص الرسالة المعتمد — لن يرسل تلقائيًا"],
    ]),
  ];
  for (const fx of a.fx.filter((x) => x.to === o.currency))
    actions.push(
      action(
        "fx.receive:" + fx.id,
        "توثيق تحصيل محوّل " + fx.from + " ← " + fx.to,
        [
          ["amount", "المبلغ الأصلي بعملة " + fx.from],
          ["provider", "مزود الحوالة"],
          ["account", "الحساب"],
          ["reference", "مرجع الحوالة الأصلي الفريد"],
        ],
      ),
    );
  for (const suggestion of a.suggestions.filter((x) => x.productId === id))
    actions.push(
      action(
        "opportunity.decide:" + suggestion.key,
        "قرار بشري للفرصة " + suggestion.kind,
        [
          ["decision", "القرار"],
          ["note", "سبب القرار — خمسة أحرف على الأقل"],
        ],
        {
          decision: [
            { value: "accepted", label: "قبول للمراجعة فقط؛ لا تنفيذ" },
            { value: "rejected", label: "رفض" },
            { value: "deferred", label: "تأجيل" },
          ],
        },
      ),
    );
  for (const r of f.returns.filter((r) => r.state === "approved"))
    for (const fx of a.fx.filter((x) => x.from === o.currency))
      actions.push(
        action("refund.fx:" + r.id, "رد مرتجع بعملة " + fx.to, [
          ["fxId", "معرف لقطة الصرف: " + fx.id],
          ["reference", "مرجع الصرف الفعلي"],
          ["consent", "مرجع موافقة العميلة على المبلغ والعملة البديلة"],
        ]),
      );
  for (const c of a.campaigns.filter((c) => c.orderId === id))
    actions.push(
      action("campaign.attribute:" + c.id, "إسناد التحويل للحملة " + c.name, [
        ["conversionId", "معرف طلب لاحق مسلم لنفس العميلة"],
        ["evidence", "مرجع دليل الإسناد اليدوي"],
      ]),
    );
  const targets = a.targets
    .filter((t) => t.orderId === id)
    .map((t) => {
      const inPeriod =
        o.createdAt.slice(0, 10) >= t.period.from &&
        o.createdAt.slice(0, 10) <= t.period.to;
      return {
        ...t,
        progress:
          (t.kind === "profit" && facts.profit === null) ||
          (t.kind === "expenses" && o.cost === null)
            ? null
            : targetProgress({
                target: t,
                actualMinor: !inPeriod
                  ? "0"
                  : t.kind === "profit"
                    ? facts.profit!
                    : t.kind === "expenses"
                      ? o.cost === null
                        ? "0"
                        : exact(o.currency, o.cost).minor
                      : facts.revenue,
              }),
        incomplete:
          (t.kind === "profit" && facts.profit === null) ||
          (t.kind === "expenses" && o.cost === null),
      };
    });
  const ledger = new AttributionLedger();
  for (const x of a.attributions) ledger.attribute(x);
  return {
    orderId: id,
    supplierLines: f.lines.map((l) => ({
      lineId: l.lineId,
      name: l.name,
      quantity: l.quantity,
    })),
    revision: String(s.revision),
    currency: o.currency,
    facts: {
      ...facts,
      revenueDisplay: formatExact(o.currency, facts.revenue),
      refundsDisplay: formatExact(o.currency, facts.refunds),
      profitDisplay:
        facts.profit === null ? null : formatExact(o.currency, facts.profit),
      wallet: display(facts.wallet),
      excess: display(money(o.currency, units(f.excessMinor))),
    },
    actions,
    fx: a.fx,
    settlements: a.settlements.filter((x) => x.orderId === id),
    movements: a.movements.filter(
      (m) => m.customerId === o.customerId && m.currency === o.currency,
    ),
    discharges: a.discharges.filter((x) => x.orderId === id),
    suggestions: a.suggestions.filter((x) => x.productId === id),
    decisions: a.decisions.filter((d) =>
      a.suggestions.some(
        (x) => x.key === d.suggestionKey && x.productId === id,
      ),
    ),
    targets,
    campaigns: a.campaigns
      .filter((c) => c.orderId === id)
      .map((c) => ({
        ...c,
        eligible: eligibleAudience({
          campaign: c,
          optedOut: s.data.customers
            .filter((c) => !hasConsent(a, c.id))
            .map((c) => c.id),
        }),
        delivery: classifyDelivery([]),
        measurement: ledger.totalsByCampaign()[c.id] || null,
      })),
    consent: hasConsent(a, o.customerId),
  };
}
function hasConsent(a: AdvancedData, customerId: string) {
  return (
    a.consents.filter((c) => c.customerId === customerId).at(-1)?.granted ===
    true
  );
}
export function advancedExecute(
  s: State,
  p: Profile,
  input: {
    orderId: string;
    revision: string;
    actionId: string;
    values: Record<string, string>;
  },
) {
  admin(p);
  if (input.revision !== String(s.revision)) throw Error("STALE_REVISION");
  const { order: o, flow: f } = getOrder(s, input.orderId),
    a = advanced(s),
    v = input.values;
  const parts = input.actionId.split(":"),
    cmd = parts[0],
    id = parts.slice(1).join(":");
  const now = instant();
  if (!advancedPanel(s, p, o.id).actions.some((x) => x.id === input.actionId))
    throw Error("FORBIDDEN_ACTION");
  if (cmd.startsWith("wallet.") || cmd.startsWith("excess.")) {
    const amount = exact(o.currency, v.amount),
      minor = units(amount.minor),
      ref = text(v.reference, 200);
    if (minor <= BigInt(0)) throw Error("INVALID_AMOUNT");
    referenceUnused(s, ref);
    if (cmd === "wallet.deposit" || cmd === "wallet.withdraw")
      move(
        s,
        p,
        o,
        cmd === "wallet.deposit" ? "deposit" : "withdrawal",
        amount.minor,
        ref,
        text(v.consent, 500),
      );
    else if (cmd === "wallet.pay") {
      if (!f.approved) throw Error("INVOICE_NOT_APPROVED");
      const paid = s.data.payments
        .filter((p) => p.orderId === o.id)
        .reduce(
          (n, p) => n + units(exact(o.currency, p.amount).minor),
          BigInt(0),
        );
      if (paid + minor > units(f.price.netTotal.minor))
        throw Error("EXCEEDS_INVOICE_BALANCE");
      move(s, p, o, "withdrawal", amount.minor, ref, text(v.consent));
      s.data.payments.push({
        id: randomUUID(),
        orderId: o.id,
        amount: Number(moneyToDecimal(amount, currencyExponent(o.currency))),
        createdBy: p.id,
        createdAt: now,
      });
    } else {
      if (minor > units(f.excessMinor)) throw Error("EXCEEDS_AVAILABLE_EXCESS");
      if (cmd === "excess.wallet")
        move(s, p, o, "deposit", amount.minor, ref, text(v.consent));
      a.discharges.push({
        orderId: o.id,
        minor: amount.minor,
        kind: cmd === "excess.wallet" ? "wallet" : "refund",
        reference: ref,
        by: p.id,
        at: now,
      });
      f.excessMinor = (units(f.excessMinor) - minor).toString();
    }
  } else if (cmd === "fx.freeze") {
    const from = text(v.to, 3);
    if (from === o.currency) throw Error("SAME_CURRENCY");
    currencyExponent(from);
    const fx: ApprovedFx & { id: string } = {
      id: randomUUID(),
      from,
      to: o.currency,
      fromExponent: currencyExponent(from),
      toExponent: currencyExponent(o.currency),
      numerator: text(v.numerator, 50),
      denominator: text(v.denominator, 50),
      rounding: "half-up",
      source: "manual-approved",
      observedAt: now,
      approvedBy: p.id,
      approvalRef: text(v.reference),
    };
    convertApproved(exact(from, "1"), fx);
    a.fx.push(fx);
    // Reverse snapshots are explicit mathematical inverses, approved together and frozen separately.
    a.fx.push({
      ...fx,
      id: randomUUID(),
      from: fx.to,
      to: fx.from,
      fromExponent: fx.toExponent,
      toExponent: fx.fromExponent,
      numerator: fx.denominator,
      denominator: fx.numerator,
    });
  } else if (cmd === "fx.receive") {
    if (!f.approved || units(f.price.netTotal.minor) === BigInt(0))
      throw Error("INVOICE_NOT_APPROVED_OR_ZERO");
    const fx = a.fx.find((x) => x.id === id && x.to === o.currency);
    if (!fx) throw Error("FX_NOT_FOUND");
    const amount = exact(fx.from, v.amount),
      converted = convertApproved(amount, fx).money;
    if (units(converted.minor) > BigInt(Number.MAX_SAFE_INTEGER))
      throw Error("LEGACY_NUMERIC_PRECISION_LIMIT");
    if (units(amount.minor) <= BigInt(0) || units(converted.minor) <= BigInt(0))
      throw Error("INVALID_AMOUNT");
    const key = hash(
      uniquenessKey(
        text(v.provider, 200),
        text(v.account, 200),
        text(v.reference, 200),
      ),
    );
    if (
      a.receipts.some((x) => x.key === key) ||
      Object.values(s.flows).some((f) =>
        f.transfers.some(
          (t) =>
            hash(uniquenessKey(t.providerId, t.accountId, t.reference)) === key,
        ),
      )
    )
      throw Error("DUPLICATE_TRANSFER");
    const paid = s.data.payments
      .filter((p) => p.orderId === o.id)
      .reduce(
        (n, p) => n + units(exact(o.currency, p.amount).minor),
        BigInt(0),
      );
    const before = computeExcess({
        invoiceNet: f.price.netTotal,
        approvedPaid: money(o.currency, paid),
      }).excess,
      after = computeExcess({
        invoiceNet: f.price.netTotal,
        approvedPaid: money(o.currency, paid + units(converted.minor)),
      }).excess;
    f.excessMinor = (
      units(f.excessMinor) +
      units(after.minor) -
      units(before.minor)
    ).toString();
    s.data.payments.push({
      id: randomUUID(),
      orderId: o.id,
      amount: Number(moneyToDecimal(converted, currencyExponent(o.currency))),
      createdAt: now,
      createdBy: p.id,
    });
    a.receipts.push({
      orderId: o.id,
      key,
      sourceMinor: amount.minor,
      sourceCurrency: amount.currency,
      fxId: fx.id,
      convertedMinor: converted.minor,
      reference: text(v.reference, 200),
    });
  } else if (cmd === "supplier.match") {
    if (
      s.supplierBatches?.some((b) => b.reference === text(v.reference, 200)) ||
      a.settlements.some(
        (x) => x.orderId === o.id || x.invoice.id === text(v.reference, 200),
      )
    )
      throw Error("SUPPLIER_ALREADY_SETTLED");
    const rows = JSON.parse(v.lines) as { lineId: string; amount: string }[];
    if (
      !Array.isArray(rows) ||
      rows.length !== f.lines.length ||
      !f.lines.every((l) => rows.some((r) => r.lineId === l.lineId))
    )
      throw Error("ALL_LINES_REQUIRED");
    if (
      !f.lines
        .filter(
          (l) =>
            f.price.lines.find((x) => x.lineId === l.lineId)?.feeClass ===
            "product",
        )
        .every(
          (l) =>
            f.reservations
              .filter((r) => r.lineId === l.lineId)
              .reduce((n, r) => n + r.purchasedQuantity, 0) === l.quantity,
        )
    )
      throw Error("PURCHASE_NOT_COMPLETE");
    const invoice: SupplierInvoice = {
      id: text(v.reference, 200),
      currency: o.currency,
      invoiceTotal: exact(o.currency, v.total),
      coupon: exact(o.currency, v.coupon),
      lines: rows.map((r) => ({
        lineId: r.lineId,
        amount: exact(o.currency, r.amount),
      })),
    };
    const result = matchSupplierInvoice(invoice);
    if (!result.matched) throw Error("SUPPLIER_INVOICE_MISMATCH");
    const shared = allocateSharedCost({
      amount: exact(o.currency, v.shared),
      basis: invoice.lines.map((l) => ({
        key: l.lineId,
        weight: l.amount.minor,
      })),
      alreadyAllocatedKeys: [],
    });
    const costMinor = (
      units(result.allocatedTotal.minor) +
      units(exact(o.currency, v.shared).minor)
    ).toString();
    if (units(costMinor) > BigInt(Number.MAX_SAFE_INTEGER))
      throw Error("LEGACY_NUMERIC_PRECISION_LIMIT");
    a.settlements.push({ orderId: o.id, invoice, result, shared, costMinor });
    o.cost = Number(
      moneyToDecimal(
        money(o.currency, units(costMinor)),
        currencyExponent(o.currency),
      ),
    );
  } else if (cmd === "refund.fx") {
    const r = f.returns.find((x) => x.id === id && x.state === "approved"),
      fx = a.fx.find((x) => x.id === v.fxId && x.from === o.currency);
    if (!r || !fx) throw Error("REFUND_OR_FX_NOT_FOUND");
    const ref = text(v.reference, 200);
    referenceUnused(s, ref);
    const consent = text(v.consent);
    const result = computeRefund({
      invoiceCurrency: o.currency,
      productNet: money(o.currency, units(r.amountMinor)),
      refundedQuantity: 1,
      totalQuantity: 1,
      fees: money(o.currency, BigInt(0)),
      refundFees: false,
      requestedCurrency: fx.to,
      fx,
      altCurrencyApproval: {
        permission: "refund.alt-currency.approve",
        by: p.id,
        at: now,
      },
    });
    a.refunds.push({
      orderId: o.id,
      returnId: r.id,
      reference: ref,
      result,
      consent,
    });
    r.state = "settled";
    r.reference = ref;
  } else if (cmd === "opportunity.generate") {
    const evidence: Suggestion["evidence"][number][] = [];
    if (f.approved)
      evidence.push({
        ref: o.id,
        kind: "sales",
        detail: "فاتورة معتمدة؛ ليست إيرادًا مسلمًا وحدها",
      });
    for (const parcel of f.parcels.filter((x) => x.deliveredQuantity > 0))
      evidence.push({
        ref: parcel.id,
        kind: "delivery",
        detail: `تسليم موثق ${parcel.deliveredQuantity}`,
      });
    if (o.cost === null)
      evidence.push({
        ref: o.id,
        kind: "margin",
        detail: "التكلفة مجهولة، لا يمكن اعتماد هامش نهائي",
      });
    const proposal = propose({
      key: "review-" + o.id,
      kind: "review-margin",
      version: "evidence-review-1",
      confidenceBasisPoints: 5000,
      evidence,
      validUntil: new Date(Date.now() + 7 * 86400000).toISOString(),
      productId: o.id,
      customerId: o.customerId,
    });
    if ("abstained" in proposal)
      return { confirmed: true, message: "امتنع A3: الأدلة غير كافية." };
    const ledger = new SuggestionLedger();
    a.suggestions.forEach((x) => ledger.add(x));
    if (ledger.add(proposal).added) a.suggestions.push(proposal);
  } else if (cmd === "opportunity.decide") {
    const ledger = new SuggestionLedger();
    a.suggestions.forEach((x) => ledger.add(x));
    if (ledger.isExpired(id, now)) throw Error("SUGGESTION_EXPIRED");
    if (!["accepted", "rejected", "deferred"].includes(v.decision))
      throw Error("INVALID_DECISION");
    const d: Decision = {
      suggestionKey: id,
      action: v.decision as Decision["action"],
      by: p.id,
      at: now,
      note: text(v.note),
    };
    ledger.decide(d);
    a.decisions = a.decisions.filter((x) => x.suggestionKey !== id);
    a.decisions.push(d);
  } else if (cmd === "target.create") {
    const t: Target & { orderId: string } = {
      id: randomUUID(),
      orderId: o.id,
      kind: v.kind as Target["kind"],
      currency: o.currency,
      targetMinor: exact(o.currency, v.amount).minor,
      period: { from: v.from, to: v.to },
      source:
        v.kind === "sales"
          ? "Persisted delivered invoice quantities; order-created cohort, not cash"
          : v.kind === "profit"
            ? "Known supplier cost, delivered revenue less documented refunds; order-created cohort"
            : "Matched supplier cost only, not external cash; order-created cohort",
    };
    if (!["sales", "profit", "expenses"].includes(v.kind))
      throw Error("INVALID_TARGET_KIND");
    assertTarget(t);
    targetProgress({ target: t, actualMinor: "0" });
    a.targets.push(t);
  } else if (cmd === "consent.marketing") {
    if (!["yes", "no"].includes(v.granted)) throw Error("INVALID_CONSENT");
    a.consents.push({
      customerId: o.customerId,
      scope: "marketing",
      granted: v.granted === "yes",
      reference: text(v.reference),
      at: now,
    });
  } else if (cmd === "campaign.approve") {
    if (!hasConsent(a, o.customerId)) throw Error("MARKETING_CONSENT_REQUIRED");
    const c: Campaign & { message: string; orderId: string } = {
      id: randomUUID(),
      name: text(v.name, 200),
      approvedBy: p.id,
      approvedAt: now,
      templateId: text(v.template, 200),
      audience: [o.customerId],
      message: text(v.message, 3000),
      orderId: o.id,
    };
    assertCampaignReady(c);
    a.campaigns.push(c);
  } else if (cmd === "campaign.attribute") {
    const c = a.campaigns.find((c) => c.id === id);
    if (!c) throw Error("CAMPAIGN_NOT_FOUND");
    const { order: conversion, flow: converted } = getOrder(
      s,
      text(v.conversionId),
    );
    if (
      conversion.customerId !== o.customerId ||
      conversion.currency !== o.currency ||
      !converted.approved ||
      recognizedRevenue(
        conversion,
        converted,
        approvedPaidFor(s, conversion),
      ) <= BigInt(0) ||
      c.approvedAt > conversion.createdAt
    )
      throw Error("NO_ELIGIBLE_POST_CAMPAIGN_CONVERSION");
    const ledger = new AttributionLedger();
    a.attributions.forEach((x) => ledger.attribute(x));
    const attr: AdvancedData["attributions"][number] = {
      conversionId: conversion.id,
      campaignId: c.id,
      valueMinor: recognizedRevenue(
        conversion,
        converted,
        approvedPaidFor(s, conversion),
      ).toString(),
      currency: o.currency,
      evidence: text(v.evidence),
      by: p.id,
      at: now,
    };
    if (!ledger.attribute(attr).recorded)
      throw Error("CONVERSION_ALREADY_ATTRIBUTED");
    a.attributions.push(attr);
  } else throw Error("UNKNOWN_ACTION");
  return {
    confirmed: true,
    message:
      "أكد الخادم الحفظ والتدقيق. لا يعني ذلك تنفيذ تحويل أو إرسال خارجي.",
  };
}

export function campaignShare(
  s: State,
  p: Profile,
  orderId: string,
  campaignId: string,
) {
  admin(p);
  const { order } = getOrder(s, orderId),
    a = advanced(s);
  const c = a.campaigns.find(
    (c) => c.id === campaignId && c.orderId === orderId,
  );
  if (!c) throw Error("CAMPAIGN_NOT_FOUND");
  if (!hasConsent(a, order.customerId))
    throw Error("MARKETING_CONSENT_REQUIRED");
  const customer = s.data.customers.find((c) => c.id === order.customerId);
  if (!customer) throw Error("CUSTOMER_NOT_FOUND");
  return buildWhatsAppShare({
    phone: customer.phone.replace(/^\+/, ""),
    message: c.message,
    hasAttachment: false,
  });
}
