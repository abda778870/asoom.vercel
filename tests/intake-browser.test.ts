import {
  customerQuote,
  supplierCard,
} from "../src/lib/operations/customer-product";
import { starterPolicy } from "../src/lib/intake/smart-pricing";
// Real Chromium + same-origin Tesseract worker/WASM. Real public SHEIN crop at 768px; synthetic image at 360/1280. Mock HTTP storage, never a live owner session.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { build } from "esbuild";
import sharp from "sharp";
import { chromium } from "@playwright/test";
import { offlineBrowserOptions } from "./helpers/v2-browser";

test(
  "private intake Chromium 360/768/1280: per-product variants, real browser OCR, draft restore and reviewed upload",
  { timeout: 120000 },
  async () => {
    execFileSync(process.execPath, ["scripts/prepare-ocr-assets.mjs"]);
    const bundle = await build({
      stdin: {
        contents: `import React from 'react';import {createRoot} from 'react-dom/client';import CustomerIntake from './src/components/customer-intake';createRoot(document.getElementById('root')).render(<CustomerIntake/>);`,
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
    const png = await sharp(
      Buffer.from(
        `<svg width="900" height="400" xmlns="http://www.w3.org/2000/svg"><rect width="900" height="400" fill="white"/><g fill="black" font-family="sans-serif" font-size="52"><text x="35" y="85">Summer floral dress</text><text x="35" y="170">SAR 49.90</text><text x="35" y="255">Size: M</text><text x="35" y="340">Color: Black</text></g></svg>`,
      ),
    )
      .png()
      .toBuffer();
    let saved: Record<string, unknown>[] = [],
      state = "draft";
    const submissions: Record<string, unknown>[] = [];
    const requests: string[] = [],
      errors: string[] = [];
    const server = createServer(async (req, res) => {
      const path = new URL(req.url!, "http://test.invalid").pathname;
      requests.push(path);
      if (path === "/brand/monogram.svg") {
        res.setHeader("content-type", "image/svg+xml");
        res.end(readFileSync("public/brand/monogram.svg"));
        return;
      }
      if (path === "/fixture.js") {
        res.setHeader("content-type", "text/javascript; charset=utf-8");
        res.end(bundle.outputFiles[0].contents);
        return;
      }
      if (
        path.startsWith("/ocr-assets/") &&
        /^\/ocr-assets\/[\w.-]+$/.test(path) &&
        existsSync("public" + path)
      ) {
        res.setHeader(
          "content-type",
          path.endsWith(".js")
            ? "text/javascript; charset=utf-8"
            : path.endsWith(".wasm")
              ? "application/wasm"
              : "application/octet-stream",
        );
        res.end(readFileSync("public" + path));
        return;
      }
      if (path.startsWith("/api/")) {
        res.setHeader("content-type", "application/json");
        const buffers: Buffer[] = [];
        for await (const part of req) buffers.push(part);
        const raw = Buffer.concat(buffers);
        const body =
          raw.length && req.headers["content-type"]?.includes("json")
            ? JSON.parse(raw.toString())
            : {};
        let result: unknown = {};
        if (path.endsWith("/session"))
          result = { csrf: "synthetic-csrf", requestId: "synthetic-intake" };
        else if (path.endsWith("/quote"))
          result = {
            quote: customerQuote(
              starterPolicy,
              body.referencePrice,
              body.referenceCurrency,
            ),
          };
        else if (path.endsWith("/lookup"))
          result = await supplierCard(
            body.url,
            "browser-test",
            async (input) =>
              String(input).includes("ltwebstatic")
                ? new Response(new Uint8Array(png), {
                    headers: { "Content-Type": "image/png" },
                  })
                : new Response(
                    '<script type="application/ld+json">{"@type":"Product","name":"Blue Dress","image":"https://img.ltwebstatic.com/a.png","offers":{"price":"100.00","priceCurrency":"SAR"}}</script>',
                    { headers: { "Content-Type": "text/html" } },
                  ),
          );
        else if (path.endsWith("/request"))
          result = {
            requestId: "synthetic-intake",
            customerName: "عميلة اختبار",
            state,
            count: saved.length,
            items: saved,
            nextCursor: null,
          };
        else if (path.endsWith("/upload/init"))
          result = { ready: false, received: [], chunkSize: 1024 * 1024 };
        else if (path.endsWith("/item")) {
          submissions.push(body);
          saved.push({ ...body });
          result = { confirmed: true, id: body.id };
        } else if (path.endsWith("/submit")) {
          state = "submitted";
          result = { message: "تم إرسال الطلب" };
        } else if (!/upload\/.+|logout/.test(path)) {
          res.statusCode = 404;
          result = { error: "Unexpected " + path };
        }
        res.end(JSON.stringify(result));
        return;
      }
      res.setHeader("content-type", "text/html");
      res.end(
        `<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0}input,textarea,button{font:inherit}button{cursor:pointer}${["globals", "brand-theme", "operations", "responsive"].map((n) => readFileSync("src/app/" + n + ".css", "utf8").replace('@import "tailwindcss";', "")).join("\n")}</style><div id="root"></div><script src="/fixture.js"></script></html>`,
      );
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const origin = `http://127.0.0.1:${address.port}`;
    const support = await offlineBrowserOptions(),
      browser = await chromium.launch(
        process.env.ASOOM_TEST_BROWSER
          ? { executablePath: process.env.ASOOM_TEST_BROWSER }
          : support.options,
      );
    try {
      for (const width of [360, 768, 1280]) {
        saved = [];
        state = "draft";
        submissions.length = 0;
        const context = await browser.newContext({
            viewport: { width, height: 900 },
          }),
          page = await context.newPage();
        page.on("pageerror", (e) => errors.push(e.message));
        await page.goto(origin);
        await page
          .getByRole("heading", { name: "عميلة اختبار", exact: true })
          .waitFor();
        const shared = "https://onelink.shein.com/64/item88?shc=2_testShare";
        await page.locator("textarea[name=links]").fill(shared + "\n" + shared);
        await page
          .getByRole("button", { name: "إضافة للمراجعة", exact: true })
          .click();
        await page.getByText("منتج آخر من السلة", { exact: true }).click();
        const basketCards = page.locator(".intake-product-card");
        await basketCards.nth(1).waitFor({ timeout: 4000 });
        assert.equal(await basketCards.count(), 2);
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        );
        for (let n = 0; n < 2; n++) {
          await page
            .getByRole("button", { name: "حذف من المسودة" })
            .first()
            .click();
          await page.waitForFunction(
            (count) =>
              document.querySelectorAll(".intake-product-card").length ===
              count,
            1 - n,
          );
        }
        await page.locator("textarea[name=links]").evaluate((el) => {
          const d = new DataTransfer();
          d.setData("text/plain", "https://ar.shein.com/Dress-p-12345678.html");
          el.dispatchEvent(
            new ClipboardEvent("paste", {
              bubbles: true,
              cancelable: true,
              clipboardData: d,
            }),
          );
        });
        await page
          .locator('input[value="Blue Dress"]')
          .waitFor({ timeout: 7000 });
        await page.getByText(/120[.]00 SAR/).waitFor({ timeout: 5000 });
        await page
          .locator(".intake-product-card img")
          .evaluate((img) => (img as HTMLImageElement).decode());
        await page.getByRole("button", { name: "حذف من المسودة" }).click();
        await page
          .locator(".intake-product-card")
          .waitFor({ state: "detached" });
        await page.locator("input[type=file]").setInputFiles({
          name:
            width === 768
              ? "real-shein-cart-product.png"
              : "synthetic-clear-price.png",
          mimeType: "image/png",
          buffer:
            width === 768
              ? readFileSync("tests/fixtures/ocr/shein-real-cart-product.png")
              : png,
        });
        await page
          .locator("textarea[name=links]")
          .fill(
            "https://ar.shein.com/Dress-p-12345678.html\nhttps://example.invalid/product-2\n" +
              shared,
          );
        await page.getByText(/ستظهر 4 بطاقات منفصلة/).waitFor();
        const snap = async (stage: string) => {
          assert.ok(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          );
          if (process.env.ASOOM_SHOTS)
            await page.screenshot({
              path:
                process.env.ASOOM_SHOTS + "/" + width + "-" + stage + ".png",
              fullPage: true,
            });
        };
        await snap("selected");
        await page
          .getByRole("button", { name: "إضافة للمراجعة", exact: true })
          .click();
        await page
          .getByText("انتهت قراءة الصور.", { exact: false })
          .waitFor({ timeout: 45000 });
        assert.equal(
          await page.locator(".intake-product-card").count(),
          4,
          "image, two links and shared basket remain separate",
        );
        assert.equal(submissions.length, 0, "review is required before upload");
        const cards = page.locator(".intake-product-card");
        if (width !== 768)
          await cards
            .first()
            .getByText(/59[.]88 SAR/)
            .waitFor({ timeout: 4000 });
        await cards
          .nth(3)
          .getByLabel("اسم المنتج", { exact: true })
          .fill("وشاح");
        for (let i = 0; i < 4; i++) {
          await cards
            .nth(i)
            .getByLabel("المقاس", { exact: true })
            .fill(["M", "XL", "38", "S"][i]);
          await cards
            .nth(i)
            .getByLabel("اللون", { exact: true })
            .fill(["أسود", "أزرق", "أحمر", "أخضر"][i]);
          await cards
            .nth(i)
            .getByLabel("الكمية", { exact: true })
            .fill(String(i + 1));
        }
        await page
          .getByText("المسودة محفوظة على هذا الجهاز", { exact: true })
          .waitFor();
        await page.reload();
        await page.getByText("استعدنا مسودتك", { exact: false }).waitFor();
        assert.equal(
          await cards.nth(1).getByLabel("المقاس", { exact: true }).inputValue(),
          "XL",
        );
        assert.equal(
          submissions.length,
          0,
          "restoring a draft must not bypass review",
        );
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        );
        assert.equal(
          overflow,
          false,
          `no overflow at ${width}: ${JSON.stringify(
            await page.evaluate(() =>
              Array.from(document.querySelectorAll("*"))
                .filter(
                  (e) =>
                    e.getBoundingClientRect().width > innerWidth ||
                    e.getBoundingClientRect().left < 0,
                )
                .map((e) => ({
                  tag: e.tagName,
                  cls: e.className,
                  width: e.getBoundingClientRect().width,
                  left: e.getBoundingClientRect().left,
                })),
            ),
          )}`,
        );
        await page
          .getByRole("button", {
            name: "حفظ المنتجات المراجعة / استكمال الرفع",
            exact: true,
          })
          .click();
        await page
          .getByText("حُفظت العناصر على الخادم.", { exact: false })
          .waitFor();
        assert.equal(submissions.length, 4);
        assert.equal(submissions[3].cartUrl, shared);
        assert.equal(submissions[3].quantity, 4);
        assert.equal(submissions[3].color, "أخضر");
        assert.equal(submissions[0].size, "M");
        assert.equal(submissions[1].size, "XL");
        assert.equal(submissions[2].quantity, 3);
        const extraction = submissions[0].extraction as {
          text: string;
          confidence: number;
        };
        if (width === 768) {
          assert.match(extraction.text, /4[.,]34/);
          assert.match(extraction.text, /16[.,]99/);
          assert.equal(
            submissions[0].referencePrice ?? "",
            "",
            "ambiguous current/struck price requires human choice, also in real browser",
          );
        } else assert.match(extraction.text, /49[.,]90/);
        assert.ok(extraction.confidence > 0);
        const send = page.getByRole("button", {
          name: "إرسال الطلب للإدارة للمراجعة",
          exact: true,
        });
        assert.ok(await send.isEnabled());
        const links = page.locator("textarea[name=links]");
        await links.fill("https://ar.shein.com/Dress-p-12345678.html");
        assert.ok(await send.isDisabled());
        await links.fill("");
        const photos = page.locator("input[name=photos]");
        await photos.setInputFiles({
          name: "test.png",
          mimeType: "image/png",
          buffer: png,
        });
        assert.ok(await send.isDisabled());
        await photos.setInputFiles([]);
        assert.ok(await send.isEnabled());
        await snap("ready");
        await page
          .getByRole("button", {
            name: "إرسال الطلب للإدارة للمراجعة",
            exact: true,
          })
          .click();
        await page
          .getByText("استلمت الإدارة الطلب", { exact: false })
          .waitFor();
        await context.close();
      }
      assert.ok(requests.includes("/ocr-assets/worker.min.js"));
      assert.ok(requests.some((p) => /\.wasm(?:\.js)?$/.test(p)));
      assert.ok(requests.includes("/ocr-assets/eng.traineddata.gz"));
      assert.ok(requests.includes("/ocr-assets/ara.traineddata.gz"));
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
      support.cleanup();
      await new Promise<void>((resolve, reject) =>
        server.close((e) => (e ? reject(e) : resolve())),
      );
    }
  },
);
