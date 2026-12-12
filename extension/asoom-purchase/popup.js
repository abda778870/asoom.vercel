"use strict";
const form = document.getElementById("form");
const status = document.getElementById("status");
const button = document.getElementById("send");
const value = (id) => document.getElementById(id).value.trim();
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!document.getElementById("consent").checked) {
    status.textContent = "تلزم موافقتك على إرسال الحقول المعروضة فقط.";
    return;
  }
  button.disabled = true;
  status.textContent = "بانتظار موافقتك ثم تأكيد الخادم…";
  try {
    const url = new URL(value("server"));
    if (
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== "/"
    )
      throw Error("أدخلي عنوان النظام فقط دون مسار أو رموز وصول.");
    if (
      url.protocol !== "https:" &&
      !(
        url.protocol === "http:" &&
        ["localhost", "127.0.0.1"].includes(url.hostname)
      )
    )
      throw Error("يلزم HTTPS، أو خادم تطوير محلي على جهازك.");
    const allowed = await chrome.permissions.request({
      origins: [url.origin + "/*"],
    });
    if (!allowed)
      throw Error("لم تمنحي إذن الاتصال بهذا العنوان. لم يتم الإرسال.");
    const payload = {
      sku: value("sku"),
      title: value("title"),
      quantity: Number(value("quantity")),
      currency: value("currency"),
    };
    if (value("price")) payload.unitPriceMinor = value("price");
    if (value("reference")) payload.supplierOrderRef = value("reference");
    const response = await fetch(
      url.origin + "/api/operations/extension/import",
      {
        method: "POST",
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ grant: value("grant"), payload }),
      },
    );
    const result = await response.json();
    if (!response.ok || result.confirmed !== true)
      throw Error(
        result.error ||
          "لم يؤكد الخادم الحفظ. حدّثي القائمة قبل إنشاء محاولة إقران جديدة.",
      );
    status.textContent =
      result.message +
      " أغلقي الإضافة ثم راجعي السجل داخل مركز التشغيل. لا يعاد استخدام الرمز لإضافة منتج آخر.";
    document.getElementById("grant").value = "";
    document.getElementById("consent").checked = false;
  } catch (error) {
    status.textContent =
      error instanceof Error
        ? error.message +
          " عند انقطاع الاتصال أعيدي نفس البيانات ونفس الرمز؛ الخادم يمنع تكرار الحفظ."
        : "لم نتأكد من الحفظ. راجعي القائمة على الخادم قبل المحاولة مجددًا.";
  } finally {
    button.disabled = false;
  }
});
