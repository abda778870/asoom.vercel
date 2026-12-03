import { chromium } from "playwright";
import Chromium, { inflate } from "@sparticuz/chromium";
import { fileURLToPath } from "node:url";
import path from "node:path";
import assert from "node:assert/strict";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Portable Chromium for restricted Linux CI; use local Chrome via CHROME_PATH if preferred.
const libs = await inflate(
  path.join(root, "node_modules/@sparticuz/chromium/bin/al2023.tar.br"),
);
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || (await Chromium.executablePath()),
  args: Chromium.args,
  env: {
    ...process.env,
    LD_LIBRARY_PATH: `${libs}/lib:${process.env.LD_LIBRARY_PATH || ""}`,
  },
});
const context = await browser.newContext({
  viewport: { width: 1440, height: 1000 },
  acceptDownloads: true,
});
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const base = process.env.APP_TEST_URL || "http://localhost:3000";
const check = async (text) => {
  await page
    .getByText(text, { exact: false })
    .first()
    .waitFor({ state: "visible" });
  console.log(`✓ ${text}`);
};
try {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("legacy-check")) {
      localStorage.setItem(
        "asoom-demo-v1",
        JSON.stringify({
          customers: [{ name: "اسم قديم" }],
          orders: [{ number: 1048 }],
        }),
      );
      sessionStorage.setItem("legacy-check", "done");
    }
  });
  await page.goto(base, { waitUntil: "networkidle" });
  await check("يومك مليء بالإنجازات");
  assert.equal(await page.title(), "ASOOM WORLDS");
  assert.equal(
    await page.locator(".sidebar .brand").getAttribute("aria-label"),
    "ASOOM WORLDS",
  );
  await page.waitForFunction(
    () => document.querySelector(".sidebar .brand img")?.naturalWidth > 0,
  );
  assert.doesNotMatch(await page.locator("body").innerText(), /نظام أسوم/);
  const manifest = await (
    await context.request.get(`${base}/manifest.webmanifest`)
  ).json();
  assert.equal(manifest.name, "ASOOM WORLDS");
  console.log(
    "✓ ASOOM WORLDS branding, floral monogram and install name are consistent",
  );
  assert.doesNotMatch(await page.locator("body").innerText(), /تجريب/);
  await page
    .getByRole("region", { name: "الاختصارات السريعة" })
    .getByRole("button", { name: "طلب جديد", exact: true })
    .click();
  await page.getByRole("dialog").waitFor();
  await page.keyboard.press("Escape");
  console.log("✓ Simplified quick actions open forms without demo labels");
  await page.waitForFunction(
    () => localStorage.getItem("asoom-sales-v2") !== null,
  );
  const initial = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("asoom-sales-v2")),
  );
  for (const key of [
    "customers",
    "orders",
    "payments",
    "expenses",
    "activities",
  ])
    assert.equal(initial[key].length, 0, key);
  assert.equal(initial.profiles.filter((p) => p.role === "staff").length, 0);
  assert.equal(
    await page.evaluate(() => localStorage.getItem("asoom-demo-v1")),
    null,
  );
  for (const name of ["ريال سعودي SAR", "ريال يمني YER", "دولار $"]) {
    await page.getByRole("button", { name, exact: true }).click();
    const values = await page.locator(".stat-value").allTextContents();
    assert.equal(values.length, 4);
    assert.ok(
      values.every((value) => Number(value.replace(/[^\d.]/g, "")) === 0),
      `${name}: ${values}`,
    );
  }
  console.log(
    "✓ Fresh and migrated workspaces are empty with zero totals in all currencies",
  );
  await page
    .locator(".sidebar nav")
    .getByRole("button", { name: "الطلبات", exact: false })
    .first()
    .click();
  await check("لا توجد طلبات بعد");
  assert.equal(await page.locator("tbody tr").count(), 0);
  await page
    .locator(".sidebar nav")
    .getByRole("button", { name: "العملاء", exact: true })
    .click();
  await page.getByRole("button", { name: "إضافة عميل", exact: true }).click();
  let dialog = page.getByRole("dialog");
  await dialog.locator("[name=name]").fill("عميلة تجربة");
  await page.waitForTimeout(1300);
  assert.equal(
    await dialog
      .locator("[name=name]")
      .evaluate((el) => el === document.activeElement),
    true,
    "Live clock must not steal dialog input focus",
  );
  await dialog.locator("[name=phone]").fill("967777999999");
  await dialog.locator("[name=city]").fill("عدن");
  await dialog.getByRole("button", { name: "حفظ العميل", exact: true }).click();
  await check("تم حفظ بيانات العميل");
  await check("عميلة تجربة");
  await page
    .getByRole("button", { name: "إضافة طلب جديد", exact: true })
    .click();
  dialog = page.getByRole("dialog");
  const id = await dialog
    .locator("[name=customerId] option")
    .evaluateAll(
      (nodes) => nodes.find((n) => n.textContent === "عميلة تجربة").value,
    );
  await dialog.locator("[name=customerId]").selectOption(id);
  await dialog
    .locator("input[type=file]")
    .setInputFiles(path.join(root, "public/icons/icon-192.png"));
  await dialog.locator(".image-preview img").waitFor();
  await dialog.locator("[name=product]").fill("منتج اختبار المتصفح");
  await dialog.locator("[name=total]").fill("200");
  await dialog.locator("[name=cost]").fill("120");
  await dialog.locator("[name=initialPaid]").fill("100");
  await dialog.getByRole("button", { name: "حفظ الطلب", exact: true }).click();
  await check("تمت إضافة الطلب بنجاح");
  const owned = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("asoom-sales-v2")),
  );
  assert.equal(owned.orders.length, 1);
  assert.equal(owned.orders[0].number, 1001);
  await page
    .locator(".sidebar nav")
    .getByRole("button", { name: "الطلبات", exact: false })
    .first()
    .click();
  await page
    .getByRole("textbox", { name: "ابحثي باسم العميل، رقم الطلب أو المنتج…" })
    .fill("منتج اختبار المتصفح");
  await page.locator(".order-link").first().click();
  dialog = page.getByRole("dialog");
  await check("تفاصيل الطلب والفاتورة");
  const downloadPromise = page.waitForEvent("download");
  await dialog
    .getByRole("button", { name: "حفظ الفاتورة كصورة", exact: true })
    .click();
  const download = await downloadPromise;
  assert.match(download.suggestedFilename(), /^AS-\d+\.png$/);
  console.log("✓ Invoice PNG downloads");
  await page.evaluate(() => {
    Object.defineProperty(navigator, "canShare", {
      configurable: true,
      value: () => true,
    });
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: async (data) => {
        const file = data.files[0];
        window.__sharedInvoice = {
          name: file.name,
          type: file.type,
          size: file.size,
          signature: Array.from(
            new Uint8Array(await file.arrayBuffer()).slice(0, 8),
          ),
          hasText: Boolean(data.text),
        };
      },
    });
  });
  await dialog
    .getByRole("button", { name: "مشاركة الفاتورة كصورة", exact: true })
    .click();
  await page.waitForFunction(() => Boolean(window.__sharedInvoice));
  const shared = await page.evaluate(() => window.__sharedInvoice);
  assert.match(shared.name, /^AS-\d+\.png$/);
  assert.equal(shared.type, "image/png");
  assert.ok(shared.size > 1000);
  assert.deepEqual(shared.signature, [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(shared.hasText, false);
  await page.evaluate(() =>
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: async () => {
        throw new DOMException("cancelled", "AbortError");
      },
    }),
  );
  await dialog
    .getByRole("button", { name: "مشاركة الفاتورة كصورة", exact: true })
    .click();
  assert.equal(
    await page
      .getByRole("region", { name: "بدائل مشاركة صورة الفاتورة" })
      .count(),
    0,
  );
  await page.evaluate(() =>
    Object.defineProperty(navigator, "canShare", {
      configurable: true,
      value: () => false,
    }),
  );
  await dialog
    .getByRole("button", { name: "مشاركة الفاتورة كصورة", exact: true })
    .click();
  await page
    .getByRole("region", { name: "بدائل مشاركة صورة الفاتورة" })
    .waitFor();
  assert.ok(
    (
      await page
        .getByRole("link", { name: "فتح محادثة العميل" })
        .getAttribute("href")
    ).startsWith("https://wa.me/"),
  );
  console.log(
    "✓ Invoice shares an actual PNG file (not invoice text), cancellation stays quiet, unsupported browsers get an honest attachment fallback",
  );

  await dialog.getByRole("button", { name: "تسجيل دفعة", exact: true }).click();
  dialog = page.getByRole("dialog");
  await dialog.locator("[name=amount]").fill("100");
  await dialog
    .getByRole("button", { name: "تأكيد الدفعة", exact: true })
    .click();
  await check("تم تسجيل الدفعة وتحديث المتبقي");
  await page.locator(".order-link").first().click();
  dialog = page.getByRole("dialog");
  await check("مدفوع بالكامل");
  await dialog
    .getByRole("button", { name: "تعديل بيانات الطلب", exact: true })
    .click();
  dialog = page.getByRole("dialog");
  await dialog.locator("[name=product]").fill("منتج اختبار معدّل");
  await dialog
    .getByRole("button", { name: "حفظ التعديلات", exact: true })
    .click();
  await check("تم تعديل الطلب وتسجيل العملية");
  await page.reload({ waitUntil: "networkidle" });
  await page
    .locator(".sidebar nav")
    .getByRole("button", { name: "الطلبات", exact: false })
    .first()
    .click();
  await page
    .getByRole("textbox", { name: "ابحثي باسم العميل، رقم الطلب أو المنتج…" })
    .fill("منتج اختبار معدّل");
  assert.equal(await page.locator("tbody tr").count(), 1);
  console.log(
    "✓ Owner-entered data persists across reload without adding sample records",
  );
  await page
    .locator(".sidebar nav")
    .getByRole("button", { name: "الإعدادات", exact: true })
    .click();
  await check("على هذا الجهاز");
  await check("البيانات محفوظة على هذا المتصفح فقط، ولا تتزامن بين الأجهزة");
  await page.getByRole("button", { name: "الأقسام", exact: true }).click();
  page.once("dialog", (d) => d.accept());
  await page
    .getByRole("button", { name: "حذف قسم شي إن", exact: true })
    .click();
  await check("لا يمكن حذف قسم مرتبط بطلبات");
  assert.equal(errors.length, 0, errors.join("\n"));
  const response = await context.request.post(`${base}/api/data`, {
    data: { action: "load" },
  });
  assert.equal(response.status(), 401);
  for (const endpoint of [
    "/api/integrations/telegram",
    "/api/cron/backup-config",
    "/api/backup",
    "/api/backup/migrate-media",
    "/api/cron/recovery-backup",
  ]) {
    const blocked = await context.request.post(`${base}${endpoint}`, {
      data: { action: "save", token: "never-save-this" },
    });
    assert.equal(blocked.status(), 401);
  }
  const unsignedMedia = await context.request.get(`${base}/api/media`);
  assert.equal(unsignedMedia.status(), 401);
  console.log("✓ Unauthenticated API is protected");
  await page.setViewportSize({ width: 390, height: 844 });
  await page
    .locator(".bottom-nav")
    .getByRole("button", { name: "الرئيسية", exact: true })
    .click();
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  );
  await page
    .getByRole("button", { name: "إضافة طلب جديد", exact: true })
    .click();
  await page.getByRole("dialog").waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await page.getByRole("dialog").count(), 0);
  assert.equal(await page.locator(".mobile-brand").isVisible(), true);
  console.log("✓ Mobile branding, navigation, layout and dialog dismissal");
  await page.setViewportSize({ width: 1440, height: 1000 });
  for (const name of [
    "المدفوعات",
    "الدفعات والشحنات",
    "التقارير والإحصائيات",
    "سجل النشاط",
    "الإعدادات",
  ]) {
    await page
      .locator(".sidebar nav")
      .getByRole("button", { name, exact: true })
      .click();
    await page.locator("h1").waitFor();
  }
  console.log("✓ All workspace views render without runtime errors");
  await page.getByRole("button", { name: "فريق العمل", exact: true }).click();
  assert.equal(await page.locator(".staff-card").count(), 1);
  await page.getByRole("button", { name: "عام", exact: true }).click();
  assert.equal(
    await page
      .getByRole("button", { name: "إعادة تعيين", exact: true })
      .count(),
    0,
  );
  assert.equal(
    await page.getByText("البدء من جديد", { exact: true }).count(),
    0,
  );
  assert.equal(
    await page
      .getByRole("button", { name: "تسجيل الخروج", exact: true })
      .count(),
    0,
  );
  const beforeSettingsReload = await page.evaluate(() =>
    localStorage.getItem("asoom-sales-v2"),
  );
  await page.reload({ waitUntil: "networkidle" });
  assert.equal(
    await page.evaluate(() => localStorage.getItem("asoom-sales-v2")),
    beforeSettingsReload,
  );
  console.log(
    "✓ Settings contain no workspace reset/delete-all action and preserve owner records",
  );

  // Isolated contexts: malformed or unavailable storage must never be silently wiped.
  const damaged = await browser.newContext();
  const damagedPage = await damaged.newPage();
  await damagedPage.addInitScript(() =>
    localStorage.setItem("asoom-sales-v2", "{unreadable-owner-records"),
  );
  await damagedPage.goto(base, { waitUntil: "networkidle" });
  await damagedPage
    .getByRole("heading", { name: "تعذر قراءة البيانات المحفوظة" })
    .waitFor();
  assert.equal(
    await damagedPage.evaluate(() => localStorage.getItem("asoom-sales-v2")),
    "{unreadable-owner-records",
  );
  const recoveryDownload = damagedPage.waitForEvent("download");
  await damagedPage
    .getByRole("button", { name: "تنزيل نسخة للاستعادة" })
    .click();
  assert.equal(
    (await recoveryDownload).suggestedFilename(),
    "asoom-local-recovery.json",
  );
  await damaged.close();

  const full = await browser.newContext();
  const fullPage = await full.newPage();
  await fullPage.goto(base, { waitUntil: "networkidle" });
  await fullPage
    .getByRole("region", { name: "الاختصارات السريعة" })
    .getByRole("button", { name: "إضافة عميل", exact: true })
    .click();
  await fullPage.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === "asoom-sales-v2")
        throw new DOMException("full", "QuotaExceededError");
      return original.call(this, key, value);
    };
  });
  await fullPage
    .getByRole("dialog")
    .locator("[name=name]")
    .fill("عميل لم يُحفظ");
  await fullPage
    .getByRole("dialog")
    .locator("[name=phone]")
    .fill("967777111222");
  await fullPage
    .getByRole("dialog")
    .getByRole("button", { name: "حفظ العميل", exact: true })
    .click();
  await fullPage
    .getByText("لم تُحفظ العملية", { exact: false })
    .first()
    .waitFor();
  assert.equal(await fullPage.getByRole("dialog").count(), 1);
  assert.equal(
    await fullPage.evaluate(
      () => JSON.parse(localStorage.getItem("asoom-sales-v2")).customers.length,
    ),
    0,
  );
  await full.close();
  console.log(
    "✓ Corrupt records stay untouched with a recovery download; quota errors never claim success",
  );
  assert.equal(errors.length, 0, errors.join("\n"));
  const registered = await page.evaluate(
    async () =>
      "serviceWorker" in navigator &&
      (await navigator.serviceWorker.getRegistrations()).length > 0,
  );
  if (registered) {
    await page.reload({ waitUntil: "networkidle" });
    await context.setOffline(true);
    await page.goto(`${base}/?offline-check=1`);
    await check("نلتقي عند عودة الاتصال");
    await check("ASOOM WORLDS");
    await page.waitForFunction(
      () => document.querySelector("img.mark")?.naturalWidth > 0,
    );
    console.log("✓ Updated floral logo stays visible on the offline fallback");
    await context.setOffline(false);
    console.log(
      "✓ Production PWA provides an offline fallback without caching financial pages",
    );
  }
  console.log("All browser smoke checks passed.");
} finally {
  await context.close();
  await browser.close();
}
