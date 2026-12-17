"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  FileText,
  LoaderCircle,
  Package,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Users,
  Wallet,
} from "lucide-react";
import type { ViewProps } from "./sales-app";
import CopyShare from "./copy-share";
import { Badge, Empty, Modal } from "./ui";
import {
  canManageWork,
  currencyLabel,
  dateLabel,
  money,
  paidFor,
  remaining,
} from "@/lib/domain";
import { normalizeOrderSearch, queryOrders } from "@/lib/order-query";
import {
  operationSections,
  type EngineSection,
  type OperationAction,
  type OperationPanel,
  type OperationSection,
  type OperationsPort,
} from "@/lib/operations-ui";
import "@/app/operations.css";

const guidance: Record<
  EngineSection,
  { title: string; text: string; steps: string[] }
> = {
  pricing: {
    title: "مراجعة واعتماد التسعير",
    text: "راجعي السعر والخصم والعملة قبل الاعتماد.",
    steps: [
      "مراجعة البنود والعملة",
      "مراجعة الخصم وسعر الصرف",
      "اعتماد الفاتورة",
    ],
  },
  invoices: {
    title: "الفواتير والمستندات",
    text: "راجعي الفاتورة المعتمدة قبل مشاركتها.",
    steps: [
      "مراجعة بيانات العميل",
      "فتح الفاتورة الحالية",
      "متابعة النسخ المعتمدة",
    ],
  },
  transfers: {
    title: "الحوالات والتحصيل",
    text: "تأكدي من وصول الحوالة قبل اعتمادها.",
    steps: ["مراجعة الإثبات", "مطابقة المرجع والمبلغ والعملة", "تأكيد التحصيل"],
  },
  purchase: {
    title: "طلبات الشراء",
    text: "سجّلي الشراء بعد تأكيده في شي إن.",
    steps: [
      "تحديد البنود والكميات",
      "مراجعة المورد والتمويل",
      "اعتماد عملية الشراء",
    ],
  },
  shipping: {
    title: "الشحن والتسليم",
    text: "راجعي الطرود والكميات قبل تسجيل التسليم.",
    steps: [
      "تجهيز الطرود والكميات",
      "تسجيل الشحنة والتتبع",
      "تأكيد الكميات المسلمة",
    ],
  },
  returns: {
    title: "طلبات الإرجاع",
    text: "ابدئي بمراجعة البنود والكمية والسبب. لا تُخصم مبالغ ولا يُسجل رد مالي تلقائيًا من هذه الواجهة.",
    steps: [
      "اختيار البنود والسبب",
      "مراجعة الاستلام والأهلية",
      "اعتماد التسوية أو الرد",
    ],
  },
  advisor: {
    title: "المستشار التجاري والتقارير",
    text: "راجعي التوصيات قبل اتخاذ القرار.",
    steps: [
      "قراءة التقرير ومصدره",
      "مراجعة التوصية وحدودها",
      "قرار بشري قبل أي إجراء",
    ],
  },
};

export default function OperationsWorkspace(
  props: ViewProps & {
    port?: OperationsPort;
    onOpenBag?: () => void;
    initialSection?: OperationSection;
    initialOrderId?: string;
  },
) {
  const { data, profile, open, port } = props;
  const [text, setText] = useState("");
  const [batch, setBatch] = useState("");
  const [filter, setFilter] = useState("all");
  const [selected, setSelected] = useState<string | null>(
    props.initialOrderId || null,
  );
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [section, setSection] = useState<OperationSection>(
    props.initialSection || "overview",
  );
  const [audience, setAudience] = useState<"orders" | "customers">("orders");
  const delivery =
    props.initialSection === "shipping" || props.initialSection === "returns";
  const groups = delivery
    ? Array.from(new Set(data.orders.map((o) => o.batch).filter(Boolean)))
    : [];
  const orders = queryOrders(
    customerId
      ? data.orders.filter((item) => item.customerId === customerId)
      : data.orders,
    data.customers,
    data.payments,
    {
      text,
      status: filter as
        "all" | "pending" | "shipping" | "completed" | "cancelled",
    },
  ).orders.filter((o) => !delivery || !batch || o.batch === batch);
  const customerNames = new Map(data.customers.map((c) => [c.id, c.name]));
  const order = data.orders.find((item) => item.id === selected);
  const customer = data.customers.find((item) => item.id === order?.customerId);
  const canAdd = canManageWork(profile) || profile.permissions.add;
  const canPay = canManageWork(profile) || profile.permissions.payment;
  const customers = data.customers.filter((item) =>
    normalizeOrderSearch(`${item.name} ${item.phone} ${item.city}`).includes(
      normalizeOrderSearch(text),
    ),
  );
  return (
    <div className="operations-workspace">
      <section className="panel ops-intro">
        <div>
          <span className="ops-eyebrow">مساحة العمل اليومية</span>
          <h2>من الطلب إلى التسليم</h2>
          <p>
            {props.initialSection && props.initialSection !== "overview"
              ? `اختاري طلبًا لبدء مهمة «${guidance[props.initialSection].title}».`
              : "اختاري طلبًا لعرض تفاصيله أو ابحثي باسم العميلة."}
          </p>
        </div>
        <div className="ops-actions">
          {canAdd && (
            <button
              className="btn primary"
              onClick={() => open({ type: "order" })}
            >
              <Plus size={16} />
              إنشاء طلب
            </button>
          )}
          {canAdd && (
            <button
              className="btn secondary"
              onClick={() => open({ type: "customer" })}
            >
              <Users size={16} />
              إضافة عميل
            </button>
          )}
        </div>
      </section>
      <div className="ops-mode" role="group" aria-label="عرض مساحة العمل">
        <button
          className={`btn ${audience === "orders" ? "primary" : "secondary"}`}
          onClick={() => {
            setAudience("orders");
            setText("");
            setCustomerId(null);
          }}
        >
          الطلبات والمتابعة
        </button>
        <button
          className={`btn ${audience === "customers" ? "primary" : "secondary"}`}
          onClick={() => {
            setAudience("customers");
            setText("");
            setCustomerId(null);
            setSelected(null);
          }}
        >
          دليل العملاء
        </button>
      </div>
      {audience === "customers" ? (
        <section className="panel ops-customer-panel">
          <div className="ops-search">
            <Search size={16} />
            <input
              aria-label="بحث دليل العملاء"
              placeholder="اسم العميل، الهاتف أو المدينة"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </div>
          {customers.length ? (
            <div className="ops-customers">
              {customers.map((item) => (
                <article className="ops-customer" key={item.id}>
                  <h3>{item.name}</h3>
                  <p>
                    <bdi>{item.phone || "هاتف غير مسجل"}</bdi> ·{" "}
                    {item.city || "مدينة غير مسجلة"}
                  </p>
                  <div className="ops-actions">
                    <button
                      className="btn secondary"
                      onClick={() => open({ type: "statement", id: item.id })}
                    >
                      كشف حساب
                    </button>
                    <button
                      className="btn secondary"
                      onClick={() => {
                        setAudience("orders");
                        setText("");
                        setCustomerId(item.id);
                        setFilter("all");
                      }}
                    >
                      عرض طلبات العميل
                    </button>
                    {canAdd && (
                      <button
                        className="btn secondary"
                        onClick={() => open({ type: "customer", id: item.id })}
                      >
                        تعديل العميل
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <Empty
              title="لا يوجد عملاء مطابقون"
              text="غيّري البحث أو أضيفي عميلاً من الزر أعلاه."
            />
          )}
        </section>
      ) : (
        <div className={`ops-layout ${order ? "has-selection" : ""}`}>
          <section
            className="panel ops-queue"
            aria-label="قائمة متابعة الطلبات"
          >
            <div className="ops-queue-head">
              {customerId && (
                <button
                  className="btn secondary"
                  onClick={() => setCustomerId(null)}
                >
                  إلغاء تحديد العميل
                </button>
              )}
              <h3>
                الطلبات <span>({orders.length})</span>
              </h3>
              <div className="ops-search">
                <Search size={16} />
                <input
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  aria-label="بحث مركز التشغيل"
                  placeholder="رقم الطلب، العميل أو الهاتف"
                />
              </div>
              {delivery && groups.length > 0 && (
                <select
                  aria-label="تصفية حسب الشحنة"
                  value={batch}
                  onChange={(e) => setBatch(e.target.value)}
                >
                  <option value="">كل الشحنات</option>
                  {groups.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              )}
              <select
                aria-label="حالة طلبات التشغيل"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              >
                <option value="all">كل الحالات</option>
                <option value="pending">قيد التجهيز</option>
                <option value="shipping">في الشحن</option>
                <option value="completed">مكتمل</option>
                <option value="cancelled">ملغي</option>
              </select>
            </div>
            <div className="ops-order-list">
              {orders.length ? (
                orders.map((item) => (
                  <button
                    key={item.id}
                    className={`ops-order-row ${selected === item.id ? "selected" : ""}`}
                    aria-pressed={selected === item.id}
                    onClick={() => {
                      setSelected(item.id);
                      setSection(props.initialSection || "overview");
                    }}
                  >
                    <span className="ops-row-top">
                      <b dir="ltr">#AS-{item.number}</b>
                      <Badge status={item.status} />
                    </span>
                    <strong>
                      {customerNames.get(item.customerId) || "عميل غير متاح"}
                    </strong>
                    <span className="ops-muted">{item.product}</span>
                    {delivery && item.batch && (
                      <small>
                        الشحنة · <bdi>{item.batch}</bdi>
                      </small>
                    )}
                    <span className="ops-row-top">
                      <b>
                        {money(item.total)} {currencyLabel[item.currency]}
                      </b>
                      <small>{dateLabel(item.createdAt)}</small>
                    </span>
                  </button>
                ))
              ) : (
                <Empty
                  title="لا توجد طلبات مطابقة"
                  text="غيّري البحث أو الحالة؛ لم تُحذف أي بيانات."
                />
              )}
            </div>
          </section>
          <section className="panel ops-detail" aria-label="تفاصيل التشغيل">
            {!order ? (
              <Empty
                title={
                  selected ? "هذا الطلب لم يعد متاحًا" : "اختاري طلبًا للمتابعة"
                }
                text="ستظهر بيانات العميل والبنود والفاتورة والتحصيل ومراحل المتابعة هنا."
              />
            ) : (
              <>
                <header className="ops-detail-head">
                  <button
                    className="btn secondary ops-back"
                    onClick={() => setSelected(null)}
                  >
                    <ArrowRight size={16} />
                    قائمة الطلبات
                  </button>
                  <div className="ops-row-top">
                    <div>
                      <span className="ops-eyebrow">ملف الطلب</span>
                      <h2 dir="ltr">#AS-{order.number}</h2>
                    </div>
                    <Badge status={order.status} />
                  </div>
                  <p>
                    {customer?.name || "عميل غير متاح"} ·{" "}
                    <bdi>{customer?.phone || "هاتف غير مسجل"}</bdi> ·{" "}
                    {customer?.city || "مدينة غير مسجلة"}
                  </p>
                  <div className="ops-actions">
                    <button
                      className="btn secondary"
                      onClick={() => open({ type: "invoice", order })}
                    >
                      <FileText size={16} />
                      عرض الفاتورة
                    </button>
                    {canAdd && (
                      <button
                        className="btn secondary"
                        onClick={() => open({ type: "order", order })}
                      >
                        تعديل الطلب
                      </button>
                    )}
                    {canPay &&
                      order.status !== "cancelled" &&
                      remaining(order, data.payments) > 0 && (
                        <button
                          className="btn primary"
                          onClick={() => open({ type: "payment", order })}
                        >
                          <Wallet size={16} />
                          تسجيل دفعة
                        </button>
                      )}
                  </div>
                </header>
                <label className="compact-task">
                  قسم الطلب
                  <select
                    value={section}
                    onChange={(e) => {
                      const option = operationSections.find(
                        ([id]) => id === e.target.value,
                      );
                      if (option) setSection(option[0]);
                    }}
                  >
                    {operationSections.map(([id, label]) => (
                      <option key={id} value={id}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <div
                  className="ops-section-tabs"
                  role="group"
                  aria-label="أقسام ملف الطلب"
                >
                  {operationSections.map(([id, label]) => (
                    <button
                      key={id}
                      aria-pressed={section === id}
                      className={section === id ? "active" : ""}
                      onClick={() => setSection(id)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div
                  className="ops-section-body"
                  key={`${order.id}:${section}`}
                >
                  {section === "overview" ? (
                    <>
                      <div className="ops-facts">
                        <Fact
                          label="إجمالي الطلب"
                          value={`${money(order.total)} ${currencyLabel[order.currency]}`}
                        />
                        <Fact
                          label="المدفوع المسجل"
                          value={`${money(paidFor(order.id, data.payments))} ${currencyLabel[order.currency]}`}
                        />
                        <Fact
                          label="المتبقي المسجل"
                          value={`${money(remaining(order, data.payments))} ${currencyLabel[order.currency]}`}
                        />
                        <Fact
                          label="الدفعة / الشحنة"
                          value={order.batch || "غير محددة"}
                        />
                      </div>
                      <h3>بنود الطلب</h3>
                      <div className="ops-lines">
                        {order.items?.length ? (
                          order.items.map((item, index) => (
                            <article key={index}>
                              <Package size={18} />
                              <div>
                                <strong>{item.name}</strong>
                                <p>{item.details || "دون تفاصيل إضافية"}</p>
                                <small>
                                  الكمية: {item.quantity} · سعر الوحدة:{" "}
                                  {item.unitPrice === null
                                    ? "غير محدد"
                                    : `${money(item.unitPrice)} ${currencyLabel[order.currency]}`}
                                </small>
                              </div>
                            </article>
                          ))
                        ) : (
                          <article>
                            <Package size={18} />
                            <div>
                              <strong>{order.product}</strong>
                              <p>{order.details}</p>
                              <small>الكمية: {order.quantity}</small>
                            </div>
                          </article>
                        )}
                      </div>
                      <h3>خطوتك التالية</h3>
                      <div className="ops-next-actions">
                        <button onClick={() => setSection("pricing")}>
                          مراجعة التسعير
                        </button>
                        <button onClick={() => setSection("transfers")}>
                          متابعة التحصيل
                        </button>
                        <button onClick={() => setSection("shipping")}>
                          متابعة الشحن والتسليم
                        </button>
                      </div>
                      <p className="ops-note">
                        <ShieldCheck size={16} />
                        هذه بيانات الطلب الحالية. لا تستنتج الشاشة إنجاز الشراء
                        أو التسليم من وجود فاتورة أو دفعة.
                      </p>
                    </>
                  ) : (
                    <>
                      <h3>{guidance[section].title}</h3>
                      <p className="ops-muted">{guidance[section].text}</p>
                      {section === "purchase" && canManageWork(profile) && (
                        <button
                          className="btn primary"
                          onClick={
                            props.onOpenBag ??
                            (() =>
                              window.location.assign("/?workspace=purchase"))
                          }
                        >
                          عرض السلة المجمّعة
                        </button>
                      )}
                      <details className="task-guide">
                        <summary>خطوات العمل</summary>
                        <ol className="ops-steps">
                          {guidance[section].steps.map((step, index) => (
                            <li key={step}>
                              <span>{index + 1}</span>
                              {step}
                            </li>
                          ))}
                        </ol>
                      </details>
                      {section === "pricing" && (
                        <div className="ops-facts">
                          <Fact
                            label="السعر المسجل"
                            value={`${money(order.total)} ${currencyLabel[order.currency]}`}
                          />
                          <Fact
                            label="وضع التسعير"
                            value={
                              order.pricingMode === "per_item"
                                ? "حسب البنود"
                                : "سعر الطلب المسجل"
                            }
                          />
                        </div>
                      )}
                      {section === "invoices" && (
                        <button
                          className="btn secondary"
                          onClick={() => open({ type: "invoice", order })}
                        >
                          <FileText size={16} />
                          فتح الفاتورة الحالية
                        </button>
                      )}
                      {section === "transfers" && (
                        <div className="ops-receipts">
                          <h4>الدفعات المسجلة حاليًا</h4>
                          {data.payments
                            .filter((payment) => payment.orderId === order.id)
                            .map((payment) => (
                              <article key={payment.id}>
                                <b>
                                  {money(payment.amount)}{" "}
                                  {currencyLabel[order.currency]}
                                </b>
                                <span>{dateLabel(payment.createdAt)}</span>
                                <small>
                                  {payment.receipt
                                    ? "يوجد مرفق — افتحي الفاتورة للمراجعة"
                                    : "دون مرفق مسجل"}
                                </small>
                              </article>
                            ))}
                          {!data.payments.some(
                            (payment) => payment.orderId === order.id,
                          ) && <p>لا توجد دفعات مسجلة لهذا الطلب.</p>}
                        </div>
                      )}
                      <details className="ops-note">
                        <summary>نسخ ومشاركة تحديث الطلب مع العميلة</summary>
                        <p>
                          راجعي النص والمستلمة قبل الإرسال. لا يرسل النظام
                          واتساب آليًا، ولا نشارك التكلفة أو الربح الداخلي.
                        </p>
                        <CopyShare
                          share
                          text={`ASOOM — متابعة الطلب #AS-${order.number}\nالمنتج: ${order.product}\nالحالة المسجلة: ${{ pending: "قيد المتابعة", shipping: "قيد الشحن", completed: "مكتمل", cancelled: "ملغى" }[order.status]}\nراجعي رابط طلبك الخاص للاطلاع على الفاتورة المعتمدة والمدفوعات والتتبع. لا يُعد هذا النص إيصال دفع أو وعد وصول.`}
                          label="نسخ تحديث العميلة"
                        />
                      </details>
                      <EnginePanel
                        key={`${order.id}:${section}`}
                        orderId={order.id}
                        section={section}
                        port={port}
                      />
                    </>
                  )}
                </div>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="ops-fact">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function EnginePanel(props: {
  orderId: string;
  section: EngineSection;
  port?: OperationsPort;
}) {
  const [question, setQuestion] = useState("");
  const [submitted, setSubmitted] = useState("");
  return (
    <>
      {props.section === "advisor" && (
        <form
          className="ops-advisor-question"
          onSubmit={(event) => {
            event.preventDefault();
            if (props.port && question.trim()) setSubmitted(question.trim());
          }}
        >
          <label htmlFor="ops-advisor-question">
            ما الذي تريدين مراجعته في هذا الطلب؟
          </label>
          <textarea
            id="ops-advisor-question"
            maxLength={2000}
            required
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            placeholder="مثل: ما البيانات الناقصة قبل اتخاذ قرار بشأن هذا الطلب؟"
            disabled={!props.port}
          />
          <div className="ops-actions">
            <button
              className="btn secondary"
              type="submit"
              disabled={!props.port || !question.trim()}
            >
              طلب تحليل للقراءة فقط
            </button>
          </div>
          <small className="ops-muted">
            النطاق: الطلب المحدد فقط. لا إرسال رسائل أو إصدار فواتير أو تنفيذ
            توصيات تلقائيًا.
          </small>
        </form>
      )}
      <EnginePanelContent {...props} question={submitted} />
    </>
  );
}

function EnginePanelContent({
  orderId,
  section,
  port,
  question,
}: {
  orderId: string;
  section: EngineSection;
  port?: OperationsPort;
  question: string;
}) {
  const [recordText, setRecordText] = useState(""),
    [stage, setStage] = useState("");
  const [panel, setPanel] = useState<OperationPanel | null>(null),
    [loading, setLoading] = useState(false),
    [error, setError] = useState(""),
    [reload, setReload] = useState(0),
    [action, setAction] = useState<OperationAction | null>(null),
    [message, setMessage] = useState("");
  useEffect(() => {
    if (!port) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setPanel(null);
    setRecordText("");
    setStage("");
    setAction(null);
    port
      .load(
        orderId,
        section,
        controller.signal,
        question ? { question } : undefined,
      )
      .then((result) => {
        if (controller.signal.aborted) return;
        if (
          result.orderId !== orderId ||
          result.section !== section ||
          !result.revision
        )
          throw new Error("تعذر مطابقة بيانات المتابعة مع الطلب.");
        setPanel(result);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError(
            "تعذر تحميل بيانات المتابعة. تحققي من الاتصال والصلاحيات ثم أعيدي المحاولة.",
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [port, orderId, section, reload, question]);
  if (!port)
    return (
      <div className="ops-connection">
        <ShieldCheck size={20} />
        <div>
          <strong>بانتظار ربط المحرك المنجز</strong>
          <p>
            لا توجد بيانات محرك محمّلة هنا بعد. تظل الأدوات الأصلية أعلاه متاحة؛
            إجراءات الاعتماد والشراء والتسليم والرد لن تُفعّل قبل الربط المصرح به.
          </p>
        </div>
      </div>
    );
  if (loading)
    return (
      <p role="status" className="ops-note">
        <LoaderCircle size={16} />
        جارٍ تحميل بيانات المتابعة…
      </p>
    );
  if (error)
    return (
      <div className="ops-connection">
        {message && (
          <p role="status">
            {message} تعذر تحديث العرض بعد التأكيد؛ حدّثي بيانات المتابعة قبل أي
            إجراء جديد.
          </p>
        )}
        <p role="alert">{error}</p>
        <button
          className="btn secondary"
          onClick={() => setReload((value) => value + 1)}
        >
          <RefreshCw size={16} />
          إعادة المحاولة
        </button>
      </div>
    );
  if (!panel) return null;
  const isFlow = section === "shipping" || section === "returns";
  const labels: Record<string, string> = {
    received: "تم الاستلام",
    preparing: "قيد التجهيز",
    purchased: "تم الشراء",
    "in-parcel": "داخل الطرد",
    delivered: "تم التسليم",
    pending: "بانتظار المراجعة",
    approved: "معتمد",
    settled: "تمت التسوية",
  };
  const term = normalizeOrderSearch(recordText);
  const rows = isFlow
    ? panel.records.filter(
        (r) =>
          (!stage || r.status === stage) &&
          normalizeOrderSearch(
            [r.title, r.detail, r.id.slice(0, 8)].join(" "),
          ).includes(term),
      )
    : panel.records;
  function renderAction(item: OperationAction) {
    return (
      <div key={item.id}>
        <button
          className="btn secondary"
          disabled={!!item.disabledReason}
          onClick={() => {
            setMessage("");
            setAction(item);
          }}
        >
          {item.label}
        </button>
        {item.disabledReason && (
          <small className="ops-muted">{item.disabledReason}</small>
        )}
      </div>
    );
  }
  const linked = new Map<string, OperationAction[]>();
  const ids = new Set(panel.records.map((r) => r.id));
  const general = panel.actions.filter((a) => {
    if (!isFlow) return true;
    const match =
      /^(?:parcel\.(?:track|pack|deliver)|return\.(?:approve|settle)):(.+)$/.exec(
        a.id,
      );
    if (!match || !ids.has(match[1])) return true;
    linked.set(match[1], [...(linked.get(match[1]) || []), a]);
    return false;
  });
  return (
    <div className="ops-engine-panel">
      <div className="ops-row-top">
        <h4>{panel.title}</h4>
        <button
          className="btn secondary"
          aria-label="تحديث بيانات المتابعة"
          onClick={() => setReload((value) => value + 1)}
        >
          <RefreshCw size={15} />
        </button>
      </div>
      {panel.summary && <p>{panel.summary}</p>}

      {message && (
        <div className="ops-note">
          <p role="status">
            <Check size={16} />
            {message}
          </p>
          {message.match(/\/development\/request#token=[a-f0-9-]+/) && (
            <CopyShare
              text={
                new URL(
                  message.match(/\/development\/request#token=[a-f0-9-]+/)![0],
                  location.origin,
                ).href
              }
              label="نسخ رابط العميلة الخاص"
              share
              privateLink
            />
          )}
          {message.match(/صالح لخمس دقائق ولمرة واحدة: ([a-f0-9-]+)/) && (
            <CopyShare
              text={
                message.match(/صالح لخمس دقائق ولمرة واحدة: ([a-f0-9-]+)/)![1]
              }
              label="نسخ رمز الإقران"
            />
          )}
        </div>
      )}
      <div className="ops-facts">
        {panel.facts.map((fact, index) => (
          <Fact key={index} {...fact} />
        ))}
      </div>
      {isFlow && panel.records.length > 0 && (
        <div className="record-tools">
          <label>
            {section === "shipping"
              ? "بحث بالتتبع أو الناقل أو المنتج"
              : "بحث برقم المرتجع أو المنتج أو السبب"}
            <input
              className="task-input"
              type="search"
              value={recordText}
              onChange={(e) => setRecordText(e.target.value)}
            />
          </label>
          <label>
            حالة السجل
            <select
              className="task-input"
              value={stage}
              onChange={(e) => setStage(e.target.value)}
            >
              <option value="">كل الحالات</option>
              {Array.from(new Set(panel.records.map((r) => r.status))).map(
                (status) => (
                  <option value={status} key={status}>
                    {labels[status] || status}
                  </option>
                ),
              )}
            </select>
          </label>
          <span role="status">
            المعروض {rows.length} من {panel.records.length}
          </span>
          {(stage || recordText) && (
            <button
              className="btn secondary"
              onClick={() => {
                setStage("");
                setRecordText("");
              }}
            >
              مسح التصفية
            </button>
          )}
        </div>
      )}
      <div className="ops-records">
        {rows.map((record) => (
          <article key={record.id}>
            <div className="ops-row-top">
              <strong>{record.title}</strong>
              <span>
                {isFlow
                  ? labels[record.status] || record.status
                  : record.status}
              </span>
            </div>
            {section === "returns" && (
              <small>
                رقم المرتجع <bdi>{record.id.slice(0, 8)}</bdi>
              </small>
            )}
            <p>{record.detail}</p>
            {linked.has(record.id) && (
              <div className="ops-actions">
                {linked.get(record.id)?.map(renderAction)}
              </div>
            )}
            {record.evidenceId && (
              <ProofEvidence
                port={port}
                orderId={orderId}
                imageId={record.evidenceId}
              />
            )}
          </article>
        ))}
      </div>
      {!panel.records.length && (
        <p className="ops-muted">لا توجد سجلات في هذا القسم حتى الآن.</p>
      )}
      {/* The advisor is deliberately read-only, even if an adapter incorrectly offers actions. */}
      {section !== "advisor" && (
        <>
          <div className="ops-actions engine-buttons">
            {general
              .filter((a) => !a.id.startsWith("extension."))
              .map(renderAction)}
          </div>
          {general.some((a) => a.id.startsWith("extension.")) && (
            <details className="desktop-helper optional-tools">
              <summary>ربط إضافة الكمبيوتر</summary>
              {general
                .filter((a) => a.id.startsWith("extension."))
                .map(renderAction)}
            </details>
          )}
        </>
      )}
      {action && (
        <ActionDialog
          action={action}
          panel={panel}
          port={port}
          close={() => setAction(null)}
          done={(text) => {
            setAction(null);
            setMessage(text);
            setReload((value) => value + 1);
          }}
        />
      )}
    </div>
  );
}

function ActionDialog({
  action,
  panel,
  port,
  close,
  done,
}: {
  action: OperationAction;
  panel: OperationPanel;
  port: OperationsPort;
  close: () => void;
  done: (message: string) => void;
}) {
  const [values, setValues] = useState<Record<string, string>>({}),
    [confirmed, setConfirmed] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const lock = useRef(false),
    pending = useRef<{ fingerprint: string; operationId: string } | null>(null),
    uncertain = useRef(false);
  const safeClose = useCallback(() => {
    if (!lock.current) close();
  }, [close]);
  const attempt = async () => {
    if (lock.current || !confirmed) return;
    const fingerprint = JSON.stringify(values);
    if (!pending.current || pending.current.fingerprint !== fingerprint)
      pending.current = { fingerprint, operationId: crypto.randomUUID() };
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await port.execute({
        orderId: panel.orderId,
        section: panel.section,
        actionId: action.id,
        revision: panel.revision,
        operationId: pending.current.operationId,
        values,
      });
      if (result.confirmed !== true) throw new Error("UNCONFIRMED");
      done(result.message || "تم الحفظ.");
    } catch {
      uncertain.current = true;
      setError(
        "لم يصل تأكيد نهائي. لا تفترضي نجاح العملية. أعيدي المحاولة بنفس البيانات أو أغلقي وحدثي السجل للتحقق قبل إجراء جديد.",
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  return (
    <Modal title={action.label} onClose={safeClose}>
      <form
        className="ops-action-form"
        onSubmit={(e) => {
          e.preventDefault();
          void attempt();
        }}
      >
        {action.explanation && <p>{action.explanation}</p>}
        <fieldset disabled={busy || uncertain.current}>
          {action.fields.map((field) => (
            <label key={field.id}>
              {field.label}
              {field.kind === "select" ? (
                <select
                  aria-label={field.label}
                  required={field.required}
                  value={values[field.id] || ""}
                  onChange={(e) =>
                    setValues({ ...values, [field.id]: e.target.value })
                  }
                >
                  <option value="">اختاري…</option>
                  {field.options?.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              ) : field.kind === "textarea" ? (
                <textarea
                  aria-label={field.label}
                  maxLength={4000}
                  required={field.required}
                  value={values[field.id] || ""}
                  onChange={(e) =>
                    setValues({ ...values, [field.id]: e.target.value })
                  }
                />
              ) : (
                <input
                  aria-label={field.label}
                  maxLength={1000}
                  required={field.required}
                  value={values[field.id] || ""}
                  onChange={(e) =>
                    setValues({ ...values, [field.id]: e.target.value })
                  }
                />
              )}
            </label>
          ))}
        </fieldset>
        <label className="ops-confirm">
          <input
            type="checkbox"
            checked={confirmed}
            disabled={busy}
            onChange={(e) => setConfirmed(e.target.checked)}
          />
          <span>{action.confirmation}</span>
        </label>
        {error && <p role="alert">{error}</p>}

        <div className="ops-actions">
          <button
            type="submit"
            className="btn primary"
            disabled={busy || !confirmed}
          >
            {busy
              ? "جارٍ الحفظ…"
              : uncertain.current
                ? "إعادة المحاولة بنفس المرجع"
                : "تأكيد وإرسال"}
          </button>
          <button
            type="button"
            className="btn secondary"
            disabled={busy}
            onClick={close}
          >
            إغلاق
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Fetch via the existing authorized port; never put the original admin bearer token in a URL. */
function ProofEvidence({
  port,
  orderId,
  imageId,
}: {
  port: OperationsPort;
  orderId: string;
  imageId: string;
}) {
  const [url, setUrl] = useState(""),
    [error, setError] = useState(""),
    [requested, setRequested] = useState(false);
  useEffect(() => {
    if (!requested || !port.readEvidence) return;
    const controller = new AbortController();
    let objectUrl = "";
    port
      .readEvidence(orderId, imageId, controller.signal)
      .then((blob) => {
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setError("تعذر تحميل صورة الإثبات الخاصة؛ لم تُسجل دفعة من فتحها.");
          setRequested(false);
        }
      });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [requested, port, orderId, imageId]);
  return (
    <div>
      {error && <p role="status">{error}</p>}
      {url ? (
        <a href={url} target="_blank" rel="noreferrer">
          <img
            src={url}
            alt="صورة إثبات الحوالة — للمراجعة وليست دفعة معتمدة"
            style={{
              width: 220,
              maxWidth: "100%",
              height: 220,
              objectFit: "contain",
            }}
          />
        </a>
      ) : (
        <button
          className="btn secondary"
          disabled={requested || !port.readEvidence}
          onClick={() => {
            setError("");
            setRequested(true);
          }}
        >
          {requested ? "تحميل الإثبات الخاص…" : "عرض صورة الإثبات الخاصة"}
        </button>
      )}
    </div>
  );
}
