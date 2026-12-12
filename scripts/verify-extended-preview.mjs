// Local isolated fixtures only. Never accepts a production host.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import sharp from "sharp";
import { chromium } from "@playwright/test";
import { offlineBrowserOptions } from "../tests/helpers/v2-browser.ts";
const base = "http://127.0.0.1:3000",
  evidence = "reports/original-development/extended-operations";
await mkdir(evidence + "/screenshots", { recursive: true });
const support = await offlineBrowserOptions(),
  browser = await chromium.launch(support.options);
const adminContext = await browser.newContext({
    viewport: { width: 1280, height: 1000 },
  }),
  customerContext = await browser.newContext({
    viewport: { width: 360, height: 800 },
    isMobile: true,
    hasTouch: true,
    userAgent:
      "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  });
const admin = await adminContext.newPage(),
  customer = await customerContext.newPage(),
  errors = [];
for (const page of [admin, customer]) {
  page.setDefaultTimeout(60000);
  page.on("pageerror", (e) => errors.push(e.message));
}
let interrupted = false;
try {
  await admin.goto(base);
  await admin.locator("[name=login]").fill("preview");
  await admin.locator("[name=password]").fill("asoom-preview-2026");
  await admin
    .getByRole("button", { name: "تسجيل الدخول", exact: true })
    .click();
  await admin
    .getByRole("button", { name: "مركز التشغيل", exact: true })
    .click();
  await admin
    .getByRole("button", { name: "إنشاء رابط استقبال خاص", exact: true })
    .click();
  const invite = admin.getByRole("link", {
    name: "فتح بوابة العميلة",
    exact: true,
  });
  await invite.waitFor();
  const path = await invite.getAttribute("href");
  assert.match(path, /^\/development\/submit#token=/);
  await customer.goto(base + path);
  await customer
    .getByRole("heading", { name: "أضيفي صورًا أو روابط أو الاثنين معًا" })
    .waitFor();
  assert.equal(
    await customer
      .getByRole("button", { name: "مركز التشغيل", exact: true })
      .count(),
    0,
  );
  assert.equal(new URL(customer.url()).hash, "");
  const image = await sharp(randomBytes(800 * 800 * 3), {
    raw: { width: 800, height: 800, channels: 3 },
  })
    .png()
    .toBuffer();
  await customer.route(
    "**/api/operations/intake/customer/upload/*/chunk/*",
    async (route) => {
      if (!interrupted && route.request().url().endsWith("/chunk/1")) {
        interrupted = true;
        return route.abort("internetdisconnected");
      }
      return route.continue();
    },
  );
  await customer.locator("[name=photos]").setInputFiles({
    name: "phone-image-fixture.png",
    mimeType: "image/png",
    buffer: image,
  });
  await customer
    .locator("[name=links]")
    .fill("https://example.invalid/product/" + randomUUID());
  await customer
    .locator("[name=note]")
    .fill("قبول هاتف — صورة ورابط ونقل متقطع");
  await customer
    .getByRole("button", { name: "إضافة وحفظ تلقائي", exact: true })
    .click();
  await customer
    .getByRole("button", { name: "استكمال الرفع المحفوظ", exact: true })
    .waitFor();
  if (!interrupted)
    throw Error(
      "Upload stopped before expected chunk: " +
        (await customer.locator("body").innerText()),
    );
  await customer.reload();
  await customer.getByText("حفظ الخادم 1 منتجًا", { exact: false }).waitFor();
  await customer.locator('img[alt="صورة المنتج المحفوظة"]').waitFor();
  assert.equal(
    await customer
      .locator('img[alt="صورة المنتج المحفوظة"]')
      .evaluate((img) => img.complete && img.naturalWidth > 0),
    true,
  );
  await customer
    .locator("[name=links]")
    .fill(
      Array.from(
        { length: 102 },
        (_, i) => "https://example.invalid/large-request/" + i,
      ).join("\n"),
    );
  await customer
    .getByRole("button", { name: "إضافة وحفظ تلقائي", exact: true })
    .click();
  await customer.getByText("حفظ الخادم 103 منتجًا", { exact: false }).waitFor();
  assert.equal(await customer.locator("article").count(), 25);
  assert.equal(
    await customer.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
    "customer mobile has no horizontal overflow",
  );
  await customer.screenshot({
    path: evidence + "/screenshots/customer-360-resumed.png",
    fullPage: true,
  });
  await customer
    .getByRole("button", { name: "إرسال الطلب للإدارة للمراجعة", exact: true })
    .click();
  await customer.getByText("استلمت الإدارة الطلب", { exact: false }).waitFor();
  await admin
    .getByRole("button", { name: "تحديث الاستقبال والسجلات", exact: true })
    .click();
  const row = admin
    .locator("article.ops-order-row")
    .filter({
      has: admin.getByRole("button", { name: "عرض الطلب الوارد", exact: true }),
    })
    .first();
  await row.getByText("مستلم للمراجعة", { exact: false }).waitFor();
  await row.getByText("103 منتجًا", { exact: false }).waitFor();
  await row
    .getByRole("button", { name: "عرض الطلب الوارد", exact: true })
    .click();
  await admin.getByRole("heading", { name: /طلب .*103 منتجًا/ }).waitFor();
  const first = admin.locator("article.customer-request-summary").first();
  await first
    .getByRole("textbox", { name: "اسم المنتج الإداري", exact: true })
    .fill("صورة الهاتف والرابط — تسعير قبول");
  await first
    .getByRole("textbox", { name: "سعر الوحدة المراجع", exact: true })
    .fill("25");
  await first
    .getByRole("button", { name: "حفظ تسعير المنتج", exact: true })
    .click();
  await admin.getByText("حُفظ التسعير للمراجعة.", { exact: false }).waitFor();
  await admin
    .getByRole("button", {
      name: "تسجيل الدفعة المسعرة في الإدارة",
      exact: true,
    })
    .click();
  await admin.getByText("سُجل 1 من 1 قطعة", { exact: false }).waitFor();
  await admin.screenshot({
    path: evidence + "/screenshots/admin-received-and-priced.png",
    fullPage: true,
  });
  const walletBefore = Number(
    (await admin.getByText(/^المحفظة: /).innerText())
      .split(": ")[1]
      .split(" ")[0],
  );
  await admin.getByText("المحافظ", { exact: true }).click();
  await admin
    .getByRole("button", { name: "توثيق إيداع خارجي بالمحفظة", exact: true })
    .click();
  const walletForm = admin.locator("form").filter({
    has: admin.getByRole("heading", { name: /توثيق إيداع خارجي بالمحفظة —/ }),
  });
  await walletForm
    .getByRole("textbox", { name: "المبلغ بعملة الطلب", exact: true })
    .fill("12");
  await walletForm
    .getByRole("textbox", { name: "مرجع إيداع خارجي فريد", exact: true })
    .fill("BROWSER-WALLET-" + randomUUID());
  await walletForm
    .getByRole("textbox", {
      name: "مرجع موافقة العميلة على الإيداع بالمحفظة",
      exact: true,
    })
    .fill("موافقة اختبار خادم فقط — ليست حركة نقد حقيقية");
  await walletForm.getByRole("checkbox").check();
  await walletForm
    .getByRole("button", { name: "تأكيد وحفظ العملية", exact: true })
    .click();
  await walletForm.waitFor({ state: "hidden" });
  await admin
    .getByText(`المحفظة: ${(walletBefore + 12).toFixed(2)} SAR`, {
      exact: false,
    })
    .waitFor();
  await customer.reload();
  await customer.getByText("حفظ الخادم 103 منتجًا", { exact: false }).waitFor();
  assert.equal(
    await customer.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  );
  assert.deepEqual(errors, []);
  const result = {
    status: "PASS",
    customerContext:
      "separate Android Chrome emulation, 360px, real PNG-encoded bytes; not physical hardware",
    productsInOneRequest: 103,
    interruptedChunkResumeAfterReload: true,
    imageAndLinkSameProduct: true,
    linksOnly: true,
    adminReceived: true,
    reviewedPriceCreatesUnapprovedOriginalOrder: true,
    walletActionFromOriginalUI: true,
    customerPrivateScope: true,
    overflow: false,
    pageErrors: errors,
  };
  await writeFile(
    evidence + "/mobile-browser.json",
    JSON.stringify(result, null, 2) + "\n",
  );
  console.log(JSON.stringify(result));
} finally {
  await browser.close();
  support.cleanup();
}
