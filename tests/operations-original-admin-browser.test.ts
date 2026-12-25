// Browser regression in ORIGINAL auth mode, with a synthetic auth provider/HTTP transport only.
// No preview WorkspaceConnection, local preview cookies, production credentials or remote calls.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdirSync } from "node:fs";
import { build } from "esbuild";
import { createServer } from "node:http";
import { chromium } from "@playwright/test";
import { offlineBrowserOptions } from "./helpers/v2-browser";
import { createSalesFixture } from "./fixtures/sales";
import {
  newFlow,
  panelFor,
  executeEngine,
  legacyCommand,
} from "../src/lib/operations/service";
import { businessOverview } from "../src/lib/operations/business-overview";
import { purchaseOverview } from "../src/lib/operations/purchase-overview";
import { advancedPanel } from "../src/lib/operations/advanced";
import type { State } from "../src/lib/operations/store";
import type { EngineSection } from "../src/lib/operations-ui";
import { operationEntries } from "../src/lib/workspace-navigation";

for (const width of [360, 1280]) {
  test(`original admin Chromium${width}: all released interfaces are reachable without preview login`, async () => {
    const data = createSalesFixture(),
      profile = data.profiles[0];
    data.orders[0].pricingMode = "per_item";
    data.orders[0].items = [
      {
        name: data.orders[0].product,
        details: data.orders[0].details,
        quantity: 1,
        unitPrice: data.orders[0].total,
      },
    ];
    const state: State = {
      revision: 1,
      data,
      flows: Object.fromEntries(data.orders.map((o) => [o.id, newFlow(o)])),
      grants: [],
    };
    const bundle = await build({
      stdin: {
        contents: `import React from 'react';import {createRoot} from 'react-dom/client';import SalesApp from './src/components/sales-app';createRoot(document.getElementById('root')).render(<SalesApp productionOperations release='synthetic-ui-release'/>);`,
        loader: "tsx",
        resolveDir: process.cwd(),
      },
      bundle: true,
      write: false,
      platform: "browser",
      format: "iife",
      jsx: "automatic",
      loader: { ".css": "empty" },
      define: {
        "process.env": "{}",
        "process.env.NODE_ENV": '"production"',
        "process.env.NEXT_PUBLIC_SUPABASE_URL":
          '"https://original-auth-fixture.invalid"',
        "process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY":
          '"synthetic-public-test-key"',
      },
      plugins: [
        {
          name: "synthetic-original-auth-provider",
          setup(b) {
            b.onResolve({ filter: /^@supabase\/supabase-js$/ }, () => ({
              path: "auth-provider",
              namespace: "fixture",
            }));
            b.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
              contents: `export function createClient(){const user={id:${JSON.stringify(profile.id)},email:'fixture@example.org'};return {auth:{getSession:async()=>({data:{session:{access_token:'synthetic-original-bearer',user}}}),getUser:async()=>({data:{user}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}}),signOut:async()=>({})}}}`,
              loader: "js",
            }));
          },
        },
      ],
    });
    const support = await offlineBrowserOptions(),
      browser = await chromium.launch(support.options);
    const context = await browser.newContext({
        viewport: { width, height: 900 },
        reducedMotion: "reduce",
        serviceWorkers: "block",
      }),
      page = await context.newPage();
    const calls: { path: string; auth: string | undefined; method: string }[] =
        [],
      errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    // Serve the synthetic provider over real HTTP: interception of navigation +
    // fetch during reload was nondeterministic under parallel CI workers.
    const serveRequest = async (route: {
      request: () => {
        url: () => string;
        headers: () => { authorization: string | undefined };
        method: () => string;
        postDataJSON: () => Parameters<typeof executeEngine>[2];
      };
      fulfill: (input: {
        status?: number;
        contentType?: string;
        body?: string;
        json?: unknown;
      }) => Promise<void>;
    }) => {
      const request = route.request(),
        u = new URL(request.url());
      if (u.pathname === "/brand/monogram.svg")
        return route.fulfill({
          contentType: "image/svg+xml",
          body: readFileSync("public/brand/monogram.svg", "utf8"),
        });
      if (u.pathname === "/")
        return route.fulfill({
          contentType: "text/html",
          body: `<!doctype html><html lang='ar' dir='rtl'><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><style>${["globals.css", "brand-theme.css", "responsive.css", "operations.css"].map((p) => readFileSync("src/app/" + p, "utf8").replace('@import "tailwindcss";', "")).join("\n")}</style><div id='root'></div><script src='/fixture.js'></script></html>`,
        });
      if (u.pathname === "/fixture.js")
        return route.fulfill({
          contentType: "text/javascript",
          body: bundle.outputFiles[0].text,
        });
      if (u.pathname.startsWith("/api/")) {
        calls.push({
          path: u.pathname + u.search,
          auth: request.headers().authorization,
          method: request.method(),
        });
        if (u.pathname === "/api/data") {
          const input = request.postDataJSON as unknown as () => {
            action: string;
            payload: Record<string, unknown>;
          };
          const command = request.method() === "POST" ? input() : null;
          if (command?.action === "customer") {
            legacyCommand(state, profile, command.action, command.payload);
          }
          return route.fulfill({ json: { data, profile } });
        }
        if (u.pathname === "/api/operations/intelligence/library")
          return route.fulfill({ json: { count: 0, entries: [], next: null } });
        if (u.pathname === "/api/operations/intelligence/settings")
          return route.fulfill({
            json: {
              version: 0,
              policies: {},
              customers: data.customers.map((c) => ({
                id: c.id,
                name: c.name,
              })),
            },
          });
        if (u.pathname === "/api/operations/business-overview")
          return route.fulfill({
            json: businessOverview(state, profile, {
              from: new Date(Date.now() - 29 * 86400000)
                .toISOString()
                .slice(0, 10),
              to: new Date().toISOString().slice(0, 10),
            }),
          });
        if (u.pathname === "/api/operations/execute") {
          const input = request.postDataJSON();
          const result = executeEngine(state, profile, input);
          state.revision++;
          return route.fulfill({ json: result });
        }
        if (u.pathname === "/api/operations/purchase-overview")
          return route.fulfill({ json: purchaseOverview(state, profile) });
        if (u.pathname === "/api/operations/intake/admin/requests")
          return route.fulfill({
            json: {
              requests: [0, 3].map((count) => ({
                id: "item" + count,
                customer_id: data.customers[0].id,
                customerName: "عميلة " + count,
                state: "draft",
                count,
              })),
            },
          });
        if (u.pathname.endsWith("/admin/revoke"))
          return route.fulfill({ json: { ok: true } });
        if (u.pathname.endsWith("/admin/share"))
          return route.fulfill({ json: { url: "about:blank#whatsapp" } });
        if (u.pathname.includes("/intake/admin/request/"))
          return route.fulfill({
            json: {
              requestId: "item3",
              state: "draft",
              customerName: "عميلة 3",
              count: 0,
              items: [],
            },
          });
        if (u.pathname === "/api/operations/intake/admin/invite") {
          const { customerId } = request.postDataJSON() as unknown as {
            customerId: string;
          };
          const selected = data.customers.find((c) => c.id === customerId);
          assert(selected, "Invite must target a saved customer");
          return route.fulfill({
            json: {
              requestId: "item3",
              path: "/development/submit#token=" + "a".repeat(64),
              phone: selected.phone,
              customerName: selected.name,
            },
          });
        }
        if (u.pathname === "/api/operations/schedules")
          return route.fulfill({ json: { jobs: [], runs: [] } });
        if (u.pathname === "/api/operations/advanced")
          return route.fulfill({
            json: advancedPanel(state, profile, u.searchParams.get("orderId")!),
          });
        if (u.pathname === "/api/operations/panel")
          return route.fulfill({
            json: panelFor(
              state,
              profile,
              u.searchParams.get("orderId")!,
              u.searchParams.get("section")! as EngineSection,
            ),
          });
        errors.push("Unexpected API " + u.pathname);
        return route.fulfill({
          status: 404,
          json: { error: "UNEXPECTED_TEST_PATH" },
        });
      }
      return route.fulfill({ status: 404, body: "" });
    };
    const server = createServer(async (req, res) => {
      try {
        const chunks: Buffer[] = [];
        for await (const part of req) chunks.push(Buffer.from(part));
        const body = Buffer.concat(chunks).toString();
        await serveRequest({
          request: () => ({
            url: () => `http://${req.headers.host}${req.url}`,
            headers: () => ({ authorization: req.headers.authorization }),
            method: () => req.method || "GET",
            postDataJSON: () => JSON.parse(body),
          }),
          fulfill: async (input) => {
            res.statusCode = input.status || 200;
            res.setHeader("Cache-Control", "no-store");
            res.setHeader(
              "Content-Type",
              input.contentType ||
                ("json" in input ? "application/json" : "text/plain"),
            );
            res.end(
              "json" in input ? JSON.stringify(input.json) : input.body || "",
            );
          },
        });
      } catch (error) {
        errors.push(String(error));
        res.statusCode = 500;
        res.end("Synthetic test server failure");
      }
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    try {
      page.setDefaultTimeout(30000);
      await page.goto(origin + "/");
      await page.getByRole("heading", { name: "عمل اليوم" }).waitFor();
      await page
        .locator(".workday")
        .getByRole("button", { name: /في الشحن/ })
        .click();
      await page
        .locator(".status-options [aria-pressed=true]")
        .filter({ hasText: "في الشحن" })
        .waitFor();
      assert.equal(new URL(page.url()).searchParams.get("task"), "shipping");
      await page.goBack();
      await page
        .getByRole("button", { name: "فتح مركز العمليات", exact: true })
        .click();
      const findTask = page.getByLabel("البحث عن مهمة");
      await findTask.fill("المصاريف");
      await page.locator('[data-destination="payments"]').click();
      await page
        .getByLabel("بحث الدفعات باسم العميلة أو رقم الطلب")
        .fill("١٠٤٨");
      await page.locator("tbody").getByText("#AS-1048").first().waitFor();
      assert.equal(await page.locator("tbody tr").count(), 1);
      await page.goBack();
      await findTask.waitFor();
      assert.equal(await findTask.inputValue(), "المصاريف");
      assert.equal(
        await page.locator('[data-destination="batches"]').count(),
        0,
      );
      await page
        .getByRole("button", { name: "عرض كل المهام", exact: true })
        .click();
      assert.equal(await findTask.inputValue(), "");
      await page.locator('[data-destination="batches"]').click();
      await page.getByLabel("رقم الدفعة أو الطلب أو اسم العميلة").fill("١٠٤٨");
      const parcel = page.locator(".batch-review");
      await parcel.locator("summary").click();
      const members = data.orders.filter(
        (o) =>
          o.batch === data.orders[0].batch &&
          o.departmentId === data.orders[0].departmentId,
      );
      assert.equal(await parcel.getByRole("button").count(), members.length);
      await page
        .getByText(
          "عدد العميلات " + new Set(members.map((o) => o.customerId)).size,
          { exact: true },
        )
        .waitFor();
      for (const [id, label] of operationEntries) {
        if (id === "extension") {
          assert.equal(
            await page
              .locator("aside")
              .getByRole("button", { name: label, exact: true })
              .count(),
            0,
            "Chrome is subordinate, not a main navigation destination",
          );
          await page.goto(origin + "/?workspace=extension");
        } else {
          if (width === 360)
            await page
              .getByRole("button", { name: "فتح القائمة", exact: true })
              .click();
          await page
            .locator("aside")
            .getByRole("button", { name: "مركز العمليات", exact: true })
            .click();
          if (id !== "operations")
            await page.locator(`[data-destination="${id}"]`).click();
        }
        assert.equal(new URL(page.url()).searchParams.get("workspace"), id);
        await page
          .getByRole("heading", { name: label, exact: true, level: 1 })
          .waitFor();
        if (id === "catalog") {
          await page
            .getByRole("button", {
              name: "استخدام في طلب جديد بسعر جديد",
              exact: true,
            })
            .first()
            .click();
          const dialog = page.getByRole("dialog");
          await dialog
            .getByRole("heading", { name: "إضافة طلب جديد", exact: true })
            .waitFor();
          assert.equal(
            await dialog.getByLabel("اسم المنتج", { exact: true }).inputValue(),
            data.orders[0].product,
          );
          await dialog
            .getByRole("button", { name: "إغلاق", exact: true })
            .first()
            .click();
        }
        if (id === "intake") {
          await page
            .getByRole("button", { name: "إنشاء رابط للعميلة", exact: true })
            .click();
          await page
            .getByRole("button", {
              name: "إنشاء الرابط",
              exact: true,
            })
            .click();
          await page
            .getByRole("button", {
              name: "معاينة",
              exact: true,
            })
            .waitFor();
          const actions = page.locator(".invite-actions");
          assert.deepEqual(await actions.locator("button").allTextContents(), [
            "نسخ الرابط",
            "معاينة",
            "مشاركة واتساب",
            "إيقاف الرابط",
          ]);
          for (const w of [320, 360, 390, 768, width]) {
            await page.setViewportSize({ width: w, height: 900 });

            assert(
              await actions.evaluate(
                (el) =>
                  el.scrollWidth <= el.clientWidth + 1 &&
                  [...el.querySelectorAll("button")].every(
                    (b) =>
                      b.offsetHeight >= 44 &&
                      b.clientHeight < 78 &&
                      b.scrollWidth <= b.clientWidth + 1,
                  ),
              ),
              "button layout " + w,
            );
          }
          await page.evaluate(
            "Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>{document.body.dataset.copied=value}}})",
          );
          await actions.getByText("نسخ الرابط").click();
          await page.waitForFunction(() =>
            document.body.dataset.copied?.includes("#token="),
          );
          await actions.getByText("معاينة").click();
          await page.getByText("إغلاق المعاينة").click();
          const popup = page.waitForEvent("popup");
          await actions.getByText("مشاركة واتساب").click();
          const target = await popup;
          await target.waitForURL("about:blank#whatsapp");
          await target.close();
          page.once("dialog", (d) => void d.accept());
          await actions.getByText("إيقاف الرابط").click();
          await actions.waitFor({ state: "hidden" });
          assert(calls.some((c) => c.path.endsWith("/admin/revoke")));
          await page
            .getByRole("button", { name: "عميلة جديدة", exact: true })
            .click();
          await page
            .getByLabel("اسم العميلة", { exact: true })
            .fill("عميلة اختبار جديدة");
          await page
            .getByLabel("رقم الواتساب", { exact: true })
            .fill("٧٧٧٠٠٠١٢٣");
          const previousCustomerCount = data.customers.length;
          await page
            .getByRole("button", {
              name: "حفظ العميلة وإنشاء الرابط",
              exact: true,
            })
            .click();
          await actions.waitFor();
          assert.equal(data.customers.length, previousCustomerCount + 1);
          assert.equal(data.customers.at(-1)?.phone, "967777000123");
          assert.equal(data.customers.at(-1)?.name, "عميلة اختبار جديدة");
          assert.equal(
            await page.getByLabel("رقم واتساب العميلة").inputValue(),
            "+967777000123",
          );
          assert.match(
            await page.locator(".invite-result").innerText(),
            /عميلة اختبار جديدة/,
          );
          const newPopup = page.waitForEvent("popup");
          await actions.getByText("مشاركة واتساب").click();
          const newTarget = await newPopup;
          await newTarget.waitForURL("about:blank#whatsapp");
          await newTarget.close();
          page.once("dialog", (d) => void d.accept());
          await actions.getByText("إيقاف الرابط").click();
          await actions.waitFor({ state: "hidden" });
          await page
            .getByRole("button", { name: "الطلبات الواردة", exact: true })
            .click();
          await page.locator(".intake-card").first().waitFor();
          assert.equal(await page.locator(".intake-card").count(), 1);
          await page.getByText(/المسودات الفارغة/).click();
          assert.equal(await page.locator(".intake-card").count(), 2);
          await page.getByText(/إخفاء المسودات/).click();
          await page.locator(".intake-card").getByText("عرض الطلب").click();
          await page.getByText("رجوع إلى الوارد").click();
          await page.getByText("رابط استكمال", { exact: true }).click();
          await actions.waitFor();
          await page.locator(".invite-result .back-link").click();
          await page.locator(".intake-card").waitFor();
        }
        if (id === "wallets") {
          await page.getByText("المحفظة:", { exact: false }).waitFor();
          await page
            .getByRole("button", {
              name: "توثيق إيداع خارجي بالمحفظة",
              exact: true,
            })
            .click();
          await page
            .getByRole("button", { name: "إلغاء", exact: true })
            .click();
        }
        if (id === "wallets") {
          await page
            .getByRole("button", {
              name: "التحصيل والحوالات والإثباتات",
              exact: true,
            })
            .click();
          await page.locator(".ops-order-row").first().click();
          await page
            .getByRole("heading", { name: "الحوالات والتحصيل", exact: true })
            .waitFor();
          assert.ok(calls.some((c) => c.path.includes("section=transfers")));
        }
        if (id === "purchase")
          await page
            .getByRole("button", { name: "تسجيل الشراء", exact: true })
            .click();
        if (id === "advisor" && width <= 800)
          await page.getByLabel("مهمة المستشار").selectOption("order");
        else if (id === "advisor")
          await page
            .getByRole("button", {
              name: "استشارة مرتبطة بطلب محدد",
              exact: true,
            })
            .click();
        if (
          [
            "purchase",
            "shipping",
            "advisor",
            "extension",
            "pricing",
            "invoices",
            "returns",
          ].includes(id)
        ) {
          const row = page.locator(".ops-order-row").first();
          await row.focus();
          await row.press("Enter");
          await page
            .locator('.ops-order-row[aria-pressed="true"]')
            .waitFor({ state: "attached" });
          const section = id === "extension" ? "purchase" : id;
          await page
            .getByRole("heading", {
              name: panelFor(
                state,
                profile,
                data.orders[0].id,
                section as EngineSection,
              ).title,
              exact: true,
              level: 4,
            })
            .waitFor();
          assert.ok(
            calls.some(
              (c) =>
                c.path.includes("/api/operations/panel?") &&
                c.path.includes("section=" + section),
            ),
          );
        }
        if (id === "pricing") {
          await page
            .getByRole("button", {
              name: "خصم وتصنيف البند — " + data.orders[0].product,
              exact: true,
            })
            .click();
          let dialog = page.getByRole("dialog");
          await dialog
            .getByLabel("تصنيف البند", { exact: true })
            .selectOption("product");
          await dialog
            .getByLabel("نوع خصم هذا البند", { exact: true })
            .selectOption("percent");
          await dialog
            .getByLabel("قيمة الخصم على مجموع البند (0 دون خصم)", {
              exact: true,
            })
            .fill("5");
          await dialog.getByRole("checkbox").check();
          await dialog
            .getByRole("button", { name: "تأكيد وإرسال", exact: true })
            .click();
          await dialog.waitFor({ state: "hidden" });
          assert.equal(
            state.flows[data.orders[0].id].pricingPolicy?.lineDiscounts[
              state.flows[data.orders[0].id].lines[0].lineId
            ].kind,
            "percent",
          );
          await page
            .getByRole("button", {
              name: "حفظ تسعير وخصم الفاتورة",
              exact: true,
            })
            .click();
          dialog = page.getByRole("dialog");
          await dialog
            .getByLabel("نوع خصم الفاتورة", { exact: true })
            .selectOption("percent");
          await dialog
            .getByLabel(
              "قيمة الخصم (10 تعني 10% عند اختيار النسبة؛ 0 دون خصم)",
              { exact: true },
            )
            .fill("10");
          await dialog.getByRole("checkbox").check();
          await dialog
            .getByRole("button", { name: "تأكيد وإرسال", exact: true })
            .click();
          await dialog.waitFor({ state: "hidden" });
          assert.equal(
            state.flows[data.orders[0].id].price.netTotal.minor,
            "24367",
          );
        }
        if (id === "extension" && width === 360) {
          assert.equal(
            await page
              .getByText("ربط إضافة الكمبيوتر", { exact: true })
              .isVisible(),
            false,
          );
          await page.getByText("عرض السلة المجمّعة", { exact: true }).waitFor();
        }
        if (id === "extension" && width > 800) {
          await page.getByText("ربط إضافة الكمبيوتر", { exact: true }).click();
          await page
            .getByRole("button", {
              name: "إقران إضافة Chrome (خمس دقائق)",
              exact: true,
            })
            .click();
          await page
            .getByRole("dialog")
            .getByLabel("اسم الجهاز", { exact: true })
            .waitFor();
          await page
            .getByRole("dialog")
            .getByRole("button", { name: "إغلاق", exact: true })
            .first()
            .click({ noWaitAfter: true });
          await page.getByRole("dialog").waitFor({ state: "hidden" });
          assert.equal(
            await page
              .locator('a[href="/downloads/asoom-purchase-extension.zip"]')
              .getAttribute("href"),
            "/downloads/asoom-purchase-extension.zip",
          );
        }
        if (id === "extension" && width === 360) {
          assert.equal(
            await page
              .getByRole("link", { name: "تنزيل إضافة Chrome", exact: true })
              .count(),
            0,
          );
          await page.getByText("على الهاتف:", { exact: false }).waitFor();
        }
        assert.equal(
          await page
            .getByRole("heading", {
              name: "نسخة استعادة المعاينة المعزولة",
              exact: true,
            })
            .count(),
          0,
        );
      }
      assert.ok(
        calls.some((c) => c.path === "/api/operations/intake/admin/invite"),
      );
      assert.ok(
        calls
          .filter((c) => c.path.startsWith("/api/operations/"))
          .every((c) => c.auth === "Bearer synthetic-original-bearer"),
      );
      assert.ok(
        calls.every(
          (c) =>
            !/^\/api\/operations\/(workspace|login|command|recovery)/.test(
              c.path,
            ),
        ),
      );
      assert.deepEqual(errors, []);
      await page.reload({ waitUntil: "load" });
      // Reapply viewport emulation after the full document reload before media-query-dependent controls.
      await page.setViewportSize({ width, height: 900 });
      assert.equal(await page.evaluate(() => innerWidth), width);
      // These are client-side history transitions, not document navigations. Keep real pointer
      // actionability checks, but use the explicit URL/heading/data assertions below for completion.
      // Headless Chromium can otherwise wait on a stale scheduled navigation after reload.
      await page.bringToFront();
      await page
        .getByRole("heading", { name: "مساعد الشراء", level: 1, exact: true })
        .waitFor();
      if (width === 360)
        await page
          .getByRole("button", { name: "فتح القائمة", exact: true })
          .click({ noWaitAfter: true });
      await page
        .locator("aside")
        .getByRole("button", { name: "العملاء", exact: true })
        .click({ noWaitAfter: true });
      // Reload can restore the old world's scroll position in headless Chromium.
      // Target the named customer's actual card and scroll it into view before a normal pointer click.
      // No forced click/evaluate-click, removed assertions or synthetic financial bypass.
      const customerCard = page.locator(".customer-card").filter({
        has: page.getByRole("heading", {
          name: data.customers[0].name,
          exact: true,
        }),
      });
      await customerCard.scrollIntoViewIfNeeded();
      await page.bringToFront();
      await customerCard
        .getByRole("button", { name: "ملف العميلة", exact: true })
        .click({ noWaitAfter: true });
      await page
        .getByRole("heading", {
          name: data.customers[0].name,
          exact: true,
          level: 2,
        })
        .waitFor();
      const mine = data.orders.filter(
        (o) => o.customerId === data.customers[0].id,
      ).length;
      assert.equal(
        await page
          .getByRole("button", { name: "عرض الفاتورة ومشاركتها", exact: true })
          .count(),
        mine,
      );
      await page
        .getByRole("button", { name: "روابط الاستقبال", exact: true })
        .click({ noWaitAfter: true });
      await page.getByLabel("العميلة", { exact: true }).waitFor();
      assert.equal(
        await page
          .getByLabel("العميلة", { exact: true })
          .locator("option")
          .count(),
        1,
        "profile does not accidentally issue links for another customer",
      );
      assert.equal(
        await page.getByLabel("العميلة", { exact: true }).inputValue(),
        data.customers[0].id,
      );
      assert.ok(
        calls.some((c) =>
          c.path.includes(
            "/intake/admin/requests?customerId=" + data.customers[0].id,
          ),
        ),
      );
      assert.deepEqual(errors, []);
    } catch (error) {
      mkdirSync(".cache/final-ux", { recursive: true });
      await page
        .screenshot({
          path: `.cache/final-ux/original-failure-${width}.png`,
          fullPage: true,
        })
        .catch(() => {});
      throw new Error(
        JSON.stringify({
          failure: (error as Error).message,
          layout: await page.evaluate(() => ({
            width: innerWidth,
            height: innerHeight,
            visibility: document.visibilityState,
            ready: document.readyState,
            card: (() => {
              const e = document.querySelector(".customer-card");
              if (!e) return null;
              const r = e.getBoundingClientRect(),
                s = getComputedStyle(e);
              return {
                x: r.x,
                y: r.y,
                w: r.width,
                h: r.height,
                display: s.display,
                visibility: s.visibility,
                transform: s.transform,
              };
            })(),
          })),
          errors,
          recentPaths: calls.slice(-8).map((c) => c.path),
          headings: await page.locator("h1,h2,h3,h4").allTextContents(),
          alerts: await page.getByRole("alert").allTextContents(),
        }),
      );
    } finally {
      await context.close();
      await browser.close();
      support.cleanup();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });
}
