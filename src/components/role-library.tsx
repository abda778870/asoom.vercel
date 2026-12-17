"use client";
import { useState } from "react";
import type { Permissions, Profile } from "@/lib/domain";
import { api } from "@/lib/supabase";

type Template = { name: string; id: string; permissions: Permissions };
const labels = {
  add: "إضافة الطلبات وتعديلها",
  payment: "تسجيل دفعات",
  delete: "الحذف",
  profit: "الأرباح والتكاليف",
  workAdmin: "إدارة العمل بالكامل",
};
export function grants(p: Permissions) {
  return p.workAdmin
    ? labels.workAdmin
    : [
        "عرض البيانات الأساسية",
        ...Object.entries(labels)
          .filter(([k]) => p[k as keyof Permissions])
          .map(([, v]) => v),
      ].join(" · ");
}
export default function RoleLibrary({
  draft,
  choose,
  profiles,
  reload,
}: {
  draft?: Permissions;
  choose?: (p: Permissions) => void;
  profiles?: Profile[];
  reload?: () => Promise<void>;
}) {
  const [items, setItems] = useState<Template[] | null>(null);
  const [title, setTitle] = useState(""),
    [selected, setSelected] = useState(""),
    [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const template = items?.find((t) => t.id === selected);
  const person = profiles?.find((p) => p.id === target && p.role === "staff");
  async function run(operation: "list" | "save" | "apply") {
    if (busy) return;
    if (
      operation === "apply" &&
      (!template ||
        !person ||
        !confirm(
          "تطبيق " +
            template.name +
            " على @" +
            person.username +
            "؟ ستُستبدل صلاحيات العمل الحالية.",
        ))
    )
      return;
    setBusy(true);
    setMessage("");
    try {
      const result = await api<Template[]>("roles", {
        operation,
        ...(operation === "save"
          ? {
              name: title.trim(),
              permissions: { ...draft, workAdmin: draft?.workAdmin === true },
            }
          : operation === "apply"
            ? { template: selected, target, previous: person?.permissions }
            : {}),
      });
      setItems(result);
      if (operation === "save") {
        setTitle("");
        setMessage("حُفظ القالب. لم يُنشأ أي حساب.");
      }
      if (operation === "apply") {
        setTarget("");
        setMessage("تم تطبيق القالب.");
        try {
          await reload?.();
        } catch {
          setMessage("حُفظ التغيير. حدّثي الصفحة لعرض الصلاحيات الجديدة.");
        }
      }
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <fieldset className="role-presets" disabled={busy}>
      <legend>قوالب الأدوار المحفوظة</legend>
      <button
        type="button"
        className="btn secondary"
        onClick={() => run("list")}
      >
        {items ? "تحديث القوالب" : "عرض القوالب"}
      </button>
      {items?.length === 0 && (
        <p>لا توجد قوالب بعد. احفظي أول قالب من نموذج إضافة موظفة.</p>
      )}
      {!!items?.length && (
        <>
          <label>
            الدور الوظيفي
            <select
              value={selected}
              onChange={(e) => {
                setSelected(e.target.value);
                setMessage("");
              }}
            >
              <option value="">اختاري قالبًا</option>
              {items.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          {template && (
            <>
              <p>صلاحيات القالب · {grants(template.permissions)}</p>
              {choose ? (
                <button
                  type="button"
                  className="btn secondary"
                  onClick={() => choose(template.permissions)}
                >
                  نسخ الصلاحيات إلى النموذج
                </button>
              ) : (
                <>
                  <label>
                    حساب الموظفة
                    <select
                      value={target}
                      onChange={(e) => setTarget(e.target.value)}
                    >
                      <option value="">اختاري الحساب</option>
                      {profiles
                        ?.filter((p) => p.role === "staff")
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} (@{p.username})
                          </option>
                        ))}
                    </select>
                  </label>
                  {person && (
                    <p>الصلاحيات الحالية · {grants(person.permissions)}</p>
                  )}
                  <button
                    type="button"
                    className="btn primary"
                    disabled={!person}
                    onClick={() => run("apply")}
                  >
                    مراجعة واعتماد الصلاحيات
                  </button>
                </>
              )}
            </>
          )}
        </>
      )}
      {draft && (
        <>
          <label>
            اسم القالب الجديد
            <input
              value={title}
              maxLength={60}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.preventDefault();
              }}
            />
          </label>
          <button
            type="button"
            className="btn secondary"
            disabled={!title.trim()}
            onClick={() => run("save")}
          >
            حفظ الصلاحيات كقالب مستقل
          </button>
        </>
      )}
      <small>
        تُنسخ الصلاحيات عند الاختيار. تخصيص حساب لا يغيّر بقية الفريق.
      </small>
      <p role="status">{busy ? "جارٍ التحقق…" : message}</p>
    </fieldset>
  );
}
