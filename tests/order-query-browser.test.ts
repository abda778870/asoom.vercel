import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { build } from "esbuild";
import { chromium } from "@playwright/test";
import { offlineBrowserOptions } from "./helpers/v2-browser";

for (const width of [360, 1280])
  test(`original orders Chromium${width}: search/date/reset/pagination work without backend calls`, async () => {
    const bundle = await build({
      stdin: {
        contents: `import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {OrdersView} from './src/components/views';import {createSalesFixture} from './tests/fixtures/sales';
      const fixture=createSalesFixture();fixture.orders.forEach((o,i)=>o.createdAt=i<8?'2026-11-28T00:00:00.000Z':'2026-11-27T00:00:00.000Z');
      function App(){const [data,setData]=useState(fixture);return <><button onClick={()=>setData({...fixture,orders:[fixture.orders[0]]})}>fixture refresh</button><output id='opened'/><OrdersView data={data} profile={fixture.profiles[0]} currency='SAR' setCurrency={()=>{}} open={m=>{document.getElementById('opened').textContent=m.type+':'+m.order?.id}} navigate={()=>{}} mutate={async()=>{throw Error('unexpected mutation')}} notify={()=>{}} search=''/></>};createRoot(document.getElementById('root')).render(<App/>);`,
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
        "process.env.NODE_ENV": '"production"',
        "process.env.NEXT_PUBLIC_SUPABASE_URL": '""',
        "process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY": '""',
      },
    });
    const support = await offlineBrowserOptions(),
      browser = await chromium.launch(support.options);
    const context = await browser.newContext({
        viewport: { width, height: 850 },
      }),
      page = await context.newPage();
    const unexpected: string[] = [];
    try {
      await context.route("**/*", async (route) => {
        const url = new URL(route.request().url());
        if (
          url.origin === "https://original-fixture.invalid" &&
          url.pathname === "/"
        )
          return route.fulfill({
            contentType: "text/html",
            body:
              '<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>' +
              readFileSync("src/app/globals.css", "utf8").replace(
                '@import "tailwindcss";',
                "",
              ) +
              readFileSync("src/app/order-query.css", "utf8") +
              '</style><div id="root"></div><script src="/fixture.js"></script></html>',
          });
        if (
          url.origin === "https://original-fixture.invalid" &&
          url.pathname === "/fixture.js"
        )
          return route.fulfill({
            contentType: "text/javascript",
            body: bundle.outputFiles[0].text,
          });
        unexpected.push(url.pathname);
        await route.abort();
      });
      await page.goto("https://original-fixture.invalid/");
      await page.locator("tbody tr").first().waitFor();
      assert.equal(await page.locator("tbody tr").count(), 8);
      const search = page.getByRole("textbox", { name: /ابحثي بالعميل/ });
      await search.fill("#AS-١٠٤٨");
      await page.waitForFunction(
        () => document.querySelectorAll("tbody tr").length === 1,
      );
      assert.match(await page.locator("tbody").innerText(), /AS-1048/);
      await page
        .getByRole("button", { name: "عرض الطلب 1048", exact: true })
        .click();
      assert.equal(await page.locator("#opened").textContent(), "invoice:o1");
      await search.fill("967777123451");
      await page.waitForFunction(
        () => document.querySelectorAll("tbody tr").length === 2,
      );
      await search.fill("لا يوجد منتج بهذا الاسم");
      await page
        .getByRole("heading", { name: "لا توجد طلبات مطابقة" })
        .waitFor();
      assert.equal(
        await page.getByRole("button", { name: "إضافة أول طلب" }).count(),
        0,
      );
      await page
        .getByRole("button", { name: "مسح الفلاتر", exact: true })
        .click();
      await page
        .getByRole("button", { name: "الصفحة التالية", exact: true })
        .click();
      assert.match(await page.locator("tbody").innerText(), /AS-1040/);
      await page
        .getByLabel("الطلبات من تاريخ", { exact: true })
        .fill("2026-11-28");
      await page.waitForFunction(() =>
        document.querySelector("tbody")?.textContent?.includes("AS-1048"),
      );
      await page
        .getByLabel("الطلبات إلى تاريخ", { exact: true })
        .fill("2026-11-28");
      assert.equal(await page.locator("tbody tr").count(), 8);
      assert.equal(
        await page
          .getByRole("button", { name: "الصفحة التالية", exact: true })
          .isDisabled(),
        true,
      );
      for (const label of [
        "الطلبات من تاريخ",
        "الطلبات إلى تاريخ",
        "ترتيب الطلبات",
      ]) {
        const box = await page.getByLabel(label, { exact: true }).boundingBox();
        assert.ok(box && box.x >= 0 && box.x + box.width <= width + 1, label);
      }
      await page
        .getByRole("button", { name: "مسح الفلاتر", exact: true })
        .click();
      await page
        .getByLabel("ترتيب الطلبات", { exact: true })
        .selectOption("oldest");
      await page.waitForFunction(() =>
        document.querySelector("tbody tr")?.textContent?.includes("AS-1040"),
      );
      await page
        .getByRole("button", { name: "مسح الفلاتر", exact: true })
        .click();
      await page
        .getByRole("button", { name: "الصفحة التالية", exact: true })
        .click();
      await page
        .getByRole("button", { name: "fixture refresh", exact: true })
        .click();
      await page.waitForFunction(
        () => document.querySelectorAll("tbody tr").length === 1,
      );
      assert.match(await page.locator("tbody").innerText(), /AS-1048/);
      assert.equal(
        await page
          .getByRole("button", { name: "الصفحة السابقة", exact: true })
          .isDisabled(),
        true,
      );
      assert.deepEqual(unexpected, []);
    } finally {
      await context.close();
      await browser.close();
      support.cleanup();
    }
  });
