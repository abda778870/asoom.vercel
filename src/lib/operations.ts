import {
  AppData,
  Customer,
  Department,
  Expense,
  Order,
  Payment,
  Profile,
  uid,
  validatePayment,
} from "./domain";
export type Command =
  | "order"
  | "editOrder"
  | "customer"
  | "payment"
  | "expense"
  | "status"
  | "batch"
  | "deleteOrder"
  | "department"
  | "deleteDepartment"
  | "staff"
  | "deleteImage";
export function applyLocalCommand(
  data: AppData,
  action: Command,
  payload: Record<string, unknown>,
  actor: Profile,
): AppData {
  const d = structuredClone(data);
  const now = new Date().toISOString();
  const allowed = (permission: keyof Profile["permissions"]) => {
    if (actor.role !== "admin" && !actor.permissions[permission])
      throw new Error("ليس لديك صلاحية لهذه العملية");
  };
  let text = "";
  let kind: "order" | "payment" | "system" = "system";
  if (action === "order") {
    allowed("add");
    const order = payload as unknown as Order & { initialPaid: number };
    if (
      !d.customers.some((c) => c.id === order.customerId) ||
      !d.departments.some((c) => c.id === order.departmentId)
    )
      throw new Error("اختر العميل والقسم");
    if (
      !Number.isFinite(order.total) ||
      order.total <= 0 ||
      !Number.isInteger(order.quantity) ||
      order.quantity < 1
    )
      throw new Error("راجع قيمة الطلب والكمية");
    if (order.cost !== null && (!Number.isFinite(order.cost) || order.cost < 0))
      throw new Error("سعر تكلفة غير صالح");
    if (order.initialPaid < 0 || order.initialPaid > order.total)
      throw new Error("راجع المبلغ المدفوع");
    const id = uid();
    if (order.initialPaid > 0) allowed("payment");
    const { initialPaid, ...fields } = order;
    d.orders.unshift({
      ...fields,
      cost: actor.role === "admin" ? fields.cost : null,
      id,
      number: Math.max(1000, ...d.orders.map((o) => o.number)) + 1,
      createdAt: now,
      createdBy: actor.name,
    });
    if (initialPaid > 0)
      d.payments.unshift({
        id: uid(),
        orderId: id,
        amount: initialPaid,
        createdAt: now,
        createdBy: actor.name,
      });
    text = `أضافت طلباً جديداً #AS-${d.orders[0].number}`;
    kind = "order";
  }
  if (action === "editOrder") {
    allowed("add");
    const existing = d.orders.find((o) => o.id === payload.id);
    if (!existing) throw new Error("الطلب غير موجود");
    const total = Number(payload.total),
      paid = d.payments
        .filter((p) => p.orderId === existing.id)
        .reduce((s, p) => s + p.amount, 0);
    if (!Number.isFinite(total) || total <= 0 || total < paid)
      throw new Error("الإجمالي يجب ألا يقل عن المدفوع");
    if (paid > 0 && payload.currency !== existing.currency)
      throw new Error("لا يمكن تغيير العملة بعد تسجيل دفعة");
    if (
      !String(payload.product || "").trim() ||
      !Number.isInteger(payload.quantity) ||
      Number(payload.quantity) < 1
    )
      throw new Error("راجعي بيانات المنتج");
    d.orders = d.orders.map((o) =>
      o.id === existing.id
        ? {
            ...o,
            product: String(payload.product),
            details: String(payload.details || ""),
            batch: String(payload.batch || ""),
            quantity: Number(payload.quantity),
            total,
            currency: payload.currency as Order["currency"],
            cost:
              actor.role === "admin" ? (payload.cost as number | null) : o.cost,
          }
        : o,
    );
    text = `عدّلت تفاصيل الطلب #AS-${existing.number}`;
  }
  if (action === "customer") {
    allowed("add");
    const c = payload as unknown as Customer;
    if (!c.name.trim() || !/^\+?[\d\s-]{9,18}$/.test(c.phone))
      throw new Error("أدخل اسم العميل ورقم هاتف صحيح");
    if (c.id) {
      d.customers = d.customers.map((x) => (x.id === c.id ? c : x));
    } else d.customers.unshift({ ...c, id: uid() });
    text = `حفظت بيانات العميل ${c.name}`;
  }
  if (action === "payment") {
    allowed("payment");
    const p = payload as unknown as Payment;
    const o = d.orders.find((o) => o.id === p.orderId);
    if (!o) throw new Error("الطلب غير موجود");
    validatePayment(o, d.payments, p.amount);
    d.payments.unshift({
      ...p,
      id: uid(),
      createdAt: now,
      createdBy: actor.name,
    });
    text = `سجّلت دفعة للطلب #AS-${o.number}`;
    kind = "payment";
  }
  if (action === "expense") {
    if (actor.role !== "admin") throw new Error("للأدمن فقط");
    const e = payload as unknown as Expense;
    if (!e.title?.trim() || !Number.isFinite(e.amount) || e.amount <= 0)
      throw new Error("راجع بيانات المصروف");
    d.expenses.unshift({
      ...e,
      id: uid(),
      createdAt: now,
      createdBy: actor.name,
    });
    text = `سجّلت مصروف ${e.title}`;
  }
  if (action === "status" || action === "batch") {
    allowed("add");
    d.orders = d.orders.map((o) =>
      (
        action === "status"
          ? o.id === payload.id
          : o.batch === payload.batch && o.departmentId === payload.departmentId
      )
        ? { ...o, status: payload.status as Order["status"] }
        : o,
    );
    text =
      action === "batch"
        ? `حدّثت حالة الدفعة ${payload.batch}`
        : "حدّثت حالة طلب";
  }
  if (action === "deleteOrder") {
    allowed("delete");
    d.orders = d.orders.filter((o) => o.id !== payload.id);
    d.payments = d.payments.filter((p) => p.orderId !== payload.id);
    text = "حذفت طلباً ودفعاته";
  }
  if (action === "department") {
    if (actor.role !== "admin") throw new Error("للأدمن فقط");
    const dept = payload as unknown as Department;
    if (!dept.name.trim()) throw new Error("اكتب اسم القسم");
    if (dept.id)
      d.departments = d.departments.map((x) => (x.id === dept.id ? dept : x));
    else d.departments.push({ ...dept, id: uid() });
    text = `حفظت قسم ${dept.name}`;
  }
  if (action === "deleteDepartment") {
    if (actor.role !== "admin") throw new Error("للأدمن فقط");
    if (d.orders.some((o) => o.departmentId === payload.id))
      throw new Error("لا يمكن حذف قسم مرتبط بطلبات");
    d.departments = d.departments.filter((x) => x.id !== payload.id);
    text = "حذفت قسماً";
  }
  if (action === "staff") {
    if (actor.role !== "admin") throw new Error("للأدمن فقط");
    const p = payload as unknown as Profile;
    if (p.id)
      d.profiles = d.profiles.map((x) =>
        x.id === p.id
          ? { ...x, permissions: p.permissions, active: p.active }
          : x,
      );
    else
      d.profiles.push({
        id: uid(),
        name: p.name,
        username: p.username,
        role: "staff",
        permissions: p.permissions,
        active: true,
      });
    text = "حدّثت فريق العمل والصلاحيات";
  }
  if (action === "deleteImage") {
    allowed("delete");
    const o = d.orders.find((o) => o.id === payload.id);
    if (!o) throw new Error("الطلب غير موجود");
    if (
      d.payments
        .filter((p) => p.orderId === o.id)
        .reduce((s, p) => s + p.amount, 0) < o.total
    )
      throw new Error("يمكن حذف الصور بعد اكتمال السداد فقط");
    d.orders = d.orders.map((x) =>
      x.id === o.id ? { ...x, image: undefined } : x,
    );
    d.payments = d.payments.map((p) =>
      p.orderId === o.id ? { ...p, receipt: undefined } : p,
    );
    text = "حذفت صور الطلب والسندات مع الاحتفاظ بالبيانات";
  }
  d.activities.unshift({
    id: uid(),
    text,
    user: actor.name,
    kind,
    createdAt: now,
  });
  return d;
}
