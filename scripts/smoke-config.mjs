import sharp from "sharp";
import { PDFDocument } from "pdf-lib";
import { chromium } from "playwright";
import Chromium, { inflate } from "@sparticuz/chromium";
import path from "node:path";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";

// Run against a build with test-only environment values. All cloud calls are intercepted.
const base = process.env.APP_TEST_URL || "http://localhost:3000";
const mode = process.env.EXPECT_APP_MODE;
assert.ok(
  ["cloud", "invalid"].includes(mode),
  "Set EXPECT_APP_MODE=cloud or invalid",
);
const libs = await inflate(
  path.resolve("node_modules/@sparticuz/chromium/bin/al2023.tar.br"),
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
  serviceWorkers: "block",
  reducedMotion: "reduce",
});
const page = await context.newPage();
async function checkDialogLayout(dialog, label, { centered = false } = {}) {
  const sizes = [
    [320, 640],
    [360, 740],
    [390, 844],
    [768, 1024],
    [1024, 768],
    [1366, 900],
    [844, 390],
    [360, 400],
  ];
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    const box = await dialog.boundingBox();
    assert.ok(box, `${label} visible at ${width}×${height}`);
    assert.ok(
      box.x >= 10 && box.x + box.width <= width - 10,
      `${label} horizontal gutters at ${width}: ${JSON.stringify(box)}`,
    );
    assert.ok(
      box.y >= 9 && box.y + box.height <= height - 9,
      `${label} vertical bounds at ${width}×${height}: ${JSON.stringify(box)}`,
    );
    if (width === 1366) {
      await dialog.evaluate((el) => {
        el.scrollTop = 0;
      });
      await page.screenshot({ path: `.arena/auth-review/${label}-laptop.png` });
    }
    if (centered) {
      assert.ok(
        Math.abs(box.x + box.width / 2 - width / 2) < 2,
        `${label} centered horizontally`,
      );
      assert.ok(
        Math.abs(box.y + box.height / 2 - height / 2) < 2,
        `${label} centered vertically`,
      );
    }
    assert.equal(
      await dialog.evaluate((el) => el.scrollWidth > el.clientWidth + 1),
      false,
      `${label} no horizontal scrolling at ${width}`,
    );
    const lastAction = dialog.locator("button:not([disabled]):visible").last();
    await lastAction.scrollIntoViewIfNeeded();
    const actionBox = await lastAction.boundingBox();
    assert.ok(
      actionBox && actionBox.y >= 0 && actionBox.y + actionBox.height <= height,
      `${label} last action reachable at ${width}×${height}`,
    );
    const fields = dialog.locator(
      'input:not([type="file"]):not([type="checkbox"]),select,textarea',
    );
    for (const field of await fields.all()) {
      if (await field.isVisible())
        assert.ok(
          await field.evaluate(
            (el) => parseFloat(getComputedStyle(el).fontSize) >= 16,
          ),
          `${label} readable input, no iOS focus zoom`,
        );
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await dialog.evaluate((el) => {
    el.scrollTop = 0;
  });
  const dismiss = page.getByRole("button", {
    name: "إغلاق التنبيه",
    exact: true,
  });
  if (await dismiss.isVisible()) await dismiss.click();
  await page.screenshot({
    path: `.arena/auth-review/${label}-responsive.png`,
    fullPage: false,
  });
}
async function checkPageLayout(label) {
  for (const [width, height] of [
    [320, 640],
    [390, 844],
    [768, 1024],
    [1024, 768],
    [1366, 900],
  ]) {
    await page.setViewportSize({ width, height });
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth + 1,
      ),
      false,
      `${label} no page overflow at ${width}`,
    );
  }
}
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const saved = "owner-local-records-must-not-be-read-or-overwritten";
await page.addInitScript(
  (value) => localStorage.setItem("asoom-sales-v2", value),
  saved,
);
const profile = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "مالكة الاختبار",
  username: "owner",
  role: "admin",
  active: true,
  permissions: { add: true, payment: true, delete: true, profit: true },
};
const token = `e30.${Buffer.from(JSON.stringify({ sub: profile.id, role: "authenticated", exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url")}.mock-signature`;
let delegatedRole = "staff";
let invoiceCase = false;
let invoiceVariant = "";
let statementCase = false;
const savedOrders = [];
const trashRows = [];
let activityInTrash = false;
let orderInTrash = false,
  orderPurged = false,
  restoreFails = true,
  purgeFails = true,
  trashCalls = 0;

const fixtureItemImages = [1, 2].map(
  (n) => `${profile.id}/00000000-0000-4000-8000-00000000000${n}.jpg`,
);
// Production-shaped URLs: same endpoint, different media tickets. Export must not cache by path alone.
const fixtureColors = ["red", "blue"];
const fixtureImageBytes = await Promise.all(
  fixtureColors.map((background) =>
    sharp({ create: { width: 64, height: 64, channels: 3, background } })
      .png()
      .toBuffer(),
  ),
);
const fixturePreviews = fixtureColors.map(
  (color) => `/api/media?ticket=fixture-${color}`,
);
await page.route(/\/api\/media\?ticket=fixture-(red|blue)$/, async (route) => {
  const color = new URL(route.request().url()).searchParams
    .get("ticket")
    .slice("fixture-".length);
  await route.fulfill({
    status: 200,
    contentType: "image/png",
    headers: { "Cache-Control": "no-store" },
    body: fixtureImageBytes[fixtureColors.indexOf(color)],
  });
});
async function assertDistinctExportImages(bytes) {
  const { data, info } = await sharp(bytes)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let red = 0,
    blue = 0;
  for (let offset = 0; offset < data.length; offset += info.channels) {
    if (data[offset] > 230 && data[offset + 1] < 30 && data[offset + 2] < 30)
      red++;
    if (data[offset] < 30 && data[offset + 1] < 30 && data[offset + 2] > 230)
      blue++;
  }
  assert.ok(
    red > 500 && blue > 500,
    `export must contain distinct red AND blue product photos, got ${red}/${blue}`,
  );
}

let uploadFails = false;
let uploadFailAfter = 0;
const uploadedPaths = [];
await page.route("**/api/upload", async (route) => {
  const path = `${profile.id}/${crypto.randomUUID()}.jpg`;
  const fails = uploadFails && uploadedPaths.length >= uploadFailAfter;
  if (!fails) uploadedPaths.push(path);
  await route.fulfill({
    status: fails ? 400 : 200,
    json: fails
      ? { error: "تعذر أرشفة السند" }
      : {
          archived: true,
          path,
        },
  });
});
let removedColleague = false,
  removalFails = true,
  removalCalls = 0;
const colleague = {
  ...profile,
  id: "22222222-2222-4222-8222-222222222222",
  name: "زميلة الاختبار",
  username: "colleague",
  role: "staff",
};
let allowLogin = false;
let allowLoad = true;
let cloudCalls = 0;
let recoveryFails = true;
let otpFails = true;
let emailChangePending = "";
let passwordUpdateFails = true;
const authUser = {
  id: profile.id,
  email: "owner@example.test",
  email_confirmed_at: "2026-01-01T00:00:00Z",
  aud: "authenticated",
  role: "authenticated",
  app_metadata: {},
  user_metadata: {},
  created_at: new Date().toISOString(),
};
await page.route("**/api/auth/recovery", async (route) => {
  assert.equal(route.request().postDataJSON().email, "owner@example.test");
  await route.fulfill({
    status: recoveryFails ? 429 : 200,
    json: recoveryFails
      ? { error: "محاولات كثيرة أو تجاوز حد إرسال البريد؛ انتظري قليلاً" }
      : { message: "إذا كان البريد مؤكداً فسيصلك كود من النظام" },
  });
});
await page.route("https://*.supabase.co/**", async (route) => {
  cloudCalls++;
  const url = new URL(route.request().url());
  if (url.pathname.endsWith("/recover")) {
    throw new Error(
      "Default Supabase link email must not be requested by the system-code flow",
    );
  } else if (url.pathname.endsWith("/verify")) {
    const body = route.request().postDataJSON();
    assert.equal(body.email, "owner@example.test");
    assert.equal(body.token, "001234");
    assert.equal(body.type, "recovery");
    await route.fulfill({
      status: otpFails ? 403 : 200,
      json: otpFails
        ? { error_code: "otp_expired", message: "test invalid otp" }
        : {
            access_token: token,
            refresh_token: "mock-refresh-token",
            expires_in: 3600,
            token_type: "bearer",
            user: authUser,
          },
    });
  } else if (url.pathname.endsWith("/user")) {
    if (route.request().method() === "PUT") {
      const body = route.request().postDataJSON();
      if (body.password) {
        await route.fulfill({
          status: passwordUpdateFails ? 400 : 200,
          json: passwordUpdateFails
            ? { error_code: "weak_password", message: "test weak password" }
            : authUser,
        });
        return;
      }
      assert.equal(body.email, "new-owner@example.test");
      emailChangePending = body.email;
    }
    await route.fulfill({
      status: 200,
      json: { ...authUser, new_email: emailChangePending },
    });
  } else if (url.pathname.endsWith("/token")) {
    await route.fulfill({
      status: allowLogin ? 200 : 400,
      json: allowLogin
        ? {
            access_token: token,
            refresh_token: "mock-refresh-token",
            expires_in: 3600,
            token_type: "bearer",
            user: {
              id: profile.id,
              email: authUser.email,
              aud: "authenticated",
              role: "authenticated",
              app_metadata: {},
              user_metadata: {},
              created_at: new Date().toISOString(),
            },
          }
        : {
            message: "Invalid login credentials",
            error_code: "invalid_credentials",
          },
    });
  } else if (url.pathname.endsWith("/logout")) {
    await route.fulfill({ status: 204 });
  } else
    await route.fulfill({
      status: 400,
      json: { message: "Unexpected mock cloud request" },
    });
});
await page.route("**/api/auth/staff", async (route) => {
  const body = route.request().postDataJSON();
  assert.equal(body.username, "staff");
  assert.equal(body.password, "staff-test-password-123");
  await route.fulfill({
    status: 200,
    json: {
      session: { access_token: token, refresh_token: "mock-refresh-token" },
    },
  });
});
await page.route("**/api/data", async (route) => {
  const body = route.request().postDataJSON();
  if (
    ["trash", "restore"].includes(body.action) &&
    body.payload.kind === "activity"
  ) {
    assert.equal(profile.role, "admin");
    assert.equal(body.payload.id, "50000000-0000-4000-8000-000000000001");
    activityInTrash = body.action === "trash";
    if (activityInTrash)
      trashRows.push({
        id: body.payload.id,
        kind: "activity",
        title: "نشاط قابل للحذف",
        deletedAt: "2026-11-28T11:00:00Z",
        deletedBy: profile.name,
        amount: null,
        currency: null,
        orderCount: 0,
        paymentCount: 0,
        blockedReason: null,
      });
    else
      trashRows.splice(
        trashRows.findIndex((row) => row.id === body.payload.id),
        1,
      );
    await route.fulfill({ status: 200, json: { ok: true } });
    return;
  }
  if (["trash", "restore", "purge"].includes(body.action)) {
    assert.equal(body.payload.kind, "order");
    assert.equal(body.payload.id, "40000000-0000-4000-8000-000000000002");
    if (body.action === "trash") {
      trashCalls++;
      orderInTrash = true;
      trashRows.push({
        id: body.payload.id,
        kind: "order",
        title: "#AS-1001 · منتج الفاتورة",
        deletedAt: "2026-11-28T11:00:00Z",
        deletedBy: profile.name,
        amount: 100,
        currency: "SAR",
        orderCount: 0,
        paymentCount: 0,
        blockedReason: null,
      });
    } else if (body.action === "restore" && restoreFails) {
      await route.fulfill({
        status: 400,
        json: { error: "تعذر الاسترجاع؛ السجل محفوظ في السلة" },
      });
      return;
    } else if (body.action === "purge") {
      assert.equal(profile.role, "admin");
      assert.equal(body.payload.confirmation, "حذف نهائي");
      if (purgeFails) {
        await route.fulfill({
          status: 400,
          json: { error: "تعذر الحذف النهائي؛ السجل محفوظ في السلة" },
        });
        return;
      }
      orderPurged = true;
      trashRows.length = 0;
    } else {
      orderInTrash = false;
      trashRows.length = 0;
    }
    await route.fulfill({ status: 200, json: { ok: true } });
    return;
  }
  if (["order", "editOrder"].includes(body.action)) {
    savedOrders.push(body);
    await route.fulfill({ status: 200, json: { ok: true } });
    return;
  }
  if (body.action === "deleteStaff") {
    assert.equal(route.request().headers().authorization, `Bearer ${token}`);
    assert.equal(body.payload.id, colleague.id);
    removalCalls++;
    if (!removalFails) removedColleague = true;
    await route.fulfill({
      status: removalFails ? 400 : 200,
      json: removalFails
        ? { error: "تعذر حذف الموظف؛ لم يتغير الحساب" }
        : { ok: true },
    });
    return;
  }
  if (body.action === "staff") {
    if (body.payload.id) {
      assert.equal(body.payload.id, colleague.id);
      colleague.permissions = body.payload.permissions;
    } else {
      assert.equal(
        body.payload.username,
        removedColleague ? colleague.username : "new_staff",
      );
      assert.equal(body.payload.password, "staff-test-password-123");
      assert.equal(body.payload.permissions.workAdmin, true);
      assert.equal(body.payload.email, undefined);
    }
    await route.fulfill({ status: 200, json: { ok: true } });
    return;
  }
  if (body.action === "teamRole") {
    assert.equal(body.payload.id, colleague.id);
    assert.ok(["admin", "staff"].includes(body.payload.role));
    delegatedRole = body.payload.role;
    await route.fulfill({ status: 200, json: { ok: true } });
    return;
  }
  assert.equal(route.request().headers().authorization, `Bearer ${token}`);
  const loadResponse = allowLoad
    ? {
        profile,
        data: {
          trash: trashRows,
          customers: invoiceCase
            ? [
                {
                  id: "c1",
                  name: "عميلة الفاتورة",
                  phone: "777123456",
                  city: "عدن",
                  tag: "trusted",
                },
              ]
            : [],
          itemImagesReady: true,
          orders:
            invoiceCase && !orderInTrash && !orderPurged
              ? [
                  {
                    id: "40000000-0000-4000-8000-000000000002",
                    number: 1001,
                    customerId: "c1",
                    departmentId: "d1",
                    product: "منتج الفاتورة",
                    details: "",
                    batch: "",
                    items:
                      invoiceVariant === "legacy"
                        ? null
                        : invoiceVariant === "many"
                          ? Array.from({ length: 50 }, (_, index) => ({
                              name: `منتج ${index + 1}`,
                              details:
                                index === 0
                                  ? "تفاصيل اختيارية للمنتج الأول"
                                  : "",
                              quantity: 1,
                              unitPrice: index,
                              image: fixtureItemImages[index % 2],
                              imageUrl: fixturePreviews[index % 2],
                            }))
                          : [
                              {
                                name: "ألماس 23",
                                image: fixtureItemImages[0],
                                imageUrl: fixturePreviews[0],
                                details: "تفاصيل حرة",
                                quantity: 2,
                                unitPrice: 25,
                              },
                              {
                                name: "منتج ثان",
                                image: fixtureItemImages[1],
                                imageUrl: fixturePreviews[1],
                                details: "",
                                quantity: 1,
                                unitPrice: 50,
                              },
                            ],
                    pricingMode: ["manual", "legacy"].includes(invoiceVariant)
                      ? "manual"
                      : "per_item",
                    quantity: invoiceVariant === "many" ? 50 : 3,
                    total: invoiceVariant === "many" ? 1225 : 100,
                    cost: 60,
                    currency: "SAR",
                    status: "pending",
                    paymentMethod: "delivery",
                    image:
                      invoiceVariant === "legacy"
                        ? fixturePreviews[0]
                        : undefined,
                    createdAt: "2026-11-28T10:00:00Z",
                    createdBy: profile.name,
                  },
                ]
              : [],
          payments: [],
          expenses: [],
          activities: invoiceCase
            ? [
                ...(!activityInTrash
                  ? [
                      {
                        id: "50000000-0000-4000-8000-000000000001",
                        text: "نشاط قابل للحذف",
                        user: profile.name,
                        kind: "system",
                        createdAt: "2026-11-28T10:00:00Z",
                      },
                    ]
                  : []),
                {
                  id: "50000000-0000-4000-8000-000000000002",
                  text: "حدث حماية السلة",
                  user: profile.name,
                  kind: "system",
                  protected: true,
                  createdAt: "2026-11-28T10:00:00Z",
                },
              ]
            : [],
          departments: invoiceCase
            ? [{ id: "d1", name: "قسم الفاتورة", kind: "other" }]
            : [],
          profiles: [
            profile,
            ...(removedColleague
              ? []
              : [{ ...colleague, role: delegatedRole }]),
          ],
        },
      }
    : { error: "الحساب غير مفعّل" };
  if (allowLoad && statementCase) {
    const app = loadResponse.data,
      base = app.orders[0];
    app.orders = Array.from({ length: 50 }, (_, index) => ({
      ...base,
      id: `60000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      number: 1001 + index,
      product: `طلب ${index + 1}`,
      items: null,
      pricingMode: "manual",
      total: 100,
      quantity: 1,
    }));
    app.orders.push({
      ...base,
      id: "usd-order",
      number: 2001,
      currency: "USD",
      total: 70,
      items: null,
      pricingMode: "manual",
      quantity: 1,
    });
    app.orders.push({
      ...base,
      id: "cancel-order",
      number: 3001,
      status: "cancelled",
      total: 1000,
    });
    app.payments = [
      {
        id: "statement-payment",
        orderId: app.orders[0].id,
        amount: 25,
        createdAt: base.createdAt,
        createdBy: profile.name,
      },
    ];
  }
  await route.fulfill({ status: allowLoad ? 200 : 403, json: loadResponse });
});
let smtpSaved = false,
  smtpFails = true;
await page.route("**/api/integrations/email", async (route) => {
  assert.equal(profile.role, "admin");
  if (route.request().method() === "GET") {
    await route.fulfill({
      status: 200,
      json: {
        configured: smtpSaved,
        provider: "gmail",
        user: smtpSaved ? "mail@example.test" : "",
        from: smtpSaved ? "mail@example.test" : "",
        verifiedAt: smtpSaved ? "2026-11-28" : null,
        migrationRequired: false,
        environmentConfigured: false,
      },
    });
    return;
  }
  const body = route.request().postDataJSON();
  assert.equal(body.testEmail, "owner@example.test");
  if (body.action === "save") {
    assert.equal(body.user, "mail@example.test");
    assert.equal(body.password, "abcd efgh ijkl mnop");
    if (!smtpFails) smtpSaved = true;
  }
  await route.fulfill({
    status: smtpFails ? 502 : 200,
    json: {
      [smtpFails ? "error" : "message"]: smtpFails
        ? "فشل اختبار البريد؛ لم نحفظ إعداداً جديداً"
        : "تم حفظ ربط البريد مشفّراً وقبلت خدمة البريد رسالة الاختبار",
    },
  });
});
await context.route("https://wa.me/**", (route) =>
  route.fulfill({
    status: 200,
    contentType: "text/html",
    body: "<html><title>Mock WhatsApp</title></html>",
  }),
);
let emailSendFails = true,
  emailProofFails = true;
await page.route("**/api/account/email", async (route) => {
  const body = route.request().postDataJSON();
  assert.equal(route.request().headers().authorization, `Bearer ${token}`);
  if (body.action === "send") {
    assert.equal(body.email, "staff-recovery@example.test");
    await route.fulfill({
      status: emailSendFails ? 503 : 200,
      json: emailSendFails
        ? { error: "إرسال رمز تأكيد البريد غير مُعدّ على الخادم" }
        : {
            challenge: "test-challenge",
            message: "قبلت خدمة البريد رسالة التأكيد. البريد لم يُفعَّل بعد.",
          },
    });
  } else {
    assert.equal(body.challenge, "test-challenge");
    assert.equal(body.code, "00123456");
    if (!emailProofFails) authUser.email = "staff-recovery@example.test";
    await route.fulfill({
      status: emailProofFails ? 400 : 200,
      json: emailProofFails
        ? { error: "الرمز غير صحيح أو منتهي" }
        : {
            email: authUser.email,
            message: "تم إثبات ملكية البريد وتفعيله للاسترداد",
          },
    });
  }
});
let savedTelegram = false;
await page.route("**/api/integrations/telegram", async (route) => {
  assert.equal(route.request().headers().authorization, `Bearer ${token}`);
  if (route.request().method() === "POST") {
    const body = route.request().postDataJSON();
    if (body.action === "save") {
      assert.equal(
        body.token,
        "123456789:TEST_ONLY_abcdefghijklmnopqrstuvwxyz",
      );
      assert.equal(body.chatId, "-1001234567890");
      savedTelegram = true;
    }
  }
  await route.fulfill({
    status: 200,
    json: {
      configured: savedTelegram,
      source: savedTelegram ? "settings" : "none",
      chatId: savedTelegram ? "-1001234567890" : "",
      verifiedAt: savedTelegram ? new Date().toISOString() : null,
      migrationRequired: false,
    },
  });
});
let restoreRequests = 0;
let refuseRestore = true;
await page.route("**/api/backup", async (route) => {
  const req = route.request();
  assert.equal(req.headers().authorization, `Bearer ${token}`);
  const body = await new Request(req.url(), {
    method: "POST",
    headers: req.headers(),
    body: req.postDataBuffer(),
  }).formData();
  assert.equal(body.get("password"), "test-only-recovery-password");
  if (body.get("action") === "export") {
    await route.fulfill({
      status: 200,
      headers: {
        "Content-Type": "application/octet-stream",
        "X-Telegram-Delivered": "true",
      },
      body: "TEST_ENCRYPTED_RECOVERY_FIXTURE",
    });
  } else if (body.get("action") === "preview") {
    await route.fulfill({
      status: 200,
      json: {
        fileHash: "test-file-hash",
        targetHost: "target-project.supabase.co",
        createdAt: new Date().toISOString(),
        counts: { customers: 1, orders: 3, payments: 3, media: 1 },
        botIds: ["123456789"],
      },
    });
  } else {
    restoreRequests++;
    assert.equal(body.get("confirmation"), "target-project.supabase.co");
    assert.equal(body.get("fileHash"), "test-file-hash");
    await route.fulfill(
      refuseRestore
        ? {
            status: 409,
            json: { error: "قاعدة الوجهة غير فارغة؛ لم نغيّر البيانات" },
          }
        : { status: 200, json: { ok: true } },
    );
  }
});
await page.route("**/api/backup/migrate-media", async (route) =>
  route.fulfill({
    status: 200,
    json: { migrated: 2, remaining: 0, failed: 0 },
  }),
);
try {
  await page.goto(base, { waitUntil: "networkidle" });
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 950 });
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
      false,
      `${mode} screen overflows at ${width}px`,
    );
  }
  if (mode === "invalid") {
    await page.getByRole("heading", { name: "راجعي إعدادات الربط" }).waitFor();
    await page.locator(".auth-card").getByRole("alert").waitFor();
    assert.equal(await page.locator(".app-shell").count(), 0);
    assert.equal(await page.locator("form").count(), 0);
    assert.equal(cloudCalls, 0);
    const rescue = page.getByRole("button", {
      name: "تنزيل بيانات المتصفح السابقة",
      exact: true,
    });
    const downloadEvent = page.waitForEvent("download");
    await rescue.click();
    const download = await downloadEvent;
    const stream = await download.createReadStream();
    let raw = "";
    for await (const chunk of stream) raw += chunk.toString();
    const recovered = JSON.parse(raw);
    assert.equal(recovered.format, "ASOOM-LEGACY-BROWSER-RESCUE");
    assert.equal(recovered.records["asoom-sales-v2"], saved);
    await page.reload({ waitUntil: "networkidle" });
    await page.getByRole("heading", { name: "راجعي إعدادات الربط" }).waitFor();
    assert.equal(await page.locator(".app-shell").count(), 0);
    assert.equal(cloudCalls, 0);

    assert.equal(
      await page.evaluate(() => localStorage.getItem("asoom-sales-v2")),
      saved,
    );
    console.log(
      "✓ Invalid/partial configuration shows safe guidance, never opens a local workspace or contacts cloud",
    );
  } else {
    const submit = page.getByRole("button", {
      name: "تسجيل الدخول",
      exact: true,
    });
    await submit.waitFor();
    assert.equal(
      await page.locator('[name="login"]').inputValue(),
      "",
      "fresh login must not expose a prefilled owner email",
    );
    mkdirSync(".arena/auth-review", { recursive: true });
    for (const [width, height] of [
      [320, 640],
      [360, 740],
      [390, 844],
      [768, 1024],
      [1440, 1000],
    ]) {
      await page.setViewportSize({ width, height });
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        ),
        false,
        `login overflows at ${width}`,
      );
      const field = page.locator("[name=login]");
      assert.ok(
        parseFloat(
          await field.evaluate((el) => getComputedStyle(el).fontSize),
        ) >= 16,
        "login field must avoid mobile focus zoom",
      );
      const box = await submit.boundingBox();
      assert.ok(
        box &&
          box.width >= 200 &&
          box.height >= 44 &&
          box.x >= 0 &&
          box.x + box.width <= width,
        `login target is clipped at ${width}`,
      );
      const eye = await page
        .getByRole("button", { name: "إظهار كلمة المرور", exact: true })
        .boundingBox();
      assert.ok(
        eye && eye.width >= 44 && eye.height >= 44,
        "password toggle must have a touch-sized target",
      );
      await page.screenshot({
        path: `.arena/auth-review/login-${width}.png`,
        fullPage: true,
      });
    }
    await page.setViewportSize({ width: 360, height: 420 });
    await page.locator("[name=password]").focus();
    await page.locator("[name=password]").scrollIntoViewIfNeeded();
    const keyboardField = await page.locator("[name=password]").boundingBox();
    assert.ok(
      keyboardField &&
        keyboardField.y >= 0 &&
        keyboardField.y + keyboardField.height <= 421,
      "focused field must remain reachable in a short viewport",
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page
      .getByRole("link", { name: "نسيتِ كلمة المرور؟", exact: true })
      .click();
    await page.waitForURL("**/forgot-password");
    assert.equal(
      await page.locator("[name=password]").count(),
      0,
      "password form must not precede OTP verification",
    );
    await page.locator("[name=recoveryEmail]").fill("owner@example.test");
    await page
      .getByRole("button", { name: "إرسال كود الاسترداد", exact: true })
      .click();
    await page.getByText("تجاوز حد إرسال البريد", { exact: false }).waitFor();
    recoveryFails = false;
    await page
      .getByRole("button", { name: "إرسال كود الاسترداد", exact: true })
      .click();
    await page
      .getByRole("heading", { name: "أدخلي كود التحقق", exact: true })
      .waitFor();
    assert.equal(
      await page
        .getByRole("button", { name: /إعادة الإرسال بعد/ })
        .isDisabled(),
      true,
    );
    await page.locator("[name=recoveryCode]").fill("001234");
    await page
      .getByRole("button", { name: "تأكيد الكود", exact: true })
      .click();
    await page
      .getByText("الكود غير صحيح أو انتهت صلاحيته", { exact: false })
      .waitFor();
    assert.equal(await page.locator("[name=password]").count(), 0);
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
      false,
    );
    await page.screenshot({
      path: ".arena/auth-review/recovery-code-mobile.png",
      fullPage: true,
    });
    otpFails = false;
    await page
      .getByRole("button", { name: "تأكيد الكود", exact: true })
      .click();
    await page
      .getByRole("heading", { name: "كلمة مرور جديدة", exact: true })
      .waitFor();
    await page.locator("[name=password]").fill("new-test-password-123");
    await page.locator("[name=confirm]").fill("different-test-password");
    await page
      .getByRole("button", { name: "حفظ كلمة المرور الجديدة", exact: true })
      .click();
    await page
      .getByText("كلمتا المرور غير متطابقتين", { exact: true })
      .waitFor();
    await page.locator("[name=confirm]").fill("new-test-password-123");
    await page
      .getByRole("button", { name: "حفظ كلمة المرور الجديدة", exact: true })
      .click();
    await page.getByText("تعذر تحديث الحساب", { exact: false }).waitFor();
    passwordUpdateFails = false;
    await page
      .getByRole("button", { name: "حفظ كلمة المرور الجديدة", exact: true })
      .click();
    await page
      .getByRole("heading", { name: "تم تغيير كلمة المرور", exact: true })
      .waitFor();
    await page
      .getByRole("link", { name: "العودة إلى تسجيل الدخول", exact: true })
      .click();
    await submit.waitFor();
    passwordUpdateFails = true;
    console.log(
      "✓ Separate recovery page: email rate limit, OTP failure, cooldown, verified password step, retry and success pass with mocked Auth",
    );
    assert.equal(await page.locator(".app-shell").count(), 0);
    await page.locator("[name=login]").fill("owner@example.test");
    const passwordInput = page.locator("[name=password]");
    await passwordInput.fill("test-only-password");
    assert.equal(await passwordInput.getAttribute("type"), "password");
    await page
      .getByRole("button", { name: "إظهار كلمة المرور", exact: true })
      .click();
    assert.equal(await passwordInput.getAttribute("type"), "text");
    assert.equal(await passwordInput.inputValue(), "test-only-password");
    assert.equal(
      await page
        .getByRole("button", { name: "إخفاء كلمة المرور", exact: true })
        .getAttribute("aria-pressed"),
      "true",
    );
    assert.equal(
      await page.getByText("تعذر تسجيل الدخول", { exact: false }).count(),
      0,
      "toggle must not submit the form",
    );
    await page
      .getByRole("button", { name: "إخفاء كلمة المرور", exact: true })
      .click();
    assert.equal(await passwordInput.getAttribute("type"), "password");
    assert.equal(
      await page.evaluate(() => localStorage.getItem("asoom-sales-v2")),
      saved,
    );
    console.log(
      "✓ Password visibility toggle preserves value, never submits or overwrites saved data",
    );
    await submit.click();
    await page.getByText("تعذر تسجيل الدخول", { exact: false }).waitFor();
    assert.equal(await page.locator(".app-shell").count(), 0);
    allowLogin = true;
    allowLoad = false;
    await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().endsWith("/api/data") && response.status() === 403,
      ),
      submit.click(),
    ]);
    await page.getByText("تعذر تسجيل الدخول", { exact: false }).waitFor();
    assert.equal(await page.locator(".app-shell").count(), 0);
    allowLoad = true;
    await page.setViewportSize({ width: 1440, height: 1000 });
    await submit.click();
    await page.locator(".app-shell").waitFor();
    await page
      .locator(".sidebar nav")
      .getByRole("button", { name: "الإعدادات", exact: true })
      .click();
    assert.equal(
      await page
        .getByRole("button", { name: "إعادة تعيين", exact: true })
        .count(),
      0,
    );
    await page
      .getByRole("button", { name: "النسخ الاحتياطي", exact: true })
      .click();
    await page.getByRole("heading", { name: "ربط بوت تليجرام" }).waitFor();
    await page
      .locator("[name=telegramToken]")
      .fill("123456789:TEST_ONLY_abcdefghijklmnopqrstuvwxyz");
    await page.locator("[name=telegramChatId]").fill("-1001234567890");
    await page
      .getByRole("button", { name: "حفظ واختبار الربط", exact: true })
      .click();
    await page.getByText("تم حفظ الربط المشفّر", { exact: false }).waitFor();
    assert.equal(await page.locator("[name=telegramToken]").inputValue(), "");
    assert.ok(
      !(
        await page.evaluate(() => JSON.stringify({ ...localStorage }))
      ).includes("TEST_ONLY_abcdefghijklmnopqrstuvwxyz"),
    );
    await page
      .getByRole("button", { name: "اختبار الربط المحفوظ", exact: true })
      .click();
    await page
      .getByText("أكد تليجرام إرسال رسالة الاختبار. راجعي المحادثة المحددة.", {
        exact: true,
      })
      .waitFor();
    await page
      .locator("[name=recoveryPassword]")
      .fill("test-only-recovery-password");
    const recoveryDownload = page.waitForEvent("download");
    await page
      .getByRole("button", {
        name: "إنشاء نسخة استرجاع وإرسالها لتليجرام",
        exact: true,
      })
      .click();
    assert.ok((await recoveryDownload).suggestedFilename().endsWith(".asoom"));
    await page
      .getByText("أكد تليجرام استلام نسخة منها", { exact: false })
      .waitFor();
    assert.equal(
      await page.locator("[name=recoveryPassword]").inputValue(),
      "",
    );
    await page
      .locator("[name=recoveryPassword]")
      .fill("test-only-recovery-password");
    await page.locator("[name=recoveryFile]").setInputFiles({
      name: "recovery.asoom",
      mimeType: "application/octet-stream",
      buffer: Buffer.from("TEST_ENCRYPTED_RECOVERY_FIXTURE"),
    });
    await page
      .getByRole("button", {
        name: "معاينة النسخة دون تغيير البيانات",
        exact: true,
      })
      .click();
    await page.getByText("معاينة النسخة المشفرة", { exact: true }).waitFor();
    assert.equal(restoreRequests, 0);
    const restoreButton = page.getByRole("button", {
      name: "استرجاع إلى القاعدة الفارغة",
      exact: true,
    });
    assert.equal(await restoreButton.isDisabled(), true);
    await page
      .locator("[name=recoveryConfirmation]")
      .fill("target-project.supabase.co");
    await restoreButton.click();
    await page
      .getByText("قاعدة الوجهة غير فارغة؛ لم نغيّر البيانات", { exact: true })
      .waitFor();
    refuseRestore = false;
    await restoreButton.click();
    await page.getByText("اكتمل الاسترجاع", { exact: false }).waitFor();
    assert.equal(restoreRequests, 2);
    assert.equal(
      await page.locator("[name=recoveryPassword]").inputValue(),
      "",
    );
    await page
      .getByRole("button", {
        name: "نقل دفعة مرفقات قديمة وتوفير المساحة",
        exact: true,
      })
      .click();
    await page.getByText("نُقل مع تأكيد تليجرام: 2", { exact: false }).waitFor();
    assert.ok(
      !(
        await page.evaluate(() => JSON.stringify({ ...localStorage }))
      ).includes("test-only-recovery-password"),
    );
    console.log(
      "✓ Encrypted recovery download, preview-before-import, typed target confirmation, nonempty rejection, success and legacy migration UI pass (mock server)",
    );
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 950 });
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        ),
        false,
        `Telegram settings overflow at ${width}px`,
      );
    }
    console.log(
      "✓ Admin bot settings save/test UX clears the token field and never stores credentials in localStorage (mock server)",
    );
    await page.getByRole("button", { name: "فريق العمل", exact: true }).click();
    await page
      .locator(".staff-card")
      .filter({ hasText: "زميلة الاختبار" })
      .getByText("إدارة النظام — منفصلة عن صلاحيات العمل", { exact: true })
      .click();
    page.once("dialog", (dialog) => dialog.accept());
    await page
      .getByRole("button", { name: "منح إدارة النظام (حساس)", exact: true })
      .click();
    await page
      .getByRole("button", { name: "إزالة إدارة النظام", exact: true })
      .waitFor();
    assert.equal(delegatedRole, "admin");
    assert.equal(
      await page
        .getByRole("button", {
          name: "حذف زميلة الاختبار من الفريق",
          exact: true,
        })
        .count(),
      0,
    );
    page.once("dialog", (dialog) => dialog.accept());
    await page
      .getByRole("button", { name: "إزالة إدارة النظام", exact: true })
      .click();
    await page
      .getByRole("button", { name: "منح إدارة النظام (حساس)", exact: true })
      .waitFor();
    assert.equal(delegatedRole, "staff");
    await page
      .getByRole("switch", {
        name: "زميلة الاختبار: صلاحيات العمل الكاملة",
        exact: true,
      })
      .click();
    await page
      .locator(
        '[role="switch"][aria-label="زميلة الاختبار: إضافة وتحديث الطلبات"]:disabled',
      )
      .waitFor();
    assert.equal(delegatedRole, "staff");
    await page
      .getByRole("button", { name: "إضافة موظفة", exact: true })
      .click();
    await page.locator("[name=name]").fill("موظفة جديدة");
    await page.locator("[name=username]").fill("new_staff");
    await page.locator("[name=password]").fill("staff-test-password-123");
    assert.equal(await page.locator(".modal input[type=email]").count(), 0);
    await page
      .getByRole("switch", { name: "صلاحيات العمل الكاملة", exact: true })
      .click();
    await page
      .getByRole("button", { name: "إنشاء الحساب", exact: true })
      .click();
    await page
      .getByText("تم إنشاء الموظف باسم المستخدم وكلمة المرور", { exact: false })
      .waitFor();
    assert.equal(
      await page
        .getByRole("button", {
          name: "حذف مالكة الاختبار من الفريق",
          exact: true,
        })
        .count(),
      0,
    );
    const removeStaff = page.getByRole("button", {
      name: "حذف زميلة الاختبار من الفريق",
      exact: true,
    });
    page.once("dialog", (dialog) => dialog.dismiss());
    await removeStaff.click();
    assert.equal(removalCalls, 0);
    page.once("dialog", (dialog) => {
      assert.ok(dialog.message().includes("بقاء طلباته ودفعاته"));
      assert.ok(dialog.message().includes("بنفس اسم المستخدم"));
      assert.ok(!dialog.message().includes("اسم المستخدم محجوزاً"));
      return dialog.accept();
    });
    await removeStaff.click();
    await page
      .getByText("تعذر حذف الموظف؛ لم يتغير الحساب", { exact: false })
      .waitFor();
    assert.equal(await removeStaff.count(), 1);
    removalFails = false;
    page.once("dialog", (dialog) => dialog.accept());
    await removeStaff.click();
    await removeStaff.waitFor({ state: "detached" });
    assert.equal(removalCalls, 2);
    await page.reload({ waitUntil: "networkidle" });
    await page.locator(".app-shell").waitFor();
    await page
      .locator(".sidebar nav")
      .getByRole("button", { name: "الإعدادات", exact: true })
      .click();
    await page.getByRole("button", { name: "فريق العمل", exact: true }).click();
    assert.equal(
      await page
        .locator(".staff-card")
        .filter({ hasText: "زميلة الاختبار" })
        .count(),
      0,
    );
    await page
      .getByRole("button", { name: "إضافة موظفة", exact: true })
      .click();
    await page.locator("[name=name]").fill("موظفة جديدة");
    await page.locator("[name=username]").fill(colleague.username);
    await page.locator("[name=password]").fill("staff-test-password-123");
    await page
      .getByRole("switch", { name: "صلاحيات العمل الكاملة", exact: true })
      .click();
    await page
      .getByRole("button", { name: "إنشاء الحساب", exact: true })
      .click();
    await page
      .getByText("تم إنشاء الموظف باسم المستخدم وكلمة المرور", { exact: false })
      .waitFor();
    console.log(
      "✓ Staff removal confirms/cancels, preserves card on failure, hides it after success/reload, and excludes admins (mock API)",
    );
    await page.getByRole("button", { name: "عام", exact: true }).click();
    await page
      .getByRole("button", { name: "بريد النظام", exact: true })
      .click();
    const smtpPanel = page.locator('[aria-label="ربط بريد النظام"]');
    await smtpPanel
      .getByText("لم يُحفظ ربط بريد بعد", { exact: true })
      .waitFor();
    await smtpPanel.locator('[name="smtpUser"]').fill("mail@example.test");
    await smtpPanel
      .locator('[name="smtpPassword"]')
      .fill("abcd efgh ijkl mnop");
    await smtpPanel
      .locator('[name="smtpTestEmail"]')
      .fill("owner@example.test");
    await smtpPanel
      .getByRole("button", { name: "حفظ الربط وإرسال اختبار", exact: true })
      .click();
    await smtpPanel
      .getByText("فشل اختبار البريد؛ لم نحفظ إعداداً جديداً", { exact: true })
      .waitFor();
    assert.equal(smtpSaved, false);
    smtpFails = false;
    await smtpPanel
      .getByRole("button", { name: "حفظ الربط وإرسال اختبار", exact: true })
      .click();
    await smtpPanel
      .getByText("تم حفظ ربط البريد مشفّراً", { exact: false })
      .waitFor();
    assert.equal(
      await smtpPanel.locator('[name="smtpPassword"]').inputValue(),
      "",
    );
    assert.ok(
      !(
        await page.evaluate(() => JSON.stringify({ ...localStorage }))
      ).includes("abcd efgh ijkl mnop"),
    );
    await page.setViewportSize({ width: 360, height: 740 });
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
      false,
      "SMTP setup must fit mobile",
    );
    await smtpPanel.screenshot({
      path: ".arena/auth-review/email-settings-mobile.png",
    });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await smtpPanel
      .getByRole("button", { name: "اختبار الربط المحفوظ", exact: true })
      .click();
    console.log(
      "✓ In-app admin SMTP setup: failed save, encrypted save acceptance, password cleared/not persisted, saved test (mock API)",
    );
    await page.getByRole("button", { name: "عام", exact: true }).click();
    await page.locator("[name=accountEmail]").fill("new-owner@example.test");
    await page
      .getByRole("button", { name: "طلب تغيير البريد مع التأكيد", exact: true })
      .click();
    await page
      .getByText("تم قبول طلب تغيير البريد، وليس تأكيده", { exact: false })
      .waitFor();
    assert.equal(emailChangePending, "new-owner@example.test");
    // Exercise reset UI using this signed-in test account, on the same mocked page.
    await page.goto(`${base}/reset-password`, { waitUntil: "networkidle" });
    await page.setViewportSize({ width: 360, height: 740 });
    await page.locator("[name=password]").fill("new-test-password-123");
    await page.locator("[name=confirm]").fill("different-password-123");
    await page
      .getByRole("button", { name: "حفظ كلمة المرور", exact: true })
      .click();
    await page
      .getByText("كلمتا المرور غير متطابقتين", { exact: true })
      .waitFor();
    await page.locator("[name=confirm]").fill("new-test-password-123");
    await page
      .getByRole("button", { name: "حفظ كلمة المرور", exact: true })
      .click();
    await page.getByText("تعذر تحديث الحساب", { exact: false }).waitFor();
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
      false,
      "password reset must fit mobile",
    );
    await page.screenshot({
      path: ".arena/auth-review/reset-mobile.png",
      fullPage: true,
    });
    assert.equal(
      await page
        .getByRole("button", { name: "حفظ كلمة المرور", exact: true })
        .isEnabled(),
      true,
    );
    passwordUpdateFails = false;
    await page
      .getByRole("button", { name: "حفظ كلمة المرور", exact: true })
      .click();
    await page
      .getByText("تم حفظ كلمة المرور بنجاح", { exact: false })
      .waitFor();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(base, { waitUntil: "networkidle" });
    await submit.waitFor();
    // Sign in again to keep explicit logout coverage.
    await page.locator("[name=login]").fill("owner@example.test");
    await page.locator("[name=password]").fill("test-only-password");
    await submit.click();
    await page.locator(".app-shell").waitFor();
    await page
      .locator(".sidebar nav")
      .getByRole("button", { name: "الإعدادات", exact: true })
      .click();
    console.log(
      "✓ Pending email change, password mismatch, rejected update retry and successful password change pass with mocked Auth",
    );
    assert.equal(
      await page
        .locator(".topbar")
        .getByRole("button", { name: "تسجيل الخروج", exact: true })
        .count(),
      0,
    );
    await page.locator(".sidebar-logout").click();
    await submit.waitFor();
    assert.equal(await page.locator(".app-shell").count(), 0);
    assert.equal(
      await page.evaluate(() => localStorage.getItem("asoom-sales-v2")),
      saved,
    );
    console.log(
      "✓ Cloud login, rejected credentials/profile, permission-gated workspace and non-destructive logout pass with mocked cloud responses",
    );
    profile.role = "staff";
    profile.permissions = {
      workAdmin: true,
      add: false,
      payment: false,
      delete: false,
      profit: false,
    };
    authUser.email = "staff@staff.asoom.internal";
    emailChangePending = "";
    await page.locator("[name=login]").fill("staff");
    await page.locator("[name=password]").fill("staff-test-password-123");
    await submit.click();
    await page.locator(".app-shell").waitFor();
    await page
      .getByRole("dialog", { name: "تجهيز بريد الاسترداد لأول دخول" })
      .getByRole("button", { name: "حفظ وإرسال رمز التأكيد", exact: true })
      .waitFor();
    await page.setViewportSize({ width: 360, height: 740 });
    const firstDialog = page.getByRole("dialog", {
      name: "تجهيز بريد الاسترداد لأول دخول",
    });
    await checkDialogLayout(firstDialog, "first-email", { centered: true });
    assert.equal(
      await page.evaluate(() => document.body.style.overflow),
      "hidden",
    );
    await page.setViewportSize({ width: 360, height: 740 });
    await firstDialog.screenshot({
      path: ".arena/auth-review/first-email-mobile.png",
    });
    assert.equal(
      await firstDialog.evaluate((el) => el.scrollWidth > el.clientWidth),
      false,
    );
    const recoveryEmail = page
      .getByRole("dialog", { name: "تجهيز بريد الاسترداد لأول دخول" })
      .getByLabel("بريدك للاسترداد");
    await recoveryEmail.fill("staff-recovery@example.test");
    await page
      .getByRole("dialog", { name: "تجهيز بريد الاسترداد لأول دخول" })
      .getByRole("button", { name: "حفظ وإرسال رمز التأكيد", exact: true })
      .click();
    await page
      .getByText("إرسال رمز تأكيد البريد غير مُعدّ على الخادم", { exact: true })
      .waitFor();
    assert.equal(authUser.email, "staff@staff.asoom.internal");
    emailSendFails = false;
    await page
      .getByRole("dialog", { name: "تجهيز بريد الاسترداد لأول دخول" })
      .getByRole("button", { name: "حفظ وإرسال رمز التأكيد", exact: true })
      .click();
    await checkDialogLayout(firstDialog, "first-email-code", {
      centered: true,
    });
    await page.getByLabel("رمز تأكيد البريد").fill("00123456");
    assert.equal(authUser.email, "staff@staff.asoom.internal");
    await page
      .getByRole("button", { name: "تأكيد البريد", exact: true })
      .click();
    await page.getByText("الرمز غير صحيح أو منتهي", { exact: true }).waitFor();
    emailProofFails = false;
    await page
      .getByRole("button", { name: "تأكيد البريد", exact: true })
      .click();
    await page
      .getByRole("dialog", { name: "تجهيز بريد الاسترداد لأول دخول" })
      .waitFor({ state: "detached" });
    assert.equal(authUser.email, "staff-recovery@example.test");
    assert.equal(
      await page
        .getByRole("dialog", { name: "تجهيز بريد الاسترداد لأول دخول" })
        .count(),
      0,
    );
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.reload({ waitUntil: "networkidle" });
    await page.locator(".app-shell").waitFor();
    assert.equal(
      await page
        .getByRole("dialog", { name: "تجهيز بريد الاسترداد لأول دخول" })
        .count(),
      0,
    );
    await page
      .locator(".sidebar nav")
      .getByRole("button", { name: "الإعدادات", exact: true })
      .click();
    assert.equal(
      await page.locator('[aria-label="ربط بريد النظام"]').count(),
      0,
    );
    for (const name of ["فريق العمل", "النسخ الاحتياطي", "بريد النظام"])
      assert.equal(
        await page.getByRole("button", { name, exact: true }).count(),
        0,
      );
    await page.getByRole("button", { name: "الأقسام", exact: true }).waitFor();
    invoiceCase = true;
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.reload({ waitUntil: "networkidle" });
    await page.locator(".app-shell").waitFor();
    await page
      .locator(".sidebar nav")
      .getByRole("button", { name: "الطلبات", exact: false })
      .click();
    // Every primary workspace keeps its layout at phone/tablet/laptop widths.
    for (const section of [
      "لوحة التحكم",
      "العملاء",
      "المدفوعات",
      "الدفعات والشحنات",
      "التقارير",
      "سجل النشاط",
      "الإعدادات",
      "الطلبات",
    ]) {
      await page.setViewportSize({ width: 1440, height: 1000 });
      const nav = page
        .locator(".sidebar nav")
        .getByRole("button", { name: section, exact: false });
      assert.equal(await nav.count(), 1, `Navigation found: ${section}`);
      await nav.click();
      await checkPageLayout(section);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page
      .locator(".orders-table td:nth-child(3)")
      .first()
      .waitFor({ state: "visible" });
    for (const control of await page
      .locator(
        ".orders-table .table-actions button,.orders-table .table-actions a",
      )
      .all()) {
      const bounds = await control.boundingBox();
      assert.ok(
        bounds.width >= 44 && bounds.height >= 44,
        "Order actions are touch-sized",
      );
    }
    await page.screenshot({
      path: ".arena/auth-review/orders-cards-responsive.png",
    });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page
      .locator(".sidebar nav")
      .getByRole("button", { name: "الطلبات", exact: false })
      .click();
    await page
      .getByRole("button", { name: "عرض الطلب 1001", exact: true })
      .click();
    await page
      .locator(".modal .invoice-line")
      .filter({ hasText: "ألماس 23" })
      .waitFor();
    assert.equal(await page.locator(".modal .invoice-line").count(), 2);
    await checkDialogLayout(page.getByRole("dialog"), "invoice");
    await page.setViewportSize({ width: 1440, height: 1000 });
    assert.equal(await page.locator(".modal .boutique-header h2").count(), 0);
    assert.equal(
      await page
        .locator(".modal .document-delivery .document-pdf-actions")
        .count(),
      1,
    );
    assert.ok(
      await page
        .locator(".modal .boutique-invoice")
        .evaluate((el) =>
          Boolean(
            el.compareDocumentPosition(
              document.querySelector(".modal .document-delivery"),
            ) & Node.DOCUMENT_POSITION_FOLLOWING,
          ),
        ),
    );
    await page.locator(".document-extra-actions summary").click();
    const greeting = page.getByRole("link", {
      name: "فتح رسالة الترحيب للعميل",
      exact: true,
    });
    const greetingUrl = new URL(await greeting.getAttribute("href"));
    assert.equal(greetingUrl.pathname, "/967777123456");
    assert.ok(
      greetingUrl.searchParams.get("text").includes("مرحباً عميلة الفاتورة"),
    );
    assert.ok(greetingUrl.searchParams.get("text").includes("AS-1001"));
    const greetingPopup = page.waitForEvent("popup");
    await greeting.click();
    const greetingWindow = await greetingPopup;
    await greetingWindow.waitForLoadState("domcontentloaded");
    await greetingWindow.close();
    assert.equal(await page.locator(".modal .invoice-item-image").count(), 2);
    assert.equal(
      await page
        .locator(".modal .invoice-item-image")
        .nth(0)
        .getAttribute("src"),
      fixturePreviews[0],
    );
    assert.equal(
      await page
        .locator(".modal .invoice-item-image")
        .nth(1)
        .getAttribute("src"),
      fixturePreviews[1],
    );
    const imageStep = page.getByRole("link", {
      name: "تنزيل الصورة وفتح واتساب",
      exact: true,
    });
    await page.waitForFunction(
      () =>
        document.querySelector(
          '.invoice-send-steps a[aria-disabled="false"]',
        ) !== null,
    );
    assert.ok(
      (await imageStep.getAttribute("href")).includes("wa.me/967777123456"),
    );
    const downloadEvent = page.waitForEvent("download"),
      popupEvent = page.waitForEvent("popup");
    await imageStep.click();
    const imageDownload = await downloadEvent;
    assert.equal(imageDownload.suggestedFilename(), "AS-1001.png");
    await imageDownload.saveAs(
      ".arena/auth-review/boutique-invoice-export.png",
    );
    const imagePopup = await popupEvent;
    await imagePopup.waitForLoadState("domcontentloaded");
    await imagePopup.close();
    const exportBox = await sharp(await imageDownload.path()).metadata();
    assert.ok(
      exportBox.height < 1500,
      "two products should not include an empty A4-height spacer",
    );
    const stream = await imageDownload.createReadStream();
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    await assertDistinctExportImages(Buffer.concat(chunks));
    assert.deepEqual(
      [...Buffer.concat(chunks).subarray(0, 8)],
      [137, 80, 78, 71, 13, 10, 26, 10],
    );
    assert.equal(
      await page
        .getByRole("button", {
          name: "إرسال الصورة لرقم العميل مباشرة",
          exact: true,
        })
        .count(),
      0,
    );
    await page.getByRole("button", { name: "إغلاق", exact: true }).click();
    console.log(
      "✓ No Business API: personalized greeting opens customer chat; next click downloads real PNG and opens the same number (mock WhatsApp page)",
    );
    // The approved paper design paginates without losing any of a 50-product order.
    for (const variant of ["many", "manual", "legacy"]) {
      await page.setViewportSize({ width: 1440, height: 1000 });
      invoiceVariant = variant;
      await page.reload({ waitUntil: "networkidle" });
      await page.locator(".app-shell").waitFor();
      await page
        .locator(".sidebar nav")
        .getByRole("button", { name: "الطلبات", exact: false })
        .click();
      await page
        .getByRole("button", { name: "عرض الطلب 1001", exact: true })
        .click();
      await page.locator(".modal .boutique-invoice").waitFor();
      if (variant === "many") {
        assert.equal(await page.locator(".modal .invoice-line").count(), 10);
        const names = [];
        for (let n = 1; n <= 5; n++) {
          await page
            .getByLabel("صفحة الفاتورة", { exact: true })
            .selectOption(String(n));
          names.push(
            ...(await page
              .locator(".modal .boutique-product-info b")
              .allTextContents()),
          );
          assert.ok(
            (
              await page.locator(".modal .boutique-totals").textContent()
            ).includes("1,225"),
          );
          assert.ok(
            (
              await page
                .locator(".modal .boutique-totals-caption")
                .textContent()
            ).includes("بالكامل"),
          );
        }
        assert.deepEqual(
          names,
          Array.from({ length: 50 }, (_, index) => `منتج ${index + 1}`),
        );
        assert.equal(await page.locator(".modal .invoice-line").count(), 10);
        await page
          .getByRole("button", { name: "حفظ الفاتورة كصورة", exact: true })
          .waitFor();
        await page.waitForFunction(() =>
          Boolean(
            document.querySelector(
              '.invoice-image-actions .invoice-send-steps a[aria-disabled="false"]',
            ),
          ),
        );
        const downloadPage = page.waitForEvent("download");
        await page
          .getByRole("button", { name: "حفظ الفاتورة كصورة", exact: true })
          .click();
        const lastPageFile = await downloadPage;
        assert.equal(lastPageFile.suggestedFilename(), "AS-1001-5-of-5.png");
        const stream = await lastPageFile.createReadStream();
        const chunks = [];
        for await (const chunk of stream) chunks.push(chunk);
        const metadata = await sharp(Buffer.concat(chunks)).metadata();
        assert.equal(metadata.format, "png");
        assert.equal(metadata.width, 1280);
        assert.ok(metadata.height > 500 && metadata.height < 2500);
        // Re-export this same page at phone width: dimensions/layout must stay identical.
        await page.setViewportSize({ width: 360, height: 740 });
        await page
          .locator(".invoice-pagination")
          .getByRole("button", { name: "الصفحة السابقة", exact: true })
          .click();
        await page
          .locator(".invoice-pagination")
          .getByRole("button", { name: "الصفحة التالية", exact: true })
          .click();
        await page.waitForFunction(() =>
          Boolean(
            document.querySelector(
              '.invoice-image-actions .invoice-send-steps a[aria-disabled="false"]',
            ),
          ),
        );
        const phoneDownload = page.waitForEvent("download");
        await page
          .getByRole("button", { name: "حفظ الفاتورة كصورة", exact: true })
          .click();
        const phoneFile = await phoneDownload;
        const phoneStream = await phoneFile.createReadStream();
        const phoneChunks = [];
        for await (const chunk of phoneStream) phoneChunks.push(chunk);
        const phoneBuffer = Buffer.concat(phoneChunks);
        const phoneMetadata = await sharp(phoneBuffer).metadata();
        assert.equal(phoneMetadata.width, metadata.width);
        assert.equal(phoneMetadata.height, metadata.height);
        assert.ok(
          await page
            .locator(".document-delivery-note")
            .textContent()
            .then((text) => text.includes("كمستند")),
        );
        await phoneFile.saveAs(".arena/auth-review/invoice-phone-export.png");
        await page.setViewportSize({ width: 1440, height: 1000 });
        await page.locator(".modal .boutique-invoice").screenshot({
          path: ".arena/auth-review/boutique-invoice-laptop.png",
        });
        await checkDialogLayout(page.getByRole("dialog"), "invoice-paginated");
        await page.setViewportSize({ width: 1440, height: 1000 });
        await page.evaluate(() => {
          window.savedDecode = HTMLImageElement.prototype.decode;
          HTMLImageElement.prototype.decode = () =>
            Promise.reject(new Error("test-only decode failure"));
        });
        await page
          .getByRole("button", { name: "تنزيل PDF كامل", exact: true })
          .click();
        await page
          .getByRole("alert")
          .filter({ hasText: "تعذر تجهيز PDF كامل" })
          .waitFor();
        assert.equal(
          await page
            .getByRole("button", { name: "مشاركة PDF", exact: true })
            .isDisabled(),
          true,
        );
        await page.waitForFunction(
          () => document.querySelectorAll(".invoice-export").length === 0,
        );
        await page.evaluate(() => {
          HTMLImageElement.prototype.decode = window.savedDecode;
        });
        const pdfEvent = page.waitForEvent("download", { timeout: 120000 });
        await page
          .getByRole("button", { name: "تنزيل PDF كامل", exact: true })
          .click();
        const pdfFile = await pdfEvent;
        assert.equal(pdfFile.suggestedFilename(), "AS-1001.pdf");
        await pdfFile.saveAs(".arena/auth-review/invoice-50-products.pdf");
        const pdfStream = await pdfFile.createReadStream(),
          pdfChunks = [];
        for await (const chunk of pdfStream) pdfChunks.push(chunk);
        const pdf = await PDFDocument.load(Buffer.concat(pdfChunks));
        assert.equal(pdf.getPageCount(), 5);
        assert.ok(
          Math.abs(pdf.getPage(0).getWidth() - 595.28) < 1 &&
            Math.abs(pdf.getPage(0).getHeight() - 841.89) < 1,
        );
        assert.equal(
          await page
            .getByRole("button", { name: "مشاركة PDF", exact: true })
            .isEnabled(),
          true,
        );
      } else {
        assert.equal(
          await page
            .locator(".modal .boutique-unit-price,.modal .boutique-line-total")
            .count(),
          0,
        );
        assert.equal(
          await page
            .getByRole("navigation", { name: "صفحات الفاتورة" })
            .count(),
          0,
        );
        assert.equal(
          await page.locator(".modal .boutique-pricing-note").count(),
          1,
        );
        if (variant === "legacy") {
          assert.equal(await page.locator(".modal .invoice-line").count(), 1);
          assert.equal(
            await page.locator(".modal .boutique-legacy img").count(),
            1,
          );
          assert.equal(
            await page.locator(".modal .invoice-item-image").count(),
            0,
          );
        }
      }
      await page.getByRole("button", { name: "إغلاق", exact: true }).click();
    }
    // Separate customer orders use the same paper and full PDF, with explicit currency isolation.
    statementCase = true;
    invoiceVariant = "";
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.reload({ waitUntil: "networkidle" });
    await page.locator(".app-shell").waitFor();
    await page
      .locator(".sidebar nav")
      .getByRole("button", { name: "العملاء", exact: false })
      .click();
    await page.getByRole("button", { name: "كشف حساب", exact: true }).click();
    await page.locator(".modal .statement-paper").waitFor();
    assert.equal(await page.locator(".modal .invoice-line").count(), 10);
    assert.ok(
      (await page.locator(".modal .boutique-totals").textContent()).includes(
        "4,975",
      ),
    );
    assert.ok(
      (await page.locator(".modal .boutique-totals").textContent()).includes(
        "5,000",
      ),
    );
    assert.equal(
      await page
        .locator(".modal .boutique-columns")
        .getByRole("columnheader")
        .count(),
      5,
    );
    await checkDialogLayout(page.getByRole("dialog"), "customer-statement");
    const statementPdfEvent = page.waitForEvent("download", {
      timeout: 120000,
    });
    await page
      .getByRole("button", { name: "تنزيل PDF كامل", exact: true })
      .click();
    const statementFile = await statementPdfEvent;
    assert.ok(statementFile.suggestedFilename().includes("Statement-c1-SAR"));
    const statementStream = await statementFile.createReadStream(),
      statementChunks = [];
    for await (const chunk of statementStream) statementChunks.push(chunk);
    assert.equal(
      (await PDFDocument.load(Buffer.concat(statementChunks))).getPageCount(),
      5,
    );
    await statementFile.saveAs(".arena/auth-review/customer-50-orders.pdf");
    await page
      .getByLabel("عملة كشف الحساب", { exact: true })
      .selectOption("USD");
    assert.equal(await page.locator(".modal .invoice-line").count(), 1);
    assert.ok(
      (await page.locator(".modal .boutique-totals").textContent()).includes(
        "70",
      ),
    );
    assert.ok(
      !(await page.locator(".modal .boutique-totals").textContent()).includes(
        "5,000",
      ),
    );
    assert.equal(
      await page
        .getByRole("button", { name: "مشاركة PDF", exact: true })
        .isDisabled(),
      true,
    );
    assert.equal(
      await page
        .getByRole("button", {
          name: "أرشفة صورة الفاتورة في تليجرام",
          exact: true,
        })
        .count(),
      0,
    );
    await page.getByRole("button", { name: "إغلاق", exact: true }).click();
    statementCase = false;
    console.log(
      "✓ Same styled PNG/PDF for invoice and 50-order customer statement; five real A4 PDF pages, per-order payment totals, USD isolation and cached-file invalidation pass (mocks)",
    );
    invoiceVariant = "";
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.reload({ waitUntil: "networkidle" });
    await page.locator(".app-shell").waitFor();
    await page
      .locator(".sidebar nav")
      .getByRole("button", { name: "الطلبات", exact: false })
      .click();
    console.log(
      "✓ Boutique invoice: all 50 products across 5 pages, full-order totals, numbered PNG export, manual pricing without invented prices, and legacy image retention pass (mocks)",
    );
    // Create/edit workflows use the real form; only network/cloud persistence is mocked.
    await page.setViewportSize({ width: 360, height: 740 });
    await page
      .getByRole("button", { name: "إضافة طلب جديد", exact: true })
      .click();
    let form = page.getByRole("dialog", { name: "إضافة طلب جديد" });
    await form.locator("[name=customerId]").selectOption({ index: 1 });
    await checkDialogLayout(form, "new-order");
    await page.setViewportSize({ width: 360, height: 740 });
    await form.getByLabel("اسم المنتج", { exact: true }).fill("ألماس 23");
    await form.getByRole("button", { name: "إضافة منتج", exact: true }).click();
    await form
      .getByLabel("اسم المنتج", { exact: true })
      .nth(1)
      .fill("منتج ثان");
    await form
      .getByLabel("التفاصيل / المقاس (اختياري)")
      .nth(1)
      .fill("وصف حر بلا مقاس إلزامي");
    await form.getByLabel("طريقة التسعير").selectOption("per_item");
    await form.getByLabel("سعر الوحدة", { exact: false }).nth(0).fill("12.35");
    await form.getByLabel("الكمية", { exact: true }).nth(0).fill("2");
    await form.getByLabel("سعر الوحدة", { exact: false }).nth(1).fill("100");
    assert.equal(await form.locator('[name="total"]').inputValue(), "124.7");
    await form.locator(".field-label-row button").click();
    const picture = async (color) => ({
      name: "photo.png",
      mimeType: "image/png",
      buffer: await sharp({
        create: { width: 64, height: 64, channels: 3, background: color },
      })
        .png()
        .toBuffer(),
    });
    await form
      .getByLabel("صورة المنتج 1", { exact: true })
      .setInputFiles(await picture("red"));
    await form
      .locator(".order-item-editor")
      .nth(0)
      .locator(".image-preview")
      .waitFor();
    await form
      .getByLabel("صورة المنتج 2", { exact: true })
      .setInputFiles(await picture("blue"));
    await form
      .locator(".order-item-editor")
      .nth(1)
      .locator(".image-preview")
      .waitFor();
    const receipt = form.getByLabel("صورة سند الدفعة الأولى", { exact: true });
    await receipt.setInputFiles({
      name: "receipt.png",
      mimeType: "image/png",
      buffer: await sharp({
        create: { width: 64, height: 64, channels: 3, background: "white" },
      })
        .png()
        .toBuffer(),
    });
    await form.locator(".image-preview").nth(2).waitFor();
    await form.getByLabel("طريقة التسعير").scrollIntoViewIfNeeded();
    await page.screenshot({
      path: ".arena/auth-review/multi-product-mobile.png",
      fullPage: true,
    });
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
      false,
    );
    uploadFails = true;
    uploadFailAfter = 1;
    await form.getByRole("button", { name: "حفظ الطلب", exact: true }).click();
    await form
      .getByRole("alert")
      .filter({ hasText: "تعذر أرشفة السند" })
      .waitFor();
    assert.equal(savedOrders.length, 0);
    uploadFails = false;
    await form.getByRole("button", { name: "حفظ الطلب", exact: true }).click();
    await form.waitFor({ state: "detached" });
    assert.equal(savedOrders[0].payload.total, 124.7);
    assert.equal(savedOrders[0].payload.initialPaid, 62.35);
    assert.equal(savedOrders[0].payload.items.length, 2);
    assert.equal(savedOrders[0].payload.items[0].details, "");
    assert.ok(savedOrders[0].payload.initialReceipt.endsWith(".jpg"));
    assert.equal(savedOrders[0].payload.itemImagesVersion, 1);
    assert.deepEqual(
      savedOrders[0].payload.items.map((item) => item.image),
      uploadedPaths.slice(0, 2),
    );
    assert.notEqual(
      savedOrders[0].payload.items[0].image,
      savedOrders[0].payload.items[1].image,
    );
    assert.equal(savedOrders[0].payload.initialReceipt, uploadedPaths[2]);
    assert.equal(
      uploadedPaths.length,
      3,
      "retry reuses the first confirmed product upload",
    );
    await page
      .getByRole("button", { name: "إضافة طلب جديد", exact: true })
      .click();
    form = page.getByRole("dialog", { name: "إضافة طلب جديد" });
    await form.locator("[name=customerId]").selectOption({ index: 1 });
    await form
      .getByLabel("اسم المنتج", { exact: true })
      .fill("طلب بإجمالي واحد");
    await form.locator('[name="total"]').fill("250");
    await form
      .getByRole("button", { name: "عند الاستلام", exact: true })
      .click();
    assert.equal(
      await form.getByLabel("سعر الوحدة", { exact: false }).count(),
      0,
    );
    await form.getByRole("button", { name: "حفظ الطلب", exact: true }).click();
    await form.waitFor({ state: "detached" });
    assert.equal(savedOrders[1].payload.pricingMode, "manual");
    assert.equal(savedOrders[1].payload.total, 250);
    assert.equal(savedOrders[1].payload.items[0].unitPrice, null);
    assert.equal(savedOrders[1].payload.initialReceipt, undefined);
    await page
      .getByRole("button", { name: "عرض الطلب 1001", exact: true })
      .click();
    await page
      .getByRole("button", { name: "تعديل بيانات الطلب", exact: true })
      .click();
    form = page.getByRole("dialog", { name: "تعديل بيانات الطلب" });
    await checkDialogLayout(form, "edit-order");
    assert.equal(
      await form.getByLabel("اسم المنتج", { exact: true }).count(),
      2,
    );
    assert.equal(await form.locator('[name="total"]').inputValue(), "100");
    await form.getByLabel("طريقة التسعير").selectOption("manual");
    await form.locator('[name="total"]').fill("175");
    await form
      .getByRole("button", { name: "حذف المنتج 2", exact: true })
      .click();
    await form
      .getByRole("button", { name: "حفظ التعديلات", exact: true })
      .click();
    await form.waitFor({ state: "detached" });
    assert.equal(savedOrders[2].action, "editOrder");
    assert.equal(savedOrders[2].payload.total, 175);
    assert.equal(savedOrders[2].payload.items.length, 1);
    assert.equal(savedOrders[2].payload.items[0].name, "ألماس 23");
    assert.equal(savedOrders[2].payload.items[0].details, "تفاصيل حرة");
    assert.equal(savedOrders[2].payload.items[0].image, fixtureItemImages[0]);
    assert.equal(savedOrders[2].payload.items[0].imageUrl, undefined);
    assert.equal(savedOrders[2].payload.itemImagesVersion, 1);
    assert.equal(savedOrders[2].payload.quantity, 2);
    console.log(
      "✓ Responsive dialogs (email, OTP, order, edit, invoice) and main views: 320–1366px, landscape and keyboard-height bounds pass",
    );
    // A pending compression must follow its stable product key, not its old row index.
    await page
      .getByRole("button", { name: "عرض الطلب 1001", exact: true })
      .click();
    await page
      .getByRole("button", { name: "تعديل بيانات الطلب", exact: true })
      .click();
    form = page.getByRole("dialog", { name: "تعديل بيانات الطلب" });
    await form
      .locator(".order-item-editor")
      .nth(1)
      .getByRole("button", { name: "إزالة الصورة", exact: true })
      .click();
    await page.evaluate(() => {
      window.originalCreateImageBitmap = window.createImageBitmap;
      window.createImageBitmap = async (...args) => {
        await new Promise((resolve) => {
          window.finishItemCompression = resolve;
        });
        return window.originalCreateImageBitmap(...args);
      };
    });
    await form
      .getByLabel("صورة المنتج 2", { exact: true })
      .setInputFiles(await picture("green"));
    await form.locator('[data-image-processing="true"]').waitFor();
    await form
      .getByRole("button", { name: "حفظ التعديلات", exact: true })
      .click();
    await form
      .getByRole("alert")
      .filter({ hasText: "انتظري اكتمال تجهيز الصور" })
      .waitFor();
    assert.equal(savedOrders.length, 3);
    await form
      .getByRole("button", { name: "حذف المنتج 1", exact: true })
      .click();
    await page.evaluate(() => {
      window.finishItemCompression();
      window.createImageBitmap = window.originalCreateImageBitmap;
    });
    await form
      .locator('[data-image-processing="true"]')
      .waitFor({ state: "detached" });
    assert.equal(
      await form.getByLabel("اسم المنتج", { exact: true }).inputValue(),
      "منتج ثان",
    );
    await form.locator(".image-preview").waitFor();
    await form
      .getByRole("button", { name: "حفظ التعديلات", exact: true })
      .click();
    await form.waitFor({ state: "detached" });
    assert.equal(savedOrders[3].payload.items.length, 1);
    assert.equal(savedOrders[3].payload.items[0].name, "منتج ثان");
    assert.equal(savedOrders[3].payload.items[0].image, uploadedPaths[3]);
    assert.notEqual(
      savedOrders[3].payload.items[0].image,
      fixtureItemImages[0],
    );
    console.log(
      "✓ Independent product photos: correct invoice thumbnails, replacement, stable association after row removal during compression, no partial save, retry without duplicate uploads and retained legacy paths pass (mocks)",
    );
    console.log(
      "✓ Mobile multi-item editor, free-text optional details, exact computed pricing, manual total, initial receipt and failed-upload no-save pass (mocks)",
    );
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page
      .getByRole("button", { name: "عرض الطلب 1001", exact: true })
      .click();
    const trashOrderButton = page.getByRole("button", {
      name: "نقل الطلب #AS-1001 إلى السلة",
      exact: true,
    });
    page.once("dialog", (dialog) => dialog.dismiss());
    await trashOrderButton.click();
    assert.equal(trashCalls, 0);
    page.once("dialog", (dialog) => dialog.accept());
    await trashOrderButton.click();
    await page.getByRole("dialog").waitFor({ state: "detached" });
    assert.equal(trashCalls, 1);
    assert.equal(
      await page
        .getByRole("button", { name: "عرض الطلب 1001", exact: true })
        .count(),
      0,
    );
    await page
      .locator(".sidebar nav")
      .getByRole("button", { name: "سلة المحذوفات", exact: false })
      .click();
    await page.locator(".trash-card").waitFor();
    assert.equal(
      await page
        .getByRole("button", { name: "حذف نهائي", exact: true })
        .count(),
      0,
      "Staff cannot purge",
    );
    await checkPageLayout("recycle bin");
    await page.getByLabel("البحث في سلة المحذوفات").fill("غير موجود");
    await page.getByText("لا توجد سجلات مطابقة", { exact: true }).waitFor();
    await page.getByLabel("البحث في سلة المحذوفات").fill("");
    await page.getByRole("button", { name: "استرجاع", exact: true }).click();
    await page
      .getByText("تعذر الاسترجاع؛ السجل محفوظ في السلة", { exact: false })
      .waitFor();
    assert.equal(await page.locator(".trash-card").count(), 1);
    restoreFails = false;
    await page.getByRole("button", { name: "استرجاع", exact: true }).click();
    await page.getByText("سلة المحذوفات فارغة", { exact: true }).waitFor();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page
      .locator(".sidebar nav")
      .getByRole("button", { name: "الطلبات", exact: false })
      .click();
    await page
      .getByRole("button", { name: "عرض الطلب 1001", exact: true })
      .click();
    page.once("dialog", (dialog) => dialog.accept());
    await page
      .getByRole("button", {
        name: "نقل الطلب #AS-1001 إلى السلة",
        exact: true,
      })
      .click();
    await page.getByRole("dialog").waitFor({ state: "detached" });
    profile.role = "admin";
    await page.reload({ waitUntil: "networkidle" });
    await page
      .locator(".sidebar nav")
      .getByRole("button", { name: "سلة المحذوفات", exact: false })
      .click();
    await page.getByRole("button", { name: "حذف نهائي", exact: true }).click();
    await page.screenshot({
      path: ".arena/auth-review/recycle-bin-confirm-mobile.png",
    });
    let purgeDialog = page.getByRole("dialog", {
      name: "تأكيد الحذف النهائي",
      exact: true,
    });
    await checkDialogLayout(purgeDialog, "purge-confirmation");
    assert.equal(
      await purgeDialog
        .getByRole("button", { name: "حذف نهائي", exact: true })
        .isDisabled(),
      true,
    );
    await purgeDialog
      .getByRole("button", { name: "إلغاء", exact: true })
      .click();
    assert.equal(await page.locator(".trash-card").count(), 1);
    await page.getByRole("button", { name: "حذف نهائي", exact: true }).click();
    purgeDialog = page.getByRole("dialog", {
      name: "تأكيد الحذف النهائي",
      exact: true,
    });
    await purgeDialog.getByLabel("عبارة تأكيد الحذف النهائي").fill("حذف نهائي");
    await purgeDialog
      .getByRole("button", { name: "حذف نهائي", exact: true })
      .click();
    await purgeDialog
      .getByRole("alert")
      .filter({ hasText: "تعذر الحذف النهائي" })
      .waitFor();
    assert.equal(await page.locator(".trash-card").count(), 1);
    purgeFails = false;
    await purgeDialog
      .getByRole("button", { name: "حذف نهائي", exact: true })
      .click();
    await purgeDialog.waitFor({ state: "detached" });
    await page.getByText("سلة المحذوفات فارغة", { exact: true }).waitFor();
    await page.reload({ waitUntil: "networkidle" });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page
      .locator(".sidebar nav")
      .getByRole("button", { name: "سلة المحذوفات", exact: false })
      .click();
    await page.getByText("سلة المحذوفات فارغة", { exact: true }).waitFor();
    await page
      .locator(".sidebar nav")
      .getByRole("button", { name: "سجل النشاط", exact: false })
      .click();
    const ordinaryActivity = page
      .locator(".timeline-item")
      .filter({ hasText: "نشاط قابل للحذف" });
    const deleteActivity = ordinaryActivity.getByRole("button", {
      name: "حذف سجل النشاط ونقله إلى السلة",
      exact: true,
    });
    assert.equal((await deleteActivity.innerText()).trim(), "حذف");
    assert.equal(
      await page
        .locator(".timeline-item")
        .filter({ hasText: "حدث حماية السلة" })
        .getByRole("button")
        .count(),
      0,
    );
    await page.setViewportSize({ width: 360, height: 740 });
    page.once("dialog", (dialog) => dialog.dismiss());
    await deleteActivity.click();
    assert.equal(activityInTrash, false);
    page.once("dialog", (dialog) => dialog.accept());
    await deleteActivity.click();
    await ordinaryActivity.waitFor({ state: "detached" });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page
      .locator(".sidebar nav")
      .getByRole("button", { name: "سلة المحذوفات", exact: false })
      .click();
    await page
      .locator(".trash-card")
      .filter({ hasText: "نشاط قابل للحذف" })
      .getByRole("button", { name: "استرجاع", exact: true })
      .click();
    await page.getByText("سلة المحذوفات فارغة", { exact: true }).waitFor();
    await page
      .locator(".sidebar nav")
      .getByRole("button", { name: "سجل النشاط", exact: false })
      .click();
    await ordinaryActivity.waitFor();
    console.log(
      "✓ Explicit activity delete label, cancel/confirm, protected audit exclusion and restoration from recycle bin pass (mocks)",
    );
    console.log(
      "✓ Recycle bin sidebar, cancel/trash, staff restore with retry, admin-only typed permanent deletion with cancel/failure/retry, persisted reload and mobile sizing pass (mocks)",
    );
    await page.setViewportSize({ width: 360, height: 740 });
    assert.equal(
      await page.locator('.topbar button[aria-label="تسجيل الخروج"]').count(),
      0,
    );
    assert.equal(await page.locator(".sidebar-logout").count(), 1);
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
      false,
    );
    await page
      .getByRole("button", { name: "فتح القائمة", exact: true })
      .click();
    await page
      .locator(".sidebar.visible .sidebar-logout")
      .scrollIntoViewIfNeeded();
    assert.equal(
      await page.locator(".sidebar.visible .sidebar-logout").isVisible(),
      true,
    );
    await page.locator(".sidebar.visible .sidebar-logout").click();
    await submit.waitFor();
    assert.equal(
      await page.evaluate(() => localStorage.getItem("asoom-sales-v2")),
      saved,
    );
    console.log(
      "✓ Staff full work access excludes team/backups; email SMTP failure, wrong proof and verified onboarding; mobile logout pass (mocks)",
    );
  }
  assert.deepEqual(errors, []);
} catch (error) {
  console.error(
    "Browser failures",
    errors,
    await page.locator("body").innerText(),
  );
  await page.screenshot({ path: ".arena/easy-failure.png", fullPage: true });
  throw error;
} finally {
  await context.close();
  await browser.close();
}
