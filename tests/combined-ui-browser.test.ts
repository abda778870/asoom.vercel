import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import { offlineBrowserOptions } from "./helpers/v2-browser";

test(
  "Collections, role isolation, reports, filtered records and task navigation",
  { timeout: 120000 },
  async () => {
    const bundle = await build({
      stdin: {
        loader: "tsx",
        resolveDir: process.cwd(),
        contents: `
 import React from "react";
 import {createRoot} from "react-dom/client";
 import {PaymentsView,ReportsView} from "./src/components/views";
 import OperationsWorkspace from "./src/components/operations-workspace";
 import OperationsHome from "./src/components/operations-home";
 import IntegratedDesk from "./src/components/integrated-desk";
 import {createSalesFixture} from "./tests/fixtures/sales";
 import AdvisorOverview from "./src/components/advisor-overview";
 const data=createSalesFixture(),type=location.search.slice(1);
 const profile=type==="staff"?{...data.profiles[1],permissions:{}}:data.profiles[0];
 const props={data,profile,currency:"SAR",setCurrency:()=>{},notify:()=>{},open:m=>document.querySelector("output").textContent=m.order.id};
 const port={load:async(orderId,section)=>({orderId,section,revision:"1",title:"اختبار محلي",facts:[],summary:"",records:[{id:"abcd1234",title:"منتج تجريبي",detail:"اختبار 421",status:section==="returns"?"approved":"in-parcel"},{id:"efgh5678",title:"منتج آخر",detail:"اختبار 900",status:section==="returns"?"pending":"purchased"}],actions:[{id:(section==="returns"?"return.settle:":"parcel.deliver:")+"abcd1234",label:"إجراء تجريبي",fields:[]}]})};
 createRoot(document.getElementById("root")).render(type==="advisor"?<AdvisorOverview production={false}/>:type==="home"?<OperationsHome navigate={()=>{}}/>:type==="reports"?<ReportsView {...props}/>:type==="finance"?<IntegratedDesk {...props} view="finance" reload={async()=>{}}/>:["shipping","returns"].includes(type)?<OperationsWorkspace {...props} port={port} initialSection={type} initialOrderId="o1"/>:<PaymentsView {...props}/>);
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
                  destination: i === 0 ? "returns" : "shipping",
                })),
              },
            });
          if (url.pathname === "/api/operations/workspace")
            return route.fulfill({ json: { csrf: "test" } });
          if (url.pathname === "/api/operations/advanced")
            return route.fulfill({ json: { orderId: "not-selected" } });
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
        await go("payments");
        await page.getByLabel("سند الدفعة").selectOption("with");
        assert.equal(await page.locator("tbody tr").count(), 0);
        await page.getByText("المبالغ المتبقية", { exact: true }).click();
        await page.locator(".due-list input").fill("١٠٤٨");
        const rows = page.locator(".task-line");
        assert.equal(await rows.count(), 1);
        await rows.getByText("تسجيل دفعة").click();
        assert.equal(await page.locator("output").textContent(), "o1");
        await snap("collections");
        await go("staff");
        await page.getByText("المبالغ المتبقية", { exact: true }).click();
        assert.equal(await rows.getByText("تسجيل دفعة").count(), 0);
        await go("finance");
        await page.getByLabel("البحث في طلبات المحافظ").fill("١٠٤٨");
        assert.equal(await page.locator('option[value="o1"]').count(), 1);
        assert.equal(await page.locator('option[value="o2"]').count(), 0);
        await go("reports");
        await page.getByLabel("عملة التقرير").selectOption("USD");
        assert.equal(await page.locator(".report-card").count(), 1);
        const download = page.waitForEvent("download");
        await page.getByText(/تنزيل التقرير/).click();
        const csv = readFileSync(await (await download).path(), "utf8");
        assert.ok(
          csv.includes("USD") && !csv.includes("SAR") && !csv.includes("YER"),
        );
        await snap("report");
        for (const section of ["shipping", "returns"]) {
          await go(section);
          await page.locator(".record-tools input").fill("٤٢١");
          assert.equal(await page.locator(".ops-records article").count(), 1);
          assert.equal(
            await page.locator(".ops-records article button").count(),
            1,
          );
          await page.locator(".record-tools input").fill("900");
          assert.equal(await page.getByText("إجراء تجريبي").count(), 0);
          await page.getByText("مسح التصفية").click();
          assert.equal(await page.locator(".ops-records article").count(), 2);
          await page.locator(".record-tools").scrollIntoViewIfNeeded();
          await snap(section);
        }
        await go("home");
        await page.locator(".task-switch").getByText("الشراء والتوصيل").click();
        assert.equal(await page.locator("[data-destination]").count(), 4);
        await snap("tasks");
        await go("advisor");
        await page.getByLabel("مجال التنبيه").selectOption("returns");
        assert.equal(await page.locator(".advisor-inbox article").count(), 1);
        assert.match(
          (await page
            .locator(".advisor-inbox article a")
            .getAttribute("href")) || "",
          /workspace=returns/,
        );
        await snap("alerts");
        assert.deepEqual(errors, []);
        await page.close();
      }
    } finally {
      await browser.close();
      support.cleanup();
    }
  },
);
