import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdirSync, readFileSync } from "node:fs";
import { chromium, expect } from "@playwright/test";
import { offlineBrowserOptions } from "./helpers/v2-browser";

test(
  "Board redesign: three-step order, two products, back/retry, permissions and keyboard at 360/768/1366",
  { timeout: 120000 },
  async () => {
    const bundle = await build({
      stdin: {
        loader: "tsx",
        resolveDir: process.cwd(),
        contents: `
    import React from 'react'; import {createRoot} from 'react-dom/client';
    import SalesApp from './src/components/sales-app';
    import {createSalesFixture} from './tests/fixtures/sales';
    const data=createSalesFixture(); data.itemImagesReady=true;
    const staff=location.search.includes('staff');
    const profile=staff?{...data.profiles[1],role:'staff',permissions:{add:true,payment:false,profit:false,delete:false}}:data.profiles[0];
    window.commands=[]; window.failSave=false;
    const connection={load:async()=>({data:structuredClone(data),profile}),login:async()=>{},logout:async()=>{},mutate:async(action,payload)=>{
      window.commands.push({action,payload});
      if(window.failSave)throw Error('تعذر الحفظ التجريبي؛ حاولي مجددًا');
      if(action==='customer')data.customers.push(payload);
      if(action==='order')data.orders.push({...payload,number:9901,createdAt:new Date().toISOString(),createdBy:profile.id});
      if(action==='editOrder'){const original=data.orders.find(o=>o.id===payload.id);if(!original||payload.customerId!==original.customerId||payload.departmentId!==original.departmentId)throw Error('INVALID_CUSTOMER_OR_DEPARTMENT');Object.assign(original,payload);}
    }};
    createRoot(document.getElementById('root')).render(<SalesApp workspace={connection}/>);
  `,
      },
      bundle: true,
      write: false,
      jsx: "automatic",
      loader: { ".css": "empty" },
      define: {
        "process.env": "{}",
        "process.env.NODE_ENV": '"production"',
        "process.env.NEXT_PUBLIC_SUPABASE_URL": '""',
        "process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY": '""',
      },
    });
    const support = await offlineBrowserOptions();
    const browser = await chromium.launch(support.options);
    const css = [
      "globals",
      "brand-theme",
      "auth-theme",
      "operations",
      "responsive",
    ]
      .map((n) =>
        readFileSync(`src/app/${n}.css`, "utf8").replace(
          '@import "tailwindcss";',
          "",
        ),
      )
      .join("\n");
    const shots = process.env.ASOOM_SHOTS;
    if (shots) mkdirSync(shots, { recursive: true });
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
          const u = new URL(route.request().url());
          if (u.origin !== "https://board.invalid") return route.abort();
          if (u.pathname === "/")
            return route.fulfill({
              contentType: "text/html",
              body: `<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script src="/test.js"></script></html>`,
            });
          if (u.pathname === "/test.js")
            return route.fulfill({
              contentType: "text/javascript",
              body: bundle.outputFiles[0].text,
            });
          if (u.pathname.startsWith("/brand/"))
            return route.fulfill({
              contentType: "image/svg+xml",
              body: readFileSync("public/brand/monogram.svg"),
            });
          return route.abort();
        });
        const snap = async (name: string) => {
          assert.ok(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
            `${width} ${name}: no horizontal overflow`,
          );
          if (shots)
            await page.screenshot({ path: `${shots}/${width}-${name}.png` });
        };
        await page.goto("https://board.invalid/?staff");
        await page
          .getByRole("button", { name: "بدء طلب جديد", exact: true })
          .waitFor()
          .catch(async (error) => {
            console.log(await page.locator("body").innerText(), errors);
            throw error;
          });
        assert.equal(
          await page
            .getByText("مؤشرات المتجر والتقارير", { exact: true })
            .count(),
          0,
        );
        await snap("today");
        await page
          .getByRole("button", { name: "بدء طلب جديد", exact: true })
          .click();
        const dialog = page.getByRole("dialog");
        const next = () => dialog.getByRole("button", { name: /التالي/ });
        await next().click();
        assert.equal(
          (await dialog.locator('[aria-current="step"]').innerText()).replace(
            /\s/g,
            "",
          ),
          "1العميلة",
        );
        await dialog.locator('input[type="search"]').fill("سارة");
        await dialog.locator('select[name="customerId"]').selectOption("c1");
        await snap("customer");
        await next().click();
        assert.equal(await dialog.getByText(/إجمالي التكلفة/).count(), 0);
        await dialog
          .getByLabel("اسم المنتج", { exact: true })
          .fill("قميص المراجعة");
        await dialog.getByLabel("المقاس", { exact: true }).fill("M");
        await dialog.getByLabel("اللون", { exact: true }).fill("أسود");
        await dialog
          .getByLabel("رابط هذا المنتج", { exact: true })
          .fill("https://ar.shein.com/Review-p-1234567.html");
        await dialog
          .getByRole("button", { name: "إضافة منتج", exact: true })
          .click();
        await dialog
          .getByLabel("اسم المنتج", { exact: true })
          .nth(1)
          .fill("حقيبة المراجعة");
        await dialog.getByLabel("الكمية", { exact: true }).nth(1).fill("2");
        await dialog.locator('input[name="total"]').fill("150");
        await snap("products");
        await next().click();
        assert.match(
          await dialog.locator(".review-products").innerText(),
          /قميص المراجعة/,
        );
        assert.equal(
          await dialog
            .getByRole("button", { name: "دفع كامل", exact: true })
            .count(),
          0,
        );
        await dialog
          .getByRole("button", { name: "السابق", exact: true })
          .click();
        assert.equal(
          await dialog
            .getByLabel("اسم المنتج", { exact: true })
            .nth(1)
            .inputValue(),
          "حقيبة المراجعة",
        );
        assert.equal(
          await dialog
            .getByLabel("المقاس", { exact: true })
            .first()
            .inputValue(),
          "M",
        );
        await dialog.getByLabel("المقاس", { exact: true }).first().fill("L");
        await next().click();
        await snap("review");
        // Wait for the step's scheduled focus before explicitly exercising its keyboard loop.
        await page.waitForFunction(
          () => document.activeElement?.getAttribute("data-order-step") === "2",
        );
        // Hidden stages cannot steal the modal's keyboard loop.
        await dialog
          .getByRole("button", { name: "إلغاء", exact: true })
          .focus();
        await page.keyboard.press("Tab");
        await expect(
          dialog.getByRole("button", { name: "إغلاق", exact: true }),
        ).toBeFocused();
        await page.evaluate(() => {
          (window as unknown as { failSave: boolean }).failSave = true;
        });
        await dialog
          .getByRole("button", { name: "حفظ الطلب", exact: true })
          .click();
        await dialog
          .getByRole("alert")
          .filter({ hasText: "تعذر الحفظ التجريبي" })
          .waitFor();
        assert.equal(
          await dialog
            .getByRole("heading", { name: "تم حفظ الطلب", exact: true })
            .count(),
          0,
        );
        await page.evaluate(() => {
          (window as unknown as { failSave: boolean }).failSave = false;
        });
        await dialog
          .getByRole("button", { name: "حفظ الطلب", exact: true })
          .click();
        await dialog.getByText("طلب AS-9901", { exact: true }).waitFor();
        await snap("saved");
        const commands = await page.evaluate(
          () =>
            (
              window as unknown as {
                commands: {
                  action: string;
                  payload: Record<string, unknown>;
                }[];
              }
            ).commands,
        );
        assert.deepEqual(
          commands.map((c) => c.action),
          ["order", "order"],
        );
        const payload = commands[1].payload;
        assert.equal(payload.initialPaid, 0);
        assert.equal(payload.status, "pending");
        assert.equal(payload.cost, null);
        assert.equal(payload.id, commands[0].payload.id, "retry uses same ID");
        const items = payload.items as { details: string; quantity: number }[];
        assert.equal(items.length, 2);
        assert.match(items[0].details, /المقاس: L/);
        assert.equal(items[1].quantity, 2);
        await dialog
          .getByRole("button", { name: "العودة لعمل اليوم", exact: true })
          .click();
        await page
          .locator(".bottom-nav button, .sidebar nav button")
          .filter({ hasText: /^الطلبات/ })
          .filter({ visible: true })
          .first()
          .click();
        await page
          .getByPlaceholder(
            "ابحثي بالعميل أو الهاتف أو AS-رقم الطلب أو تفاصيل المنتج…",
          )
          .fill("9901");
        const card = page.locator(".order-summary-card");
        assert.equal(await card.count(), 1);
        await card.click();
        const detail = page.getByLabel("ملف الطلب المحدد");
        await detail
          .getByRole("button", {
            name: "تعديل المنتجات والمقاسات",
            exact: true,
          })
          .click();
        await dialog.getByLabel("المقاس", { exact: true }).first().fill("XL");
        await dialog
          .getByRole("button", { name: "حفظ التعديلات", exact: true })
          .click();
        await dialog.waitFor({ state: "hidden" });
        assert.match(await detail.innerText(), /المقاس: XL/);
        await snap("order-detail");
        await page
          .locator(".bottom-nav button, .sidebar nav button")
          .filter({ hasText: /^اليوم$/ })
          .filter({ visible: true })
          .first()
          .click();
        // Quick add preserves the draft and waits for a confirmed mutation.
        await page
          .getByRole("button", { name: "بدء طلب جديد", exact: true })
          .click();
        await dialog
          .getByRole("button", { name: "إضافة عميلة جديدة", exact: true })
          .click();
        await dialog.locator('[data-quick="name"]').fill("عميلة اختبار محلي");
        await dialog.locator('[data-quick="phone"]').fill("967700000099");
        await dialog
          .getByRole("button", { name: "حفظ العميلة واختيارها", exact: true })
          .click();
        await next().click();
        await dialog.getByLabel("اسم المنتج", { exact: true }).waitFor();
        await dialog
          .getByRole("button", { name: "السابق", exact: true })
          .click();
        assert.notEqual(
          await dialog.locator('select[name="customerId"]').inputValue(),
          "",
        );
        assert.deepEqual(errors, []);
        await page.close();
      }
    } finally {
      await browser.close();
      support.cleanup();
    }
  },
);
