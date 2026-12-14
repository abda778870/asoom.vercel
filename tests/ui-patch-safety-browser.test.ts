// Synthetic browser integration only: no supplier, Telegram or production requests.
import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium } from "@playwright/test";
import { offlineBrowserOptions } from "./helpers/v2-browser";

test("UI patch: delayed proposals preserve price/currency edits, retry and persisted review; batches respect roles/preview", async () => {
  const bundle = await build({
    stdin: {
      contents: `import React from 'react';import{createRoot}from'react-dom/client';import Review from './src/components/intake-smart-review';import{BatchesView}from'./src/components/views';import{createSalesFixture}from'./tests/fixtures/sales';
const params=new URLSearchParams(location.search),data=createSalesFixture(),profile=data.profiles[0];
if(params.has('staff')){profile.role='staff';profile.permissions={...profile.permissions,workAdmin:false,add:false};}
const item={id:'fixture-item',name:'Reviewed item',...(params.has('persisted')?{pricing:{minor:'1234',currency:'SAR',name:'Saved review'}}:{})};
createRoot(document.getElementById('root')).render(params.has('batches')?<BatchesView data={data} profile={profile} isolated={params.has('isolated')} mutate={async()=>{throw Error('Unexpected mutation')}} notify={()=>{}} open={()=>{}} navigate={()=>{}}/>:<Review production={false} requestId='fixture-request' item={item} saved={async()=>{}}/>);`,
      loader: "tsx",
      resolveDir: process.cwd(),
    },
    bundle: true,
    write: false,
    platform: "browser",
    format: "iife",
    jsx: "automatic",
    loader: { ".css": "empty" },
    define: { "process.env": "{}", "process.env.NODE_ENV": '"production"' },
  });
  const support = await offlineBrowserOptions();
  const browser = await chromium.launch(
    process.env.ASOOM_TEST_BROWSER
      ? { executablePath: process.env.ASOOM_TEST_BROWSER }
      : support.options,
  );
  try {
    for (const scenario of [
      "untouched",
      "money360",
      "money768",
      "money1366",
      "price",
      "currency",
      "retry",
      "persisted",
    ]) {
      const width = Number(scenario.slice(5)) || 360;
      const page = await browser.newPage({ viewport: { width, height: 940 } });
      let submitted: { unitPrice: string; currency: string } | undefined;
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      let release!: () => void;
      const pending = new Promise<void>((resolve) => {
        release = resolve;
      });
      let calls = 0;
      const analysis = {
        product: {
          name: "Supplier product",
          referencePrice: "42.00",
          referenceCurrency: "USD",
        },
        observation: {
          name: "Supplier product",
          referencePrice: "49.90",
          referenceCurrency: "USD",
        },
        proposal: {
          unitPrice: "70.00",
          currency: "USD",
          converted: "42",
          shipping: "5",
          fee: "3",
          projectedProfit: "20",
          warning: "Review required",
        },
        matches: [],
        missing: "",
        productKey: "fixture",
        policyScope: "fixture",
        analyzedAt: "2026-11-28",
      };
      await page.route("**/*", async (route) => {
        const path = new URL(route.request().url()).pathname;
        if (path === "/")
          return route.fulfill({
            contentType: "text/html",
            body: "<!doctype html><meta charset='utf-8'><div id='root'></div><script src='/fixture.js'></script>",
          });
        if (path === "/fixture.js")
          return route.fulfill({
            contentType: "text/javascript",
            body: Buffer.from(bundle.outputFiles[0].contents),
          });
        if (path === "/api/operations/workspace")
          return route.fulfill({ json: { csrf: "synthetic" } });
        if (path === "/api/operations/intelligence/analyze") {
          calls++;
          if (scenario === "retry" && calls === 1)
            return route.fulfill({
              status: 429,
              json: { error: "Synthetic bounded-analysis limit" },
            });
          await pending;
          return route.fulfill({ json: analysis });
        }
        if (path === "/api/operations/intake/admin/price") {
          submitted = route.request().postDataJSON();
          return route.fulfill({ json: { ok: true } });
        }
        throw Error("Unexpected request: " + path);
      });
      try {
        await page.goto(
          "https://ui-patch.invalid/" +
            (scenario === "persisted" ? "?persisted" : ""),
        );
        const price = page.getByLabel("سعر الوحدة المراجع", { exact: true });
        const currency = page.getByRole("combobox", { name: /عملة السعر/ });
        await price.waitFor();
        await page.waitForFunction(() => !!document.querySelector("form"));
        if (scenario === "price" || scenario === "retry")
          await price.fill("88.00");
        if (scenario === "currency") await currency.selectOption("YER");
        if (scenario === "retry")
          await page
            .getByRole("button", { name: "إعادة التحليل", exact: true })
            .click();
        release();
        await page.getByText("Supplier product", { exact: true }).waitFor();
        assert.equal(
          await price.inputValue(),
          scenario === "persisted"
            ? "12.34"
            : scenario === "price" || scenario === "retry"
              ? "88.00"
              : scenario === "currency"
                ? ""
                : "70.00",
          scenario,
        );
        assert.equal(
          await currency.inputValue(),
          scenario === "currency"
            ? "YER"
            : scenario === "untouched" || scenario.startsWith("money")
              ? "USD"
              : "SAR",
          scenario,
        );
        if (scenario.startsWith("money")) {
          await page.evaluate(() => {
            document.documentElement.dir = "rtl";
            document.documentElement.lang = "ar";
          });
          await page.addStyleTag({
            content:
              ["globals", "brand-theme", "operations", "responsive"]
                .map((n) =>
                  readFileSync("src/app/" + n + ".css", "utf8").replace(
                    '@import "tailwindcss";',
                    "",
                  ),
                )
                .join("\n") + "#root{max-width:640px;padding:16px;margin:auto}",
          });
          await page.getByText(/سعر الرابط مختلف/).waitFor();
          const save = page.getByRole("button", {
            name: "مراجعة وحفظ تسعير المنتج",
          });
          await price.fill("1,234");
          assert.equal(await save.isDisabled(), true);
          await currency.selectOption("YER");
          await price.fill("٤٩٫٩٠");
          assert.equal(await save.isDisabled(), true);
          await page.getByText("استخدام السعر المقترح وعملته").click();
          assert.equal(await price.inputValue(), "70.00");
          assert.equal(await currency.inputValue(), "USD");
          await price.fill("٦٩،٩٠");
          assert.ok(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          );
          if (process.env.ASOOM_SHOTS)
            await page.screenshot({
              path: process.env.ASOOM_SHOTS + "/" + width + ".png",
              fullPage: true,
            });
          await save.click();
          await page.getByText(/حُفظ السعر المراجع/).waitFor();
          assert.equal(submitted?.unitPrice, "69.90");
          assert.equal(submitted?.currency, "USD");
        }
        assert.equal(calls, scenario === "retry" ? 2 : 1);
        assert.deepEqual(errors, []);
      } finally {
        release();
        await page.close();
      }
    }
    for (const scenario of ["admin", "staff", "isolated"]) {
      const page = await browser.newPage();
      await page.route("**/*", (route) => {
        const path = new URL(route.request().url()).pathname;
        if (path === "/fixture.js")
          return route.fulfill({
            contentType: "text/javascript",
            body: Buffer.from(bundle.outputFiles[0].contents),
          });
        return route.fulfill({
          contentType: "text/html",
          body: "<!doctype html><meta charset='utf-8'><div id='root'></div><script src='/fixture.js'></script>",
        });
      });
      try {
        await page.goto("https://ui-patch.invalid/?batches&" + scenario);
        await page.locator(".batch-review").first().waitFor();
        const updates = page.getByRole("combobox", {
          name: /تحديث حالة كل الطلبات/,
        });
        if (scenario === "admin") assert.ok((await updates.count()) > 0);
        else assert.equal(await updates.count(), 0, scenario);
        await page.locator(".batch-review summary").first().click();
        assert.ok(
          (await page
            .locator(".batch-review")
            .first()
            .getByRole("button")
            .count()) > 0,
        );
      } finally {
        await page.close();
      }
    }
  } finally {
    await browser.close();
    support.cleanup();
  }
});
