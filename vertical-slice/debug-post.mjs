import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("./_tools/node_modules/playwright-core");

const b = await chromium.launch({
  executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  headless: true,
  args: ["--no-sandbox"],
});
const p = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
const errs = [];
p.on("console", (m) => {
  if (m.type() === "error" && !m.text().includes("library-preload") && !m.text().includes("404 (Not Found)")) {
    errs.push(m.text());
  }
});
p.on("request", (r) => {
  if (r.url().includes("/0001/") && r.method() !== "GET") {
    console.log("REQ:", r.method(), r.url().split("/0001/")[1]);
  }
});
await p.goto("http://localhost:8085/test/flpSandbox.html#ZStockAdj-manage", { waitUntil: "domcontentloaded" });
await p.locator('[id*="LineItem"] tbody tr.sapMListTblRow:not(.sapMListTblHeader)').first().waitFor({ state: "attached", timeout: 45000 });
await p.waitForTimeout(2500);
console.log("LIST HAS INR:", (await p.innerText("body")).includes("INR"));
console.log("LIST HAS EUR:", (await p.innerText("body")).includes("EUR"));
await p.getByRole("tab", { name: /Ready to Post/i }).first().click();
await p.waitForTimeout(2000);
await p.locator('[id*="ReadyToPost"] tbody tr.sapMListTblRow:not(.sapMListTblHeader)').first().click();
await p.locator(".sapUxAPAnchorBar button").filter({ hasText: /General Information/i }).first().waitFor({ state: "visible", timeout: 30000 });
await p.waitForTimeout(2500);

const btn = p.locator('button[id*="PostAdjustment"]:visible').first();
console.log("POST BTN:", await btn.getAttribute("id"), "disabled:", await btn.isDisabled(), "ariaDisabled:", await btn.getAttribute("aria-disabled"));
await btn.click();
await p.waitForTimeout(2500);
console.log("DIALOGS:", await p.locator(".sapMDialog:visible").count());
console.log("POPOVERS:", await p.locator(".sapMPopover:visible").count());
console.log("NON-PRELOAD ERRORS:", errs.slice(0, 10));
await p.screenshot({ path: "vertical-slice/screenshots/debug_post.png" });

// Also check Attachments section
const attBtn = p.locator(".sapUxAPAnchorBar button").filter({ hasText: /Attachments/i }).first();
if (await attBtn.count()) {
  await attBtn.click();
  await p.waitForTimeout(1500);
  console.log("ATTACHMENTS HAS PDF:", (await p.innerText("body")).includes("count_sheet_"));
}
await p.screenshot({ path: "vertical-slice/screenshots/debug_attachments.png" });
await b.close();
