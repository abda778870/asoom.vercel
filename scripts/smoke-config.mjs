import { chromium } from "playwright";
import Chromium, { inflate } from "@sparticuz/chromium";
import path from "node:path";
import assert from "node:assert/strict";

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
const context = await browser.newContext({ serviceWorkers: "block" });
const page = await context.newPage();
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
let allowLogin = false;
let allowLoad = true;
let cloudCalls = 0;
await page.route("https://*.supabase.co/**", async (route) => {
  cloudCalls++;
  const url = new URL(route.request().url());
  if (url.pathname.endsWith("/token")) {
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
              email: "owner@example.test",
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
await page.route("**/api/data", async (route) => {
  assert.equal(route.request().headers().authorization, `Bearer ${token}`);
  await route.fulfill({
    status: allowLoad ? 200 : 403,
    json: allowLoad
      ? {
          profile,
          data: {
            customers: [],
            orders: [],
            payments: [],
            expenses: [],
            activities: [],
            departments: [],
            profiles: [profile],
          },
        }
      : { error: "الحساب غير مفعّل" },
  });
});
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
    assert.equal(await page.locator(".app-shell").count(), 0);
    await page.locator("[name=login]").fill("owner@example.test");
    await page.locator("[name=password]").fill("test-only-password");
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
      .getByRole("button", { name: "تسجيل الخروج", exact: true })
      .click();
    await submit.waitFor();
    assert.equal(await page.locator(".app-shell").count(), 0);
    assert.equal(
      await page.evaluate(() => localStorage.getItem("asoom-sales-v2")),
      saved,
    );
    console.log(
      "✓ Cloud login, rejected credentials/profile, permission-gated workspace and non-destructive logout pass with mocked cloud responses",
    );
  }
  assert.deepEqual(errors, []);
} finally {
  await context.close();
  await browser.close();
}
