"use client";
import ImagePicker from "./image-picker";
import { canManageWork } from "@/lib/domain";
import OrderItemsEditor, { draftTotal } from "./order-items-editor";
import {
  ItemDraft,
  OrderItem,
  PricingMode,
  prepareItemDrafts,
} from "@/lib/order-items";
import { TrashButton } from "./recycle-bin";
import PasswordInput from "@/components/password-input";
import { FormEvent, ReactNode, useRef, useState } from "react";
import {
  Camera,
  Check,
  Download,
  ImagePlus,
  LoaderCircle,
  MessageCircle,
  Package,
  Plus,
  ShieldCheck,
  Wallet,
  X,
} from "lucide-react";
import InvoiceImageActions from "./invoice-image-actions";
import {
  Customer,
  currencyLabel,
  Currency,
  dateLabel,
  money,
  Order,
  paidFor,
  Permissions,
  remaining,
  Status,
  statusLabel,
  tagLabel,
  uid,
} from "@/lib/domain";
import { supabase } from "@/lib/supabase";
import { ModalState, ViewProps } from "./sales-app";
import { Badge, Brand, Modal, ProductIcon, Toggle } from "./ui";
import { BRAND_NAME } from "@/lib/brand";
async function upload(
  image: string | undefined,
  caption: string,
  notify: (s: string) => void,
) {
  if (!image) return undefined;
  if (!supabase)
    throw new Error("رفع المرفقات يتطلب اتصال Supabase وتسجيل الدخول.");
  const blob = await (await fetch(image)).blob();
  const form = new FormData();
  form.append("file", blob, "image.jpg");
  form.append("caption", caption);
  const session = (await supabase!.auth.getSession()).data.session;
  const res = await fetch("/api/upload", {
    method: "POST",
    headers: { Authorization: `Bearer ${session?.access_token}` },
    body: form,
  });
  const result = await res.json();
  if (!res.ok) throw new Error(result.error || "تعذر رفع الصورة");
  if (
    result.archived !== true ||
    typeof result.path !== "string" ||
    !/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.jpg$/.test(result.path)
  )
    throw new Error("تعذر تأكيد مرجع الصورة؛ لم يُحفظ الطلب. حاولي مجدداً.");
  if (result.warning) notify(result.warning);
  return result.path as string;
}
type ItemUploadCache = Map<string, { source: string; path: string }>;
async function uploadItemImages(
  rows: ItemDraft[],
  items: OrderItem[],
  orderId: string,
  notify: (warning: string) => void,
  cache: ItemUploadCache,
) {
  const result = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    let path = items[i].image;
    if (row.image) {
      const cached = cache.get(row.key);
      path =
        cached?.source === row.image
          ? cached.path
          : await upload(
              row.image,
              `صورة المنتج ${i + 1} | ${items[i].name} | مرجع الطلب ${orderId}`,
              notify,
            );
      if (path) cache.set(row.key, { source: row.image, path });
    }
    result.push({ ...items[i], ...(path ? { image: path } : {}) });
  }
  return result;
}
function FormShell({
  children,
  submit,
  onClose,
  label = "حفظ البيانات",
}: {
  children: ReactNode;
  submit: (f: FormData) => Promise<void>;
  onClose: () => void;
  label?: string;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setError("");
        setBusy(true);
        try {
          if (e.currentTarget.querySelector('[data-image-processing="true"]'))
            throw new Error("انتظري اكتمال تجهيز الصور قبل الحفظ");
          await submit(new FormData(e.currentTarget));
        } catch (e) {
          setError((e as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <fieldset className="form-fields" disabled={busy}>
        {children}
      </fieldset>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      <div className="form-actions">
        <button type="submit" className="btn primary" disabled={busy}>
          {busy ? (
            <LoaderCircle className="spin" size={17} />
          ) : (
            <Check size={17} />
          )}{" "}
          {busy ? "جارٍ الحفظ…" : label}
        </button>
        <button
          type="button"
          className="btn secondary"
          onClick={onClose}
          disabled={busy}
        >
          إلغاء
        </button>
      </div>
    </form>
  );
}
export default function Forms(
  props: ViewProps & { modal: NonNullable<ModalState>; onClose: () => void },
) {
  const { modal, onClose } = props;
  const titles = {
    order: modal.order ? "تعديل بيانات الطلب" : "إضافة طلب جديد",
    customer: modal.id ? "تعديل بيانات العميل" : "إضافة عميل جديد",
    payment: "تسجيل دفعة",
    expense: "تسجيل مصروف",
    invoice: "تفاصيل الطلب والفاتورة",
    staff: "إضافة موظفة",
    department: modal.id ? "تعديل القسم" : "إضافة قسم جديد",
    help: `مرحباً بك في ${BRAND_NAME} 💜`,
  };
  return (
    <Modal
      title={titles[modal.type]}
      subtitle={
        modal.type === "order" ? "تفاصيل صغيرة، لتجربة بيع أجمل" : undefined
      }
      onClose={onClose}
      wide={modal.type === "order" || modal.type === "invoice"}
    >
      {modal.type === "order" ? (
        modal.order ? (
          <EditOrderForm {...props} />
        ) : (
          <OrderForm {...props} />
        )
      ) : modal.type === "customer" ? (
        <CustomerForm {...props} />
      ) : modal.type === "payment" ? (
        <PaymentForm {...props} />
      ) : modal.type === "expense" ? (
        <ExpenseForm {...props} />
      ) : modal.type === "invoice" ? (
        <Invoice {...props} />
      ) : modal.type === "staff" ? (
        <StaffForm {...props} />
      ) : modal.type === "department" ? (
        <DepartmentForm {...props} />
      ) : (
        <div className="help-content">
          <div className="help-icon">
            <ShieldCheck size={38} />
          </div>
          <h2>إدارة أبسط، نمو أكبر.</h2>
          <p>
            ابدئي بإضافة عميل، ثم أنشئي طلباً وحدّدي العملة والمبلغ المدفوع. تابعي
            الشحنة، وسجّلي باقي الدفعات، وشاركي الفاتورة عبر واتساب.
          </p>
          <h4>تثبيت على الشاشة الرئيسية</h4>
          <p>
            في iPhone: افتحي التطبيق في Safari، ثم مشاركة ← إضافة إلى الشاشة
            الرئيسية.
            <br />
            في Android أو الكمبيوتر: اختاري «تثبيت التطبيق» من قائمة المتصفح،
            عند فتح رابط HTTPS منشور.
          </p>
          <div className="info-banner small">
            <p>
              السجلات والحسابات في Supabase وتخضع لصلاحيات حسابك. المرفقات في
              تليجرام، والحفظ يتطلب اتصالاً بالإنترنت؛ لا يوجد حفظ محلي بديل.
            </p>
          </div>
          <button className="btn primary full" onClick={onClose}>
            جميل، لنبدأ <Plus size={16} />
          </button>
        </div>
      )}
    </Modal>
  );
}
type FormProps = ViewProps & {
  modal: NonNullable<ModalState>;
  onClose: () => void;
};
function OrderForm({ data, profile, mutate, notify, onClose }: FormProps) {
  const orderId = useRef(uid()).current;
  const imageCache = useRef<ItemUploadCache>(new Map());
  const [rows, setRows] = useState<ItemDraft[]>([
    { key: uid(), name: "", details: "", quantity: "1", unitPrice: "" },
  ]);
  const [pricingMode, setPricingMode] = useState<PricingMode>("manual");
  const [receipt, setReceipt] = useState<string>();
  const [dept, setDept] = useState(data.departments[0]?.id || ""),
    [customerId, setCustomerId] = useState(data.customers[0]?.id || ""),
    [currency, setCurrency] = useState<Currency>("SAR"),
    [method, setMethod] = useState("deposit"),
    [total, setTotal] = useState(""),
    [paid, setPaid] = useState("");
  const customer = data.customers.find((c) => c.id === customerId);
  const num = pricingMode === "per_item" ? draftTotal(rows) : Number(total),
    initialPaid =
      method === "full" ? num : method === "delivery" ? 0 : Number(paid);
  return (
    <FormShell
      onClose={onClose}
      label="حفظ الطلب"
      submit={async (f) => {
        if (!customerId || !dept) throw new Error("أضيفي عميلاً وقسماً أولاً");
        if (!Number.isFinite(num) || num <= 0)
          throw new Error("أدخلي إجمالي طلب صحيح");
        if (
          !Number.isFinite(initialPaid) ||
          initialPaid < 0 ||
          initialPaid > num
        )
          throw new Error("المبلغ المدفوع أكبر من قيمة الطلب");
        const prepared = prepareItemDrafts(rows, pricingMode);
        const cost = f.get("cost");
        const id = orderId;
        let archiveWarning = "";
        const items = await uploadItemImages(
          rows,
          prepared.items,
          id,
          (warning) => {
            archiveWarning = warning;
          },
          imageCache.current,
        );
        const receiptPath =
          initialPaid > 0
            ? await upload(
                receipt,
                `سند الدفعة الأولى | ${customer?.name} | مرجع الطلب ${id} | ${initialPaid} ${currency}`,
                (warning) => {
                  archiveWarning = warning;
                },
              )
            : undefined;
        await mutate("order", {
          id,
          customerId,
          departmentId: dept,
          product: prepared.product,
          details: "",
          items,
          itemImagesVersion: data.itemImagesReady ? 1 : undefined,
          pricingMode,
          batch: String(f.get("batch") || "").trim(),
          quantity: prepared.quantity,
          total: num,
          cost:
            canManageWork(profile) && cost !== "" && cost !== null
              ? Number(cost)
              : null,
          currency,
          status: f.get("status"),
          paymentMethod: method,
          initialPaid,
          initialReceipt: receiptPath,
        });
        notify(
          archiveWarning
            ? `تمت إضافة الطلب. ${archiveWarning}`
            : "تمت إضافة الطلب بنجاح ✨",
        );
        onClose();
      }}
    >
      <div className="form-section-title">
        <span>01</span>بيانات الطلب والعميل
      </div>
      <div className="form-grid">
        <label>
          القسم
          <select
            name="departmentId"
            value={dept}
            onChange={(e) => setDept(e.target.value)}
            required
          >
            <option value="" disabled>
              اختاري القسم
            </option>
            {data.departments.map((d) => (
              <option value={d.id} key={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          العميل
          <select
            name="customerId"
            value={customerId}
            onChange={(e) => setCustomerId(e.target.value)}
            required
          >
            <option value="" disabled>
              اختاري العميل
            </option>
            {data.customers.map((c) => (
              <option value={c.id} key={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!data.customers.length && (
        <p className="form-error">
          أضيفي أول عميل من صفحة العملاء قبل إنشاء الطلب.
        </p>
      )}
      {customer && (
        <div className={`customer-alert ${customer.tag}`}>
          <i />
          {tagLabel[customer.tag]}
          <span>
            {customer.tag === "prepaid"
              ? "يفضّل تحصيل المبلغ كاملاً قبل الشحن"
              : customer.tag === "deposit"
                ? "تأكدي من استلام العربون قبل تأكيد الطلب"
                : "سجل دفع موثوق، تجربة سعيدة"}
          </span>
        </div>
      )}
      <OrderItemsEditor
        rows={rows}
        imagesReady={data.itemImagesReady === true}
        onChange={setRows}
        mode={pricingMode}
        onModeChange={setPricingMode}
        currency={currency}
      />
      <div className="form-grid">
        <label>
          رقم السلة / الدفعة
          <input name="batch" maxLength={60} />
        </label>
        <label>
          حالة الطلب
          <select name="status">
            <option value="pending">قيد التجهيز</option>
            <option value="shipping">في الشحن</option>
            <option value="completed">مكتمل</option>
          </select>
        </label>
      </div>
      <div className="form-section-title">
        <span>02</span>المبالغ والدفع{" "}
        <small>
          {pricingMode === "per_item"
            ? "الإجمالي محسوب من المنتجات"
            : "أدخلي إجمالي الطلب كاملاً"}
        </small>
      </div>
      <div className="form-grid">
        <label className="order-total-field">
          إجمالي الطلب
          <div className="money-input">
            <input
              type="number"
              min="0.01"
              step="0.01"
              name="total"
              value={pricingMode === "per_item" ? num || "" : total}
              readOnly={pricingMode === "per_item"}
              onChange={(e) => setTotal(e.target.value)}
              placeholder="0.00"
              required
            />
            <select
              aria-label="عملة الطلب"
              value={currency}
              onChange={(e) => setCurrency(e.target.value as Currency)}
            >
              <option>SAR</option>
              <option>YER</option>
              <option>USD</option>
            </select>
          </div>
        </label>
        {canManageWork(profile) && (
          <label>
            إجمالي التكلفة <small>إدارة العمل · اختياري</small>
            <input
              name="cost"
              type="number"
              min="0"
              step="0.01"
              placeholder="لحساب صافي الربح"
            />
          </label>
        )}
      </div>
      <div className="payment-methods">
        {[
          ["full", "دفع كامل"],
          ["deposit", "عربون / دفعة جزئية"],
          ["delivery", "عند الاستلام"],
        ].map(([id, label]) => (
          <button
            type="button"
            className={method === id ? "active" : ""}
            onClick={() => setMethod(id)}
            key={id}
          >
            <span />
            {label}
          </button>
        ))}
      </div>
      {method === "deposit" && (
        <label>
          <span className="field-label-row">
            المبلغ المدفوع
            <button
              type="button"
              className="text-btn"
              onClick={() => setPaid(String(Math.round(num * 50) / 100))}
            >
              نصف المبلغ
            </button>
          </span>
          <input
            type="number"
            step="0.01"
            min="0"
            max={num || undefined}
            name="initialPaid"
            value={paid}
            onChange={(e) => setPaid(e.target.value)}
            placeholder="0.00"
            required
          />
        </label>
      )}
      <div className="payment-calculation">
        <span>
          المدفوع{" "}
          <b>
            {money(initialPaid || 0)} {currencyLabel[currency]}
          </b>
        </span>
        <span>
          المتبقي{" "}
          <b>
            {money(Math.max(0, num - (initialPaid || 0)))}{" "}
            {currencyLabel[currency]}
          </b>
        </span>
      </div>
      {initialPaid > 0 && (
        <ImagePicker
          label="صورة سند الدفعة الأولى"
          value={receipt}
          onChange={setReceipt}
        />
      )}
    </FormShell>
  );
}
function CustomerForm({ data, modal, mutate, notify, onClose }: FormProps) {
  const customer = data.customers.find((c) => c.id === modal.id);
  return (
    <FormShell
      onClose={onClose}
      label="حفظ العميل"
      submit={async (f) => {
        await mutate("customer", {
          id: customer?.id,
          name: String(f.get("name")).trim(),
          phone: String(f.get("phone")).replace(/[\s-]/g, ""),
          city: f.get("city"),
          tag: f.get("tag"),
        });
        notify("تم حفظ بيانات العميل");
        onClose();
      }}
    >
      <label>
        اسم العميل
        <input
          name="name"
          defaultValue={customer?.name}
          required
          placeholder="الاسم الكامل"
          maxLength={100}
        />
      </label>
      <label>
        رقم الواتساب
        <input
          name="phone"
          dir="ltr"
          type="tel"
          defaultValue={customer?.phone}
          required
          placeholder="96777xxxxxxx"
          pattern="\+?[0-9\s\-]{9,18}"
        />
      </label>
      <label>
        المدينة / العنوان
        <input
          name="city"
          defaultValue={customer?.city}
          placeholder="عدن · المنصورة"
          maxLength={200}
        />
      </label>
      <label>
        تصنيف التعامل
        <select name="tag" defaultValue={customer?.tag || "trusted"}>
          <option value="trusted">🟢 عميل موثوق</option>
          <option value="deposit">🟡 عربون فقط</option>
          <option value="prepaid">🔴 دفع كامل مقدم</option>
        </select>
      </label>
      <p className="form-note">
        يظهر هذا التصنيف كتنبيه عند إضافة طلب لهذا العميل.
      </p>
    </FormShell>
  );
}
function PaymentForm({ data, modal, mutate, notify, onClose }: FormProps) {
  const [id, setId] = useState(modal.order?.id || ""),
    [image, setImage] = useState<string>();
  const order = data.orders.find((o) => o.id === id);
  const due = order ? remaining(order, data.payments) : 0;
  return (
    <FormShell
      onClose={onClose}
      label="تأكيد الدفعة"
      submit={async (f) => {
        if (!order) throw new Error("اختاري الطلب");
        const amount = Number(f.get("amount"));
        if (!Number.isFinite(amount) || amount <= 0 || amount > due)
          throw new Error("أدخلي مبلغاً صحيحاً لا يتجاوز المتبقي");
        let archiveWarning = "";
        const receipt = await upload(
          image,
          `سند | طلب AS-${order.number} | ${data.customers.find((c) => c.id === order.customerId)?.name} | ${amount} ${order.currency} | ${new Date().toISOString()}`,
          (warning) => {
            archiveWarning = warning;
          },
        );
        await mutate("payment", { orderId: id, amount, receipt });
        notify(
          archiveWarning
            ? `تم تسجيل الدفعة. ${archiveWarning}`
            : "تم تسجيل الدفعة وتحديث المتبقي",
        );
        onClose();
      }}
    >
      <label>
        الطلب
        <select value={id} onChange={(e) => setId(e.target.value)} required>
          <option value="">اختاري الطلب</option>
          {data.orders
            .filter(
              (o) =>
                o.status !== "cancelled" && remaining(o, data.payments) > 0,
            )
            .map((o) => (
              <option value={o.id} key={o.id}>
                #AS-{o.number} —{" "}
                {data.customers.find((c) => c.id === o.customerId)?.name}
              </option>
            ))}
        </select>
      </label>
      {order && (
        <div className="payment-calculation">
          <span>
            إجمالي الطلب
            <b>
              {money(order.total)} {currencyLabel[order.currency]}
            </b>
          </span>
          <span>
            المتبقي للسداد
            <b>
              {money(due)} {currencyLabel[order.currency]}
            </b>
          </span>
        </div>
      )}
      <label>
        مبلغ الدفعة {order && `(${currencyLabel[order.currency]})`}
        <input
          key={id}
          type="number"
          name="amount"
          min="0.01"
          step="0.01"
          max={due || undefined}
          placeholder="0.00"
          required
        />
      </label>
      <ImagePicker label="صورة سند التحويل" value={image} onChange={setImage} />
      <p className="form-note">
        سيُسجّل اسمك ووقت العملية تلقائياً في سجل النشاط.
      </p>
    </FormShell>
  );
}
function ExpenseForm({ mutate, notify, onClose, profile }: FormProps) {
  return canManageWork(profile) ? (
    <FormShell
      onClose={onClose}
      label="حفظ المصروف"
      submit={async (f) => {
        await mutate("expense", {
          title: f.get("title"),
          amount: Number(f.get("amount")),
          currency: f.get("currency"),
        });
        notify("تم تسجيل المصروف");
        onClose();
      }}
    >
      <label>
        وصف المصروف
        <input
          name="title"
          placeholder="توصيل، تغليف، شحن…"
          required
          maxLength={200}
        />
      </label>
      <div className="form-grid">
        <label>
          المبلغ
          <input
            type="number"
            name="amount"
            min="0.01"
            step="0.01"
            placeholder="0.00"
            required
          />
        </label>
        <label>
          العملة
          <select name="currency">
            <option>SAR</option>
            <option>YER</option>
            <option>USD</option>
          </select>
        </label>
      </div>
      <div className="info-banner small">
        <Wallet size={19} />
        <p>يُخصم المصروف من صافي الربح بعملته فقط.</p>
      </div>
    </FormShell>
  ) : (
    <p className="form-error">هذه الميزة تتطلب صلاحيات العمل الكاملة.</p>
  );
}
function StaffForm({ mutate, notify, onClose }: FormProps) {
  const [permissions, setPermissions] = useState<Permissions>({
    add: true,
    payment: true,
    delete: false,
    profit: false,
  });
  return (
    <FormShell
      onClose={onClose}
      label="إنشاء الحساب"
      submit={async (f) => {
        await mutate("staff", {
          name: f.get("name"),
          username: f.get("username"),
          password: f.get("password"),
          permissions,
          active: true,
        });
        notify(
          "تم إنشاء الموظف باسم المستخدم وكلمة المرور؛ يضيف بريد الاسترداد بنفسه بعد الدخول.",
        );
        onClose();
      }}
    >
      <label>
        اسم الموظفة
        <input
          name="name"
          placeholder="الاسم الظاهر في النظام"
          required
          maxLength={100}
        />
      </label>
      <label>
        اسم المستخدم
        <input
          name="username"
          dir="ltr"
          pattern="[a-zA-Z0-9_]{3,32}"
          placeholder="nour_sales"
          required
          minLength={3}
          maxLength={32}
          autoComplete="off"
        />
        <small>أحرف إنجليزية وأرقام وشرطة سفلية فقط</small>
      </label>
      <label>
        كلمة المرور
        <PasswordInput
          name="password"
          required
          minLength={10}
          maxLength={128}
          autoComplete="new-password"
          placeholder="10 أحرف على الأقل"
        />
        <small>يضيف الموظف بريده ويؤكده بنفسه بعد تسجيل الدخول.</small>
      </label>
      <div className="setting-row">
        <div>
          <h4>صلاحيات العمل الكاملة</h4>
          <p>
            كل عمليات العمل، دون إدارة الموظفين أو النسخ الاحتياطي أو إعدادات
            النظام.
          </p>
        </div>
        <Toggle
          label="صلاحيات العمل الكاملة"
          checked={permissions.workAdmin === true}
          onChange={(workAdmin) =>
            setPermissions({ ...permissions, workAdmin })
          }
        />
      </div>
      <div className="form-section-title">الصلاحيات</div>
      <div className="permission-fields">
        {(
          [
            ["add", "إضافة وتحديث الطلبات"],
            ["payment", "تسجيل دفعات"],
            ["delete", "حذف الطلبات والصور"],
            ["profit", "رؤية الأرباح"],
          ] as const
        ).map(([key, label]) => (
          <div key={key}>
            <span>{label}</span>
            <Toggle
              label={label}
              checked={permissions.workAdmin === true || permissions[key]}
              disabled={permissions.workAdmin === true}
              onChange={(v) => setPermissions({ ...permissions, [key]: v })}
            />
          </div>
        ))}
      </div>
    </FormShell>
  );
}
function DepartmentForm({ data, modal, mutate, notify, onClose }: FormProps) {
  const dept = data.departments.find((d) => d.id === modal.id);
  return (
    <FormShell
      onClose={onClose}
      label="حفظ القسم"
      submit={async (f) => {
        await mutate("department", {
          id: dept?.id,
          name: String(f.get("name")).trim(),
          kind: f.get("kind"),
        });
        notify("تم حفظ القسم");
        onClose();
      }}
    >
      <label>
        اسم القسم
        <input
          name="name"
          defaultValue={dept?.name}
          placeholder="مثال: عطور ومستحضرات"
          required
          maxLength={100}
        />
      </label>
      <label>
        نوع تفاصيل الطلب
        <select name="kind" defaultValue={dept?.kind || "other"}>
          <option value="fashion">أزياء (دفعة، مقاس، عدد قطع)</option>
          <option value="phone">جوالات (موديل، سعة، لون، ضمان)</option>
          <option value="other">قسم عام</option>
        </select>
      </label>
    </FormShell>
  );
}
function Invoice({
  data,
  modal,
  profile,
  open,
  mutate,
  notify,
  onClose,
}: FormProps) {
  const ref = useRef<HTMLDivElement>(null);
  const order = data.orders.find((o) => o.id === modal.order?.id);
  if (!order) return <p>الطلب غير موجود</p>;
  const customer = data.customers.find((c) => c.id === order.customerId)!;
  const paid = paidFor(order.id, data.payments),
    due = remaining(order, data.payments);
  const canEdit = canManageWork(profile) || profile.permissions.add,
    canPay = canManageWork(profile) || profile.permissions.payment;
  return (
    <>
      <div className="invoice-sheet" ref={ref}>
        <div className="invoice-brand">
          <div className="invoice-name-block">
            <Brand small />
            <span className="invoice-system-name">INFINITE WORLDS</span>
          </div>
          <div>
            <span>فاتورة مبيعات</span>
            <strong dir="ltr">#AS-{order.number}</strong>
          </div>
        </div>
        <div className="invoice-heading">
          <div>
            <small>فاتورة إلى</small>
            <h2>{customer.name}</h2>
            <p dir="ltr">+{customer.phone}</p>
            <p>{customer.city}</p>
          </div>
          <div>
            <Badge status={order.status} />
            <p>{dateLabel(order.createdAt)}</p>
          </div>
        </div>
        <div className="invoice-product">
          {order.image && !order.items?.some((item) => item.imageUrl) ? (
            <img
              src={order.image}
              alt={order.product}
              crossOrigin="anonymous"
            />
          ) : (
            <ProductIcon
              phone={
                data.departments.find((d) => d.id === order.departmentId)
                  ?.kind === "phone"
              }
              large
            />
          )}
          <div>
            <h3>{order.product}</h3>
            <p>{order.details}</p>
            <small>
              الكمية: {order.quantity}
              {order.batch && ` · الدفعة: ${order.batch}`}
            </small>
          </div>
          <strong>
            {money(order.total)} <small>{currencyLabel[order.currency]}</small>
          </strong>
        </div>
        {order.items?.length ? (
          <div className="invoice-items">
            {order.items.map((item, index) => (
              <div className="invoice-line" key={index}>
                {item.imageUrl && (
                  <img
                    className="invoice-item-image"
                    src={item.imageUrl}
                    alt={`صورة ${item.name}`}
                    crossOrigin="anonymous"
                  />
                )}
                <div>
                  <b>
                    {index + 1}. {item.name}
                  </b>
                  {item.details && <p>{item.details}</p>}
                  <small>الكمية: {item.quantity}</small>
                </div>
                {order.pricingMode === "per_item" &&
                  item.unitPrice !== null && (
                    <div>
                      <small>
                        سعر الوحدة: {money(item.unitPrice)}{" "}
                        {currencyLabel[order.currency]}
                      </small>
                      <p>
                        <b>
                          {money(
                            (Math.round(item.unitPrice * 100) * item.quantity) /
                              100,
                          )}{" "}
                          {currencyLabel[order.currency]}
                        </b>
                      </p>
                    </div>
                  )}
              </div>
            ))}
          </div>
        ) : null}
        <div className="invoice-totals">
          <div>
            <span>إجمالي الطلب</span>
            <strong>
              {money(order.total)} {currencyLabel[order.currency]}
            </strong>
          </div>
          <div className="green-text">
            <span>المبلغ المدفوع</span>
            <strong>
              {money(paid)} {currencyLabel[order.currency]}
            </strong>
          </div>
          <div className="invoice-due">
            <span>المبلغ المتبقي</span>
            <strong>
              {money(due)} {currencyLabel[order.currency]}
            </strong>
          </div>
        </div>
        <div className="invoice-thanks">
          شكراً لثقتك بـ <bdi>{BRAND_NAME}</bdi> <span>♡</span>
          <small>نسعد دائماً بخدمتك، ونتمنى لك تجربة جميلة</small>
        </div>
      </div>
      <div className="invoice-meta">
        <span>
          أُضيف بواسطة: <b>{order.createdBy}</b>
        </span>
        {(canManageWork(profile) || profile.permissions.profit) && (
          <span>
            التكلفة:{" "}
            {order.cost === null
              ? "غير محددة"
              : `${money(order.cost)} ${currencyLabel[order.currency]}`}
          </span>
        )}
      </div>
      <InvoiceImageActions
        target={ref}
        orderId={order.id}
        number={order.number}
        phone={customer.phone}
        customerName={customer.name}
        revision={JSON.stringify([order, customer, paid])}
        notify={notify}
      />
      <div className="invoice-action-grid">
        {canEdit && (
          <button
            className="btn secondary"
            onClick={() => open({ type: "order", order })}
          >
            <Package size={16} />
            تعديل بيانات الطلب
          </button>
        )}
        {due > 0 && canPay && order.status !== "cancelled" && (
          <button
            className="btn secondary"
            onClick={() => open({ type: "payment", order })}
          >
            <Wallet size={17} />
            تسجيل دفعة
          </button>
        )}
        {canEdit && (
          <select
            aria-label="تحديث حالة الطلب"
            value={order.status}
            onChange={async (e) => {
              try {
                await mutate("status", {
                  id: order.id,
                  status: e.target.value,
                });
                notify("تم تحديث حالة الطلب");
              } catch (e) {
                notify((e as Error).message);
              }
            }}
          >
            {Object.entries(statusLabel).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        )}
      </div>
      {data.payments.some((p) => p.orderId === order.id) && (
        <div className="invoice-payments">
          <h4>دفعات الطلب</h4>
          {data.payments
            .filter((p) => p.orderId === order.id)
            .map((p) => (
              <div key={p.id}>
                <span>
                  {dateLabel(p.createdAt)} · {p.createdBy}
                </span>
                <strong>
                  {money(p.amount)} {currencyLabel[order.currency]}
                </strong>
                {p.receipt && (
                  <a
                    className="text-btn"
                    href={p.receipt}
                    target="_blank"
                    rel="noreferrer"
                  >
                    عرض السند
                  </a>
                )}
              </div>
            ))}
        </div>
      )}
      <div className="invoice-danger">
        <TrashButton
          props={{ data, profile, mutate, notify }}
          kind="order"
          id={order.id}
          title={`الطلب #AS-${order.number}`}
          onDone={onClose}
        />
      </div>
    </>
  );
}

function EditOrderForm({
  data,
  modal,
  profile,
  mutate,
  notify,
  onClose,
}: FormProps) {
  const o = modal.order!;
  const imageCache = useRef<ItemUploadCache>(new Map());
  const [rows, setRows] = useState<ItemDraft[]>(
    (
      o.items || [
        {
          name: o.product,
          details: o.details,
          quantity: o.quantity,
          unitPrice: null,
        },
      ]
    ).map((item) => ({
      key: uid(),
      imagePath: item.image,
      imageUrl: item.imageUrl,
      name: item.name,
      details: item.details,
      quantity: String(item.quantity),
      unitPrice: item.unitPrice === null ? "" : String(item.unitPrice),
    })),
  );
  const [pricingMode, setPricingMode] = useState<PricingMode>(
    o.pricingMode || "manual",
  );
  const [total, setTotal] = useState(String(o.total));
  const [currency, setCurrency] = useState<Currency>(o.currency);
  return (
    <FormShell
      onClose={onClose}
      label="حفظ التعديلات"
      submit={async (f) => {
        const prepared = prepareItemDrafts(rows, pricingMode);
        const orderTotal =
          pricingMode === "per_item" ? prepared.total! : Number(total);
        const collected = paidFor(o.id, data.payments);
        if (!Number.isFinite(orderTotal) || orderTotal <= 0)
          throw new Error("أدخلي إجمالي طلب صحيح");
        if (orderTotal < collected)
          throw new Error("الإجمالي أقل من المبلغ المدفوع");
        if (
          data.payments.some((p) => p.orderId === o.id) &&
          currency !== o.currency
        )
          throw new Error("لا يمكن تغيير العملة بعد تسجيل دفعة");
        const items = await uploadItemImages(
          rows,
          prepared.items,
          o.id,
          notify,
          imageCache.current,
        );
        await mutate("editOrder", {
          id: o.id,
          product: prepared.product,
          details: o.items ? o.details : "",
          items,
          itemImagesVersion: data.itemImagesReady ? 1 : undefined,
          pricingMode,
          batch: String(f.get("batch") || "").trim(),
          quantity: prepared.quantity,
          total: pricingMode === "per_item" ? prepared.total : Number(total),
          currency,
          cost:
            canManageWork(profile) && f.get("cost") !== ""
              ? Number(f.get("cost"))
              : o.cost,
        });
        notify("تم تعديل الطلب وتسجيل العملية");
        onClose();
      }}
    >
      <div className="info-banner small">
        <p>
          تظل الدفعات وسجل الطلب محفوظة. لا يمكن تغيير العملة بعد تسجيل دفعة،
          ولا تخفيض الإجمالي عن المدفوع.
        </p>
      </div>
      {o.image && (
        <div className="legacy-order-image">
          <p>
            صورة الطلب السابقة محفوظة. يمكنك إضافة صورة مستقلة لكل منتج أدناه.
          </p>
          <img src={o.image} alt="صورة الطلب السابقة" />
        </div>
      )}
      <OrderItemsEditor
        rows={rows}
        imagesReady={data.itemImagesReady === true}
        onChange={setRows}
        mode={pricingMode}
        onModeChange={setPricingMode}
        currency={currency}
      />
      <div className="form-grid">
        <label>
          رقم الدفعة
          <input name="batch" defaultValue={o.batch} maxLength={60} />
        </label>
        <label className="order-total-field">
          إجمالي الطلب
          <input
            name="total"
            type="number"
            step="0.01"
            min="0.01"
            value={pricingMode === "per_item" ? draftTotal(rows) || "" : total}
            readOnly={pricingMode === "per_item"}
            onChange={(e) => setTotal(e.target.value)}
            required
          />
        </label>
        <label>
          العملة
          <select
            name="currency"
            value={currency}
            onChange={(e) => setCurrency(e.target.value as Currency)}
          >
            <option>SAR</option>
            <option>YER</option>
            <option>USD</option>
          </select>
        </label>
      </div>
      {canManageWork(profile) && (
        <label>
          إجمالي سعر التكلفة (اختياري)
          <input
            name="cost"
            type="number"
            min="0"
            step="0.01"
            defaultValue={o.cost ?? ""}
          />
        </label>
      )}
    </FormShell>
  );
}
