"use client";
import { useEffect, useState } from "react";
import type { AppData } from "@/lib/domain";
import { api } from "@/lib/supabase";

export const stages: Record<string, string> = {
  intake: "الاستقبال",
  pricing: "التسعير",
  invoice: "الفاتورة",
  collect: "التحصيل",
  group: "التجميع",
  transfer: "مراجعة سلة SHEIN",
  purchase: "تدقيق الشراء",
  shipping: "الشحن",
  sort: "الفرز",
  delivery: "التسليم",
  settle: "التسوية",
  close: "الإغلاق",
  returns: "المردودات",
};
const tools: Record<string, string> = {
  view: "عرض المهام",
  advance: "تسليم المهمة التالية",
  approve: "اعتماد تسليم المراحل الحساسة",
  add: "إضافة ملاحظة",
  edit: "تعديلها",
  delete: "حذفها",
  customer: "اسم العميلة",
  finance: "المبلغ والمتبقي",
  cost: "التكلفة",
  profit: "هامش الطلب مع صلاحيات المالية والتكلفة",
  advisor: "تنبيهات المستشار",
  report: "تقرير المهام",
  balances: "تقرير الأرصدة مع المالية",
  message: "نسخ رسالة الحالة",
  print: "طباعة بطاقة",
  export: "تصدير بطاقة",
};
type Access = {
  title: string;
  actor: string;
  grants: string[];
  customers: string[];
  orders: string[];
  global_scope: boolean;
  version: number;
};
const blank: Access = {
  title: "",
  actor: "",
  grants: [],
  customers: [],
  orders: [],
  global_scope: false,
  version: 0,
};
const err = (e: unknown) => (e instanceof Error ? e.message : "تعذرت العملية");
export function AccessEditor({ data }: { data: AppData }) {
  const [all, setAll] = useState<Access[]>(),
    [role, setRole] = useState(blank),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  async function sync(save = false) {
    if (
      save &&
      !confirm(
        "سيقتصر الحساب على المهام المحددة، وتُحجب واجهاته السابقة. اعتماد هذا التغيير؟",
      )
    )
      return;
    setBusy(true);
    setMessage("");
    try {
      const result = await api<Access[]>(
        "desk",
        save
          ? { ...role, op: "configure", all: role.global_scope }
          : { op: "settings" },
      );
      setAll(result);
      setRole(blank);
      if (save) setMessage("حُفظ الدور وسُجّل التغيير.");
    } catch (e) {
      setMessage(err(e));
    } finally {
      setBusy(false);
    }
  }
  function options(
    key: "grants" | "customers" | "orders",
    items: Record<string, string>,
  ) {
    return (
      <div className="access-grid">
        {Object.entries(items).map(([k, label]) => (
          <label key={k}>
            <input
              type="checkbox"
              checked={role[key].includes(k)}
              onChange={(e) =>
                setRole({
                  ...role,
                  [key]: e.target.checked
                    ? [...role[key], k]
                    : role[key].filter((v) => v !== k),
                })
              }
            />
            {label}
          </label>
        ))}
      </div>
    );
  }
  return (
    <details className="panel connect">
      <summary>مساحة موظفة مقيّدة · الصلاحيات ونطاق العمل</summary>
      <p>
        تستبدل واجهة الموظفة بمساحة مهام. لا تمنح حق تنفيذ دفعات أو شراء فعلي.
        إزالة جميع الصلاحيات تحجب كل المهام.
      </p>
      <button className="btn secondary" disabled={busy} onClick={() => sync()}>
        قراءة الأدوار الحالية
      </button>
      {all && (
        <fieldset disabled={busy}>
          <label>
            الحساب
            <select
              value={role.actor}
              onChange={(e) =>
                setRole(
                  all.find((a) => a.actor === e.target.value) ?? {
                    ...blank,
                    actor: e.target.value,
                  },
                )
              }
            >
              <option value="">اختاري موظفة</option>
              {data.profiles
                .filter((p) => p.role === "staff")
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} · @{p.username}
                  </option>
                ))}
            </select>
          </label>
          {role.actor && (
            <>
              <label>
                اسم الدور
                <input
                  maxLength={60}
                  value={role.title}
                  onChange={(e) => setRole({ ...role, title: e.target.value })}
                />
              </label>
              <details open>
                <summary>مراحل العمل</summary>
                {options("grants", stages)}
              </details>
              <details>
                <summary>الإجراءات والمعلومات</summary>
                {options("grants", tools)}
              </details>
              <details>
                <summary>النطاق · دون تحديد لا تظهر طلبات</summary>
                <label>
                  <input
                    type="checkbox"
                    checked={role.global_scope}
                    onChange={(e) =>
                      setRole({
                        ...role,
                        global_scope: e.target.checked,
                        customers: [],
                        orders: [],
                      })
                    }
                  />
                  جميع الطلبات والعملاء
                </label>
                {!role.global_scope && (
                  <>
                    <p>عند اختيار القائمتين تظهر الطلبات المشتركة فقط.</p>
                    {options(
                      "customers",
                      Object.fromEntries(
                        data.customers.map((c) => [c.id, c.name]),
                      ),
                    )}
                    {options(
                      "orders",
                      Object.fromEntries(
                        data.orders.map((o) => [o.id, "AS-" + o.number]),
                      ),
                    )}
                  </>
                )}
              </details>
              <p>
                المعاينة ·{" "}
                {role.grants.includes("view")
                  ? role.grants.map((g) => tools[g] || stages[g]).join(" · ")
                  : "لا توجد صلاحيات"}
              </p>
              <button
                className="btn primary"
                disabled={!role.title.trim()}
                onClick={() => sync(true)}
              >
                اعتماد مساحة المهام
              </button>
            </>
          )}
        </fieldset>
      )}
      <p role="status">{message}</p>
    </details>
  );
}
type Task = {
  id: string;
  number: number;
  customer: string | null;
  quantity: number;
  label: string;
  currency: string;
  stage: string;
  memo: string;
  version: number;
  amount: number | null;
  due: number | null;
  profit: number | null;
  cost: number | null;
  since: string;
};
type Feed = { tasks: Task[]; grants: string[]; title: string };
export function Desk({
  admin = false,
  logout,
}: {
  admin?: boolean;
  logout?: () => void;
}) {
  const [open, setOpen] = useState(!admin);
  return (
    <main className="panel connect task-desk" dir="rtl">
      <header>
        <h2>مهام اليوم</h2>
        {admin ? (
          <button className="btn secondary" onClick={() => setOpen(!open)}>
            {open ? "طي المهام" : "عرض تسليم المهام"}
          </button>
        ) : (
          <button className="btn secondary" onClick={logout}>
            تسجيل الخروج
          </button>
        )}
      </header>
      {open && <Queue />}
    </main>
  );
}
function Queue() {
  const [feed, setFeed] = useState<Feed>(),
    [msg, setMsg] = useState(""),
    [busy, setBusy] = useState(false),
    [filter, setFilter] = useState(""),
    [selected, setSelected] = useState("");
  async function load() {
    try {
      setFeed(await api<Feed>("desk", { op: "list" }));
    } catch (e) {
      setFeed(undefined);
      setMsg(err(e));
    }
  }
  useEffect(() => {
    void load();
    const id = setInterval(() => {
      if (!document.hidden) void load();
    }, 30000);
    return () => clearInterval(id);
  }, []);
  const can = (name: string) => feed?.grants.includes(name);
  const tasks = feed?.tasks.filter((t) => !filter || t.stage === filter) ?? [],
    t = tasks.find((row) => row.id === selected) ?? tasks[0];
  const names: Record<string, string> = { ...stages, closed: "مغلق" };
  const summary = t
    ? "طلب AS-" + t.number + " · مرحلة المتابعة: " + names[t.stage]
    : "";
  async function act(op: string, memo?: string) {
    if (!t || busy || !can(op)) return;
    if (
      ["advance", "delete", "returns"].includes(op) &&
      !confirm(
        "تأكيد إجراء المتابعة لطلب AS-" +
          t.number +
          "؟ لا يغيّر هذا فاتورة أو دفعة أو عملية شراء.",
      )
    )
      return;
    setBusy(true);
    setMsg("");
    try {
      await api("desk", {
        op,
        id: t.id,
        version: t.version,
        stage: t.stage,
        memo,
      });
      if (op === "message") {
        await navigator.clipboard.writeText(summary);
        setMsg("نُسخت رسالة الحالة. راجعيها قبل الإرسال.");
      } else if (op === "print") window.print();
      else if (op === "export") {
        const url = URL.createObjectURL(
          new Blob([JSON.stringify(t, null, 2)], { type: "application/json" }),
        );
        const a = document.createElement("a");
        a.href = url;
        a.download = "AS-" + t.number + ".json";
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
      } else {
        setMsg("حُفظت المتابعة");
        setSelected("");
        await load();
      }
    } catch (e) {
      setMsg(err(e));
      await load();
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <header>
        <b>
          {feed?.title} · {tasks.length} مهمة
        </b>
        <button disabled={busy} className="btn secondary" onClick={load}>
          تحديث المهام
        </button>
      </header>
      <p role="status">{msg}</p>
      <div className="button-row">
        <select
          aria-label="مرحلة المتابعة"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          <option value="">كل المراحل</option>
          {Object.keys(names)
            .filter((k) => can(k) || (k === "closed" && can("returns")))
            .map((k) => (
              <option key={k} value={k}>
                {names[k]}
              </option>
            ))}
        </select>
      </div>
      {can("report") && (
        <details>
          <summary>توزيع المهام</summary>
          {Object.keys(names).map((k) => {
            const n = tasks.filter((x) => x.stage === k).length;
            return n ? (
              <p key={k}>
                {names[k]} · {n}
              </p>
            ) : null;
          })}
        </details>
      )}
      {can("finance") && can("balances") && (
        <details>
          <summary>المستحقات والفائض</summary>
          {[...new Set(tasks.map((t) => t.currency))].map((c) => {
            const rows = tasks
              .filter((t) => t.currency === c)
              .map((t) => Math.round((t.due ?? 0) * 100));
            return (
              <p key={c}>
                {c} · مستحق {rows.reduce((a, b) => a + Math.max(0, b), 0) / 100}{" "}
                · فائض {rows.reduce((a, b) => a + Math.max(0, -b), 0) / 100}
              </p>
            );
          })}
        </details>
      )}
      {t ? (
        <>
          <select
            aria-label="اختيار مهمة"
            value={t.id}
            onChange={(e) => setSelected(e.target.value)}
          >
            {tasks.map((r) => (
              <option key={r.id} value={r.id}>
                AS-{r.number} · {names[r.stage]}
              </option>
            ))}
          </select>
          <article key={t.id + t.version}>
            <small>{summary}</small>
            <h3>
              {t.label} × {t.quantity}
            </h3>
            <p>{t.customer}</p>
            {t.amount !== null && (
              <p>
                الإجمالي {t.amount} · المتبقي {t.due} {t.currency}
              </p>
            )}
            {t.cost !== null && (
              <p>
                التكلفة {t.cost} {t.currency}
              </p>
            )}
            {t.profit !== null && (
              <p>
                الهامش {t.profit} {t.currency}
              </p>
            )}
            {can("advisor") && (
              <aside>
                {Date.now() - Date.parse(t.since) > 48 * 3600000 &&
                  t.stage !== "closed" && (
                    <p>لم تتغير المهمة منذ أكثر من يومين. راجعي سبب التأخر.</p>
                  )}
                {t.due !== null && t.due !== 0 && (
                  <p>
                    {t.due < 0
                      ? "فائض يحتاج تسوية"
                      : "راجعي التحصيل قبل الشراء"}
                  </p>
                )}
              </aside>
            )}
            <p>{t.memo}</p>
            <div className="button-row">
              {["message", "print", "export"].filter(can).map((op) => (
                <button
                  key={op}
                  className="btn secondary"
                  disabled={busy}
                  onClick={() => act(op)}
                >
                  {tools[op]}
                </button>
              ))}
            </div>
            <details>
              <summary>ملاحظات التشغيل</summary>
              {can(t.memo ? "edit" : "add") && (
                <button
                  className="btn secondary"
                  onClick={() => {
                    const text = prompt(
                      "ملاحظة للفريق دون أسرار أو أسعار داخلية",
                      t.memo,
                    );
                    if (text?.trim()) void act(t.memo ? "edit" : "add", text);
                  }}
                >
                  كتابة ملاحظة
                </button>
              )}
              {can("delete") && t.memo && (
                <button className="btn secondary" onClick={() => act("delete")}>
                  حذف الملاحظة
                </button>
              )}
            </details>
            {can("advance") &&
              t.stage !== "closed" &&
              (!["purchase", "invoice", "settle", "returns", "close"].includes(
                t.stage,
              ) ||
                can("approve")) && (
                <button
                  className="btn primary"
                  disabled={busy}
                  onClick={() => act("advance")}
                >
                  تمت المراجعة · التالي{" "}
                  {t.stage === "returns"
                    ? "التسوية"
                    : t.stage === "close"
                      ? "الإغلاق النهائي"
                      : Object.values(stages)[
                          Object.keys(stages).indexOf(t.stage) + 1
                        ]}
                </button>
              )}
            {can("returns") &&
              ["closed", "settle", "close", "delivery"].includes(t.stage) && (
                <button
                  className="btn secondary"
                  disabled={busy}
                  onClick={() => act("returns")}
                >
                  فتح متابعة مرتجع
                </button>
              )}
            <small>
              تسليم المهمة للتنسيق فقط. سجّلي التنفيذ الفعلي في سجل الطلب
              المعتمد.
            </small>
          </article>
        </>
      ) : (
        <p>{feed ? "لا مهام في هذا النطاق." : "بانتظار بيانات المهام…"}</p>
      )}
    </>
  );
}
