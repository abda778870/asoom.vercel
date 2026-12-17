"use client";
import { AccessEditor } from "./task-desk";
import RoleLibrary from "./role-library";
import { supabase } from "@/lib/supabase";
import { usePageFilter } from "./use-page-filter";
import ProductPhoto from "./product-photo";
import { TrashButton, canRecycle } from "./recycle-bin";
import {
  normalizeOrderSearch,
  queryOrders,
  type OrderSort,
} from "@/lib/order-query";
import "@/app/order-query.css";
import { canManageWork } from "@/lib/domain";
import { useRef, useState } from "react";
import {
  ArrowDownLeft,
  ArrowUpLeft,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Download,
  FileSpreadsheet,
  Filter,
  ImageOff,
  Layers3,
  MessageCircle,
  FileText,
  Package,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Shirt,
  Smartphone,
  Trash2,
  Users,
  Wallet,
} from "lucide-react";
import {
  Currency,
  currencyLabel,
  dateLabel,
  money,
  Order,
  paidFor,
  orderProductsText,
  remaining,
  Status,
  statusLabel,
  tagLabel,
  totals,
  whatsappLink,
} from "@/lib/domain";
import { ViewProps } from "./sales-app";
import {
  Amount,
  Avatar,
  Badge,
  CurrencySelect,
  Empty,
  ProductIcon,
  SectionHead,
  Toggle,
  ViewAll,
} from "./ui";
import EmailSettings from "./email-settings";
import AccountSecurity from "./account-security";
import LegacyLocalRecovery from "./legacy-local-recovery";
import { BRAND_NAME } from "@/lib/brand";
import TelegramSettings from "./telegram-settings";
import RecoverySettings from "./recovery-settings";
export function OrderTable(
  props: ViewProps & { orders: Order[]; compact?: boolean },
) {
  const { data, orders, open, mutate, notify, profile, compact } = props;
  return orders.length ? (
    <div className="table-scroll">
      <table className={`orders-table ${compact ? "compact" : ""}`}>
        <thead>
          <tr>
            <th>الطلب</th>
            <th>العميل</th>
            <th>القسم</th>
            <th>المبلغ الإجمالي</th>
            <th>المدفوع / المتبقي</th>
            <th>حالة الطلب</th>
            <th>الإجراءات</th>
          </tr>
        </thead>
        <tbody>
          {orders.map((o, i) => {
            const customer = data.customers.find((c) => c.id === o.customerId);
            const dept = data.departments.find((d) => d.id === o.departmentId);
            const cover =
              o.image || o.items?.find((item) => item.imageUrl)?.imageUrl;
            const paid = paidFor(o.id, data.payments),
              due = remaining(o, data.payments);
            return (
              <tr key={o.id}>
                <td data-label="الطلب">
                  <button
                    className="order-link"
                    onClick={() => open({ type: "invoice", order: o })}
                  >
                    {cover ? (
                      <img
                        className="product-thumb"
                        src={cover}
                        alt={o.product}
                      />
                    ) : (
                      <ProductIcon phone={dept?.kind === "phone"} />
                    )}
                    <span>
                      <b dir="ltr">#AS-{o.number}</b>
                      <small>{o.product}</small>
                    </span>
                  </button>
                </td>
                <td data-label="العميل">
                  <div className="table-customer">
                    <Avatar name={customer?.name || "عميل"} index={i} />
                    <div>
                      <b>{customer?.name}</b>
                      <small>{dateLabel(o.createdAt)}</small>
                    </div>
                  </div>
                </td>
                <td data-label="القسم">
                  <span
                    className={`department-tag ${dept?.kind === "phone" ? "blue" : "pink"}`}
                  >
                    {dept?.kind === "phone" ? (
                      <Smartphone size={12} />
                    ) : (
                      <Shirt size={12} />
                    )}{" "}
                    {dept?.name || "قسم"}
                  </span>
                </td>
                <td data-label="الإجمالي">
                  <Amount value={money(o.total)} currency={o.currency} />
                </td>
                <td data-label="المدفوع / المتبقي">
                  <div className="payment-split">
                    <span>
                      {money(paid)} <small>مدفوع</small>
                    </span>
                    <span className={due ? "due" : "settled"}>
                      {due ? (
                        `${money(due)} متبقي`
                      ) : (
                        <>
                          <Check size={11} />
                          مدفوع بالكامل
                        </>
                      )}
                    </span>
                  </div>
                </td>
                <td data-label="حالة الطلب">
                  <Badge status={o.status} />
                </td>
                <td data-label="الإجراءات">
                  <div className="table-actions">
                    <button
                      className="whatsapp-btn"
                      title="مشاركة الفاتورة كصورة"
                      aria-label={`مشاركة فاتورة ${o.number} كصورة`}
                      onClick={() => open({ type: "invoice", order: o })}
                    >
                      <MessageCircle size={17} />
                    </button>
                    <button
                      className="icon-btn invoice-view-btn"
                      title="عرض الفاتورة وتفاصيل الطلب"
                      aria-label={`عرض الطلب ${o.number}`}
                      onClick={() => open({ type: "invoice", order: o })}
                    >
                      <FileText size={18} />
                    </button>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  ) : (
    <Empty
      title="لا توجد طلبات بعد"
      action={
        (canManageWork(profile) || profile.permissions.add) && (
          <button
            className="btn primary"
            onClick={() =>
              open({ type: data.customers.length ? "order" : "customer" })
            }
          >
            <Plus size={16} />
            {data.customers.length ? "إضافة أول طلب" : "إضافة أول عميل"}
          </button>
        )
      }
    />
  );
}
function SearchField({
  value,
  onChange,
  placeholder = "ابحثي باسم العميل، رقم الطلب أو المنتج…",
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  return (
    <div className="search-field">
      <Search size={17} />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
      />
      {value && (
        <button onClick={() => onChange("")} aria-label="مسح البحث">
          ×
        </button>
      )}
    </div>
  );
}
export function OrdersView(
  props: ViewProps & {
    initialStatus?: string | null;
    cards?: boolean;
    selectedOrderId?: string | null;
  },
) {
  const { data } = props;
  const [q, setQ] = usePageFilter(props.profile?.id, "order-q", ""),
    [status, setStatus] = usePageFilter<string>(
      props.profile?.id,
      "order-status",
      props.initialStatus === "pending" || props.initialStatus === "shipping"
        ? props.initialStatus
        : "all",
    ),
    [dept, setDept] = usePageFilter(props.profile?.id, "dept", "all"),
    [page, setPage] = usePageFilter(props.profile?.id, "page", 1),
    [onlyDue, setOnlyDue] = usePageFilter(props.profile?.id, "due", false),
    [from, setFrom] = usePageFilter(props.profile?.id, "from", ""),
    [to, setTo] = usePageFilter(props.profile?.id, "to", ""),
    [sort, setSort] = usePageFilter<OrderSort>(
      props.profile?.id,
      "sort",
      "original",
    );
  const { orders: filtered, dateError } = queryOrders(
    data.orders,
    data.customers,
    data.payments,
    {
      text: q,
      status: status as Status | "all",
      department: dept,
      onlyDue,
      from,
      to,
      sort,
    },
  );
  const displayPage = Math.min(
    page,
    Math.max(1, Math.ceil(filtered.length / 8)),
  );
  const hasFilters = Boolean(
    q ||
    status !== "all" ||
    dept !== "all" ||
    onlyDue ||
    from ||
    to ||
    sort !== "original",
  );
  const reset = (fn: () => void) => {
    fn();
    setPage(1);
  };
  return (
    <>
      <section className="panel">
        <div className="list-toolbar">
          <SearchField
            value={q}
            placeholder="ابحثي بالعميل أو الهاتف أو AS-رقم الطلب أو تفاصيل المنتج…"
            onChange={(v) => reset(() => setQ(v))}
          />
          <select
            aria-label="تصفية حسب القسم"
            value={dept}
            onChange={(e) => reset(() => setDept(e.target.value))}
          >
            <option value="all">كل الأقسام</option>
            {data.departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          <button
            aria-pressed={onlyDue}
            className={`btn ${onlyDue ? "primary" : "secondary"}`}
            onClick={() => reset(() => setOnlyDue(!onlyDue))}
          >
            <Filter size={15} />
            غير المسدد
          </button>
        </div>
        <div className="list-tabs status-options">
          {["all", "pending", "shipping", "completed", "cancelled"].map((s) => (
            <button
              key={s}
              aria-pressed={status === s}
              className={status === s ? "active" : ""}
              onClick={() => reset(() => setStatus(s))}
            >
              {s === "all" ? "جميع الطلبات" : statusLabel[s as Status]}
              <span>
                {
                  data.orders.filter((o) => s === "all" || o.status === s)
                    .length
                }
              </span>
            </button>
          ))}
        </div>
        <details
          className="order-filters"
          open={props.cards ? undefined : true}
        >
          <summary>
            التاريخ وترتيب النتائج{hasFilters ? " · توجد تصفية" : ""}
          </summary>
          <div
            className="list-toolbar orders-query-toolbar"
            aria-label="خيارات البحث والتاريخ"
          >
            <label>
              من تاريخ (عدن)
              <input
                type="date"
                aria-label="الطلبات من تاريخ"
                value={from}
                max={to || undefined}
                onChange={(e) => reset(() => setFrom(e.target.value))}
              />
            </label>
            <label>
              إلى تاريخ (عدن)
              <input
                type="date"
                aria-label="الطلبات إلى تاريخ"
                value={to}
                min={from || undefined}
                onChange={(e) => reset(() => setTo(e.target.value))}
              />
            </label>
            <select
              aria-label="ترتيب الطلبات"
              value={sort}
              onChange={(e) =>
                reset(() => setSort(e.target.value as OrderSort))
              }
            >
              <option value="original">الترتيب الحالي</option>
              <option value="newest">الأحدث أولاً</option>
              <option value="oldest">الأقدم أولاً</option>
              <option value="number">رقم الطلب تنازلياً</option>
            </select>
            {hasFilters && (
              <button
                className="btn secondary"
                onClick={() => {
                  setQ("");
                  setStatus("all");
                  setDept("all");
                  setOnlyDue(false);
                  setFrom("");
                  setTo("");
                  setSort("original");
                  setPage(1);
                }}
              >
                مسح الفلاتر
              </button>
            )}
          </div>
        </details>
        {dateError && (
          <p role="alert" className="form-error">
            {dateError}
          </p>
        )}
        {filtered.length === 0 && data.orders.length > 0 ? (
          <Empty
            title="لا توجد طلبات مطابقة"
            text="جرّبي تغيير البحث أو التاريخ أو مسح الفلاتر. لم تُحذف أي طلبات."
          />
        ) : props.cards && filtered.length > 0 ? (
          <div className="order-card-list" aria-label="قائمة الطلبات">
            {filtered
              .slice((displayPage - 1) * 8, displayPage * 8)
              .map((order) => (
                <button
                  type="button"
                  className="order-summary-card"
                  key={order.id}
                  data-order-id={order.id}
                  aria-pressed={props.selectedOrderId === order.id}
                  onClick={() => props.open({ type: "invoice", order })}
                >
                  <div>
                    <strong>
                      <bdi>AS-{order.number}</bdi>
                    </strong>
                    <Badge status={order.status} />
                  </div>
                  <h3>
                    {data.customers.find((c) => c.id === order.customerId)
                      ?.name || "عميلة غير متاحة"}
                  </h3>
                  <div className="order-preview">
                    <ProductPhoto
                      src={
                        order.image ||
                        order.items?.find((item) => item.imageUrl)?.imageUrl
                      }
                      name={order.product}
                    />
                    <p>{order.product}</p>
                  </div>
                  <footer>
                    <span>
                      {money(order.total)} {currencyLabel[order.currency]}
                    </span>
                    <small>فتح ملف الطلب</small>
                  </footer>
                </button>
              ))}
          </div>
        ) : (
          <OrderTable
            {...props}
            orders={filtered.slice((displayPage - 1) * 8, displayPage * 8)}
          />
        )}
        <div className="pagination">
          <span>
            عرض{" "}
            {filtered.length
              ? Math.min((displayPage - 1) * 8 + 1, filtered.length)
              : 0}
            –{Math.min(displayPage * 8, filtered.length)} من {filtered.length}{" "}
            طلب
          </span>
          <div>
            <button
              disabled={displayPage <= 1}
              onClick={() => setPage(displayPage - 1)}
              aria-label="الصفحة السابقة"
            >
              <ChevronRight size={17} />
            </button>
            <span>
              {displayPage} / {Math.max(1, Math.ceil(filtered.length / 8))}
            </span>
            <button
              disabled={displayPage * 8 >= filtered.length}
              onClick={() => setPage(displayPage + 1)}
              aria-label="الصفحة التالية"
            >
              <ChevronLeft size={17} />
            </button>
          </div>
        </div>
      </section>
    </>
  );
}
export function CustomersView(props: ViewProps) {
  const { data, open } = props;
  const [q, setQ] = usePageFilter(props.profile?.id, "clients-q", ""),
    [tag, setTag] = usePageFilter(props.profile?.id, "tag", "all");
  const customers = data.customers.filter(
    (c) =>
      (tag === "all" || c.tag === tag) &&
      normalizeOrderSearch(`${c.name} ${c.phone} ${c.city}`).includes(
        normalizeOrderSearch(q),
      ),
  );
  return (
    <>
      <div className="view-toolbar">
        <SearchField
          value={q}
          onChange={setQ}
          placeholder="ابحثي باسم العميل أو رقم الهاتف…"
        />
        <select
          value={tag}
          onChange={(e) => setTag(e.target.value)}
          aria-label="تصنيف العميل"
        >
          <option value="all">كل التصنيفات</option>
          {Object.entries(tagLabel).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        {(canManageWork(props.profile) || props.profile.permissions.add) && (
          <button
            className="btn primary"
            onClick={() => open({ type: "customer" })}
          >
            <Plus size={17} />
            إضافة عميل
          </button>
        )}
      </div>
      <div className="customer-grid">
        {customers.map((c, i) => {
          const orders = data.orders.filter(
            (o) => o.customerId === c.id && o.status !== "cancelled",
          );
          return (
            <article className="panel customer-card" key={c.id}>
              <div className="customer-card-top">
                <Avatar name={c.name} index={i} />
                <span className={`customer-tag ${c.tag}`}>
                  <i />
                  {tagLabel[c.tag]}
                </span>
              </div>
              <h3>{c.name}</h3>
              <p>
                {c.city || "لم يحدد العنوان"} <span>·</span>{" "}
                <b dir="ltr">+{c.phone}</b>
              </p>
              <div className="customer-totals">
                <div>
                  <span>عدد الطلبات</span>
                  <strong>{orders.length}</strong>
                </div>
                <div>
                  <span>المبالغ المتبقية</span>
                  {(["SAR", "YER", "USD"] as Currency[]).map((cur) => {
                    const due = orders
                      .filter((o) => o.currency === cur)
                      .reduce((s, o) => s + remaining(o, data.payments), 0);
                    return due > 0 ? (
                      <strong key={cur}>
                        {money(due)} <small>{currencyLabel[cur]}</small>
                      </strong>
                    ) : null;
                  })}
                  {orders.every((o) => remaining(o, data.payments) === 0) && (
                    <strong className="green-text">لا توجد مستحقات</strong>
                  )}
                </div>
              </div>
              <TrashButton
                props={props}
                kind="customer"
                id={c.id}
                title={`العميل ${c.name}`}
              />
              <div className="customer-card-actions">
                <button
                  className="btn secondary"
                  onClick={() => open({ type: "statement", id: c.id })}
                >
                  كشف حساب
                </button>
                {props.onOpenCustomer && (
                  <button
                    className="btn primary"
                    onClick={() => props.onOpenCustomer?.(c.id)}
                  >
                    ملف العميلة
                  </button>
                )}
                {(canManageWork(props.profile) ||
                  props.profile.permissions.add) && (
                  <button
                    className="btn secondary"
                    onClick={() => open({ type: "customer", id: c.id })}
                  >
                    تعديل البيانات
                  </button>
                )}
                <a
                  className="btn whatsapp"
                  target="_blank"
                  rel="noreferrer"
                  href={whatsappLink(
                    c.phone,
                    `مرحباً ${c.name}، معك ${BRAND_NAME} 💜`,
                  )}
                >
                  <MessageCircle size={16} />
                  واتساب
                </a>
              </div>
            </article>
          );
        })}
      </div>
      {!customers.length && (
        <Empty
          title={
            data.customers.length
              ? "لم نجد عملاء مطابقين"
              : "قائمة العملاء فارغة"
          }
          text={
            data.customers.length
              ? "جرّبي تغيير البحث أو التصنيف"
              : canManageWork(props.profile) || props.profile.permissions.add
                ? "أضيفي أول عميلة لبدء تسجيل الطلبات."
                : "لا توجد عميلات للعرض."
          }
        />
      )}
    </>
  );
}
export function PaymentsView(props: ViewProps) {
  const { data, currency, setCurrency, open, profile } = props;
  const [tab, setTab] = useState("payments");
  const stats = totals(data, currency);
  const [query, setQuery] = useState("");
  const byId = new Map(data.orders.map((o) => [o.id, o]));
  const names = new Map(data.customers.map((c) => [c.id, c.name]));
  const term = normalizeOrderSearch(query);
  const [receipts, setReceipts] = useState("all");
  const balances =
    tab === "balances"
      ? queryOrders(
          data.orders.filter(
            (o) => o.currency === currency && o.status !== "cancelled",
          ),
          data.customers,
          data.payments,
          { text: query, onlyDue: true, sort: "oldest" },
        )
          .orders.map((order) => ({
            order,
            due: remaining(order, data.payments),
          }))
          .filter((row) => Number(row.due.toFixed(2)) > 0)
      : [];
  const payments = data.payments.filter((p) => {
    const o = byId.get(p.orderId);
    return (
      o?.currency === currency &&
      (receipts === "all" || Boolean(p.receipt) === (receipts === "with")) &&
      normalizeOrderSearch(
        `${o.number} ${names.get(o.customerId) || ""}`,
      ).includes(term)
    );
  });
  return (
    <>
      <div className="view-toolbar">
        <CurrencySelect value={currency} onChange={setCurrency} />
        <div className="button-row">
          {canManageWork(profile) && (
            <button
              className="btn secondary"
              onClick={() => open({ type: "expense" })}
            >
              <Plus size={16} />
              تسجيل مصروف
            </button>
          )}
          {(canManageWork(profile) || profile.permissions.payment) && (
            <button
              className="btn primary"
              onClick={() => open({ type: "payment" })}
            >
              <Plus size={16} />
              تسجيل دفعة
            </button>
          )}
        </div>
      </div>
      <div className="financial-grid">
        {[
          {
            name: "إجمالي التحصيل",
            value: stats.paid,
            tone: "green",
            icon: Wallet,
          },
          {
            name: "متبقي على العملاء",
            value: stats.due,
            tone: "orange",
            icon: CreditCard,
          },
          {
            name: "المصاريف الجانبية",
            value: stats.expenses,
            tone: "purple",
            icon: ArrowUpLeft,
          },
        ]
          .filter(
            (item) =>
              item.name !== "المصاريف الجانبية" ||
              canManageWork(profile) ||
              profile.permissions.profit,
          )
          .map((item) => (
            <article key={item.name} className={`stat-card ${item.tone}`}>
              <div className="stat-top">
                <span>{item.name}</span>
                <span className="stat-icon">
                  <item.icon size={22} />
                </span>
              </div>
              <div className="stat-value">
                {money(item.value)}
                <small>{currencyLabel[currency]}</small>
              </div>
            </article>
          ))}
      </div>
      <section className="panel">
        <div className="list-tabs">
          <button
            className={tab === "payments" ? "active" : ""}
            onClick={() => setTab("payments")}
          >
            سجل الدفعات <span>{payments.length}</span>
          </button>
          <button
            className={tab === "balances" ? "active" : ""}
            aria-pressed={tab === "balances"}
            onClick={() => setTab("balances")}
          >
            المبالغ المتبقية
          </button>
          {canManageWork(profile) && (
            <button
              className={tab === "expenses" ? "active" : ""}
              onClick={() => setTab("expenses")}
            >
              المصروفات
            </button>
          )}
        </div>
        {tab === "payments" && (
          <div className="list-toolbar">
            <SearchField
              value={query}
              onChange={setQuery}
              placeholder="بحث الدفعات باسم العميلة أو رقم الطلب"
            />
            <select
              className="task-input"
              aria-label="سند الدفعة"
              value={receipts}
              onChange={(e) => setReceipts(e.target.value)}
            >
              <option value="all">كل الدفعات</option>
              <option value="with">مع سند</option>
              <option value="without">بدون سند</option>
            </select>
            <span role="status">عدد الدفعات المعروضة {payments.length}</span>
          </div>
        )}
        {tab === "balances" ? (
          <section className="due-list" aria-label="متابعة التحصيل">
            <SearchField
              value={query}
              onChange={setQuery}
              placeholder="بحث بالاسم أو الهاتف أو رقم الطلب"
            />
            <p role="status">
              المتبقي في النتائج · {balances.length} طلب ·{" "}
              <bdi>
                {money(balances.reduce((sum, row) => sum + row.due, 0))}{" "}
                {currencyLabel[currency]}
              </bdi>
            </p>
            {!balances.length && (
              <Empty title="لا توجد مستحقات مطابقة بهذه العملة" />
            )}
            {balances.map(({ order, due }) => (
              <article className="task-line" key={order.id}>
                <div>
                  <strong>
                    {names.get(order.customerId)} ·{" "}
                    <bdi>#AS-{order.number}</bdi>
                  </strong>
                  <small>
                    {dateLabel(order.createdAt)} · {statusLabel[order.status]}
                  </small>
                </div>
                <strong>
                  المتبقي{" "}
                  <bdi>
                    {money(due)} {currencyLabel[currency]}
                  </bdi>
                </strong>
                <div className="button-row">
                  <button
                    className="btn secondary"
                    onClick={() => open({ type: "invoice", order })}
                  >
                    الفاتورة
                  </button>
                  {(canManageWork(profile) || profile.permissions.payment) && (
                    <button
                      className="btn primary"
                      onClick={() => open({ type: "payment", order })}
                    >
                      تسجيل دفعة
                    </button>
                  )}
                </div>
              </article>
            ))}
          </section>
        ) : tab === "payments" ? (
          payments.length ? (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>الطلب</th>
                    <th>العميل</th>
                    <th>المبلغ</th>
                    <th>التاريخ</th>
                    <th>بواسطة</th>
                    <th>السند</th>
                    {canRecycle(profile, "payment") && <th>الإجراءات</th>}
                  </tr>
                </thead>
                <tbody>
                  {payments.map((p) => {
                    const o = byId.get(p.orderId)!;
                    return (
                      <tr key={p.id}>
                        <td>
                          <button
                            className="text-btn"
                            onClick={() => open({ type: "invoice", order: o })}
                          >
                            #AS-{o.number}
                          </button>
                        </td>
                        <td>
                          {
                            data.customers.find((c) => c.id === o.customerId)
                              ?.name
                          }
                        </td>
                        <td className="green-text">
                          + {money(p.amount)} {currencyLabel[currency]}
                        </td>
                        <td>{dateLabel(p.createdAt)}</td>
                        <td>{p.createdBy}</td>
                        <td>
                          {p.receipt ? (
                            <a
                              href={p.receipt}
                              target="_blank"
                              rel="noreferrer"
                              className="text-btn"
                            >
                              عرض السند <ArrowUpLeft size={14} />
                            </a>
                          ) : (
                            <span className="muted">بدون سند</span>
                          )}
                        </td>
                        {canRecycle(profile, "payment") && (
                          <td>
                            <TrashButton
                              props={props}
                              kind="payment"
                              id={p.id}
                              title={`دفعة الطلب #AS-${o.number}`}
                            />
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty
              title={
                term ? "لا توجد دفعات مطابقة" : "لا توجد دفعات بهذه العملة"
              }
            />
          )
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>المصروف</th>
                  <th>المبلغ</th>
                  <th>التاريخ</th>
                  <th>بواسطة</th>
                  {canRecycle(profile, "expense") && <th>الإجراءات</th>}
                </tr>
              </thead>
              <tbody>
                {data.expenses
                  .filter((e) => e.currency === currency)
                  .map((e) => (
                    <tr key={e.id}>
                      <td>{e.title}</td>
                      <td>
                        {money(e.amount)} {currencyLabel[currency]}
                      </td>
                      <td>{dateLabel(e.createdAt)}</td>
                      <td>{e.createdBy}</td>
                      {canRecycle(profile, "expense") && (
                        <td>
                          <TrashButton
                            props={props}
                            kind="expense"
                            id={e.id}
                            title={`المصروف ${e.title}`}
                          />
                        </td>
                      )}
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
export function BatchesView(props: ViewProps & { isolated?: boolean }) {
  const { data, mutate, notify } = props;
  const [busy, setBusy] = useState("");
  const [query, setQuery] = useState("");
  const grouped = new Map<string, Order[]>();
  const names = new Map(data.customers.map((c) => [c.id, c.name]));
  for (const o of data.orders) {
    if (!o.batch) continue;
    const key = JSON.stringify([o.departmentId, o.batch]);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key)!.push(o);
  }
  const term = normalizeOrderSearch(query);
  const batches = Array.from(grouped).filter(
    ([, orders]) =>
      !term ||
      orders.some((o) =>
        normalizeOrderSearch(
          `${o.batch} ${o.number} ${names.get(o.customerId) || ""}`,
        ).includes(term),
      ),
  );
  return (
    <>
      <div className="info-banner">
        <Layers3 size={20} />
        <div>
          <strong>شحنة واحدة، تحديث واحد.</strong>
          <p>
            {props.isolated
              ? "في المعاينة يمكنك مراجعة الشحنة وفواتيرها. تحديث الحالة الجماعي غير متاح هنا."
              : "راجعي الطلبات قبل تغيير الحالة. التحديث يشمل كل طلبات الدفعة في القسم نفسه."}
          </p>
        </div>
      </div>
      <div className="list-toolbar">
        <SearchField
          value={query}
          onChange={setQuery}
          placeholder="رقم الدفعة أو الطلب أو اسم العميلة"
        />
        <span role="status">عدد الشحنات {batches.length}</span>
      </div>
      <div className="batch-grid">
        {batches.map(([key, orders]) => {
          const { departmentId, batch } = orders[0];
          const statuses = Array.from(new Set(orders.map((o) => o.status)));
          return (
            <section key={key} className="panel batch-card">
              <div className="batch-head">
                <span className="batch-icon">
                  <Layers3 size={25} />
                </span>
                <div>
                  <h3 dir="ltr">{batch}</h3>
                  <p>
                    {data.departments.find((d) => d.id === departmentId)?.name}{" "}
                    · {orders.length} طلبات
                  </p>
                </div>
                {statuses.length === 1 ? (
                  <Badge status={statuses[0]} />
                ) : (
                  <span className="badge pending">حالات متعددة</span>
                )}
              </div>
              <div className="batch-customers">
                {orders.slice(0, 6).map((o, i) => (
                  <Avatar
                    key={o.id}
                    name={
                      data.customers.find((c) => c.id === o.customerId)?.name ||
                      "عميل"
                    }
                    index={i}
                  />
                ))}
                <span>
                  عدد العميلات {new Set(orders.map((o) => o.customerId)).size}
                </span>
              </div>
              <div className="batch-progress">
                <span
                  style={{
                    width: `${(orders.filter((o) => o.status === "completed").length / orders.length) * 100}%`,
                  }}
                />
              </div>
              <div className="batch-detail">
                <span>تم التسليم</span>
                <strong>
                  {orders.filter((o) => o.status === "completed").length} /{" "}
                  {orders.length}
                </strong>
              </div>
              <details className="batch-review">
                <summary>مراجعة طلبات الشحنة ({orders.length})</summary>
                {orders.map((o) => (
                  <button
                    key={o.id}
                    type="button"
                    onClick={() => props.open({ type: "invoice", order: o })}
                  >
                    <bdi>#AS-{o.number}</bdi> {names.get(o.customerId)} ·{" "}
                    {statusLabel[o.status]}
                  </button>
                ))}
              </details>
              {!props.isolated &&
                (canManageWork(props.profile) ||
                  props.profile.permissions.add) && (
                  <label>
                    تحديث حالة كل الطلبات
                    <select
                      disabled={Boolean(busy)}
                      value=""
                      onChange={async (e) => {
                        if (!e.target.value) return;
                        if (
                          !confirm(
                            `تحديث ${orders.length} طلبات في الدفعة ${batch} إلى ${statusLabel[e.target.value as Status]}؟`,
                          )
                        )
                          return;
                        setBusy(key);
                        try {
                          await mutate("batch", {
                            batch,
                            departmentId,
                            status: e.target.value,
                          });
                          notify("تم تحديث جميع طلبات الدفعة");
                        } catch (e) {
                          notify((e as Error).message);
                        } finally {
                          setBusy("");
                        }
                      }}
                    >
                      <option value="">اختاري الحالة الجديدة</option>
                      {Object.entries(statusLabel).map(([s, l]) => (
                        <option value={s} key={s}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
            </section>
          );
        })}
      </div>
      {!batches.length && (
        <Empty
          title={term ? "لا توجد شحنات مطابقة" : "لا توجد شحنات مجمعة"}
          text={
            term
              ? "جرّبي رقم الطلب أو اسم العميلة"
              : "أضيفي رقم دفعة إلى طلبات شي إن لتجميعها هنا"
          }
        />
      )}
    </>
  );
}
export function downloadFile(
  name: string,
  text: string,
  type = "application/json",
) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function ReportsView(props: ViewProps) {
  const { data, profile, notify } = props;
  const [period, setPeriod] = useState("all");
  const [scope, setScope] = useState("all");
  const [status, setStatus] = useState("all");
  const [author, setAuthor] = useState("all");
  const filtered = data.orders.filter(
    (o) =>
      (status === "all" || o.status === status) &&
      (author === "all" || o.createdBy === author),
  );
  const included = filtered.filter(
    (o) => scope === "all" || o.currency === scope,
  );
  const since =
    period === "all" ? undefined : Date.now() - Number(period) * 86400000;
  const canProfit = canManageWork(profile) || profile.permissions.profit;
  const exportCsv = () => {
    const rows = [
      [
        "رقم الطلب",
        "العميل",
        "المنتج",
        "العملة",
        "الإجمالي",
        "المدفوع",
        "المتبقي",
        "فائض الطلب",
        ...(canProfit ? ["التكلفة"] : []),
        "الحالة",
        "التاريخ",
      ],
      ...included
        .filter((o) => !since || new Date(o.createdAt).getTime() >= since)
        .map((o) => [
          o.number,
          data.customers.find((c) => c.id === o.customerId)?.name,
          orderProductsText(o),
          o.currency,
          o.total,
          paidFor(o.id, data.payments),
          remaining(o, data.payments),
          Math.max(
            0,
            Number((paidFor(o.id, data.payments) - o.total).toFixed(2)),
          ),
          ...(canProfit ? [o.cost ?? "غير محدد"] : []),
          statusLabel[o.status],
          o.createdAt.slice(0, 10),
        ]),
    ];
    const safe = (x: unknown) => {
      let s = String(x ?? "");
      if (/^\s*[=+@\-\t\r]/.test(s)) s = `'${s}`;
      return `"${s.replaceAll('"', '""')}"`;
    };
    downloadFile(
      `asoom-report-${new Date().toISOString().slice(0, 10)}.csv`,
      "\ufeff" + rows.map((row) => row.map(safe).join(",")).join("\r\n"),
      "text/csv;charset=utf-8",
    );
    notify("تم تصدير التقرير بنجاح");
  };
  return (
    <>
      <div className="view-toolbar report-tools">
        <div className="info-inline">
          <ShieldCheck size={19} />
          كل عملة مستقلة · عدد طلبات الفترة{" "}
          {
            included.filter(
              (o) => !since || new Date(o.createdAt).getTime() >= since,
            ).length
          }
        </div>
        <div className="button-row">
          <select
            aria-label="حالة الطلب في التقرير"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="all">كل الحالات</option>
            {Object.entries(statusLabel).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
          {canManageWork(profile) && (
            <select
              aria-label="منشئ الطلب"
              value={author}
              onChange={(e) => setAuthor(e.target.value)}
            >
              <option value="all">كل الموظفين</option>
              {data.profiles
                .filter((p) => data.orders.some((o) => o.createdBy === p.id))
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
          )}
          <select
            aria-label="عملة التقرير"
            value={scope}
            onChange={(e) => setScope(e.target.value)}
          >
            <option value="all">كل العملات</option>
            {(["SAR", "YER", "USD"] as Currency[]).map((c) => (
              <option value={c} key={c}>
                {currencyLabel[c]} · {c}
              </option>
            ))}
          </select>
          <select
            aria-label="فترة التقرير"
            value={period}
            onChange={(e) => setPeriod(e.target.value)}
          >
            <option value="all">كل الفترات</option>
            <option value="30">آخر 30 يوماً</option>
            <option value="7">آخر 7 أيام</option>
          </select>
          <button className="btn primary" onClick={exportCsv}>
            <FileSpreadsheet size={17} />
            تنزيل التقرير بصيغة CSV
          </button>
        </div>
      </div>
      {(status !== "all" || author !== "all") && (
        <p role="status" className="form-note">
          يعرض التقرير الطلبات المطابقة فقط. أخفينا المصاريف وصافي الربح لأن
          مصاريف المتجر غير موزعة على هذه الطلبات.{" "}
          <button
            className="text-btn"
            onClick={() => {
              setStatus("all");
              setAuthor("all");
            }}
          >
            مسح فلاتر الطلبات
          </button>
        </p>
      )}
      <div className="report-grid">
        {(["SAR", "YER", "USD"] as Currency[])
          .filter((c) => scope === "all" || c === scope)
          .map((cur) => {
            const s = totals({ ...data, orders: filtered }, cur, since);
            return (
              <section className="panel report-card" key={cur}>
                <div className="report-currency">
                  <span>
                    {cur === "SAR" ? "🇸🇦" : cur === "YER" ? "🇾🇪" : "💵"}
                  </span>
                  <div>
                    <h3>
                      {cur === "SAR"
                        ? "الريال السعودي"
                        : cur === "YER"
                          ? "الريال اليمني"
                          : "الدولار الأمريكي"}
                    </h3>
                    <small>
                      {cur} · {s.count} طلبات
                    </small>
                  </div>
                </div>
                <div className="report-total">
                  <span>إجمالي المبيعات</span>
                  <strong>
                    {money(s.sales)} <small>{currencyLabel[cur]}</small>
                  </strong>
                </div>
                <div className="report-rows">
                  <div>
                    <span>تم تحصيله</span>
                    <b className="green-text">{money(s.paid)}</b>
                  </div>
                  <div>
                    <span>مستحق على العملاء</span>
                    <b className="orange-text">{money(s.due)}</b>
                  </div>
                  <div>
                    <span>فائض الطلبات</span>
                    <b>{money(s.credit)}</b>
                  </div>
                  <div>
                    {canProfit && status === "all" && author === "all" && (
                      <>
                        <span>المصاريف الجانبية</span>
                        <b>{money(s.expenses)}</b>
                      </>
                    )}
                  </div>
                  {canProfit && status === "all" && author === "all" && (
                    <div className="profit-row">
                      <span>صافي الربح التعاقدي</span>
                      <b>
                        {money(s.profit)} {currencyLabel[cur]}
                      </b>
                    </div>
                  )}
                </div>
                {s.unknownCosts > 0 && canProfit && (
                  <p className="form-note">
                    الربح لا يشمل {s.unknownCosts} طلبات لم تُحدّد تكلفتها.
                  </p>
                )}
              </section>
            );
          })}
      </div>
      <div className="info-banner">
        <FileSpreadsheet size={23} />
        <div>
          <strong>صورة أوضح لأعمالك</strong>
          <p>
            يشمل ملف التصدير الطلبات الملغاة مع حالتها، وتستبعدها مؤشرات
            المبيعات. الربح التعاقدي = قيمة الطلبات غير الملغاة ذات التكلفة
            المحددة − تكلفتها − المصاريف. لا يمثّل السيولة النقدية. التحصيل
            والمتبقي للطلبات المنشأة خلال الفترة المختارة.
          </p>
        </div>
      </div>
    </>
  );
}
export function ActivityView(props: ViewProps) {
  const { data } = props;
  const [q, setQ] = useState("");
  const activities = data.activities.filter((a) =>
    `${a.user} ${a.text}`.includes(q),
  );
  return (
    <section className="panel">
      <div className="info-banner activity-delete-note">
        <p>
          زر «حذف» ينقل النشاط إلى سلة المحذوفات دون حذف الطلب أو الدفعة
          الأصلية. حذف النشاط لإدارة النظام فقط، وسجلات «حماية السلة» محفوظة ولا
          يمكن حذفها.
        </p>
      </div>
      <div className="list-toolbar">
        <SearchField
          value={q}
          onChange={setQ}
          placeholder="ابحثي في النشاطات أو باسم الموظفة…"
        />
        <span className="muted">{activities.length} عملية مسجلة</span>
      </div>
      <div className="timeline">
        {activities.map((a) => (
          <div key={a.id} className="timeline-item">
            <span className={`activity-icon ${a.kind}`}>
              {a.kind === "payment" ? (
                <Wallet size={19} />
              ) : a.kind === "order" ? (
                <Package size={19} />
              ) : (
                <Settings size={19} />
              )}
            </span>
            <div>
              <p>
                <strong>{a.user}</strong> {a.text}
              </p>
              <small>
                {new Intl.DateTimeFormat("ar", {
                  dateStyle: "full",
                  timeStyle: "short",
                  timeZone: "Asia/Aden",
                }).format(new Date(a.createdAt))}
              </small>
            </div>
            {!a.protected && (
              <TrashButton
                props={props}
                kind="activity"
                id={a.id}
                title="سجل النشاط"
              >
                حذف
              </TrashButton>
            )}
            <span className="timeline-badge">
              {a.protected
                ? "حماية السلة"
                : a.kind === "payment"
                  ? "عملية مالية"
                  : a.kind === "order"
                    ? "طلب جديد"
                    : "تحديث"}
            </span>
          </div>
        ))}
      </div>
      {!activities.length && (
        <Empty
          title={
            data.activities.length ? "لا يوجد نشاط مطابق" : "لا توجد نشاطات بعد"
          }
          text="ستظهر هنا العمليات التي تنفذها أنت وفريقك."
        />
      )}
    </section>
  );
}
export function SettingsView(props: ViewProps & { onInstall: () => void }) {
  const { data, profile, open, mutate, notify, onInstall } = props;
  const [tab, setTab] = useState("general");
  const removalLock = useRef(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const tabs =
    profile.role === "admin"
      ? [
          ["general", "عام"],
          ["email", "بريد النظام"],
          ["departments", "الأقسام"],
          ["team", "فريق العمل"],
          ["backup", "النسخ الاحتياطي"],
        ]
      : canManageWork(profile)
        ? [
            ["general", "عام"],
            ["departments", "الأقسام"],
          ]
        : [["general", "عام"]];
  return (
    <section className="panel settings-panel">
      <div className="list-tabs">
        {tabs.map(([id, label]) => (
          <button
            key={id}
            className={tab === id ? "active" : ""}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="settings-content">
        {tab === "email" && profile.role === "admin" ? (
          <EmailSettings />
        ) : tab === "general" ? (
          <>
            <div className="settings-profile">
              <Avatar name={profile.name} />
              <div>
                <h2>{profile.name}</h2>
                <p>
                  {profile.role === "admin"
                    ? "مالكة المساحة · جميع الصلاحيات"
                    : "موظفة مبيعات"}{" "}
                  <span dir="ltr">@{profile.username}</span>
                </p>
              </div>
              <ShieldCheck size={28} />
            </div>
            <div className="setting-row">
              <div>
                <h4>تثبيت ASOOM WORLDS</h4>
                <p>تجربة أقرب إليك، مباشرة من شاشتك الرئيسية.</p>
              </div>
              <button className="btn secondary" onClick={onInstall}>
                <Download size={16} />
                تثبيت التطبيق
              </button>
            </div>
            <div className="setting-row">
              <div>
                <h4>لغة النظام</h4>
                <p>العربية · اتجاه من اليمين إلى اليسار · توقيت عدن (UTC+3)</p>
              </div>
              <span className="badge completed">العربية</span>
            </div>
            <div className="setting-row">
              <div>
                <h4>حالة الاتصال</h4>
                <p>
                  تم تحميل مساحة حسابك من Supabase. السجلات والحسابات فيها فقط،
                  والمرفقات في تليجرام. لا تُحفظ العمليات دون اتصال، ولا ننتقل
                  إلى حفظ محلي عند تعطل الخدمة.
                </p>
              </div>
              <span className="badge completed">Supabase</span>
            </div>
            <AccountSecurity profile={profile} />
          </>
        ) : tab === "departments" ? (
          <>
            <SectionHead
              title="أقسام متجرك"
              sub="أضيفي أقساماً تناسب تجارتك، بلا حدود"
              action={
                <button
                  className="btn primary"
                  onClick={() => open({ type: "department" })}
                >
                  <Plus size={16} />
                  قسم جديد
                </button>
              }
            />
            {data.departments.map((d) => (
              <div key={d.id} className="setting-row">
                <div className="department-setting">
                  <ProductIcon phone={d.kind === "phone"} />
                  <div>
                    <h4>{d.name}</h4>
                    <p>
                      {
                        data.orders.filter((o) => o.departmentId === d.id)
                          .length
                      }{" "}
                      طلب مرتبط
                    </p>
                  </div>
                </div>
                <div className="button-row">
                  <button
                    className="btn secondary"
                    onClick={() => open({ type: "department", id: d.id })}
                  >
                    تعديل
                  </button>
                  <button
                    className="icon-btn danger-text"
                    aria-label={`حذف قسم ${d.name}`}
                    onClick={async () => {
                      if (!confirm("حذف هذا القسم؟")) return;
                      try {
                        await mutate("deleteDepartment", { id: d.id });
                        notify("تم حذف القسم");
                      } catch (e) {
                        notify((e as Error).message);
                      }
                    }}
                  >
                    <Trash2 size={18} />
                  </button>
                </div>
              </div>
            ))}
          </>
        ) : tab === "team" ? (
          <>
            <SectionHead
              title="فريق عملك"
              sub="امنحي كل موظفة الصلاحيات التي تحتاجها فقط"
              action={
                <button
                  className="btn primary"
                  onClick={() => open({ type: "staff" })}
                >
                  <Plus size={16} />
                  إضافة موظفة
                </button>
              }
            />
            {supabase && profile.role === "admin" && (
              <>
                <AccessEditor data={data} />
                <RoleLibrary profiles={data.profiles} reload={props.onReload} />
              </>
            )}
            {data.profiles.map((p, i) => (
              <div className="staff-card" key={p.id}>
                <div className="staff-top">
                  <Avatar name={p.name} index={i} />
                  <div>
                    <h4>
                      {p.name}{" "}
                      {p.role === "admin" && (
                        <span className="role-tag">أدمن</span>
                      )}
                    </h4>
                    <p dir="ltr">@{p.username}</p>
                  </div>
                  {p.role !== "admin" && (
                    <Toggle
                      label={`تفعيل ${p.name}`}
                      checked={p.active}
                      onChange={async (active) => {
                        try {
                          await mutate("staff", { ...p, active });
                          notify(
                            active ? "تم تفعيل الحساب" : "تم تعطيل الحساب",
                          );
                        } catch (e) {
                          notify((e as Error).message);
                        }
                      }}
                    />
                  )}
                </div>
                {p.role === "staff" && (
                  <div className="setting-row">
                    <div>
                      <h4>صلاحيات العمل الكاملة</h4>
                      <p>
                        الطلبات والعملاء والدفعات والمصاريف والأقسام والتكلفة
                        والتقارير؛ بدون الموظفين أو النسخ أو التكاملات.
                      </p>
                    </div>
                    <Toggle
                      label={`${p.name}: صلاحيات العمل الكاملة`}
                      checked={p.permissions.workAdmin === true}
                      onChange={async (workAdmin) => {
                        try {
                          await mutate("staff", {
                            ...p,
                            permissions: { ...p.permissions, workAdmin },
                          });
                          notify("تم تحديث صلاحيات العمل دون منح إدارة النظام");
                        } catch (e) {
                          notify((e as Error).message);
                        }
                      }}
                    />
                  </div>
                )}
                <details className="extra-export">
                  <summary>إدارة النظام — منفصلة عن صلاحيات العمل</summary>
                  {p.id !== profile.id && (
                    <button
                      type="button"
                      className="btn secondary"
                      disabled={!p.active}
                      onClick={async () => {
                        const role = p.role === "admin" ? "staff" : "admin";
                        if (
                          !confirm(
                            role === "admin"
                              ? `منح ${p.name} دور أدمن كامل؟ سيستطيع إدارة الفريق والنسخ والتكاملات والاطلاع على التكلفة والبيانات الحساسة.`
                              : `إزالة إدارة النظام من ${p.name}؟ ستبقى صلاحيات الموظفة الحالية، ويمكنك تعديلها بعد التحويل.`,
                          )
                        )
                          return;
                        try {
                          await mutate("teamRole", { id: p.id, role });
                          notify("تم تحديث دور الحساب");
                        } catch (error) {
                          notify((error as Error).message);
                        }
                      }}
                    >
                      {p.role === "admin"
                        ? "إزالة إدارة النظام"
                        : "منح إدارة النظام (حساس)"}
                    </button>
                  )}
                </details>
                <div className="staff-permissions">
                  {(
                    [
                      ["add", "إضافة وتحديث الطلبات"],
                      ["payment", "تسجيل دفعة"],
                      ["delete", "حذف البيانات والصور"],
                      ["profit", "رؤية الأرباح"],
                    ] as const
                  ).map(([key, label]) => (
                    <div key={key}>
                      <span>{label}</span>
                      <Toggle
                        label={`${p.name}: ${label}`}
                        checked={
                          p.role === "admin" ||
                          p.permissions.workAdmin === true ||
                          p.permissions[key]
                        }
                        disabled={
                          p.role === "admin" || p.permissions.workAdmin === true
                        }
                        onChange={async (value) => {
                          try {
                            await mutate("staff", {
                              ...p,
                              permissions: { ...p.permissions, [key]: value },
                            });
                            notify("تم تحديث الصلاحيات");
                          } catch (e) {
                            notify((e as Error).message);
                          }
                        }}
                      />
                    </div>
                  ))}
                </div>
                {profile.role === "admin" &&
                  p.role === "staff" &&
                  p.id !== profile.id && (
                    <button
                      type="button"
                      className="btn secondary danger-text"
                      disabled={removing !== null}
                      aria-label={`حذف ${p.name} من الفريق`}
                      onClick={async () => {
                        if (removalLock.current) return;
                        if (
                          !confirm(
                            `حذف ${p.name} (@${p.username}) من الفريق؟ سيُمنع من الوصول للعمل ويختفي من القائمة، مع بقاء طلباته ودفعاته واسمه في السجل. يبقى ملف أرشيفي للحساب لحفظ السجل، ويمكن إنشاء موظف جديد بنفس اسم المستخدم بعد الحذف دون نقل السجلات القديمة إليه. لا يمكن إعادة تفعيل الحساب المحذوف من زر التفعيل. للتوقف المؤقت استخدمي التعطيل بدلاً من الحذف.`,
                          )
                        )
                          return;
                        removalLock.current = true;
                        setRemoving(p.id);
                        try {
                          await mutate("deleteStaff", { id: p.id });
                          notify(
                            "تم حذف الموظف من الفريق مع حفظ سجلاته السابقة",
                          );
                        } catch (error) {
                          notify((error as Error).message);
                        } finally {
                          removalLock.current = false;
                          setRemoving(null);
                        }
                      }}
                    >
                      <Trash2 size={16} />
                      {removing === p.id
                        ? "جارٍ الحذف…"
                        : "حذف الموظف من الفريق"}
                    </button>
                  )}
              </div>
            ))}
          </>
        ) : (
          <>
            <SectionHead
              title="بياناتك تستحق الأمان"
              sub="المرفقات في تليجرام، والسجلات في نسخة مشفرة قابلة للاسترجاع"
            />
            <TelegramSettings pendingImages={data.integration?.pendingImages} />
            <LegacyLocalRecovery />
            <RecoverySettings />
            <details className="extra-export">
              <summary>
                تصدير إضافي لبيانات العرض JSON — ليس ملف استرجاع
              </summary>
              <div className="backup-card">
                <div className="backup-illustration">
                  <ShieldCheck size={42} />
                </div>
                <h3>نسخة إضافية… راحة بال أكثر.</h3>
                <p>
                  تصدير بياناتك المحمّلة بصيغة JSON (آخر 1000 نشاط). الصور
                  المرتبطة بروابط ليست مضمنة في التصدير؛ تُؤرشف منفصلة على
                  تليجرام بعد تهيئته.
                </p>
                <button
                  className="btn primary"
                  onClick={() => {
                    downloadFile(
                      `asoom-backup-${new Date().toISOString().slice(0, 10)}.json`,
                      JSON.stringify(
                        {
                          version: 1,
                          exportedAt: new Date().toISOString(),
                          data,
                        },
                        null,
                        2,
                      ),
                    );
                    notify("تم تنزيل نسخة بياناتك");
                  }}
                >
                  <Download size={17} />
                  تصدير بيانات العرض JSON
                </button>
              </div>
            </details>
          </>
        )}
      </div>
    </section>
  );
}
