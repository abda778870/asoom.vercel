import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import { offlineBrowserOptions } from "./helpers/v2-browser";

test(
  "Order selection, Arabic search, financial review and attachment isolation",
  { timeout: 120000 },
  async () => {
    const bundle = await build({
      stdin: {
        loader: "tsx",
        resolveDir: process.cwd(),
        contents: `
 import React from "react";
 import {createRoot} from "react-dom/client";
 import Forms from "./src/components/forms";
 import {createSalesFixture} from "./tests/fixtures/sales";
 import AdvisorOverview from "./src/components/advisor-overview";
 const data=createSalesFixture(),type=location.search.slice(1);
 const props={data,profile:data.profiles[0],onClose:()=>{},notify:()=>{},mutate:async(action,payload)=>{document.querySelector("output").textContent=JSON.stringify(payload)},modal:{type,order:type==="invoice"?data.orders[0]:undefined}};
 createRoot(document.getElementById("root")).render(type==="advisor"?<AdvisorOverview production={false}/>:<Forms {...props}/>);
 `,
      },
      bundle: true,
      write: false,
      jsx: "automatic",
      loader: { ".css": "empty" },
      define: {
        "process.env.NODE_ENV": '"production"',
        "process.env.NEXT_PUBLIC_SUPABASE_URL": '""',
        "process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY": '""',
      },
    });
    const support = await offlineBrowserOptions();
    const browser = await chromium.launch(
      process.env.ASOOM_TEST_BROWSER
        ? { executablePath: process.env.ASOOM_TEST_BROWSER }
        : support.options,
    );
    const css = ["globals", "brand-theme", "operations", "responsive"]
      .map((n) =>
        readFileSync("src/app/" + n + ".css", "utf8").replace(
          '@import "tailwindcss";',
          "",
        ),
      )
      .join("\n");
    try {
      for (const width of [360, 768, 1366]) {
        const page = await browser.newPage({
          viewport: { width, height: 900 },
          reducedMotion: "reduce",
        });
        page.setDefaultTimeout(8000);
        const errors: string[] = [];
        page.on("pageerror", (e) => errors.push(e.message));
        await page.route("**/*", (route) => {
          const url = new URL(route.request().url());
          if (url.origin !== "https://forms.invalid") return route.abort();
          if (url.pathname === "/")
            return route.fulfill({
              contentType: "text/html",
              body: `<!doctype html><html dir="rtl" lang="ar"><meta charset="utf-8"><style>${css}</style><output></output><div id="root"></div><script src="/test.js"></script></html>`,
            });
          if (url.pathname === "/test.js")
            return route.fulfill({
              contentType: "application/javascript",
              body: bundle.outputFiles[0].text,
            });
          if (url.pathname === "/api/operations/business-overview")
            return route.fulfill({
              json: {
                period: { from: "2026-11-01", to: "2026-11-30" },
                previous: { from: "2026-10-02", to: "2026-10-31" },
                report: { title: "اختبار" },
                quality: {
                  counts: {
                    unknownCost: 0,
                    unreconciled: 0,
                    legacyUntagged: 0,
                  },
                },
                totals: [],
                topCustomers: [],
                alerts: Array.from({ length: 7 }, (_, i) => ({
                  orderId: String(i),
                  number: i + 1,
                  reason: "تنبيه تجريبي",
                  destination: "shipping",
                })),
              },
            });
          if (url.pathname === "/brand/monogram.svg")
            return route.fulfill({
              contentType: "image/svg+xml",
              body: readFileSync("public/brand/monogram.svg"),
            });
          return route.abort();
        });
        const snap = async (name: string) => {
          assert.equal(
            await page.evaluate(
              () =>
                document.documentElement.scrollWidth <= innerWidth &&
                [...document.querySelectorAll(".modal")].every(
                  (el) => el.scrollWidth <= el.clientWidth + 1,
                ),
            ),
            true,
            name + width,
          );
          if (process.env.ASOOM_SHOTS)
            await page.screenshot({
              path: process.env.ASOOM_SHOTS + "/" + width + "-" + name + ".png",
            });
        };
        const go = async (type: string) => {
          await page.goto("https://forms.invalid/?" + type);
        };
        await go("staff");
        await page
          .getByRole("button", { name: "التحصيل", exact: true })
          .click();
        const preview = page.locator(".role-presets p");
        assert.match(await preview.innerText(), /تسجيل دفعات/);
        assert.doesNotMatch(
          await preview.innerText(),
          /إضافة وتعديل|الأرباح|الحذف/,
        );
        await snap("roles");
        await go("order");
        const customer = page.locator("select[name=customerId]");
        assert.equal(await customer.inputValue(), "");
        assert.equal(
          await customer.evaluate((e) =>
            (e as HTMLSelectElement).checkValidity(),
          ),
          false,
        );
        await page.locator('[type="search"]').fill("٧١٢٣٤٥١");
        assert.equal(await customer.locator("option").count(), 2);
        await customer.selectOption("c1");
        await snap("order");
        await page.locator("[name=product]").fill("منتج تجريبي");
        await page.locator("[name=total]").fill("120");
        await page.locator("[name=initialPaid]").fill("20");
        await page
          .getByRole("button", { name: "المراجعة", exact: true })
          .click();
        assert.match(await page.locator(".order-review").innerText(), /120/);
        await snap("review");
        await page
          .getByRole("button", { name: "حفظ الطلب", exact: true })
          .click();
        await page.waitForFunction(
          () => !!document.querySelector("output")?.textContent,
        );
        const saved = JSON.parse(await page.locator("output").innerText());
        assert.equal(saved.customerId, "c1");
        assert.equal(saved.initialPaid, 20);
        await page.locator('[type="search"]').fill("نورة");
        assert.equal(await customer.inputValue(), "");
        assert.equal(await page.locator("[name=initialPaid]").inputValue(), "");
        await go("payment");
        const select = page.locator("form select").first();
        await select.selectOption("o1");
        await page.getByText("تعبئة كامل المتبقي").click();
        const amount = page.locator("input[name=amount]");
        assert.equal(
          await amount.inputValue(),
          await amount.getAttribute("max"),
        );
        await snap("payment");
        await page
          .locator("input[type=file]")
          .setInputFiles("public/icons/icon-192.png");
        await page.locator(".image-preview").waitFor();
        await select.selectOption("o2");
        assert.equal(await amount.inputValue(), "");
        assert.equal(await page.locator(".image-preview").count(), 0);
        await go("invoice");
        await page.getByLabel("ملخص الطلب الحالي").waitFor();
        await snap("invoice");
        await go("advisor");
        const alerts = page.locator(".advisor-inbox article");
        await alerts.first().waitFor();
        assert.equal(await alerts.count(), 5);
        await snap("advisor");
        await page.getByText(/عرض المزيد من التنبيهات/).click();
        assert.equal(await alerts.count(), 7);
        assert.deepEqual(errors, []);
        await page.close();
      }
    } finally {
      await browser.close();
      support.cleanup();
    }
  },
);
