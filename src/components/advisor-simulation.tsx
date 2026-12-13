"use client";
import { useState } from "react";
import type { AppData } from "@/lib/domain";
import type { advisorScenario } from "@/lib/operations/advisor-scenario";
export default function AdvisorSimulation({
  data,
  production,
}: {
  data: AppData;
  production: boolean;
}) {
  const [result, setResult] = useState<ReturnType<
      typeof advisorScenario
    > | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <section className="panel purchase-helper">
      <h2>محاكاة هامش وخصم — دون حفظ</h2>
      <p>
        لا تُعتمد الأسعار أو الخصومات من هنا، ولا نفترض أن التكلفة المجهولة صفر.
      </p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          setBusy(true);
          setResult(null);
          setError("");
          try {
            let headers: Record<string, string> = {};
            if (production) {
              const { supabase } = await import("@/lib/supabase");
              const token = (await supabase?.auth.getSession())?.data.session
                ?.access_token;
              if (!token) throw Error("يرجى تسجيل الدخول");
              headers = { Authorization: `Bearer ${token}` };
            }
            const params = new URLSearchParams({
              orderId: String(fd.get("orderId")),
              basisPoints: String(fd.get("bps")),
            });
            const r = await fetch(
              "/api/operations/advisor-scenario?" + params,
              { headers, cache: "no-store", credentials: "same-origin" },
            );
            const p = await r.json();
            if (!r.ok) throw Error(p.error || "تعذر حساب المحاكاة.");
            setResult(p);
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <label>
          الطلب
          <select name="orderId" required>
            {data.orders.map((o) => (
              <option key={o.id} value={o.id}>
                #AS-{o.number} — {o.product} — {o.currency}
              </option>
            ))}
          </select>
        </label>
        <label>
          خصم إضافي افتراضي بنقاط الأساس (1000 = 10%)
          <input
            name="bps"
            type="number"
            min={0}
            max={10000}
            step={1}
            defaultValue={0}
            required
          />
        </label>
        <button className="btn primary" disabled={busy || !data.orders.length}>
          حساب المحاكاة فقط
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
      {result &&
        (result.available ? (
          <div className="ops-note">
            <p>
              صافي الطلب الحالي: {result.baseline} · تكلفة مسجلة: {result.cost}
            </p>
            <p>
              إيراد السيناريو المفترض: {result.result} · هامشه: {result.margin}
            </p>
            <p>
              حد الخصم الحسابي قبل هامش صفر: {result.safeBasisPoints / 100}% —
              ليس إذنًا بالخصم
            </p>
            <p>{result.note}</p>
          </div>
        ) : (
          <p role="status">{result.reason}</p>
        ))}
    </section>
  );
}
