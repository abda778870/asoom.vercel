import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import { offlineBrowserOptions } from "./helpers/v2-browser";

test("owner previews template and explicitly confirms assignment without activating the account", async () => {
  const { outputFiles } = await build({
    stdin: {
      loader: "tsx",
      resolveDir: process.cwd(),
      contents: `
import React from "react";
import {createRoot} from "react-dom/client";
import Library from "./src/components/role-library";
const perms={add:false,delete:false,payment:false,profit:false};
createRoot(document.querySelector("#root")).render(<Library profiles={[{id:"owner",name:"إدارة",role:"admin"},{id:"staff",name:"موظفة تجريبية",username:"test",role:"staff",permissions:perms,active:false}]}/>);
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
            contents: `export async function api(action,payload){document.querySelector("output").textContent=JSON.stringify({action,payload});return [{id:"r",name:"فريق التحصيل",permissions:{payment:true}}]}`,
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
    for (const width of [360, 768, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 850 } });
      await page.route("**/*", (r) => r.abort());
      await page.setContent(
        `<html dir="rtl" lang="ar"><style>${css}</style><main class="panel" style="max-width:640px;margin:12px auto"><h1>فريق العمل</h1><div id="root"></div><output hidden></output></main></html>`,
      );
      await page.addScriptTag({ content: outputFiles[0].text });
      await page.getByText("عرض القوالب").click();
      await page.getByLabel("الدور الوظيفي").selectOption("r");
      const staff = page.getByLabel("حساب الموظفة");
      assert.equal(await staff.locator("option").count(), 2);
      await staff.selectOption("staff");
      await page.getByText(/صلاحيات القالب.*تسجيل دفعات/).waitFor();
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      if (process.env.ASOOM_SHOTS)
        await page.screenshot({
          path: process.env.ASOOM_SHOTS + "/" + width + "-assignment.png",
        });
      const button = page.getByText("مراجعة واعتماد الصلاحيات");
      page.once("dialog", (d) => d.dismiss());
      await button.click();
      assert.match(
        (await page.locator("output").textContent()) || "",
        /"operation":"list"/,
      );
      page.once("dialog", (d) => d.accept());
      await button.click();
      await page.getByText("تم تطبيق القالب.").waitFor();
      const { payload } = JSON.parse(
        (await page.locator("output").textContent())!,
      );
      assert.equal(payload.operation, "apply");
      assert.equal(payload.target, "staff");
      assert.equal(payload.active, undefined);
      await page.close();
    }
  } finally {
    await browser.close();
    support.cleanup();
  }
});
