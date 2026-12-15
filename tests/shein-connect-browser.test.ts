import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { chromium } from "@playwright/test";
import { offlineBrowserOptions } from "./helpers/v2-browser";

test(
  "CONNECT popup browser: local import, review, retry persistence, unsafe file rejection, delete, no supplier requests",
  { timeout: 60000 },
  async () => {
    const server = createServer((req, res) => {
      const name = (req.url || "/").slice(1) || "popup.html";
      if (
        !["popup.html", "popup.mjs", "queue.mjs", "popup.css"].includes(name)
      ) {
        res.writeHead(404).end();
        return;
      }
      res.setHeader(
        "Content-Type",
        name.endsWith("mjs")
          ? "application/javascript"
          : name.endsWith("css")
            ? "text/css"
            : "text/html",
      );
      res.end(readFileSync(`extensions/asoom-shein-connect/${name}`));
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const port = (server.address() as { port: number }).port;
    const support = await offlineBrowserOptions(),
      browser = await chromium.launch(support.options);
    const row = {
      id: "a".repeat(64),
      orderId: "isolated-order",
      orderNumber: 10,
      lineId: "line",
      title: "فستان اختبار معزول",
      size: "M",
      color: "أسود",
      sku: "123",
      currency: "SAR",
      quantity: 2,
      url: "https://ar.shein.com/item-p-123.html",
    };
    const plan = {
      format: "asoom-shein-connect-1",
      mode: "assisted-only",
      planId: "b".repeat(64),
      generatedAt: new Date().toISOString(),
      items: [row],
    };
    try {
      for (const width of [360, 768, 1366]) {
        const page = await browser.newPage({
          viewport: { width, height: 900 },
        });
        const errors: string[] = [],
          external: string[] = [];
        page.on("pageerror", (e) => errors.push(e.message));
        page.on("request", (r) => {
          if (!r.url().startsWith(`http://127.0.0.1:${port}/`))
            external.push(r.url());
        });
        await page.goto(`http://127.0.0.1:${port}/`);
        const upload = async (value: unknown) =>
          page
            .locator("#plan")
            .setInputFiles({
              name: "asoom.json",
              mimeType: "application/json",
              buffer: Buffer.from(JSON.stringify(value)),
            });
        await upload(plan);
        await page.getByRole("heading", { name: row.title }).waitFor();
        await page
          .getByLabel("نتيجة المراجعة اليدوية")
          .selectOption("reviewed");
        await page.reload();
        assert.equal(
          await page.getByLabel("نتيجة المراجعة اليدوية").inputValue(),
          "reviewed",
        );
        await upload(plan);
        assert.equal(
          await page.getByLabel("نتيجة المراجعة اليدوية").inputValue(),
          "reviewed",
        );
        await upload({
          ...plan,
          items: [{ ...row, url: "https://evil.test/phishing" }],
        });
        await page
          .getByRole("status")
          .filter({ hasText: "ملف غير صالح" })
          .waitFor();
        assert.equal(
          await page.getByLabel("نتيجة المراجعة اليدوية").inputValue(),
          "reviewed",
        );
        await page
          .getByLabel("نتيجة المراجعة اليدوية")
          .selectOption("out-of-stock");
        assert.match(await page.locator("#summary").innerText(), /متعثرة 1/);
        assert.equal(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
          true,
        );
        page.on("dialog", (d) => void d.accept());
        await page
          .getByRole("button", { name: "مسح القائمة والتقدم من هذا الجهاز" })
          .click();
        await page.reload();
        assert.equal(await page.locator("article").count(), 0);
        assert.deepEqual(errors, []);
        assert.deepEqual(external, []);
        await page.close();
      }
    } finally {
      await browser.close();
      support.cleanup();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  },
);
