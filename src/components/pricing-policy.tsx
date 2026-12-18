"use client";
import { useEffect, useState } from "react";
import {
  starterPolicy,
  validatePricingPolicy,
  suggestSale,
  type PricingPolicy,
} from "@/lib/intake/smart-pricing";
import { smartApi } from "@/lib/intake/admin-api";
type Settings = {
  version: number;
  policies: Record<string, PricingPolicy>;
  customers: { id: string; name: string }[];
};
export default function PricingPolicyEditor({
  production,
}: {
  production: boolean;
}) {
  const [settings, setSettings] = useState<Settings>(),
    [scope, setScope] = useState("global"),
    [policy, setPolicy] = useState<PricingPolicy>(starterPolicy),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [sample, setSample] = useState("100"),
    [sampleCurrency, setSampleCurrency] = useState("SAR");
  useEffect(() => {
    smartApi<Settings>(production, "intelligence/settings")
      .then((s) => {
        setSettings(s);
        setPolicy(s.policies.global || starterPolicy);
      })
      .catch((e) => setMessage(e.message));
  }, [production]);
  function changeScope(next: string) {
    setScope(next);
    setPolicy(
      settings?.policies[next] || settings?.policies.global || starterPolicy,
    );
    setMessage("");
  }
  let preview = "";
  try {
    const q = suggestSale(policy, sample, sampleCurrency);
    preview = `سعر مقترح للوحدة: ${q.unitPrice} ${q.currency} · ربح تقديري ${q.projectedProfit}`;
  } catch {
    preview = "أكملي السياسة وسعر الصرف والسعر التجريبي لعرض المحاكاة.";
  }
  return (
    <section className="panel purchase-helper" aria-label="سياسة التسعير الذكي">
      <h2>سياسة التسعير والربح</h2>
      <p>
        تُحفظ مرة واحدة للمنتجات الجديدة. لا تُغيّر الطلبات السابقة أو الفواتير
        المعتمدة. الاقتراح ينتظر مراجعتك واعتمادك.
      </p>
      {settings && !settings.policies.global && scope === "global" && (
        <p role="status">
          القيم المعروضة مثال. راجعيها واحفظيها لتفعيل التسعير التلقائي.
        </p>
      )}
      <form
        className="smart-policy-form"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setMessage("");
          try {
            const clean = validatePricingPolicy(policy);
            const r = await smartApi<{ version: number }>(
              production,
              "intelligence/settings",
              "POST",
              {
                operationId: crypto.randomUUID(),
                version: settings?.version,
                scope,
                policy: clean,
              },
            );
            setSettings(
              (s) =>
                s && {
                  ...s,
                  version: r.version,
                  policies: { ...s.policies, [scope]: clean },
                },
            );
            setMessage(
              "حُفظت السياسة؛ ستظهر اقتراحاتها أثناء مراجعة المنتجات دون اعتماد مالي تلقائي.",
            );
          } catch (e) {
            setMessage((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <label>
          نطاق السياسة
          <select
            value={scope.startsWith("product:") ? "product" : scope}
            onChange={(e) =>
              changeScope(
                e.target.value === "product" ? "product:" : e.target.value,
              )
            }
          >
            <option value="global">السياسة العامة</option>
            {settings?.customers.map((c) => (
              <option key={c.id} value={"customer:" + c.id}>
                استثناء العميلة: {c.name}
              </option>
            ))}
            <option value="product">استثناء منتج محدد</option>
          </select>
        </label>
        {scope.startsWith("product:") && (
          <label>
            مفتاح المنتج كما يظهر في تحليل الاستقبال
            <input
              value={scope.slice(8)}
              onChange={(e) => setScope("product:" + e.target.value)}
              placeholder="SHEIN:123456"
              required
            />
          </label>
        )}
        <label>
          عملة البيع
          <select
            value={policy.currency}
            onChange={(e) => {
              const currency = e.target.value as PricingPolicy["currency"];
              setPolicy((p) => ({
                ...p,
                currency,
                shipping: "0",
                fee: "0",
                minimumProfit: "0",
                roundTo: currency === "YER" ? "1" : "0.01",
                rates: { [currency]: "1" },
              }));
            }}
          >
            <option>SAR</option>
            <option>YER</option>
            <option>USD</option>
          </select>
        </label>
        <label>
          طريقة الربح
          <select
            value={policy.method}
            onChange={(e) =>
              setPolicy((p) => ({
                ...p,
                method: e.target.value as PricingPolicy["method"],
              }))
            }
          >
            <option value="markup">زيادة على التكلفة مع الشحن والرسوم</option>
            <option value="margin">هامش من سعر البيع</option>
          </select>
        </label>
        <label>
          نسبة الربح %
          <input
            type="number"
            min="0"
            max={policy.method === "margin" ? "95" : "1000"}
            step="0.01"
            value={policy.profitBps / 100}
            onChange={(e) =>
              setPolicy((p) => ({
                ...p,
                profitBps: Math.round(Number(e.target.value) * 100),
              }))
            }
            required
          />
        </label>
        {(
          [
            ["shipping", "شحن تقديري لكل قطعة"],
            ["fee", "رسوم لكل قطعة"],
            ["minimumProfit", "أدنى ربح لكل قطعة"],
            ["roundTo", "تقريب السعر لأعلى إلى مضاعف"],
          ] as const
        ).map(([key, label]) => (
          <label key={key}>
            {label} — {policy.currency}
            <input
              inputMode="decimal"
              value={policy[key]}
              onChange={(e) =>
                setPolicy((p) => ({ ...p, [key]: e.target.value }))
              }
              required
            />
          </label>
        ))}
        <details>
          <summary>أسعار الصرف — مطلوبة فقط للعملات المستخدمة</summary>
          <p>
            كم {policy.currency} تساوي وحدة واحدة من العملة المصدر؟ لا تُجلب
            أسعار الصرف من الإنترنت ولا نفترض ثباتها.
          </p>
          {["SAR", "USD", "YER", "AED", "EUR", "GBP"]
            .filter((c) => c !== policy.currency)
            .map((c) => (
              <label key={c}>
                1 {c} = … {policy.currency}
                <input
                  inputMode="decimal"
                  value={policy.rates[c] || ""}
                  onChange={(e) =>
                    setPolicy((p) => {
                      const rates = { ...p.rates };
                      if (e.target.value) rates[c] = e.target.value;
                      else delete rates[c];
                      return { ...p, rates };
                    })
                  }
                />
              </label>
            ))}
        </details>
        <button className="btn primary" disabled={busy || !settings}>
          حفظ سياسة التسعير
        </button>
        {scope !== "global" && settings?.policies[scope] && (
          <button
            type="button"
            className="btn secondary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const r = await smartApi<{ version: number }>(
                  production,
                  "intelligence/settings",
                  "POST",
                  {
                    operationId: crypto.randomUUID(),
                    version: settings.version,
                    scope,
                    remove: true,
                  },
                );
                const policies = { ...settings.policies };
                delete policies[scope];
                setSettings({ ...settings, version: r.version, policies });
                setPolicy(policies.global || starterPolicy);
                setMessage("أُلغي الاستثناء؛ تُستخدم السياسة الأعلى المتاحة.");
              } catch (e) {
                setMessage((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            إلغاء الاستثناء
          </button>
        )}
      </form>
      <details>
        <summary>جرّبي السياسة دون حفظ منتج أو فاتورة</summary>
        <label>
          السعر المرجعي
          <input
            value={sample}
            onChange={(e) => setSample(e.target.value)}
            inputMode="decimal"
          />
        </label>
        <label>
          العملة
          <select
            value={sampleCurrency}
            onChange={(e) => setSampleCurrency(e.target.value)}
          >
            {["SAR", "USD", "YER", "AED", "EUR", "GBP"].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <p>{preview}</p>
      </details>
      <p>
        الأولوية: استثناء المنتج ثم استثناء العميلة ثم السياسة العامة. ويمكن
        تعديل سعر المنتج نفسه قبل حفظه. الأرقام المقترحة ليست تكلفة مورد مؤكدة.
      </p>
      <p role="status">{message}</p>
    </section>
  );
}
