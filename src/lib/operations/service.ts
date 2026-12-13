import { fulfilledLineQuantity, fullyFulfilled } from "./fulfillment";
import { randomUUID } from "node:crypto";
import {
  canManageWork,
  type Order,
  type Profile,
  type Currency,
} from "../domain";
import { normalizeOrderItems } from "../order-items";
import type {
  EngineSection,
  OperationAction,
  OperationPanel,
} from "../operations-ui";
import {
  decimalToMoney,
  moneyToDecimal,
  money,
  units,
  allocateLargestRemainder,
} from "../v2/exact-money";
import { currencyExponent } from "../v2/financial-policy";
import {
  priceInvoice,
  type LineDiscount,
  type InvoiceDiscount,
} from "../v2/invoice-pricing";
import {
  assertPaymentAllowed,
  computeExcess,
  TransferLedger,
  uniquenessKey,
} from "../v2/transfer-ledger";
import {
  assertPurchaseAllowed,
  createReservation,
  purchaseQuantity,
} from "../v2/purchase-groups";
import {
  assertParcelQuantities,
  advanceParcelStage,
  recordDelivery,
} from "../v2/delivery";
import { computeRefund, validateZeroValueAuthorization } from "../v2/fx-refund";
import {
  saveProgress,
  editListItem,
  removeListItem,
  recordSupplierOrder,
} from "../v2/purchase-assistant";
import { computeRecognition } from "../v2/recognition";
import { assessDataQuality } from "../v2/advisor/a0-quality";
import { describeSales } from "../v2/advisor/a1-descriptive";
import { computeMargin } from "../v2/advisor/a2-margin";
import { buildReport } from "../v2/advisor/a6-reports";
import {
  createPairingGrant,
  PAIRING_PERMISSION_SCOPE,
} from "../v2/extension-contract";
import { hash, type Flow, type State } from "./store";

export const text = (v: unknown, max = 500) => {
  if (typeof v !== "string" || !v.trim() || v.length > max)
    throw new Error("INVALID_TEXT");
  return v.trim();
};
export const integer = (v: unknown, min = 1) => {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < min || n > 10000)
    throw new Error("INVALID_QUANTITY");
  return n;
};
export const exact = (code: string, value: unknown) => {
  const result = decimalToMoney(String(value), code, currencyExponent(code));
  if (units(result.minor) > BigInt(Number.MAX_SAFE_INTEGER))
    throw new Error("LEGACY_NUMERIC_PRECISION_LIMIT");
  return result;
};
export const display = (value: { currency: string; minor: string }) =>
  `${moneyToDecimal(value, currencyExponent(value.currency))} ${value.currency}`;
function allowed(actor: Profile, kind: "add" | "payment" = "add") {
  if (!actor.active || !(canManageWork(actor) || actor.permissions[kind]))
    throw new Error("FORBIDDEN");
}
function admin(actor: Profile) {
  if (!actor.active || actor.role !== "admin") throw new Error("FORBIDDEN");
}
const now = () => new Date().toISOString();
export function getOrder(state: State, id: string) {
  const order = state.data.orders.find((o) => o.id === id);
  const flow = state.flows[id];
  if (!order || !flow) throw new Error("ORDER_NOT_FOUND");
  return { order, flow };
}
export function newFlow(order: Order, ids: () => string = randomUUID): Flow {
  const lines =
    order.pricingMode === "per_item" && order.items?.length
      ? order.items.map((item) => ({
          lineId: ids(),
          name: item.name,
          feeClass: "product" as const,
          quantity: item.quantity,
          gross: money(
            order.currency,
            units(exact(order.currency, item.unitPrice).minor) *
              BigInt(item.quantity),
          ),
        }))
      : [
          {
            lineId: ids(),
            name: order.product,
            feeClass: "product" as const,
            quantity: order.quantity,
            gross: exact(order.currency, order.total),
          },
        ];
  return {
    lines,
    price: priceInvoice({
      currency: order.currency,
      lines,
      lineDiscounts: {},
      invoiceDiscount: { kind: "none" },
    }),
    approved: false,
    reservations: [],
    group: {
      id: ids(),
      customerId: order.customerId,
      paymentStatus: "unpaid",
      operationKey: ids(),
      createdAt: now(),
    },
    parcels: [],
    returns: [],
    transfers: [],
    list: {
      id: ids(),
      customerId: order.customerId,
      items: [],
      revision: 1,
    },
    excessMinor: "0",
  };
}
function paid(state: State, order: Order) {
  return state.data.payments
    .filter((p) => p.orderId === order.id)
    .reduce(
      (s, p) => s + units(exact(order.currency, p.amount).minor),
      BigInt(0),
    );
}
function receipt(
  state: State,
  order: Order,
  flow: Flow,
  amount: unknown,
  actor: Profile,
  id: string,
) {
  if (!flow.approved) throw new Error("APPROVE_INVOICE_FIRST");
  const amountExact = exact(order.currency, amount);
  assertPaymentAllowed({
    invoiceNet: flow.price.netTotal,
    paymentAmount: amountExact,
  });
  if (units(flow.price.netTotal.minor) === BigInt(0))
    throw new Error("ZERO_INVOICE_PAYMENT");
  const old = paid(state, order);
  if (old + units(amountExact.minor) > BigInt(Number.MAX_SAFE_INTEGER))
    throw new Error("LEGACY_NUMERIC_PRECISION_LIMIT");
  const excess = computeExcess({
    invoiceNet: flow.price.netTotal,
    approvedPaid: money(order.currency, old + units(amountExact.minor)),
  }).excess;
  const previousExcess = computeExcess({
    invoiceNet: flow.price.netTotal,
    approvedPaid: money(order.currency, old),
  }).excess;
  flow.excessMinor = (
    units(flow.excessMinor) +
    units(excess.minor) -
    units(previousExcess.minor)
  ).toString();
  state.data.payments.push({
    id,
    orderId: order.id,
    amount: Number(
      moneyToDecimal(amountExact, currencyExponent(order.currency)),
    ),
    createdAt: now(),
    createdBy: actor.id,
  });
}
export function legacyCommand(
  state: State,
  actor: Profile,
  action: string,
  p: Record<string, unknown>,
) {
  allowed(actor, action === "payment" ? "payment" : "add");
  if (action === "customer") {
    const id = p.id ? text(p.id) : randomUUID();
    const old = state.data.customers.find((c) => c.id === id);
    const customer = {
      id,
      name: text(p.name, 100),
      phone: text(p.phone, 20),
      city: typeof p.city === "string" ? p.city.slice(0, 200) : "",
      tag: (["trusted", "deposit", "prepaid"].includes(String(p.tag))
        ? p.tag
        : "trusted") as "trusted" | "deposit" | "prepaid",
    };
    if (!/^\+?[0-9]{9,18}$/.test(customer.phone))
      throw new Error("INVALID_PHONE");
    if (old) Object.assign(old, customer);
    else state.data.customers.push(customer);
  } else if (action === "order" || action === "editOrder") {
    if (Number(p.initialPaid || 0) > 0)
      throw new Error(
        "أنشئي الطلب دون دفعة أولى، ثم اعتمدي الفاتورة وسجلي التحصيل من مركز التشغيل.",
      );
    const id = action === "order" ? text(p.id) : text(p.id || p.orderId);
    const existing = state.data.orders.find((o) => o.id === id);
    if (action === "order" && existing) throw new Error("ORDER_EXISTS");
    if (action === "editOrder" && (!existing || state.flows[id]?.approved))
      throw new Error("APPROVED_INVOICE_LOCKED");
    if (
      !state.data.customers.some((c) => c.id === p.customerId) ||
      !state.data.departments.some((d) => d.id === p.departmentId)
    )
      throw new Error("INVALID_CUSTOMER_OR_DEPARTMENT");
    if (existing) p = { ...existing, ...p };
    if (p.status && p.status !== "pending")
      throw new Error(
        "الحالة تتغير من إجراءات الشحن والتسليم، لا من نموذج الطلب.",
      );
    const mode = p.pricingMode === "per_item" ? "per_item" : "manual";
    const summary = normalizeOrderItems(p.items, mode);
    const items = summary.items;
    const code = String(p.currency) as Currency;
    const total = exact(code, p.total);
    if (units(total.minor) <= BigInt(0)) throw new Error("INVALID_TOTAL");
    const order: Order = {
      id,
      number:
        existing?.number ||
        Math.max(1000, ...state.data.orders.map((o) => o.number)) + 1,
      customerId: String(p.customerId),
      departmentId: String(p.departmentId),
      product: summary.product,
      details: typeof p.details === "string" ? p.details.slice(0, 2000) : "",
      items,
      pricingMode: mode,
      batch: typeof p.batch === "string" ? p.batch.slice(0, 200) : "",
      quantity: summary.quantity,
      total: Number(moneyToDecimal(total, currencyExponent(code))),
      cost: p.cost === null || p.cost === undefined ? null : Number(p.cost),
      currency: code,
      status: "pending",
      paymentMethod:
        p.paymentMethod === "full"
          ? "full"
          : p.paymentMethod === "deposit"
            ? "deposit"
            : "delivery",
      createdAt: existing?.createdAt || now(),
      createdBy: existing?.createdBy || actor.id,
    };
    if (order.cost !== null) {
      admin(actor);
      if (!Number.isFinite(order.cost) || order.cost < 0)
        throw new Error("INVALID_COST");
      exact(code, order.cost);
    }
    const flow = newFlow(order);
    if (flow.price.netTotal.minor !== total.minor)
      throw new Error("LINE_TOTAL_MISMATCH");
    if (existing) Object.assign(existing, order);
    else state.data.orders.unshift(order);
    state.flows[id] = flow;
  } else if (action === "payment") {
    const { order, flow } = getOrder(state, text(p.orderId));
    receipt(state, order, flow, p.amount, actor, randomUUID());
    if (p.receipt)
      state.data.payments[state.data.payments.length - 1].receipt = text(
        p.receipt,
        150,
      );
  } else if (action === "batch") {
    const { order } = getOrder(state, text(p.id || p.orderId));
    order.batch = text(p.batch, 200);
  } else
    throw new Error(
      "هذه العملية غير مفعلة في مساحة التكامل المعزولة؛ لم تتغير أي بيانات.",
    );
  state.data.activities.unshift({
    id: randomUUID(),
    text: `عملية خادم: ${action}`,
    user: actor.name,
    createdAt: now(),
    kind: action === "payment" ? "payment" : "order",
  });
  return { confirmed: true as const };
}
const field = (
  id: string,
  label: string,
  kind: "text" | "textarea" = "text",
) => ({ id, label, kind, required: true });
const select = (
  id: string,
  label: string,
  options: { value: string; label: string }[],
) => ({ id, label, kind: "select" as const, options, required: true });
function action(
  id: string,
  label: string,
  fields: OperationAction["fields"],
  disabledReason?: string,
): OperationAction {
  return {
    id,
    label,
    fields,
    disabledReason,
    explanation:
      "تُراجع القيم والصلاحية والإصدار على الخادم، وتُحفظ العملية وسجلها معًا. لا يوجد اتصال حي بمورد أو إرسال أموال.",
    confirmation: "راجعت القيم وأؤكد تسجيل هذه العملية في مساحة العمل الحالية.",
  };
}
function currentPricingPolicy(flow: Flow): NonNullable<Flow["pricingPolicy"]> {
  // Older stored drafts had only their calculated discounts. Preserve them as exact amounts.
  return (
    flow.pricingPolicy || {
      lineDiscounts: Object.fromEntries(
        flow.price.lines.map((l) => [
          l.lineId,
          { kind: "amount" as const, amount: l.lineDiscount },
        ]),
      ),
      invoiceDiscount: {
        kind: "amount",
        amount: flow.price.invoiceDiscountTotal,
      },
      feeClasses: Object.fromEntries(
        flow.price.lines.map((l) => [l.lineId, l.feeClass]),
      ),
    }
  );
}
function discountInput(
  code: string,
  kind: string,
  value: string,
): LineDiscount {
  if (kind === "none") return { kind: "none" };
  if (kind === "amount") return { kind, amount: exact(code, value) };
  if (kind === "percent" && /^\d{1,3}(?:\.\d{1,2})?$/.test(value)) {
    const basisPoints = Math.round(Number(value) * 100);
    if (basisPoints <= 10000) return { kind, basisPoints };
  }
  throw Error("INVALID_DISCOUNT");
}
function repriceOrder(
  order: Order,
  flow: Flow,
  policy: NonNullable<Flow["pricingPolicy"]>,
) {
  flow.price = priceInvoice({
    currency: order.currency,
    lines: flow.lines.map((l) => ({
      ...l,
      feeClass: policy.feeClasses[l.lineId] || l.feeClass,
    })),
    lineDiscounts: policy.lineDiscounts,
    invoiceDiscount: policy.invoiceDiscount,
  });
  flow.pricingPolicy = policy;
  order.total = Number(
    moneyToDecimal(flow.price.netTotal, currencyExponent(order.currency)),
  );
}
const discountOptions = [
  { value: "none", label: "بدون خصم" },
  { value: "percent", label: "نسبة مئوية" },
  { value: "amount", label: "مبلغ بعملة الفاتورة" },
];
export function panelFor(
  state: State,
  actor: Profile,
  orderId: string,
  section: EngineSection,
  question?: string,
): OperationPanel {
  const { order, flow } = getOrder(state, orderId);
  const panel: OperationPanel = {
    orderId,
    section,
    revision: String(state.revision),
    title: "سجل الخادم",
    summary:
      "سجل الطلب من الخادم؛ تُراجع الصلاحيات والإصدار قبل الحفظ، ولا يُنفذ شراء أو تحويل مال خارجي تلقائيًا.",
    facts: [],
    records: [],
    actions: [],
  };
  const opts = flow.lines.map((l) => ({
    value: l.lineId,
    label: `${l.name} — ${l.quantity}`,
  }));
  const financial =
    actor.role === "admin" || canManageWork(actor) || actor.permissions.payment;
  const editable =
    actor.role === "admin" || canManageWork(actor) || actor.permissions.add;
  const invoiceReady = flow.approved ? undefined : "اعتمدي الفاتورة أولًا";
  if (section === "pricing" || section === "invoices") {
    panel.title = flow.approved
      ? "فاتورة معتمدة — نسخة مجمدة"
      : "فاتورة قيد المراجعة";
    panel.facts = [
      { label: "إجمالي قبل الخصم", value: display(flow.price.grossTotal) },
      { label: "الخصم المثبت", value: display(flow.price.discountTotal) },
      { label: "الصافي", value: display(flow.price.netTotal) },
    ];
    panel.records = flow.price.lines.map((l) => ({
      id: l.lineId,
      title: flow.lines.find((x) => x.lineId === l.lineId)!.name,
      status: `الكمية ${l.quantity}`,
      detail: `قبل الخصم ${display(l.gross)} · خصم البند ${display(l.lineDiscount)} · حصة خصم الفاتورة ${display(l.invoiceDiscountShare)} · الصافي ${display(l.net)} · ${l.feeClass === "product" ? "منتج" : l.feeClass === "shipping" ? "شحن" : "خدمة"}`,
    }));
    if (actor.role === "admin" && !flow.approved)
      panel.actions = [
        action("invoice.price", "حفظ تسعير وخصم الفاتورة", [
          select("discountKind", "نوع خصم الفاتورة", discountOptions),
          field(
            "discountValue",
            "قيمة الخصم (10 تعني 10% عند اختيار النسبة؛ 0 دون خصم)",
          ),
        ]),
        action("invoice.approve", "اعتماد وتجميد الفاتورة", [
          field("reason", "سبب الاعتماد / الصفرية", "textarea"),
        ]),
      ];
    if (actor.role === "admin" && !flow.approved)
      for (const line of flow.lines)
        panel.actions.push(
          action(
            `invoice.line:${line.lineId}`,
            `خصم وتصنيف البند — ${line.name}`,
            [
              select("feeClass", "تصنيف البند", [
                { value: "product", label: "منتج — مؤهل للخصم" },
                { value: "shipping", label: "شحن — لا يخصم" },
                { value: "service", label: "خدمة — لا تخصم" },
              ]),
              select("discountKind", "نوع خصم هذا البند", discountOptions),
              field("discountValue", "قيمة الخصم على مجموع البند (0 دون خصم)"),
            ],
          ),
        );
  } else if (section === "transfers") {
    panel.title = "إثباتات الحوالات والتحصيل";
    panel.facts = [
      {
        label: "المحصل المؤكد",
        value: display(money(order.currency, paid(state, order))),
      },
      {
        label: "فائض قيد المراجعة",
        value: display(money(order.currency, units(flow.excessMinor))),
      },
    ];
    panel.records = flow.transfers.map((t) => ({
      id: t.id,
      title: `${t.providerId} — ${t.reference}`,
      status: t.state,
      detail: display(t.amount),
      ...(flow.transferProofs?.[t.id]
        ? { evidenceId: flow.transferProofs[t.id] }
        : {}),
    }));
    if (financial) {
      panel.actions = [
        action(
          "transfer.submit",
          "تسجيل إثبات حوالة",
          [
            field("provider", "مزود الحوالة"),
            field("account", "حساب الاستلام"),
            field("reference", "مرجع الحوالة"),
            field("amount", "المبلغ بعملة الفاتورة"),
          ],
          invoiceReady,
        ),
      ];
      for (const t of flow.transfers.filter((t) => t.state === "submitted"))
        panel.actions.push(
          action(
            `transfer.approve:${t.id}`,
            `اعتماد الحوالة ${t.reference}`,
            [],
            invoiceReady,
          ),
        );
    }
  } else if (section === "purchase") {
    panel.title = "الحجز وتسجيل الشراء المؤكد يدويًا";
    panel.records = [
      ...flow.reservations.map((r) => ({
        id: r.id,
        title: flow.lines.find((l) => l.lineId === r.lineId)!.name,
        status: r.state,
        detail: `محجوز ${r.reservedQuantity} · مشترى ${r.purchasedQuantity} · ${r.supplierRef || "لا مرجع مورد بعد"}`,
      })),
      ...flow.list.items.map((i) => ({
        id: i.itemId,
        title: `قائمة المساعد: ${i.title}`,
        status: "إدخال يدوي / إضافة",
        detail: `${i.sku} · ${i.quantity} — لا يعد شراءً`,
      })),
    ];
    panel.facts.push({
      label: "آخر تقدم محفوظ",
      value: flow.purchaseProgress
        ? `${flow.purchaseProgress.lastConfirmedStep} · ${flow.purchaseProgress.savedAt} — لا يعني شراءً مؤكداً`
        : "لم يحفظ تقدم بعد",
    });
    if (editable) {
      panel.actions = [
        action(
          "purchase.reserve",
          "حجز كمية للشراء",
          [
            select(
              "lineId",
              "البند",
              opts.filter(
                (o) =>
                  flow.price.lines.find((l) => l.lineId === o.value)
                    ?.feeClass === "product",
              ),
            ),
            field("quantity", "الكمية"),
          ],
          invoiceReady,
        ),
      ];
      for (const r of flow.reservations.filter((r) => r.state === "reserved"))
        panel.actions.push(
          action(
            `purchase.confirm:${r.id}`,
            `تسجيل شراء ${flow.lines.find((l) => l.lineId === r.lineId)!.name}`,
            [
              field("quantity", "الكمية المؤكدة من المورد"),
              field("reference", "رقم طلب المورد المؤكد"),
            ],
            invoiceReady,
          ),
        );
      panel.actions.push(
        action("extension.pair", "إقران إضافة Chrome (خمس دقائق)", [
          field("deviceId", "اسم الجهاز"),
        ]),
        action("assistant.progress", "حفظ تقدم الشراء للاستئناف", [
          select("state", "حالة المتابعة", [
            { value: "not-started", label: "لم أبدأ" },
            { value: "cart-populated", label: "قائمة / سلة مجهزة — ليست شراءً" },
            { value: "checkout-unknown", label: "نتيجة الدفع غير مؤكدة" },
            { value: "abandoned", label: "متوقف للمراجعة" },
          ]),
          field("step", "آخر خطوة مؤكدة / ملاحظة الاستئناف"),
        ]),
        action("assistant.add", "إضافة عنصر لقائمة الشراء اليدوية", [
          field("sku", "SKU"),
          field("title", "اسم العنصر"),
          field("quantity", "الكمية"),
        ]),
      );
      for (const item of flow.list.items)
        panel.actions.push(
          action(
            `assistant.edit:${item.itemId}`,
            `تعديل عنصر القائمة — ${item.title}`,
            [
              field("title", "اسم العنصر"),
              field("sku", "SKU"),
              field("quantity", "الكمية"),
            ],
          ),
          action(
            `assistant.remove:${item.itemId}`,
            `إزالة من قائمة المساعد — ${item.title}`,
            [],
          ),
        );
    }
  } else if (section === "shipping") {
    panel.title = "الطرود والكميات والتسليم";
    panel.records = flow.parcels.map((p) => ({
      id: p.id,
      title: `طرد ${p.id.slice(0, 8)}`,
      status: p.stage,
      detail: `${flow.lines.find((l) => l.lineId === p.lineId)!.name} · الكمية ${p.quantity} · مسلم ${p.deliveredQuantity} · تالف ${p.damagedQuantity} · ناقص ${p.missingQuantity} · الناقل: ${p.carrier || "لم يحدد"} · التتبع: ${p.tracking || "لم يحدد"}`,
    }));
    for (const line of flow.price.lines.filter((l) => l.feeClass !== "product"))
      panel.records.push({
        id: line.lineId,
        title: flow.lines.find((l) => l.lineId === line.lineId)!.name,
        status: flow.fulfilledFees?.[line.lineId]
          ? "تنفيذ موثق"
          : "لم يوثق التنفيذ",
        detail:
          flow.fulfilledFees?.[line.lineId]?.reference ||
          "الشحن والخدمات لا تُعامل كقطع مشتراة؛ الاعتراف ينتظر دليل التنفيذ.",
      });
    if (editable) {
      if (flow.approved)
        for (const line of flow.price.lines.filter(
          (l) => l.feeClass !== "product" && !flow.fulfilledFees?.[l.lineId],
        ))
          panel.actions.push(
            action(
              `fee.fulfill:${line.lineId}`,
              `توثيق تنفيذ الرسوم — ${flow.lines.find((l) => l.lineId === line.lineId)!.name}`,
              [field("reference", "مرجع دليل تنفيذ الشحن / الخدمة فعليًا")],
            ),
          );
      for (const r of flow.reservations.filter((r) => r.purchasedQuantity > 0))
        panel.actions.push(
          action(
            `parcel.create:${r.id}`,
            `إنشاء طرد — ${flow.lines.find((l) => l.lineId === r.lineId)!.name}`,
            [field("quantity", "كمية الطرد")],
          ),
        );
      for (const p of flow.parcels) {
        panel.actions.push(
          action(
            `parcel.track:${p.id}`,
            `تحديث تتبع الطرد ${p.id.slice(0, 8)}`,
            [
              field("carrier", "شركة / مندوب الشحن"),
              field("tracking", "رقم التتبع أو المرجع"),
            ],
          ),
        );
        if (p.stage === "purchased")
          panel.actions.push(
            action(
              `parcel.pack:${p.id}`,
              `تأكيد تعبئة الطرد ${p.id.slice(0, 8)}`,
              [],
            ),
          );
        if (p.stage === "in-parcel")
          panel.actions.push(
            action(
              `parcel.deliver:${p.id}`,
              `تسجيل تسليم الطرد ${p.id.slice(0, 8)}`,
              [
                field("quantity", "الكمية المسلمة"),
                field("damaged", "الكمية التالفة (0 إن لا توجد)"),
                field("missing", "الكمية الناقصة (0 إن لا توجد)"),
              ],
            ),
          );
      }
    }
  } else if (section === "returns") {
    panel.title = "مراجعة المرتجعات والتزامات الرد";
    panel.records = flow.returns.map((r) => ({
      id: r.id,
      title: `مرتجع ${flow.lines.find((l) => l.lineId === r.lineId)!.name}`,
      status: r.state,
      detail: `${r.quantity} · ${display(money(order.currency, units(r.amountMinor)))} · ${r.reason}`,
    }));
    if (financial) {
      panel.actions = [
        action(
          "return.request",
          "طلب إرجاع بنود مسلمة",
          [
            select("lineId", "البند", opts),
            field("quantity", "الكمية المرتجعة"),
            field("reason", "سبب الإرجاع", "textarea"),
          ],
          invoiceReady,
        ),
      ];
      for (const r of flow.returns) {
        if (r.state === "pending" && actor.role === "admin")
          panel.actions.push(
            action(
              `return.approve:${r.id}`,
              `اعتماد المرتجع ${r.id.slice(0, 8)}`,
              [],
            ),
          );
        if (r.state === "approved" && actor.role === "admin")
          panel.actions.push(
            action(
              `return.settle:${r.id}`,
              `توثيق رد المرتجع ${r.id.slice(0, 8)}`,
              [field("reference", "مرجع الرد المالي الفعلي")],
            ),
          );
      }
    }
  } else if (section === "advisor") {
    panel.title = "تقرير محركات المستشار — حقائق الخادم";
    const delivered = flow.price.lines.map((l) => ({
      line: l,
      quantity: fulfilledLineQuantity(flow, l.lineId),
    }));
    const collected = paid(state, order);
    const advanceShares =
      collected > BigInt(0)
        ? new Map(
            allocateLargestRemainder(
              collected.toString(),
              flow.price.lines.map((l) => ({
                key: l.lineId,
                weight: l.net.minor,
              })),
            ).map((s) => [s.key, s.minor]),
          )
        : new Map<string, string>();
    const recognized = delivered.reduce(
      (s, x) =>
        s +
        units(
          computeRecognition({
            approvedNetTotal: flow.approved
              ? x.line.net
              : money(order.currency, BigInt(0)),
            deliveredQuantity: x.quantity,
            orderedQuantity: x.line.quantity,
            advancesReceived: money(
              order.currency,
              units(advanceShares.get(x.line.lineId) || "0"),
            ),
          }).recognizedRevenue.minor,
        ),
      BigInt(0),
    );
    const quality = assessDataQuality({
      rows: [
        {
          ref: order.id,
          costMinor:
            order.cost === null
              ? null
              : exact(order.currency, order.cost).minor,
          currency: order.currency,
          legacySource: false,
          tagged: true,
          reconciled: flow.approved,
        },
      ],
    });
    const sales = describeSales(
      [
        {
          currency: order.currency,
          amountMinor: recognized.toString(),
          at: order.createdAt,
          customerId: order.customerId,
          productId: order.id,
        },
      ],
      { from: order.createdAt.slice(0, 10), to: now().slice(0, 10) },
    );
    const report = buildReport({
      title: "تقرير الطلب",
      generatedAt: now(),
      facts: [
        {
          metricId: "delivered-revenue",
          label: "إيراد مسلم",
          valueMinor: recognized.toString(),
          currency: order.currency,
          source: "approved invoice + persisted delivery records",
        },
      ],
    });
    panel.facts = [
      {
        label: "الإيراد من الكميات المسلمة",
        value: display(money(order.currency, recognized)),
      },
      {
        label: "جودة البيانات",
        value: quality.acceptable
          ? "مكتملة ضمن هذا الطلب"
          : "توجد فجوات؛ لا استنتاج ربح نهائي",
      },
      { label: "نطاق التحليل", value: "الطلب المحدد فقط — وصف لا تنبؤ" },
    ];
    if (actor.permissions.profit || actor.role === "admin") {
      let margin: ReturnType<typeof computeMargin> | null = null;
      try {
        margin = computeMargin({
          currency: order.currency,
          netRevenue: money(order.currency, recognized),
          cost:
            order.cost === null ||
            delivered.some((x) => x.quantity !== x.line.quantity)
              ? null
              : exact(order.currency, order.cost),
        });
      } catch {
        /* Signed loss ratios in the imported engine are not silently replaced with invented profit. */
      }
      panel.facts.push({
        label: "الهامش قبل التسويات",
        value:
          margin?.status === "known"
            ? (BigInt(margin.marginMinor) < BigInt(0) ? "−" : "") +
              display(
                money(
                  order.currency,
                  BigInt(margin.marginMinor) < BigInt(0)
                    ? -BigInt(margin.marginMinor)
                    : BigInt(margin.marginMinor),
                ),
              )
            : "غير مكتمل / تكلفة مجهولة أو تسليم جزئي",
      });
    }
    panel.facts.push({
      label: "ردود مالية موثقة مستقلة",
      value: display(
        money(
          order.currency,
          flow.returns
            .filter((r) => r.state === "settled")
            .reduce((s, r) => s + units(r.amountMinor), BigInt(0)),
        ),
      ),
    });
    panel.records = [
      {
        id: "sources",
        title: "مصادر التقرير",
        status: "A0 / A1 / A2 / A6",
        detail: `${report.title} · ${sales.note} · ${report.generatedAt}`,
      },
      {
        id: "question",
        title: "حدود التحليل",
        status: "قراءة فقط",
        detail: question
          ? `سؤالك: ${question.slice(0, 2000)}. يعرض التقرير الحقائق المتاحة فقط؛ لا توجد إجابة لغوية مولدة أو تنفيذ تلقائي.`
          : "لا تصدر فواتير أو حملات من المستشار. لا توجد بيانات كافية لاستنتاجات خارج هذا الطلب.",
      },
    ];
  }
  if (section === "invoices" && actor.role === "admin" && flow.approved)
    panel.actions.push(action("portal.link", "إنشاء رابط العميل الخاص", []));
  return panel;
}
export function executeEngine(
  state: State,
  actor: Profile,
  input: {
    orderId: string;
    section: EngineSection;
    actionId: string;
    revision: string;
    values: Record<string, string>;
  },
) {
  if (String(state.revision) !== input.revision)
    throw new Error("STALE_REVISION");
  const advertised = panelFor(
    state,
    actor,
    input.orderId,
    input.section,
  ).actions.find((a) => a.id === input.actionId);
  if (!advertised || advertised.disabledReason)
    throw new Error("FORBIDDEN_OR_STATE");
  const { order, flow } = getOrder(state, input.orderId);
  const v = input.values;
  const [action, id] = input.actionId.split(":");
  let message = "أكد الخادم حفظ العملية في قاعدة البيانات.";
  if (action === "invoice.price") {
    admin(actor);
    if (flow.approved) throw new Error("IMMUTABLE");
    const policy = currentPricingPolicy(flow);
    policy.invoiceDiscount =
      v.basisPoints !== undefined
        ? { kind: "percent", basisPoints: integer(v.basisPoints, 0) }
        : (discountInput(
            order.currency,
            v.discountKind,
            v.discountValue,
          ) as InvoiceDiscount);
    repriceOrder(order, flow, policy);
  } else if (action === "invoice.line") {
    admin(actor);
    if (flow.approved) throw Error("IMMUTABLE");
    if (!flow.lines.some((l) => l.lineId === id)) throw Error("LINE_NOT_FOUND");
    if (!["product", "shipping", "service"].includes(v.feeClass))
      throw Error("INVALID_FEE_CLASS");
    const policy = currentPricingPolicy(flow);
    policy.feeClasses[id] = v.feeClass as "product" | "shipping" | "service";
    policy.lineDiscounts[id] = discountInput(
      order.currency,
      v.discountKind,
      v.discountValue,
    );
    repriceOrder(order, flow, policy);
  } else if (action === "invoice.approve") {
    admin(actor);
    flow.approvalReason = text(v.reason, 1000);
    if (units(flow.price.netTotal.minor) === BigInt(0))
      validateZeroValueAuthorization({
        reason: v.reason,
        permission: "invoice.zero.authorize",
      });
    flow.document = {
      order: structuredClone(order),
      customer: structuredClone(
        state.data.customers.find((c) => c.id === order.customerId)!,
      ),
    };
    flow.approved = true;
    flow.approvedBy = actor.id;
    flow.approvedAt = now();
  } else if (action === "transfer.submit") {
    if (
      state.advanced?.receipts.some(
        (r) =>
          r.key ===
          hash(
            uniquenessKey(
              text(v.provider, 200),
              text(v.account, 200),
              text(v.reference, 200),
            ),
          ),
      )
    )
      throw new Error("DUPLICATE_TRANSFER");
    const ledger = transferLedger(state, actor);
    const record = ledger.submit({
      id: randomUUID(),
      providerId: text(v.provider, 200),
      accountId: text(v.account, 200),
      reference: text(v.reference, 200),
      amount: exact(order.currency, v.amount),
      actor: { userId: actor.id, permissions: ["transfer.approve"] },
      at: now(),
    });
    flow.transfers.push(record);
  } else if (action === "transfer.approve") {
    const ledger = transferLedger(state, actor);
    const record = flow.transfers.find((t) => t.id === id);
    if (!record) throw new Error("TRANSFER_NOT_FOUND");
    const approved = ledger.approve({
      id,
      actor: { userId: actor.id, permissions: ["transfer.approve"] },
      at: now(),
    });
    receipt(
      state,
      order,
      flow,
      moneyToDecimal(record.amount, currencyExponent(order.currency)),
      actor,
      id,
    );
    const imageId = flow.transferProofs?.[record.id];
    const image = imageId ? flow.proofImages?.[imageId] : undefined;
    if (image) {
      const payment = state.data.payments.find(
        (p) => p.id === id && p.orderId === order.id,
      );
      if (payment) payment.receipt = image.path;
    }
    Object.assign(record, approved);
  } else if (action === "purchase.reserve") {
    const line = flow.lines.find((l) => l.lineId === v.lineId);
    if (
      !line ||
      flow.price.lines.find((l) => l.lineId === line.lineId)?.feeClass !==
        "product"
    )
      throw new Error("LINE_NOT_FOUND");
    const quantity = integer(v.quantity);
    if (
      flow.reservations
        .filter((r) => r.lineId === line.lineId)
        .reduce((s, r) => s + r.reservedQuantity, 0) +
        quantity >
      line.quantity
    )
      throw new Error("RESERVATION_EXCEEDS_LINE");
    flow.group.paymentStatus =
      paid(state, order) >= units(flow.price.netTotal.minor)
        ? "paid"
        : "partial";
    assertPurchaseAllowed(flow.group, { userId: actor.id, permissions: [] });
    flow.reservations.push({
      ...createReservation({
        id: randomUUID(),
        group: flow.group,
        customerId: order.customerId,
        sku: line.lineId,
        reservedQuantity: quantity,
        at: now(),
      }),
      lineId: line.lineId,
    });
  } else if (action === "purchase.confirm") {
    const reservation = flow.reservations.find((r) => r.id === id);
    if (!reservation) throw new Error("NOT_FOUND");
    flow.group.paymentStatus =
      paid(state, order) >= units(flow.price.netTotal.minor)
        ? "paid"
        : "partial";
    assertPurchaseAllowed(flow.group, { userId: actor.id, permissions: [] });
    const reference = text(v.reference, 200);
    recordSupplierOrder({
      list: flow.list,
      snapshot: {
        listId: flow.list.id,
        state: "order-confirmed",
        lastConfirmedStep: reference,
        savedAt: now(),
      },
      supplierOrderRef: reference,
      at: now(),
    });
    Object.assign(
      reservation,
      purchaseQuantity({
        reservation,
        quantity: integer(v.quantity),
        expectedRevision: reservation.revision,
      }),
      { supplierRef: reference },
    );
  } else if (action === "fee.fulfill") {
    const line = flow.price.lines.find((l) => l.lineId === id);
    if (
      !flow.approved ||
      !line ||
      line.feeClass === "product" ||
      flow.fulfilledFees?.[id]
    )
      throw Error("INVALID_FEE_FULFILLMENT");
    (flow.fulfilledFees ??= {})[id] = {
      at: now(),
      by: actor.id,
      reference: text(v.reference, 500),
    };
    if (fullyFulfilled(flow)) order.status = "completed";
  } else if (action === "parcel.create") {
    const reservation = flow.reservations.find((r) => r.id === id);
    if (!reservation) throw new Error("NOT_FOUND");
    const quantity = integer(v.quantity);
    if (
      flow.parcels
        .filter((p) => p.reservationId === id)
        .reduce((s, p) => s + p.quantity, 0) +
        quantity >
      reservation.purchasedQuantity
    )
      throw new Error("PARCEL_EXCEEDS_PURCHASED");
    const parcel = {
      id: randomUUID(),
      orderId: order.id,
      lineId: reservation.lineId,
      reservationId: id,
      quantity,
      stage: "purchased" as const,
      deliveredQuantity: 0,
      damagedQuantity: 0,
      missingQuantity: 0,
    };
    assertParcelQuantities({
      orderedQuantity: flow.lines.find((l) => l.lineId === reservation.lineId)!
        .quantity,
      parcels: [
        ...flow.parcels.filter((p) => p.lineId === reservation.lineId),
        parcel,
      ],
    });
    flow.parcels.push(parcel);
  } else if (action === "parcel.track") {
    const parcel = flow.parcels.find((p) => p.id === id);
    if (!parcel) throw Error("NOT_FOUND");
    parcel.carrier = text(v.carrier, 200);
    parcel.tracking = text(v.tracking, 200);
    parcel.trackingBy = actor.id;
    parcel.trackingUpdatedAt = now();
  } else if (action === "parcel.pack") {
    const p = flow.parcels.find((p) => p.id === id);
    if (!p) throw new Error("NOT_FOUND");
    Object.assign(p, advanceParcelStage(p, "in-parcel"));
    order.status = "shipping";
  } else if (action === "parcel.deliver") {
    const p = flow.parcels.find((p) => p.id === id);
    if (!p || p.stage !== "in-parcel") throw new Error("INVALID_PARCEL_STATE");
    Object.assign(
      p,
      recordDelivery({
        parcel: p,
        deliveredQuantity: integer(v.quantity),
        damagedQuantity: integer(v.damaged, 0),
        missingQuantity: integer(v.missing, 0),
      }),
    );
    if (p.deliveredQuantity === p.quantity)
      Object.assign(p, advanceParcelStage(p, "delivered"));
    if (fullyFulfilled(flow)) order.status = "completed";
  } else if (action === "return.request") {
    const line = flow.price.lines.find((l) => l.lineId === v.lineId);
    if (!line) throw new Error("NOT_FOUND");
    const quantity = integer(v.quantity);
    const returned = flow.returns
      .filter((r) => r.lineId === line.lineId)
      .reduce((s, r) => s + r.quantity, 0);
    const delivered = flow.parcels
      .filter((p) => p.lineId === line.lineId)
      .reduce((s, p) => s + p.deliveredQuantity, 0);
    if (returned + quantity > delivered)
      throw new Error("RETURN_EXCEEDS_DELIVERED");
    const refund = (q: number) =>
      computeRefund({
        invoiceCurrency: order.currency,
        productNet: line.net,
        refundedQuantity: q,
        totalQuantity: line.quantity,
        fees: money(order.currency, BigInt(0)),
        refundFees: false,
      }).totalRefund;
    flow.returns.push({
      id: randomUUID(),
      lineId: line.lineId,
      quantity,
      amountMinor: (
        units(refund(returned + quantity).minor) - units(refund(returned).minor)
      ).toString(),
      reason: text(v.reason),
      state: "pending",
    });
  } else if (action === "return.approve") {
    admin(actor);
    const r = flow.returns.find((r) => r.id === id);
    if (!r || r.state !== "pending") throw new Error("INVALID_RETURN_STATE");
    r.state = "approved";
  } else if (action === "return.settle") {
    admin(actor);
    const r = flow.returns.find((r) => r.id === id);
    if (!r || r.state !== "approved") throw new Error("INVALID_RETURN_STATE");
    const reference = text(v.reference, 200);
    if (
      Object.values(state.flows).some((f) =>
        f.returns.some((r) => r.reference === reference),
      )
    )
      throw new Error("DUPLICATE_REFUND_REFERENCE");
    if (
      state.advanced &&
      (state.advanced.movements.some((x) => x.reference === reference) ||
        state.advanced.discharges.some((x) => x.reference === reference) ||
        state.advanced.refunds.some((x) => x.reference === reference))
    )
      throw new Error("DUPLICATE_REFUND_REFERENCE");
    const total =
      flow.returns
        .filter((x) => x.state === "settled")
        .reduce((s, x) => s + units(x.amountMinor), BigInt(0)) +
      units(r.amountMinor);
    if (total > paid(state, order)) throw new Error("REFUND_EXCEEDS_COLLECTED");
    r.state = "settled";
    r.reference = reference;
  } else if (action === "extension.pair") {
    const token = randomUUID() + randomUUID();
    const grant = createPairingGrant({
      deviceId: text(v.deviceId, 200),
      grantId: randomUUID(),
      nowMs: Date.now(),
      scope: PAIRING_PERMISSION_SCOPE,
    });
    state.grants.push({
      ...grant,
      orderId: order.id,
      tokenHash: hash(token),
      used: false,
      actorId: actor.id,
    });
    message = `رمز إقران لجهازك، صالح لخمس دقائق ولمرة واحدة: ${token}`;
  } else if (action === "portal.link") {
    admin(actor);
    const token = randomUUID() + randomUUID();
    (state.customerLinks ||= []).push({
      tokenHash: hash(token),
      orderId: order.id,
      expiresAt: Date.now() + 86400000,
      used: false,
    });
    message = `رابط خاص للعميل، صالح لفتح جلسة واحدة خلال 24 ساعة: /development/request#token=${token}`;
  } else if (action === "assistant.progress") {
    if (
      ![
        "not-started",
        "cart-populated",
        "checkout-unknown",
        "abandoned",
      ].includes(v.state)
    )
      throw Error("INVALID_PROGRESS_STATE");
    flow.purchaseProgress = saveProgress({
      snapshot: flow.purchaseProgress || {
        listId: flow.list.id,
        state: "not-started",
        lastConfirmedStep: "لم يبدأ",
        savedAt: now(),
      },
      state: v.state as
        "not-started" | "cart-populated" | "checkout-unknown" | "abandoned",
      lastConfirmedStep: text(v.step, 200),
      at: now(),
    });
  } else if (action === "assistant.edit") {
    flow.list = editListItem({
      list: flow.list,
      itemId: id,
      expectedRevision: flow.list.revision,
      patch: {
        title: text(v.title, 200),
        sku: text(v.sku, 200),
        quantity: integer(v.quantity),
      },
    });
  } else if (action === "assistant.remove") {
    flow.list = removeListItem({
      list: flow.list,
      itemId: id,
      expectedRevision: flow.list.revision,
    });
  } else if (action === "assistant.add") {
    // addListItem is also used by the extension endpoint; no supplier browser access.
    addAssistantItem(flow, {
      sku: text(v.sku, 200),
      title: text(v.title, 200),
      quantity: integer(v.quantity),
      currency: order.currency,
    });
  } else throw new Error("UNKNOWN_ACTION");
  return { confirmed: true as const, message };
}
import { addListItem, type ListItem } from "../v2/purchase-assistant";
export function addAssistantItem(flow: Flow, item: Omit<ListItem, "itemId">) {
  flow.list = addListItem({
    list: flow.list,
    item: { ...item, itemId: randomUUID() },
  });
}
function transferLedger(state: State, actor: Profile) {
  const ledger = new TransferLedger();
  const a = { userId: actor.id, permissions: ["transfer.approve"] };
  for (const flow of Object.values(state.flows))
    for (const t of flow.transfers) {
      ledger.submit({ ...t, actor: a, at: t.submittedAt });
      if (t.state === "approved")
        ledger.approve({
          id: t.id,
          actor: a,
          at: t.approvedAt || t.submittedAt,
        });
    }
  return ledger;
}

export function submitCustomerProof(
  state: State,
  orderId: string,
  actor: Profile,
  values: Record<string, unknown>,
) {
  const { order, flow } = getOrder(state, orderId);
  if (!flow.approved) throw new Error("INVOICE_NOT_APPROVED");
  if (
    state.advanced?.receipts.some(
      (r) =>
        r.key ===
        hash(
          uniquenessKey(
            text(values.provider, 200),
            text(values.account, 200),
            text(values.reference, 200),
          ),
        ),
    )
  )
    throw new Error("DUPLICATE_TRANSFER");
  const proofImageId = values.proofImageId
    ? text(values.proofImageId, 100)
    : undefined;
  if (
    proofImageId &&
    (!flow.proofImages || !Object.hasOwn(flow.proofImages, proofImageId))
  )
    throw Error("OWN_CONFIRMED_PROOF_REQUIRED");
  const ledger = transferLedger(state, actor);
  const transfer = ledger.submit({
    id: randomUUID(),
    providerId: text(values.provider, 200),
    accountId: text(values.account, 200),
    reference: text(values.reference, 200),
    amount: exact(order.currency, values.amount),
    actor: { userId: actor.id, permissions: [] },
    at: now(),
  });
  flow.transfers.push(transfer);
  if (proofImageId) (flow.transferProofs ??= {})[transfer.id] = proofImageId;
  return {
    confirmed: true,
    message: "حُفظ مرجع الحوالة للمراجعة؛ ليس دفعة مؤكدة حتى اعتماد الإدارة.",
  };
}
