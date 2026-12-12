// Explicit local acceptance runner: writes only to the isolated development database.
// Run after starting the local integration preview. Never accepts a remote/production URL.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { offlineBrowserOptions } from "../tests/helpers/v2-browser.ts";
const support = await offlineBrowserOptions();
const browser = await chromium.launch(support.options);
const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
page.setDefaultTimeout(60000);
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const suffix = randomUUID().slice(0, 8);
const product = "طلب قبول متكامل " + suffix;
async function login(p) {
  await p.goto("http://127.0.0.1:3000/", { waitUntil: "domcontentloaded" });
  assert.match(await p.locator("body").innerText(), /معاينة تكامل معزولة/);
  await p.locator("[name=login]").fill("preview");
  await p.locator("[name=password]").fill("asoom-preview-2026");
  await p.getByRole("button", { name: "تسجيل الدخول", exact: true }).click();
  await p.getByRole("button", { name: "مركز التشغيل", exact: true }).click();
}
async function perform(name, fields = {}) {
  await page
    .getByRole("button", { name, exact: typeof name === "string" })
    .click();
  const dialog = page.getByRole("dialog");
  for (const [label, value] of Object.entries(fields)) {
    const input = dialog.getByLabel(label, { exact: true });
    if ((await input.evaluate((element) => element.tagName)) === "SELECT") {
      const option = await input.locator("option").nth(1).getAttribute("value");
      await input.selectOption(value || option);
    } else await input.fill(value);
  }
  await dialog.getByRole("checkbox").check();
  await dialog
    .getByRole("button", { name: "تأكيد وإرسال", exact: true })
    .click();
  await dialog.waitFor({ state: "hidden" });
}
try {
  await login(page);
  await page.getByRole("button", { name: "إنشاء طلب", exact: true }).click();
  const create = page.getByRole("dialog");
  await create.locator("[name=product]").fill(product);
  await create.locator("[name=quantity]").fill("2");
  await create.locator("[name=total]").fill("200");
  await create.locator("[name=initialPaid]").fill("0");
  await create.getByRole("button", { name: "حفظ الطلب", exact: true }).click();
  await create.waitFor({ state: "hidden" });
  await page.locator(".ops-order-row").filter({ hasText: product }).click();
  await page.getByRole("button", { name: "الفواتير", exact: true }).click();
  await perform("اعتماد وتجميد الفاتورة", {
    "سبب الاعتماد / الصفرية": "اعتماد قبول ربط معزول",
  });
  await page
    .getByRole("button", { name: "الحوالات والتحصيل", exact: true })
    .click();
  await perform("تسجيل إثبات حوالة", {
    "مزود الحوالة": "قبول محلي",
    "حساب الاستلام": "حساب اختبار",
    "مرجع الحوالة": "ACCEPT-" + suffix,
    "المبلغ بعملة الفاتورة": "200",
  });
  await perform("اعتماد الحوالة ACCEPT-" + suffix);
  await page.getByRole("button", { name: "الشراء", exact: true }).click();
  await perform("حجز كمية للشراء", { البند: "", الكمية: "2" });
  await perform(new RegExp("^تسجيل شراء "), {
    "الكمية المؤكدة من المورد": "2",
    "رقم طلب المورد المؤكد": "SUPPLIER-" + suffix,
  });
  await page
    .getByRole("button", { name: "الشحن والتسليم", exact: true })
    .click();
  await perform(/^إنشاء طرد — /, { "كمية الطرد": "2" });
  await perform(/^تأكيد تعبئة الطرد /);
  await perform(/^تسجيل تسليم الطرد /, {
    "الكمية المسلمة": "1",
    "الكمية التالفة (0 إن لا توجد)": "0",
    "الكمية الناقصة (0 إن لا توجد)": "0",
  });
  await perform(/^تسجيل تسليم الطرد /, {
    "الكمية المسلمة": "1",
    "الكمية التالفة (0 إن لا توجد)": "0",
    "الكمية الناقصة (0 إن لا توجد)": "0",
  });
  await page
    .locator(".ops-detail-head .badge")
    .filter({ hasText: "مكتمل" })
    .waitFor();
  await page.getByRole("button", { name: "المرتجعات", exact: true }).click();
  await perform("طلب إرجاع بنود مسلمة", {
    البند: "",
    "الكمية المرتجعة": "1",
    "سبب الإرجاع": "سبب إرجاع قبول تكامل معزول",
  });
  await perform(/^اعتماد المرتجع /);
  await perform(/^توثيق رد المرتجع /, {
    "مرجع الرد المالي الفعلي": "REFUND-" + suffix,
  });
  await page
    .getByRole("button", { name: "المستشار والتقارير", exact: true })
    .click();
  await page
    .getByRole("heading", {
      name: "تقرير محركات المستشار — حقائق الخادم",
      exact: true,
    })
    .waitFor();
  await page
    .getByLabel("ما الذي تريدين مراجعته في هذا الطلب؟", { exact: true })
    .fill("ما الإيراد والتسويات المسجلة؟");
  await page
    .getByRole("button", { name: "طلب تحليل للقراءة فقط", exact: true })
    .click();
  await page.getByText(/سؤالك: ما الإيراد والتسويات المسجلة/).waitFor();
  await mkdir(".cache/integrated-browser", { recursive: true });
  await page.screenshot({
    path: ".cache/integrated-browser/completed-advisor.png",
    fullPage: false,
  });
  await page.getByRole("button", { name: "الفواتير", exact: true }).click();
  await perform("إنشاء رابط العميل الخاص");
  const href = await page
    .getByRole("link", { name: "فتح مساحة العميل الخاصة", exact: true })
    .getAttribute("href");
  const context = await browser.newContext({
    viewport: { width: 360, height: 900 },
  });
  const customer = await context.newPage();
  customer.setDefaultTimeout(60000);
  customer.on("pageerror", (error) => errors.push(error.message));
  await customer.goto("http://127.0.0.1:3000" + href);
  await customer
    .getByRole("heading", { name: "فاتورتك وبنودك", exact: true })
    .waitFor();
  assert.doesNotMatch(
    await customer.locator("body").innerText(),
    /SUPPLIER-|إجمالي التكلفة|الهامش/,
  );
  assert.equal(await customer.evaluate(() => location.hash), "");
  await customer.screenshot({
    path: ".cache/integrated-browser/customer-360.png",
    fullPage: true,
  });
  assert.equal(
    await customer.evaluate(
      () => document.documentElement.scrollWidth > innerWidth + 1,
    ),
    false,
  );
  await context.close();
  await page.reload();
  await page.getByRole("button", { name: "مركز التشغيل", exact: true }).click();
  await page.locator(".ops-order-row").filter({ hasText: product }).click();
  await page
    .locator(".ops-detail-head .badge")
    .filter({ hasText: "مكتمل" })
    .waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "PASS: original UI -> frozen invoice -> transfer approval -> paid purchase -> parcel -> partial/full delivery -> reviewed return -> advisor -> isolated customer view; persisted after reload; no browser errors.",
  );
} catch (error) {
  console.error("LOCAL ACCEPTANCE FAILURE", error);
  await page
    .screenshot({
      path: ".cache/integrated-browser/failure.png",
      fullPage: true,
    })
    .catch(() => {});
  process.exitCode = 1;
} finally {
  await browser.close();
  support.cleanup();
}
