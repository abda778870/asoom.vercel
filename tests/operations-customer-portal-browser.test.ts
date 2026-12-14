// Real Chromium UI with fake server receipts, not a live owner/bank/Telegram acceptance claim.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { build } from "esbuild";
import { chromium } from "@playwright/test";
import { offlineBrowserOptions } from "./helpers/v2-browser";
test(
  "private invoice Chromium360/768/1280: adjacent image/variant/discount, scoped wallet, actual proof bytes then unconfirmed transfer",
  { timeout: 90000 },
  async () => {
    const bundle = await build({
      stdin: {
        contents: `import React from 'react';import{createRoot}from'react-dom/client';import Portal from './src/components/integrated-customer';createRoot(document.getElementById('root')).render(<Portal/>);`,
        loader: "tsx",
        resolveDir: process.cwd(),
      },
      bundle: true,
      write: false,
      format: "iife",
      platform: "browser",
      jsx: "automatic",
      define: { "process.env.NODE_ENV": '"production"' },
      loader: { ".css": "empty" },
    });
    const image = readFileSync(
      "tests/fixtures/ocr/shein-real-cart-product.png",
    );
    let uploaded = "",
      proof: Record<string, unknown> | undefined;
    const errors: string[] = [];
    const server = createServer(async (req, res) => {
      const path = new URL(req.url!, "http://test.invalid").pathname;
      if (path === "/fixture.js") {
        res.setHeader("Content-Type", "text/javascript");
        res.end(bundle.outputFiles[0].contents);
        return;
      }
      if (path.startsWith("/api/operations/customer/")) {
        if (path.endsWith("/request")) {
          res.setHeader("Content-Type", "application/json");
          res.end(
            JSON.stringify({
              number: 1001,
              status: "pending",
              customerName: "عميلة اختبار",
              product: "فستان",
              quantity: 2,
              total: "40.50 SAR",
              paidAmount: "20.00 SAR",
              remainingAmount: "20.50 SAR",
              wallet: "5.00 SAR",
              discount: "9.50 SAR",
              invoiceApproved: true,
              csrf: "fake-csrf",
              lines: [
                {
                  name: "فستان",
                  quantity: 2,
                  total: "40.50 SAR",
                  size: "22(3XL)",
                  color: "Black",
                  discount: "9.50 SAR",
                  imageUrl: "/api/operations/customer/product-image/0",
                },
              ],
              payments: [
                { amount: 20, currency: "SAR", at: "2026-11-01T10:00:00Z" },
              ],
              transfers: proof
                ? [
                    {
                      reference: proof.reference,
                      amount: "20.50 SAR",
                      state: "submitted",
                      imageUrl:
                        "/api/operations/customer/proof-image/" + uploaded,
                    },
                  ]
                : [],
              parcels: [],
              returns: [],
            }),
          );
          return;
        }
        if (req.method === "GET") {
          res.setHeader("Content-Type", "image/png");
          res.end(image);
          return;
        }
        const parts: Buffer[] = [];
        for await (const part of req) parts.push(part);
        const raw = Buffer.concat(parts);
        assert.equal(req.headers["x-asoom-csrf"], "fake-csrf");
        res.setHeader("Content-Type", "application/json");
        if (path.includes("/proof-image/")) {
          assert.deepEqual(raw, image);
          uploaded = path.split("/").at(-1)!;
          res.end(JSON.stringify({ confirmed: true, imageId: uploaded }));
          return;
        }
        if (path.endsWith("/proof")) {
          proof = JSON.parse(raw.toString());
          assert.equal(proof?.proofImageId, uploaded);
          res.end(
            JSON.stringify({
              confirmed: true,
              message:
                "حُفظ مرجع الحوالة للمراجعة؛ ليس دفعة مؤكدة حتى اعتماد الإدارة.",
            }),
          );
          return;
        }
        res.statusCode = 404;
        res.end("{}");
        return;
      }
      res.setHeader("Content-Type", "text/html");
      res.end(
        '<html lang="ar" dir="rtl"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;font:16px sans-serif}*{box-sizing:border-box}input{display:block;max-width:100%}fieldset{min-width:0}img{max-width:100%}</style></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>',
      );
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const support = await offlineBrowserOptions();
    const browser = await chromium.launch(support.options);
    try {
      for (const width of [360, 768, 1280]) {
        uploaded = "";
        proof = undefined;
        const context = await browser.newContext({
          viewport: { width, height: 900 },
        });
        const page = await context.newPage();
        page.on("pageerror", (e) => errors.push(e.message));
        await page.goto(origin);
        await page.getByRole("heading", { name: "فاتورتك وبنودك" }).waitFor();
        await page.getByText("المقاس: 22(3XL) · اللون: Black").waitFor();
        await page.getByText("رصيد محفظتك", { exact: false }).waitFor();
        await page
          .getByRole("button", { name: "إثبات حوالة", exact: true })
          .click();
        assert.equal(
          await page.evaluate(() => document.activeElement?.id),
          "proof",
        );
        await page.locator("input[name=provider]").fill("مزود اختبار");
        await page.locator("input[name=account]").fill("حساب اختبار");
        await page.locator("input[name=reference]").fill("SYNTHETIC-PROOF");
        await page.locator("input[name=amount]").fill("20.50");
        await page.locator("input[type=file]").setInputFiles({
          name: "synthetic-transport-not-bank.png",
          mimeType: "image/png",
          buffer: image,
        });
        await page
          .getByRole("button", { name: "إرسال للمراجعة", exact: true })
          .click();
        await page
          .getByText(
            "حُفظ مرجع الحوالة للمراجعة؛ ليس دفعة مؤكدة حتى اعتماد الإدارة.",
            { exact: true },
          )
          .waitFor();
        assert.ok(uploaded);
        assert.equal(
          (proof as Record<string, unknown> | undefined)?.amount,
          "20.50",
        );
        assert.equal(
          await page.getByText("دفعة مؤكدة:", { exact: false }).count(),
          1,
          "proof must not invent a second confirmed payment",
        );
        await page
          .getByRole("link", {
            name: "مشاهدة صورة الإثبات الخاصة",
            exact: false,
          })
          .waitFor();
        assert.equal(
          await page.evaluate(
            () => document.documentElement.scrollWidth > innerWidth,
          ),
          false,
          `no horizontal overflow at ${width}`,
        );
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
