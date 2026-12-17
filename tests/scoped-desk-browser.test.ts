import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import { offlineBrowserOptions } from "./helpers/v2-browser";

test("scoped desk shows only granted tools and requires confirmation for each handoff", async () => {
  const { outputFiles } = await build({
    stdin: {
      loader: "tsx",
      resolveDir: process.cwd(),
      contents: `
import React from "react";
import {createRoot} from "react-dom/client";
import {Desk, AccessEditor} from "./src/components/task-desk";
const data={profiles:[{id:"staff",name:"موظفة اختبار",username:"staff",role:"staff"}],customers:[{id:"c1",name:"عميلة تجريبية"}],orders:[{id:"o1",number:1001}]};
createRoot(document.querySelector("#root")).render(document.body.dataset.mode==="access"?<AccessEditor data={data}/>:<Desk logout={()=>{}}/>);

`,
    },
    bundle: true,
    write: false,
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [
      {
        name: "offline",
        setup(builder) {
          builder.onResolve({ filter: /^@\/lib\/supabase$/ }, () => ({
            namespace: "fixture",
            path: "offline",
          }));
          builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
            contents: `let sent=false; export async function api(action,payload){
             if(action!=="desk")throw Error("unexpected");
             if(payload.op==="settings")return [];
             if(payload.op==="advance"){sent=true;return {}}
             if(payload.op!=="list")throw Error("unexpected");
             return {title:"فريق الاستقبال",grants:["intake","view","advance","advisor"],tasks:sent?[]:[{id:"o1",number:1001,label:"قميص قطني",quantity:2,customer:null,amount:null,cost:null,profit:null,due:null,stage:"intake",since:new Date(Date.now()-3*86400000).toISOString(),version:1}]}
            }`,
          }));
        },
      },
    ],
  });
  const css = ["globals", "brand-theme", "operations", "responsive"]
    .map((n) =>
      readFileSync("src/app/" + n + ".css", "utf8").replace(
        '@import "tailwindcss";',
        "",
      ),
    )
    .join("\n");
  const support = await offlineBrowserOptions();
  const browser = await chromium.launch(
    process.env.ASOOM_TEST_BROWSER
      ? { executablePath: process.env.ASOOM_TEST_BROWSER }
      : support.options,
  );
  try {
    for (const width of [360, 768, 1366]) {
      for (const mode of ["access", "desk"]) {
        const page = await browser.newPage({
          viewport: { width, height: 960 },
        });
        await page.route("**/*", (r) => r.abort());
        await page.setContent(
          `<html lang="ar" dir="rtl"><style>${css}</style><body data-mode="${mode}"><div id="root"></div></body></html>`,
        );
        await page.addScriptTag({ content: outputFiles[0].text });
        if (mode === "access") {
          await page.locator("summary").first().click();
          await page.getByText("قراءة الأدوار الحالية").click();
          await page.locator("select").selectOption("staff");
          await page.getByLabel("اسم الدور").fill("فريق الاستقبال");
          await page.getByLabel("الاستقبال", { exact: true }).check();
          await page.getByText("الإجراءات والمعلومات", { exact: true }).click();
          await page.getByLabel("عرض المهام", { exact: true }).check();
          await page
            .getByLabel("تسليم المهمة التالية", { exact: true })
            .check();
          await page.getByText("الإجراءات والمعلومات", { exact: true }).click();
          await page
            .getByText(/النطاق ·/)
            .first()
            .click();
          await page.getByLabel("عميلة تجريبية").check();
          assert.match(
            await page.getByText(/المعاينة ·/).innerText(),
            /تسليم المهمة التالية/,
          );
          await page.evaluate(() => window.scrollTo(0, 0));
        } else {
          await page.getByText(/لم تتغير المهمة/).waitFor();
          assert.doesNotMatch(
            await page.locator("article").innerText(),
            /التكلفة|الهامش|الإجمالي|تصدير بطاقة|طباعة بطاقة|نسخ رسالة الحالة/,
          );
        }
        assert(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        );
        if (process.env.ASOOM_SHOTS)
          await page.screenshot({
            path: process.env.ASOOM_SHOTS + "/" + width + "-" + mode + ".png",
            fullPage: true,
          });
        if (mode === "desk") {
          const move = page.getByRole("button", { name: /تمت المراجعة/ });
          page.once("dialog", (d) => void d.dismiss());
          await move.click();
          assert.equal(await page.locator("article").count(), 1);
          page.once("dialog", (d) => void d.accept());
          await move.click();
          await page.getByText("لا مهام في هذا النطاق.").waitFor();
        }
        await page.close();
      }
    }
  } finally {
    await browser.close();
    support.cleanup();
  }
});
