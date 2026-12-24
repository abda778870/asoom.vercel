import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { build } from "esbuild";
import { chromium } from "@playwright/test";
import { offlineBrowserOptions } from "./helpers/v2-browser";

test("Screen-only violet theme preserves paper and layout at 360/768/1366", { timeout: 60000 }, async () => {
  const file = (name: string) => readFileSync("src/app/" + name + ".css", "utf8").replace('@import "tailwindcss";', "");
  const css = file("responsive");
  const index = css.indexOf("/* ASOOM screen palette.");
  assert.ok(index > 0);
  const base = ["globals", "brand-theme", "auth-theme"].map(file).join("\n") + css.slice(0, index);
  const route = ["operations", "portal/portal-experience"].map(file).join("\n");
  const bundle = await build({
    stdin: {
      loader: "tsx",
      resolveDir: process.cwd(),
      contents: `
        import {createRoot} from 'react-dom/client';
        import AuthShell from './src/components/auth-shell';
        import Workday from './src/components/workday';
        import InvoiceSheet, {BoutiqueHeader} from './src/components/invoice-sheet';
        const doc = {kind:'invoice', issuedAt:'2026-12-10', customer:{name:'Test',phone:'000'}, reference:'TEST', currency:'SAR', title:'Invoice', total:30, paid:5, due:25, perItem:true};
        const rows = [{key:'1',name:'Sample',quantity:2,unitPrice:15,amount:30}];
        createRoot(document.getElementById('root')).render(<>
          <AuthShell variant="login" artwork>
            <form className="auth-form"><label>Login<input /></label><button className="btn primary full auth-submit">Login</button></form>
          </AuthShell>
          <div className="app-shell">
            <aside className="sidebar"><nav><button className="active">Home</button></nav></aside>
            <Workday data={{orders:[]}} admin navigate={()=>{}} onNewOrder={()=>{}}/>
            <nav className="bottom-nav"><button className="active">Home</button></nav>
            <div className="modal-backdrop" style={{position:'static'}}><button className="btn primary">OK</button>
              <InvoiceSheet document={doc} rows={rows} page={1} pageCount={1}/>
            </div>
          </div>
          <main className="panel connect task-desk"><button className="btn primary">Task</button></main>
          <main className="customer-portal">
            <nav className="customer-jumps"><button aria-pressed="true">Selected</button></nav>
            <section className="customer-request-summary"><ol className="intake-steps"><li aria-current="step">Step</li></ol><button className="btn primary">Save</button></section>
            <section id="bill" className="customer-request-summary invoice-sheet boutique-invoice">
              <BoutiqueHeader title="Invoice"/><article><h3>Item</h3><p>Amount</p></article><p className="bill-balance">Due</p><button>PDF</button>
            </section>
          </main>
        </>);
      `,
    },
    bundle: true, write: false, jsx: "automatic", define: {"process.env.NODE_ENV": '"production"'},
  });
  const support = await offlineBrowserOptions();
  const browser = await chromium.launch(support.options);
  try {
    for (const width of [360, 768, 1366]) {
      const page = await browser.newPage({ viewport: {width, height: 900}, reducedMotion: "reduce" });
      await page.route("**/*", r => r.abort());
      await page.setContent('<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"></head><body><div id="root"></div></body></html>');
      await page.addStyleTag({content:base});
      const theme = await page.addStyleTag({content:"/* screen palette */"});
      await page.addStyleTag({content:route + "\n* { transition: none !important; animation: none !important; }"});
      await page.addScriptTag({content:bundle.outputFiles[0].text});
      await page.waitForSelector(".auth-submit", {state:"attached", timeout:5000});
      const paper = () => page.locator(".invoice-sheet, .invoice-sheet *").evaluateAll(els => els.map(el => {
        const s = getComputedStyle(el);
        return [el.tagName,s.display,s.color,s.backgroundColor,s.backgroundImage,s.borderColor,s.boxShadow,s.width,s.height,s.fontSize];
      }));
      const layout = () => page.locator("#root *").evaluateAll(els => els.map(el => {
        const r = el.getBoundingClientRect();
        return [r.x,r.y,r.width,r.height];
      }));
      const before = await paper();
      assert.ok(before.length > 30);
      const sizes = await layout();
      await page.emulateMedia({media:"print"});
      const print = await paper();
      await theme.evaluate((el, sheet) => { el.textContent = sheet; }, css.slice(index));
      assert.deepEqual(await paper(), print);
      await page.emulateMedia({media:"screen"});
      assert.deepEqual(await paper(), before);
      assert.deepEqual(await layout(), sizes);
      const bg = (sel: string) => page.locator(sel).evaluate(el => getComputedStyle(el).backgroundColor);
      for (const sel of [".auth-submit",".sidebar .active",".modal-backdrop .primary",".task-desk .primary",".customer-portal .primary",".customer-jumps button",".intake-steps li"]) {
        assert.equal(await bg(sel),"rgb(94, 61, 198)",width + " " + sel);
      }
      assert.equal(await bg(".app-shell"),"rgb(247, 245, 255)");
      assert.equal(await bg(".bottom-nav .active"),"rgb(237, 233, 254)");
      assert.equal(await page.locator(".auth-art").isVisible(),width>820);
      assert.match(await page.locator(".daily-hero").evaluate(el => getComputedStyle(el).backgroundImage),/113, 82, 220/);
      console.log("Violet UI, layout and invoice comparison passed at", width);
      await page.close();
    }
  } finally {
    await browser.close();
    support.cleanup();
  }
});
