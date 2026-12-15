import {
  validatePlan,
  loadProgress,
  setProgress,
  reviewSummary,
} from "./queue.mjs";
const KEY = "asoom-shein-connect-plan-v1",
  PROGRESS = "asoom-shein-connect-progress-v1";
let plan, progress;
const message = document.querySelector("#message"),
  items = document.querySelector("#items");
const labels = {
  pending: "بانتظار المراجعة",
  reviewed: "راجعت السلة يدوياً — ليس شراءً مؤكداً",
  "price-changed": "السعر تغير — يلزم مراجعة",
  "out-of-stock": "غير متوفر",
  uncertain: "غير مؤكد — تحققي من السلة قبل إعادة المحاولة",
};
function element(tag, text) {
  const e = document.createElement(tag);
  e.textContent = text;
  return e;
}
function save() {
  // The plan/progress pair is a single atomic storage update; a quota/error never implies a saved state.
  localStorage.setItem(KEY, JSON.stringify({ plan, progress }));
}
function render() {
  items.replaceChildren();
  const counts = reviewSummary(plan, progress);
  document.querySelector("#summary").textContent =
    `البنود ${plan.items.length} · تمت مراجعتها ${counts.reviewed} · متعثرة ${counts["price-changed"] + counts["out-of-stock"] + counts.uncertain} · بانتظار المراجعة ${counts.pending}`;
  for (const row of plan.items) {
    const card = element("article", "");
    card.append(
      element("h2", row.title),
      element(
        "p",
        `طلب AS-${row.orderNumber} · المقاس ${row.size || "ناقص"} · اللون ${row.color || "ناقص"} · الكمية ${row.quantity} · العملة ${row.currency}`,
      ),
    );
    if (row.url) {
      const a = element("a", "فتح المنتج يدوياً في حساب SHEIN");
      a.href = row.url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.addEventListener("click", (e) => {
        if (
          progress[row.id] === "reviewed" &&
          !window.confirm(
            "سبق تسجيل مراجعة هذا البند. راجعي الكمية الموجودة في السلة لتجنب التكرار. هل تريدين فتحه؟",
          )
        )
          e.preventDefault();
        // Opening is never a success mark or an automatic add-to-cart.
      });
      card.append(a);
    } else
      card.append(
        element(
          "p",
          "لا يوجد رابط SHEIN صالح — عودي للطلب وأكملي البيانات دون تخمين.",
        ),
      );
    const label = element("label", "نتيجة المراجعة اليدوية");
    const select = document.createElement("select");
    for (const [value, text] of Object.entries(labels)) {
      const option = element("option", text);
      option.value = value;
      select.append(option);
    }
    select.value = progress[row.id];
    select.addEventListener("change", () => {
      const before = progress;
      progress = setProgress(progress, row.id, select.value);
      try {
        save();
        message.textContent =
          "حُفظت المراجعة محلياً. لم تُسجل عملية شراء أو دفع في ASOOM.";
        render();
      } catch {
        progress = before;
        select.value = before[row.id];
        message.textContent = "تعذر الحفظ المحلي. لم نفترض نجاح حفظ المراجعة.";
      }
    });
    label.append(select);
    card.append(label);
    items.append(card);
  }
}
document.querySelector("#plan").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    if (file.size > 2 * 1024 * 1024)
      throw Error("الملف كبير جداً. الحد 2 ميغابايت.");
    const next = validatePlan(JSON.parse(await file.text()));
    // Fingerprints change on any variant/quantity modification; repeated imports of unchanged items preserve review.
    const nextProgress = loadProgress(next, JSON.stringify(progress || {}));
    const old = { plan, progress };
    plan = next;
    progress = nextProgress;
    try {
      save();
    } catch (error) {
      plan = old.plan;
      progress = old.progress;
      throw error;
    }
    render();
    message.textContent =
      "استُوردت القائمة. الأسعار والمخزون ومحتوى السلة تحتاج تحققاً يدوياً؛ لا يوجد ترحيل آلي.";
  } catch (error) {
    message.textContent =
      error instanceof SyntaxError ? "ملف JSON غير صالح" : error.message;
  }
  e.target.value = "";
});
document.querySelector("#clear").addEventListener("click", () => {
  if (
    !window.confirm(
      "مسح القائمة والتقدم المحلي؟ لن يُحذف شيء من ASOOM أو سلة SHEIN.",
    )
  )
    return;
  try {
    localStorage.removeItem(KEY);
    localStorage.removeItem(PROGRESS);
    plan = undefined;
    progress = undefined;
    items.replaceChildren();
    document.querySelector("#summary").textContent = "";
    message.textContent = "مُسحت القائمة والتقدم من الجهاز فقط.";
  } catch {
    message.textContent = "تعذر المسح المحلي.";
  }
});
try {
  const saved = JSON.parse(localStorage.getItem(KEY) || "null");
  if (saved) {
    plan = validatePlan(saved.plan);
    progress = loadProgress(plan, JSON.stringify(saved.progress));
    render();
  }
} catch {
  message.textContent =
    "تعذر استعادة القائمة المحلية. أعيدي استيراد ملف صالح؛ لا نفترض أن السلة فارغة.";
}
