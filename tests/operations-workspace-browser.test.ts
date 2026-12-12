import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium, type Browser, type Page } from "@playwright/test";
import { offlineBrowserOptions } from "./helpers/v2-browser";
import { buildOperationsPreview } from "./helpers/operations-preview.mjs";

let browser: Browser, cleanup: (() => void) | undefined;
let preview: Awaited<ReturnType<typeof buildOperationsPreview>>;
before(async () => {
  preview = await buildOperationsPreview();
  const support = await offlineBrowserOptions();
  cleanup = support.cleanup;
  browser = await chromium.launch(support.options);
});
after(async () => {
  await browser?.close();
  cleanup?.();
});
async function setup(width = 1280) {
  const context = await browser.newContext({
    viewport: { width, height: 1000 },
  });
  const page = await context.newPage();
  const unexpected: string[] = [];
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== "https://operations-fixture.invalid") {
      unexpected.push(url.pathname);
      return route.abort();
    }
    if (url.pathname === "/")
      return route.fulfill({ contentType: "text/html", body: preview.html });
    if (url.pathname === "/preview.js")
      return route.fulfill({
        contentType: "text/javascript",
        body: preview.javascript,
      });
    if (url.pathname === "/preview-font.woff2")
      return route.fulfill({
        contentType: "font/woff2",
        body: readFileSync(
          "node_modules/@fontsource/tajawal/files/tajawal-arabic-400-normal.woff2",
        ),
      });
    if (url.pathname === "/brand/monogram.svg")
      return route.fulfill({
        contentType: "image/svg+xml",
        body: readFileSync("public/brand/monogram.svg"),
      });
    unexpected.push(url.pathname);
    return route.abort();
  });
  await page.goto("https://operations-fixture.invalid/");
  await page.getByRole("heading", { name: "من الطلب إلى التسليم" }).waitFor();
  return {
    page,
    context,
    check: () => {
      assert.deepEqual(unexpected, []);
      assert.deepEqual(errors, []);
    },
  };
}
async function openFirst(page: Page) {
  await page.locator(".ops-order-row").first().click();
}

for (const width of [360, 1280])
  test(`operations ${width}px: original actions, order sections, customer directory and responsive navigation`, async () => {
    const { page, context, check } = await setup(width);
    try {
      await page
        .getByRole("button", { name: "إنشاء طلب", exact: true })
        .click();
      await page
        .getByRole("dialog", { name: "إضافة طلب جديد", exact: true })
        .waitFor();
      await page.keyboard.press("Escape");
      await page.getByLabel("بحث مركز التشغيل").fill("AS-١٠٤٨");
      assert.equal(await page.locator(".ops-order-row").count(), 1);
      await openFirst(page);
      assert.match(
        await page.locator(".ops-detail-head").innerText(),
        /AS-1048/,
      );
      await page
        .getByRole("button", { name: "عرض الفاتورة", exact: true })
        .click();
      assert.equal(
        await page.locator("#preview-opened").textContent(),
        "invoice:o1",
      );
      await page.getByRole("dialog").waitFor();
      await page.keyboard.press("Escape");
      await page
        .getByRole("button", { name: "تسجيل دفعة", exact: true })
        .click();
      assert.equal(
        await page.locator("#preview-opened").textContent(),
        "payment:o1",
      );
      await page.keyboard.press("Escape");
      for (const label of [
        "التسعير",
        "الفواتير",
        "الحوالات والتحصيل",
        "الشراء",
        "الشحن والتسليم",
        "المرتجعات",
        "المستشار والتقارير",
      ]) {
        await page.getByRole("button", { name: label, exact: true }).click();
        await page
          .getByText("بانتظار ربط المحرك المنجز", { exact: true })
          .waitFor();
      }
      if (width === 360)
        await page
          .getByRole("button", { name: "قائمة الطلبات", exact: true })
          .click();
      await page
        .getByRole("button", { name: "دليل العملاء", exact: true })
        .click();
      await page.getByLabel("بحث دليل العملاء").fill("967777123451");
      assert.equal(await page.locator(".ops-customer").count(), 1);
      await page.getByRole("button", { name: "كشف حساب", exact: true }).click();
      assert.equal(
        await page.locator("#preview-opened").textContent(),
        "statement:c1",
      );
      await page.keyboard.press("Escape");
      await page
        .getByRole("button", { name: "عرض طلبات العميل", exact: true })
        .click();
      assert.equal(await page.locator(".ops-order-row").count(), 2);
      await page
        .getByRole("button", { name: "إلغاء تحديد العميل", exact: true })
        .click();
      assert.equal(await page.locator(".ops-order-row").count(), 16);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1,
      );
      assert.equal(overflow, false);
      check();
    } finally {
      await context.close();
    }
  });

test("operations: confirmed adapter actions, safe retry key, frozen fields after uncertain response and read-only advisor", async () => {
  const { page, context, check } = await setup();
  try {
    await page.getByLabel("وضع المعاينة").selectOption("save-retry");
    await openFirst(page);
    await page
      .getByRole("button", { name: "الشحن والتسليم", exact: true })
      .click();
    await page
      .getByRole("button", { name: "مراجعة السجل التجريبي", exact: true })
      .click();
    const dialog = page.getByRole("dialog");
    await dialog
      .getByLabel("ملاحظة المراجعة", { exact: true })
      .pressSequentially("مراجعة يدوية");
    assert.equal(
      await dialog.getByLabel("ملاحظة المراجعة", { exact: true }).inputValue(),
      "مراجعة يدوية",
    );
    await dialog
      .getByLabel("قرار المراجعة", { exact: true })
      .selectOption("review");
    const confirm = dialog.getByRole("button", {
      name: "تأكيد وإرسال",
      exact: true,
    });
    assert.equal(await confirm.isDisabled(), true);
    await dialog.getByRole("checkbox").check();
    await confirm.click();
    assert.equal(
      await dialog
        .getByRole("button", { name: "بانتظار تأكيد الخادم…", exact: true })
        .isDisabled(),
      true,
    );
    await dialog.getByRole("alert").waitFor();
    assert.equal(
      await dialog.getByLabel("ملاحظة المراجعة", { exact: true }).isDisabled(),
      true,
    );
    await dialog
      .getByRole("button", { name: "إعادة المحاولة بنفس المرجع", exact: true })
      .click();
    await dialog.waitFor({ state: "hidden" });
    await page
      .getByText("تأكيد تجريبي من المحاكي المحلي فقط — لا توجد عملية حقيقية.", {
        exact: true,
      })
      .waitFor();
    const calls = await page.evaluate(
      () =>
        (
          window as unknown as {
            __opsCalls: {
              operationId: string;
              revision: string;
              values: Record<string, string>;
            }[];
          }
        ).__opsCalls,
    );
    assert.equal(calls.length, 2);
    assert.equal(calls[0].operationId, calls[1].operationId);
    assert.deepEqual(calls[0].values, calls[1].values);
    assert.equal(calls[0].revision, "fixture-revision-1");
    await page
      .getByRole("button", { name: "المستشار والتقارير", exact: true })
      .click();
    await page
      .getByRole("heading", { name: "سجل تجريبي — advisor", exact: true })
      .waitFor();
    await page
      .getByLabel("ما الذي تريدين مراجعته في هذا الطلب؟", { exact: true })
      .fill("ما البيانات الناقصة؟");
    await page
      .getByRole("button", { name: "طلب تحليل للقراءة فقط", exact: true })
      .click();
    await page
      .getByText("سؤال تجريبي: ما البيانات الناقصة؟", { exact: true })
      .waitFor();
    assert.equal(
      await page.evaluate(
        () =>
          (window as unknown as { __opsCalls: unknown[] }).__opsCalls.length,
      ),
      2,
    );
    assert.equal(
      await page
        .getByRole("button", { name: "مراجعة السجل التجريبي", exact: true })
        .count(),
      0,
    );
    check();
  } finally {
    await context.close();
  }
});

test("operations: load errors, stale section responses and existing permission-gated entry points", async () => {
  const { page, context, check } = await setup();
  try {
    await page.getByLabel("وضع المعاينة").selectOption("load-error");
    await openFirst(page);
    await page.getByRole("button", { name: "الشراء", exact: true }).click();
    await page.getByRole("alert").waitFor();
    await page
      .getByRole("button", { name: "إعادة المحاولة", exact: true })
      .click();
    await page.getByRole("alert").waitFor();
    await page.getByLabel("وضع المعاينة").selectOption("connected");
    await openFirst(page);
    await page.getByRole("button", { name: "الشراء", exact: true }).click();
    await page.getByRole("button", { name: "المرتجعات", exact: true }).click();
    await page
      .getByRole("heading", { name: "سجل تجريبي — returns", exact: true })
      .waitFor();
    assert.equal(
      await page
        .getByRole("heading", { name: "سجل تجريبي — purchase", exact: true })
        .count(),
      0,
    );
    assert.equal(
      await page
        .getByRole("button", { name: "إجراء غير مسموح", exact: true })
        .isDisabled(),
      true,
    );
    await page.getByLabel("وضع المعاينة").selectOption("read-only");
    await openFirst(page);
    for (const name of ["إنشاء طلب", "إضافة عميل", "تسجيل دفعة", "تعديل الطلب"])
      assert.equal(
        await page.getByRole("button", { name, exact: true }).count(),
        0,
      );
    assert.equal(
      await page
        .getByRole("button", { name: "عرض الفاتورة", exact: true })
        .count(),
      1,
    );
    check();
  } finally {
    await context.close();
  }
});
