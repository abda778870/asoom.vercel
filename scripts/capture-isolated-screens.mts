import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { offlineBrowserOptions } from "../tests/helpers/v2-browser";
const base = new URL(process.env.ASOOM_DRILL_URL || "http://127.0.0.1:4100");
if (
  base.protocol !== "http:" ||
  !["127.0.0.1", "localhost"].includes(base.hostname) ||
  base.pathname !== "/" ||
  base.search ||
  base.username ||
  base.password ||
  process.env.VERCEL
)
  throw Error("LOCAL_PREVIEW_ONLY");
const output =
  process.env.ASOOM_SCREENSHOTS || ".cache/system-completion/screenshots";
await mkdir(output, { recursive: true });
const support = await offlineBrowserOptions(),
  browser = await chromium.launch(support.options);
const pages = [
  ["today", "?page=dashboard"],
  ["orders", "?page=orders"],
  ["customers", "?page=customers"],
  ["payments", "?page=payments"],
  ["batches", "?page=batches"],
  ["reports", "?page=reports"],
  ["activity", "?page=activity"],
  ["settings", "?page=settings"],
  ["trash", "?page=trash"],
  ["operations", "?workspace=operations"],
  ["intake", "?workspace=intake"],
  ["catalog", "?workspace=catalog"],
  ["pricing", "?workspace=pricing"],
  ["invoices", "?workspace=invoices"],
  ["wallets", "?workspace=wallets"],
  ["purchase", "?workspace=purchase"],
  ["shipping", "?workspace=shipping"],
  ["returns", "?workspace=returns"],
  ["advisor", "?workspace=advisor"],
];
const results: unknown[] = [];
try {
  for (const width of [360, 768, 1366]) {
    const page = await browser.newPage({
      viewport: { width, height: 960 },
      reducedMotion: "reduce",
    });
    page.setDefaultTimeout(15000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(base.href);
    await page.locator("input[name=login]").fill("preview");
    await page
      .locator("input[name=password]")
      .fill(process.env.ASOOM_PREVIEW_PASSWORD || "asoom-preview-2026");
    await page
      .getByRole("button", { name: "تسجيل الدخول", exact: true })
      .click();
    await page
      .getByRole("button", { name: "بدء طلب جديد", exact: true })
      .waitFor();
    for (const [name, path] of pages) {
      await page.goto(new URL(path, base).href);
      await page.locator(".workspace-view").waitFor();
      await page.evaluate(() => document.fonts.ready);
      // Let all actual read-only screen queries settle; never interact with a mutation button.
      await page.waitForLoadState("networkidle");
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      );
      await page.screenshot({ path: `${output}/${width}-${name}.png` });
      results.push({
        width,
        page: name,
        overflow,
        screenshot: `${width}-${name}.png`,
      });
      assert.equal(overflow, false, `${width}-${name} horizontal overflow`);
      if (name === "purchase") {
        await page
          .getByRole("button", { name: "الشراء خطوة بخطوة", exact: true })
          .click();
        await page
          .getByRole("heading", { name: "منتج واحد في كل خطوة", exact: true })
          .waitFor();
        await page
          .getByText("ASOOM SHEIN CONNECT — المساعد المحلي", { exact: true })
          .click();
        await page.screenshot({ path: `${output}/${width}-shein-connect.png` });
        results.push({
          width,
          page: "shein-connect",
          screenshot: `${width}-shein-connect.png`,
        });
      }
    }
    assert.deepEqual(errors, [], `JS errors at ${width}`);
    await page.close();
  }
  await writeFile(
    `${output}/index.json`,
    JSON.stringify(
      {
        scope:
          "Actual Next.js isolated admin preview; top-level screens, not every nested dialog",
        results,
      },
      null,
      2,
    ),
  );
  console.log(
    `Captured ${results.length} actual screens without horizontal overflow or JS errors.`,
  );
} finally {
  await browser.close();
  support.cleanup();
}
