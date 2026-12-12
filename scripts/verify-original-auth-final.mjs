// Original SalesApp + real Supabase browser SDK, LOCAL fixtures only. NO LIVE ACCOUNT CLAIM.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { offlineBrowserOptions } from "../tests/helpers/v2-browser.ts";
import { emptyData } from "../src/lib/domain.ts";
const base = "http://127.0.0.1:3001",
  out = "reports/ASOOM-FINAL-VERIFICATION-001";
const support = await offlineBrowserOptions(),
  browser = await chromium.launch(support.options),
  context = await browser.newContext({ serviceWorkers: "block" }),
  page = await context.newPage();
page.setDefaultTimeout(45000);
let role = "admin",
  active = true;
const id = "10000000-0000-4000-8000-000000000099";
const user = {
  id,
  email: "original-fixture@example.test",
  aud: "authenticated",
  role: "authenticated",
  email_confirmed_at: "2026-01-01T00:00:00Z",
  created_at: "2026-01-01T00:00:00Z",
  app_metadata: { provider: "email" },
  user_metadata: {},
};
const counters = {
    password: 0,
    username: 0,
    refresh: 0,
    logout: 0,
    load: 0,
    previewEndpointCalls: 0,
  },
  errors = [],
  unexpected = [];
function session() {
  const payload = {
    sub: id,
    exp: Math.floor(Date.now() / 1000) + 3600,
    role: "authenticated",
    aud: "authenticated",
  };
  return {
    access_token:
      "eyJhbGciOiJIUzI1NiJ9." +
      Buffer.from(JSON.stringify(payload)).toString("base64url") +
      ".verification-signature",
    refresh_token: "fixture-refresh-not-live",
    expires_in: 3600,
    expires_at: payload.exp,
    token_type: "bearer",
    user,
  };
}
const profile = () => ({
  id,
  name: "حساب أصلي — اختبار محلي",
  username: "original_fixture",
  role,
  active,
  permissions: {
    add: role === "admin",
    payment: false,
    profit: false,
    delete: false,
  },
});
const json = (route, body, status = 200) =>
  route.fulfill({
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
    headers: {
      "Access-Control-Allow-Origin": base,
      "Access-Control-Allow-Headers": "*",
    },
  });
page.on("pageerror", (e) => errors.push(e.message));
await context.route("**/*", async (route) => {
  const request = route.request(),
    url = new URL(request.url());
  if (url.origin === "https://auth-verification.invalid") {
    if (request.method() === "OPTIONS")
      return route.fulfill({
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": base,
          "Access-Control-Allow-Headers": "*",
          "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS",
        },
      });
    if (url.pathname === "/auth/v1/token") {
      if (url.searchParams.get("grant_type") === "refresh_token")
        counters.refresh++;
      else counters.password++;
      const input = request.postDataJSON();
      if (input.password === "incorrect")
        return json(
          route,
          {
            error: "invalid_grant",
            error_description: "Invalid login credentials",
          },
          400,
        );
      return json(route, session());
    }
    if (url.pathname === "/auth/v1/user") return json(route, user);
    if (url.pathname === "/auth/v1/logout") {
      counters.logout++;
      return json(route, {});
    }
    unexpected.push(url.pathname);
    return route.abort();
  }
  if (url.origin !== base) {
    unexpected.push(url.origin);
    return route.abort();
  }
  if (url.pathname.startsWith("/api/operations")) {
    counters.previewEndpointCalls++;
    return route.continue();
  }
  if (url.pathname === "/api/auth/staff") {
    counters.username++;
    return json(route, { session: session() });
  }
  if (url.pathname === "/api/data") {
    counters.load++;
    assert.match((await request.allHeaders()).authorization || "", /^Bearer /);
    return active
      ? json(route, {
          data: { ...structuredClone(emptyData), profiles: [profile()] },
          profile: profile(),
        })
      : json(route, { error: "الحساب غير مفعّل" }, 403);
  }
  return route.continue();
});
try {
  await page.goto(base);
  assert.doesNotMatch(
    await page.locator("body").innerText(),
    /asoom-preview-2026|معاينة تكامل معزولة/,
  );
  async function login(name, password = "original-test-only") {
    await page.locator("[name=login]").fill(name);
    await page.locator("[name=password]").fill(password);
    await page
      .getByRole("button", { name: "تسجيل الدخول", exact: true })
      .click();
  }
  const logout = () =>
    page.getByRole("button", { name: "تسجيل الخروج", exact: true });
  await login(user.email, "incorrect");
  await page
    .getByRole("button", { name: "تسجيل الدخول", exact: true })
    .waitFor();
  assert.equal(await logout().count(), 0);
  await login(user.email);
  await logout().waitFor();
  assert.ok(counters.password >= 2);
  assert.equal(counters.previewEndpointCalls, 0);
  await page.reload();
  await logout().waitFor();
  // Expire only the local fixture session; observe the actual SDK refresh path.
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith("sb-") && key.endsWith("-auth-token")) {
        const v = JSON.parse(localStorage.getItem(key));
        v.expires_at = 1;
        localStorage.setItem(key, JSON.stringify(v));
      }
    }
  });
  await page.reload();
  await logout().waitFor();
  assert.ok(counters.refresh > 0);
  await logout().click();
  await page.locator("[name=login]").waitFor();
  assert.ok(counters.logout > 0);
  await page.reload();
  await page.locator("[name=login]").waitFor();
  assert.equal(await logout().count(), 0);
  role = "staff";
  await login("original_fixture");
  await logout().waitFor();
  assert.ok(counters.username > 0);
  await page.screenshot({
    path: out + "/screenshots/original-staff-session.png",
  });
  await logout().click();
  await page.locator("[name=login]").waitFor();
  active = false;
  await login(user.email);
  await page
    .getByText(/تعذر تسجيل الدخول إلى مساحة العمل بعد التحقق/)
    .waitFor();
  assert.equal(await logout().count(), 0);
  // Real server gated endpoint, not a mocked success.
  const denied = await context.request.post(base + "/api/operations/login", {
    data: { username: "preview", password: "asoom-preview-2026" },
  });
  assert.equal(denied.status(), 404);
  const forgot = await context.request.get(base + "/forgot-password");
  assert.equal(forgot.status(), 200);
  const reset = await context.request.get(base + "/reset-password");
  assert.equal(reset.status(), 200);
  assert.deepEqual(errors, []);
  assert.deepEqual(unexpected, []);
  const result = {
    status: "PASS",
    scope:
      "Original UI and real browser SDK against intercepted synthetic auth/data responses. NOT production accounts or provider availability.",
    counters,
    checks: {
      emailLogin: true,
      wrongPasswordDenied: true,
      usernameSetSession: true,
      logoutAndReentry: true,
      reloadPersistence: true,
      expiredSessionSdkRefresh: true,
      inactiveProfileFailsClosed: true,
      previewEndpointDisabled: true,
      recoveryPagesPresent: true,
    },
    errors,
    unmockedExternalRequests: unexpected,
  };
  await writeFile(
    out + "/original-auth-browser.json",
    JSON.stringify(result, null, 2) + "\n",
  );
  console.log(JSON.stringify(result));
} catch (e) {
  await page
    .screenshot({ path: out + "/screenshots/original-auth-failure.png" })
    .catch(() => {});
  throw e;
} finally {
  await browser.close();
  support.cleanup();
}
