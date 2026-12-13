// Real Chromium + real durable authenticated HTTP. Synthetic data, zero production writes/provider sends.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, mkdtempSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { build } from "esbuild";
import { chromium } from "@playwright/test";
import { offlineBrowserOptions } from "./helpers/v2-browser";
import { operationsHttp } from "../src/lib/operations/http";
import { operationsDb, readState } from "../src/lib/operations/store";
import { newFlow, executeEngine } from "../src/lib/operations/service";
import { intakeSchema } from "../src/lib/operations/intake";
process.env.ASOOM_INTEGRATION_PREVIEW = "1";
process.env.ASOOM_OPERATIONS_LOCAL_PATH = mkdtempSync(
  join(tmpdir(), "asoom-smart-browser-"),
);
after(async () => {
  await (await operationsDb()).close();
});
test(
  "Chromium360/768/1280: save one-time policy -> automatic new-item suggestion -> explicit review -> searchable library -> persisted purchase journey -> opt-in notifications; no financial auto-approval",
  { timeout: 180000 },
  async () => {
    const db = await intakeSchema(),
      state = await readState(),
      actor = state.data.profiles.find((p) => p.username === "preview")!,
      customerId = state.data.customers[0].id,
      requestId = randomUUID(),
      itemId = randomUUID();
    state.data.orders = [0, 1].map((i) => ({
      id: randomUUID(),
      number: 4001 + i,
      customerId,
      departmentId: state.data.departments[0].id,
      product: "منتج مسار " + i,
      details:
        "المقاس: M · اللون: Black · https://ar.shein.com/Item-p-12345.html",
      batch: "",
      quantity: 1,
      total: 100,
      cost: 50,
      currency: "SAR" as const,
      status: "pending" as const,
      paymentMethod: "full" as const,
      createdAt: new Date().toISOString(),
      createdBy: actor.id,
      items: [
        {
          name: "منتج مسار " + i,
          details:
            "المقاس: M · اللون: Black · https://ar.shein.com/Item-p-12345.html",
          quantity: 1,
          unitPrice: 100,
        },
      ],
      pricingMode: "per_item" as const,
    }));
    for (const o of state.data.orders) {
      state.flows[o.id] = newFlow(o);
      executeEngine(state, actor, {
        orderId: o.id,
        section: "pricing",
        revision: String(state.revision),
        actionId: "invoice.approve",
        values: { reason: "واجهة اصطناعية" },
      });
      state.data.payments.push({
        id: randomUUID(),
        orderId: o.id,
        amount: 100,
        createdAt: new Date().toISOString(),
        createdBy: actor.id,
      });
    }
    await db.query("update workspace set body=$1 where id=1", [
      JSON.stringify(state),
    ]);
    await db.query(
      "insert into intake_requests(id,customer_id,state) values($1,$2,'submitted')",
      [requestId, customerId],
    );
    const item = {
      id: itemId,
      name: "فستان اختبار ذكي",
      sku: "SMART12",
      size: "M",
      color: "Blue",
      referencePrice: "100",
      referenceCurrency: "SAR",
      quantity: 1,
    };
    await db.query(
      "insert into intake_items(id,request_id,body) values($1,$2,$3)",
      [itemId, requestId, JSON.stringify(item)],
    );
    const bundle = await build({
      stdin: {
        contents: `import React,{useState}from'react';import{createRoot}from'react-dom/client';import Policy from './src/components/pricing-policy';import Review from './src/components/intake-smart-review';import Journey from './src/components/purchase-journey';import Library from './src/components/intelligence-library';import Notifications from './src/components/smart-notifications';function App(){const[mode,setMode]=useState('policy');return <main style={{maxWidth:1100,margin:'auto',padding:16}}><nav>{['policy','review','library','journey','notifications'].map(m=><button onClick={()=>setMode(m)} key={m}>{m}</button>)}</nav>{mode==='policy'?<Policy production={false}/>:mode==='review'?<Review production={false} requestId='${requestId}' item={${JSON.stringify(item)}} saved={async()=>{}}/>:mode==='journey'?<Journey production={false} onSelect={()=>{}}/>:mode==='library'?<Library production={false}/>:<Notifications production={false}/>}</main>}createRoot(document.getElementById('root')).render(<App/>);`,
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
          for await (const p of req) parts.push(p);
          const raw = Buffer.concat(parts);
          const response = await operationsHttp(
            new Request(`http://${req.headers.host}${req.url}`, {
              method: req.method,
              headers: req.headers as Record<string, string>,
              ...(raw.length ? { body: raw } : {}),
            }),
            path.slice("/api/operations/".length).split("/"),
          );
          res.statusCode = response.status;
          response.headers.forEach((v, k) => res.setHeader(k, v));
          res.end(Buffer.from(await response.arrayBuffer()));
          return;
        }
        res.setHeader("Content-Type", "text/html");
        res.end(
          `<html lang="ar" dir="rtl"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script src="/fixture.js"></script></html>`,
        );
      } catch (e) {
        res.statusCode = 500;
        res.end(String(e));
      }
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`,
      support = await offlineBrowserOptions(),
      browser = await chromium.launch(support.options),
      errors: string[] = [];
    try {
      for (const width of [360, 768, 1280]) {
        const context = await browser.newContext({
            viewport: { width, height: 900 },
          }),
          page = await context.newPage();
        page.on("pageerror", (e) => errors.push(e.message));
        const login = await context.request.post(
          origin + "/api/operations/login",
          {
            headers: { Origin: origin },
            data: { username: "preview", password: "asoom-preview-2026" },
          },
        );
        assert.equal(login.status(), 200);
        await page.goto(origin);
        await page
          .getByRole("button", { name: "حفظ سياسة التسعير", exact: true })
          .waitFor();
        await page.getByLabel("نسبة الربح %", { exact: true }).fill("25");
        await page
          .getByRole("button", { name: "حفظ سياسة التسعير", exact: true })
          .click();
        await page.getByText("حُفظت السياسة؛", { exact: false }).waitFor();
        await page.getByRole("button", { name: "review", exact: true }).click();
        await page.getByLabel("سعر الوحدة المراجع", { exact: true }).waitFor();
        await page.waitForFunction(() =>
          Array.from(document.querySelectorAll("input")).some(
            (i) => i.value === "125.00",
          ),
        );
        const financialBefore = await readState();
        await page
          .getByRole("button", {
            name: "مراجعة وحفظ تسعير المنتج",
            exact: true,
          })
          .click();
        await page.getByText("حُفظ السعر المراجع.", { exact: false }).waitFor();
        const financialAfter = await readState();
        assert.deepEqual(
          financialAfter.data.orders,
          financialBefore.data.orders,
        );
        assert.deepEqual(
          financialAfter.data.payments,
          financialBefore.data.payments,
        );
        await page
          .getByRole("button", { name: "library", exact: true })
          .click();
        await page
          .getByLabel("ابحثي في المكتبة الذكية", { exact: true })
          .fill("SMART12");
        await page
          .getByRole("heading", { name: "فستان اختبار ذكي", exact: true })
          .waitFor();
        await page
          .getByRole("button", { name: "journey", exact: true })
          .click();
        await page.getByText("الخطوة 1 من 2", { exact: false }).waitFor();
        await page
          .getByRole("button", {
            name: "راجعت المنتج — حفظ والانتقال للتالي",
            exact: true,
          })
          .click();
        await page.getByText("الخطوة 2 من 2", { exact: false }).waitFor();
        await page.reload();
        await page
          .getByRole("button", { name: "journey", exact: true })
          .click();
        await page.getByText("الخطوة 2 من 2", { exact: false }).waitFor();
        await page.getByRole("button", { name: "السابق", exact: true }).click();
        await page.getByText("الخطوة 1 من 2", { exact: false }).waitFor();
        await page
          .getByRole("button", { name: "notifications", exact: true })
          .click();
        await page
          .getByRole("button", {
            name: "تفعيل تنبيهات الإدارة من الآن",
            exact: true,
          })
          .click();
        await page
          .getByRole("button", { name: "إيقاف التنبيهات", exact: true })
          .waitFor();
        await page
          .getByRole("button", { name: "إيقاف التنبيهات", exact: true })
          .click();
        await page
          .getByRole("button", {
            name: "تفعيل تنبيهات الإدارة من الآن",
            exact: true,
          })
          .waitFor();
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth + 1,
          ),
          "no horizontal overflow at " + width,
        );
        mkdirSync(".cache/smart-assistance-browser", { recursive: true });
        await page.screenshot({
          path: `.cache/smart-assistance-browser/notifications-${width}.png`,
          fullPage: true,
        });
        await context.close();
      }
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
      await support.cleanup();
      await new Promise<void>((r, j) => server.close((e) => (e ? j(e) : r())));
    }
  },
);
