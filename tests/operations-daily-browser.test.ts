// Real Chromium -> actual durable isolated HTTP -> imported engines. Synthetic business data, never production.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { build } from "esbuild";
import { chromium, type Page } from "@playwright/test";
import { offlineBrowserOptions } from "./helpers/v2-browser";
import { operationsHttp } from "../src/lib/operations/http";
import { operationsDb, readState } from "../src/lib/operations/store";
import { newFlow, executeEngine } from "../src/lib/operations/service";
process.env.ASOOM_INTEGRATION_PREVIEW = "1";
process.env.ASOOM_OPERATIONS_LOCAL_PATH = mkdtempSync(
  join(tmpdir(), "asoom-daily-browser-"),
);
after(async () => {
  await (await operationsDb()).close();
});
test(
  "daily Chromium360/768/1280: durable reserve -> refreshed ownership -> confirmed purchase -> cross-customer supplier coupon -> advisor -> safe copying",
  { timeout: 180000 },
  async () => {
    const db = await operationsDb();
    let cookie = "",
      csrf = "";
    async function call(path: string, input?: unknown) {
      const r = await operationsHttp(
        new Request("http://daily.invalid/api/operations/" + path, {
          method: input ? "POST" : "GET",
          headers: {
            Host: "daily.invalid",
            Origin: "http://daily.invalid",
            Cookie: cookie,
            "X-ASOOM-CSRF": csrf,
            "Content-Type": "application/json",
          },
          ...(input ? { body: JSON.stringify(input) } : {}),
        }),
        path.split("?")[0].split("/"),
      );
      const body = await r.json();
      assert.equal(r.status, 200, JSON.stringify(body));
      return { body, cookie: r.headers.get("set-cookie") };
    }
    const login = await call("login", {
      username: "preview",
      password: "asoom-preview-2026",
    });
    cookie = login.cookie!.split(";")[0];
    csrf = login.body.csrf;
    const bundle = await build({
      stdin: {
        contents: `import React,{useState,useEffect}from'react';import{createRoot}from'react-dom/client';import Purchase from './src/components/purchase-workspace';import Advisor from './src/components/advisor-workspace';import{createIntegratedConnection}from'./src/lib/operations/client';const connection=createIntegratedConnection();function App(){const[w,setW]=useState(null),[mode,setMode]=useState('purchase');async function reload(){setW(await connection.load())}useEffect(()=>{reload()},[]);if(!w)return <p>تحميل</p>;const props={data:w.data,profile:w.profile,open:()=>{},notify:()=>{},search:'',currency:'SAR',setCurrency:()=>{},mutate:async()=>{},navigate:()=>{},onReload:reload};return <main style={{maxWidth:1200,margin:'auto',padding:16}}><button onClick={()=>setMode(mode==='purchase'?'advisor':'purchase')}>تبديل مساحة الاختبار</button>{mode==='purchase'?<Purchase {...props} port={connection.port} production={false} initialOrderId={w.data.orders[0].id}/>:<Advisor {...props} production={false} port={connection.port}/>}</main>};createRoot(document.getElementById('root')).render(<App/>);`,
        loader: "tsx",
        resolveDir: process.cwd(),
      },
      bundle: true,
      write: false,
      platform: "browser",
      format: "iife",
      jsx: "automatic",
      define: { "process.env.NODE_ENV": '"production"' },
      loader: { ".css": "empty" },
    });
    const css = [
      "globals.css",
      "brand-theme.css",
      "responsive.css",
      "operations.css",
    ]
      .map((p) =>
        readFileSync("src/app/" + p, "utf8").replace(
          '@import "tailwindcss";',
          "",
        ),
      )
      .join("\n");
    const server = createServer(async (req, res) => {
      try {
        const path = new URL(req.url!, "http://test.invalid").pathname;
        if (path === "/fixture.js") {
          res.setHeader("Content-Type", "text/javascript");
          res.end(bundle.outputFiles[0].contents);
          return;
        }
        if (path.startsWith("/api/operations/")) {
          const parts: Buffer[] = [];
          for await (const part of req) parts.push(part);
          const raw = Buffer.concat(parts);
          const url = `http://${req.headers.host}${req.url}`;
          const request = new Request(url, {
            method: req.method,
            headers: req.headers as Record<string, string>,
            ...(raw.length ? { body: raw } : {}),
          });
          const response = await operationsHttp(
            request,
            path.slice("/api/operations/".length).split("/"),
          );
          res.statusCode = response.status;
          response.headers.forEach((v, k) => res.setHeader(k, v));
          res.end(Buffer.from(await response.arrayBuffer()));
          return;
        }
        res.setHeader("Content-Type", "text/html");
        res.end(
          `<html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script src="/fixture.js"></script></html>`,
        );
      } catch (e) {
        res.statusCode = 500;
        res.end(String(e));
      }
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const support = await offlineBrowserOptions(),
      browser = await chromium.launch(
        process.env.ASOOM_TEST_BROWSER
          ? { executablePath: process.env.ASOOM_TEST_BROWSER }
          : support.options,
      );
    const errors: string[] = [];
    const dialogSave = async (page: Page) => {
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("checkbox").check();
      await dialog
        .getByRole("button", { name: "تأكيد وإرسال", exact: true })
        .click();
      await dialog.waitFor({ state: "hidden" });
    };
    try {
      for (const width of [360, 768, 1280]) {
        const state = await readState(),
          actor = state.data.profiles.find((p) => p.username === "preview")!;
        const customerIds = state.data.customers.slice(0, 2).map((c) => c.id);
        const departmentId = state.data.departments[0].id;
        const base = state.data.orders[0];
        state.data.orders = [0, 1].map((i) => ({
          ...base,
          id: randomUUID(),
          number: 3000 + i,
          customerId: customerIds[i],
          departmentId,
          product: "منتج اختبار يومي " + i,
          details:
            "المقاس: M · اللون: Black · https://ar.shein.com/item-p-12345.html",
          quantity: 1,
          total: 50,
          cost: null,
          currency: "SAR",
          status: "pending",
          pricingMode: "per_item",
          items: [
            {
              name: "منتج اختبار يومي " + i,
              details:
                "المقاس: M · اللون: Black · https://ar.shein.com/item-p-12345.html",
              quantity: 1,
              unitPrice: 50,
            },
          ],
          createdAt: new Date().toISOString(),
        }));
        state.flows = Object.fromEntries(
          state.data.orders.map((o) => [o.id, newFlow(o)]),
        );
        state.data.payments = [];
        delete state.advanced;
        delete state.supplierBatches;
        for (const o of state.data.orders) {
          executeEngine(state, actor, {
            orderId: o.id,
            section: "pricing",
            revision: String(state.revision),
            actionId: "invoice.approve",
            values: { reason: "اعتماد اصطناعي لدورة واجهة فعلية" },
          });
          state.data.payments.push({
            id: randomUUID(),
            orderId: o.id,
            amount: 50,
            createdAt: new Date().toISOString(),
            createdBy: actor.id,
          });
        }
        await db.query("update workspace set body=$1 where id=1", [
          JSON.stringify(state),
        ]);
        const context = await browser.newContext({
          viewport: { width, height: 1000 },
        });
        await context.addCookies([
          {
            name: cookie.split("=")[0],
            value: cookie.split("=")[1],
            url: origin,
          },
        ]);
        await context.addInitScript(
          `Object.defineProperty(navigator,"clipboard",{value:{writeText:async()=>{throw Error("test permission denied")}}});`,
        );
        const page = await context.newPage();
        page.on("pageerror", (e) => errors.push(e.message));
        await page.goto(origin);
        await page
          .getByRole("button", { name: "حجز كمية للشراء", exact: true })
          .click();
        let dialog = page.getByRole("dialog");
        await dialog
          .getByLabel("البند", { exact: true })
          .selectOption(state.flows[state.data.orders[0].id].lines[0].lineId);
        await dialog.getByLabel("الكمية", { exact: true }).fill("1");
        await dialogSave(page);
        await page
          .getByRole("button", { name: "المدفوعة", exact: true })
          .click();
        await page
          .getByText("محجوز ينتظر الشراء: 1", { exact: false })
          .waitFor();
        const statuses = page.locator(".bag-mark select");
        await statuses.first().waitFor();
        if (process.env.ASOOM_BAG_SCREEN)
          await page.screenshot({
            path: "/tmp/bag-ui-" + width + ".png",
            fullPage: true,
          });
        assert.equal(await statuses.count(), 2);
        assert.equal(await page.locator(".bag-product").count(), 1);
        assert.equal(
          await page
            .locator(".bag-board")
            .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
          true,
        );
        await statuses.first().selectOption("added");
        await page.getByText("في السلة 1 من 2 قطعة").waitFor();
        await statuses.last().selectOption("unavailable");
        await page.getByText("تحديث القائمة").click();
        await page.waitForFunction(
          () =>
            document.querySelector(
              ".bag-mark select:last-child:not(:disabled)",
            ) !== null,
        );
        await page.reload();
        await page
          .getByRole("button", { name: "المدفوعة", exact: true })
          .click();
        await page.getByText("في السلة 1 من 2 قطعة").waitFor();
        assert.equal(await statuses.last().inputValue(), "unavailable");
        await page
          .getByLabel("عرض المنتجات", { exact: true })
          .selectOption("added");
        assert.equal(await statuses.count(), 1);
        await statuses.first().selectOption("pending");
        await page.getByText("في السلة 0 من 2 قطعة").waitFor();
        await page
          .getByLabel("عرض المنتجات", { exact: true })
          .selectOption("eligible");
        assert.equal(
          (await readState()).flows[state.data.orders[0].id].reservations[0]
            .purchasedQuantity,
          0,
        );
        await page
          .getByRole("button", { name: "نسخ رابط المنتج", exact: true })
          .first()
          .click();
        await page
          .getByRole("textbox", { name: "النص للنسخ اليدوي" })
          .waitFor();
        assert.match(
          await page
            .getByRole("textbox", { name: "النص للنسخ اليدوي" })
            .inputValue(),
          /shein\.com/,
        );
        await page
          .getByRole("button", { name: "متابعة حصة العميلة", exact: true })
          .first()
          .click();
        await page
          .getByRole("button", {
            name: "حفظ تقدم الشراء للاستئناف",
            exact: true,
          })
          .click();
        dialog = page.getByRole("dialog");
        await dialog
          .getByLabel("حالة المتابعة")
          .selectOption("checkout-unknown");
        await dialog
          .getByLabel("آخر خطوة مؤكدة / ملاحظة الاستئناف")
          .fill("نتيجة الدفع غير مؤكدة؛ سأراجع المورد");
        await dialogSave(page);
        assert.equal(
          (await readState()).flows[state.data.orders[0].id].reservations[0]
            .purchasedQuantity,
          0,
        );
        await page
          .getByRole("button", {
            name: "تسجيل شراء منتج اختبار يومي 0",
            exact: true,
          })
          .click();
        dialog = page.getByRole("dialog");
        await dialog.getByLabel("الكمية المؤكدة من المورد").fill("1");
        await dialog
          .getByLabel("رقم طلب المورد المؤكد")
          .fill("SYNTHETIC-ORDER-" + width);
        await dialogSave(page);
        const second = state.data.orders[1];
        async function execute(
          actionId: string,
          values: Record<string, string>,
        ) {
          const panel = (
            await call(
              "panel?" +
                new URLSearchParams({
                  orderId: second.id,
                  section: "purchase",
                }),
            )
          ).body;
          return call("execute", {
            orderId: second.id,
            section: "purchase",
            actionId,
            values,
            revision: panel.revision,
            operationId: randomUUID(),
          });
        }
        await execute("purchase.reserve", {
          lineId: state.flows[second.id].lines[0].lineId,
          quantity: "1",
        });
        const reservation = (await readState()).flows[second.id]
          .reservations[0];
        await execute("purchase.confirm:" + reservation.id, {
          quantity: "1",
          reference: "SYNTHETIC-SECOND-" + width,
        });
        await page
          .getByRole("button", { name: "فاتورة المورد", exact: true })
          .click();
        const batch = page.getByRole("region", {
          name: "فاتورة المورد المجمعة",
        });
        await batch.getByRole("checkbox").first().waitFor();
        const search = batch.getByRole("searchbox");
        await search.fill("٣٠٠١");
        assert.equal(await batch.getByRole("checkbox").count(), 1);
        await batch.getByRole("checkbox").check();
        await search.fill("٣٠٠٠");
        assert.equal(await batch.getByRole("checkbox").count(), 2);
        await search.fill("");
        const currency = batch.getByRole("combobox");
        await batch.locator("[name=total]").fill("555");
        page.once("dialog", (d) => d.dismiss());
        await currency.selectOption("USD");
        assert.equal(await currency.inputValue(), "SAR");
        page.once("dialog", (d) => d.accept());
        await currency.selectOption("USD");
        assert.equal(await batch.locator("[name=total]").inputValue(), "");
        await batch.getByRole("combobox").selectOption("SAR");
        for (const checkbox of await batch.getByRole("checkbox").all())
          await checkbox.check();
        const costInputs = batch.locator('input[placeholder="0.00"]');
        await costInputs.nth(0).fill("40");
        await costInputs.nth(1).fill("60");
        await batch
          .locator("input[name=reference]")
          .fill("SYNTHETIC-BATCH-" + width);
        await batch.locator("input[name=total]").fill("90");
        await batch.locator("input[name=coupon]").fill("10");
        await batch.locator("input[name=shared]").fill("3");
        await batch
          .getByRole("button", {
            name: "مراجعة التوزيع قبل الاعتماد",
            exact: true,
          })
          .click();
        await batch
          .getByText("التكلفة النهائية: 37.20 SAR", { exact: false })
          .waitFor();
        assert.equal(
          (await readState()).data.orders[0].cost,
          null,
          "preview does not save",
        );
        const snap = async (stage: string) => {
          assert.ok(
            await batch.evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
          );
          if (process.env.ASOOM_SHOTS)
            await batch.screenshot({
              path:
                process.env.ASOOM_SHOTS + "/" + width + "-" + stage + ".png",
            });
        };
        await snap("preview");
        await batch.getByText("العودة لتعديل البيانات").click();
        assert.equal(await costInputs.nth(0).inputValue(), "40");
        assert.equal(await costInputs.nth(1).inputValue(), "60");
        for (const [key, value] of Object.entries({
          total: "90",
          coupon: "10",
          shared: "3",
          reference: "SYNTHETIC-BATCH-" + width,
        }))
          assert.equal(
            await batch.locator("input[name=" + key + "]").inputValue(),
            value,
          );
        await snap("edit");
        await batch.getByText("مراجعة التوزيع قبل الاعتماد").click();
        await batch.getByText("العودة لتعديل البيانات").waitFor();
        await batch.getByRole("checkbox").check();
        await batch
          .getByRole("button", {
            name: "اعتماد التوزيع وحفظ التكلفة",
            exact: true,
          })
          .click();
        await batch
          .getByText(
            "حُفظت مطابقة فاتورة المورد وتوزيعها على الطلبات دون تغيير فواتير العميلات.",
            { exact: true },
          )
          .waitFor();
        const saved = await readState();
        assert.equal(
          saved.data.orders.reduce((n, o) => n + Number(o.cost), 0),
          93,
        );
        assert.equal(saved.data.payments.length, 2);
        assert.ok(
          Object.values(saved.flows).every(
            (f) => f.document?.order.total === 50,
          ),
        );
        await page
          .getByRole("button", { name: "تبديل مساحة الاختبار" })
          .click();
        await page
          .getByRole("heading", { name: "نظرة النشاط والمهام التالية" })
          .waitFor();
        await page
          .getByText("طلبات غير مكتملة الهامش:", { exact: false })
          .waitFor();
        const beforeScenario = JSON.stringify(await readState());
        await page
          .getByRole("button", { name: "محاكاة الهامش والخصم", exact: true })
          .click();
        await page.locator('input[name="bps"]').fill("1000");
        await page
          .getByRole("button", { name: "حساب المحاكاة فقط", exact: true })
          .click();
        await page
          .getByText("إيراد السيناريو المفترض:", { exact: false })
          .waitFor();
        assert.equal(
          JSON.stringify(await readState()),
          beforeScenario,
          "scenario UI is read-only",
        );
        await page
          .getByRole("button", { name: "الأهداف", exact: true })
          .click();
        await page
          .getByRole("button", {
            name: "A4 — إضافة هدف بفترة ومصدر",
            exact: true,
          })
          .click();
        const form = page.locator("form.customer-request-summary");
        await form
          .getByLabel("نوع الهدف", { exact: true })
          .selectOption("sales");
        await form.getByLabel("الهدف بعملة الطلب", { exact: true }).fill("100");
        await form
          .getByLabel("من YYYY-MM-DD", { exact: true })
          .fill(new Date().toISOString().slice(0, 10));
        await form
          .getByLabel("إلى YYYY-MM-DD", { exact: true })
          .fill(new Date().toISOString().slice(0, 10));
        await form.getByRole("checkbox").check();
        await form
          .getByRole("button", { name: "تأكيد وحفظ العملية", exact: true })
          .click();
        await page.getByText("الهدف", { exact: false }).first().waitFor();
        assert.equal((await readState()).advanced?.targets.length, 1);
        assert.equal(
          await page.evaluate(
            () => document.documentElement.scrollWidth > innerWidth,
          ),
          false,
          "RTL has no horizontal overflow " + width,
        );
        mkdirSync(".cache/final-ux", { recursive: true });
        await page.screenshot({
          path: ".cache/final-ux/advisor-" + width + ".png",
          fullPage: true,
        });
        await context.close();
      }
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
      support.cleanup();
      await new Promise<void>((r, j) => server.close((e) => (e ? j(e) : r())));
    }
  },
);
