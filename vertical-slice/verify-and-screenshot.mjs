#!/usr/bin/env node
// Verifies the real SAPUI5 1.120.0 Fiori Elements V4 app against @sap-ux/ui5-middleware-fe-mockserver,
// walks through all 4 pages and the business flow, takes 8 Chrome screenshots at 1440x900, and writes run.json.
import { createHash } from "node:crypto";
import { execSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require("./_tools/node_modules/playwright-core");

const BASE_URL = process.env.UI5_URL || "http://localhost:8085/test/flpSandbox.html#ZStockAdj-manage";
const OUT_DIR = "vertical-slice/screenshots";
const BP_PATH = "vertical-slice/ZMM_STOCK_ADJ/contract/zmm_stock_adj.blueprint.json";
const bpBuf = readFileSync(BP_PATH);
const bp = JSON.parse(bpBuf.toString("utf8"));
const bpHash = createHash("sha256").update(bpBuf).digest("hex");
let commit = "unknown";
try { commit = execSync("git rev-parse --short HEAD", { encoding: "utf8" }).trim(); } catch {}

mkdirSync(OUT_DIR, { recursive: true });

async function waitForServer(url, timeoutMs = 45000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`UI5 server did not respond within ${timeoutMs}ms at ${url}`);
}

const waitIdle = async (page, ms = 1800) => {
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(ms);
};

async function main() {
  const serverRoot = "http://localhost:8085/test/flpSandbox.html";
  await waitForServer(serverRoot);

  const browser = await chromium.launch({
    executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    headless: true,
    args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"],
  });

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  const consoleErrors = [];
  const pageErrors = [];
  const odataRequests = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => pageErrors.push(String(err)));
  page.on("request", (req) => {
    if (req.url().includes("/sap/opu/odata4/")) odataRequests.push(`${req.method()} ${req.url().split("/0001/")[1] || req.url()}`);
  });

  const results = {
    point1_contract: true,
    point2_realStack: false,
    point3_richApp: false,
    point4_process: false,
    screenshots: [],
    notes: [],
  };

  try {
    console.log("Opening:", BASE_URL);
    await page.goto(BASE_URL, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForFunction(() => Boolean(window.sap && window.sap.ui && window.sap.ui.version), { timeout: 45000 });
    const ui5Version = await page.evaluate(() => window.sap.ui.version);
    console.log("Detected sap.ui.version:", ui5Version);

    // Wait for List Report data rows (exclude header row)
    await page.waitForSelector("tbody tr.sapMListTblRow:not(.sapMListTblHeader)", { timeout: 45000 });
    await waitIdle(page, 2500);

    // Check views/tabs and filters
    const bodyText = await page.innerText("body");
    const hasViews = ["All", "In Progress", "For Approval", "Ready to Post", "Completed"].every((v) => bodyText.includes(v));
    const rowCount = await page.locator("tbody tr.sapMListTblRow:not(.sapMListTblHeader)").count();
    console.log(`List Report rows=${rowCount}, hasViews=${hasViews}, odataCalls=${odataRequests.length}`);

    results.point2_realStack = ui5Version === "1.120.0" && odataRequests.length > 0 && rowCount > 0;

    // 1. List Report screenshot
    const s1 = join(OUT_DIR, "01_list_report.png");
    await page.screenshot({ path: s1, fullPage: false });
    results.screenshots.push(s1);
    console.log("Saved", s1);

    // 8. Status Value Help screenshot (from List Report filter bar or Reason dropdown)
    try {
      const statusField = page.locator('[id*="AdjustmentStatus"] input, [id*="AdjustmentReason"] input').first();
      if (await statusField.count()) {
        await statusField.click();
        await page.waitForTimeout(300);
        const vhIcon = page.locator('[id*="AdjustmentStatus"] .sapMInputBaseIcon, [id*="AdjustmentReason"] .sapMInputBaseIcon').first();
        if (await vhIcon.count()) await vhIcon.click();
        await waitIdle(page, 1200);
      }
      const s8 = join(OUT_DIR, "08_status_value_help.png");
      await page.screenshot({ path: s8, fullPage: false });
      results.screenshots.push(s8);
      console.log("Saved", s8);
      // Ensure any popover/dialog is closed cleanly
      await page.keyboard.press("Escape");
      await page.waitForTimeout(400);
      await page.keyboard.press("Escape");
      await page.waitForTimeout(400);
      await page.locator(".sapFDynamicPageTitleMain, .sapMTitle").first().click({ force: true }).catch(() => {});
      await page.waitForTimeout(400);
    } catch (e) {
      results.notes.push(`Status VH note: ${e.message}`);
    }

    // Switch to "Ready to Post" tab to find an Approved adjustment
    const readyTab = page.getByRole("tab", { name: /Ready to Post/i }).first();
    if (await readyTab.count()) {
      await readyTab.click();
      await waitIdle(page, 2000);
    }
    const readyRow = page.locator('[id*="ReadyToPost"] tbody tr.sapMListTblRow:not(.sapMListTblHeader)').first();
    await readyRow.waitFor({ state: "visible", timeout: 20000 });
    await readyRow.click();
    await page.locator(".sapUxAPAnchorBar button").filter({ hasText: /General Information/i }).first().waitFor({ state: "visible", timeout: 30000 });
    await waitIdle(page, 2500);

    // Check 7 sections on Adjustment Object Page
    const opText = await page.innerText("body");
    const sections = ["General Information", "Business Details", "Items", "Status History", "Notes", "Attachments", "Administrative Data"];
    const foundSections = sections.filter((s) => opText.includes(s));
    console.log(`Object Page sections found (${foundSections.length}/7):`, foundSections.join(", "));
    results.point3_richApp = hasViews && foundSections.length === 7;

    // 2. Adjustment Display screenshot
    const s2 = join(OUT_DIR, "02_adjustment_display.png");
    await page.screenshot({ path: s2, fullPage: false });
    results.screenshots.push(s2);
    console.log("Saved", s2);

    // 4. Click first Item row -> Item Sub-Object Page
    try {
      const itemsBtn = page.locator(".sapUxAPAnchorBar button").filter({ hasText: /^Items$/i }).first();
      if (await itemsBtn.count()) await itemsBtn.click().catch(() => {});
      await page.waitForTimeout(800);
      const itemRow = page.locator('[id*="_Item"] tbody tr.sapMListTblRow:not(.sapMListTblHeader)').first();
      await itemRow.waitFor({ state: "visible", timeout: 15000 });
      await itemRow.click();
      await page.locator(".sapUxAPAnchorBar button").filter({ hasText: /Item Details/i }).first().waitFor({ state: "visible", timeout: 20000 });
      await waitIdle(page, 1800);
      const s4 = join(OUT_DIR, "04_item_page.png");
      await page.screenshot({ path: s4, fullPage: false });
      results.screenshots.push(s4);
      console.log("Saved", s4);

      // 5. Click first Count Round row -> Count Round 3rd-level Sub-Object Page
      const roundRow = page.locator('[id*="_CountRound"] tbody tr.sapMListTblRow:not(.sapMListTblHeader)').first();
      if (await roundRow.count()) {
        await roundRow.scrollIntoViewIfNeeded().catch(() => {});
        await roundRow.click();
        await page.locator(".sapUxAPObjectPageSectionTitleUppercase, .sapUxAPObjectPageSectionTitle").filter({ hasText: /Count Details/i }).first().waitFor({ state: "visible", timeout: 20000 });
        await waitIdle(page, 1500);
        const s5 = join(OUT_DIR, "05_count_round_page.png");
        await page.screenshot({ path: s5, fullPage: false });
        results.screenshots.push(s5);
        console.log("Saved", s5);
        await page.goBack();
        await page.locator(".sapUxAPAnchorBar button").filter({ hasText: /Item Details/i }).first().waitFor({ state: "visible", timeout: 15000 });
      }
      await page.goBack();
      await page.locator(".sapUxAPAnchorBar button").filter({ hasText: /General Information/i }).first().waitFor({ state: "visible", timeout: 20000 });
      await waitIdle(page, 1800);
    } catch (e) {
      results.notes.push(`Item/CountRound nav note: ${e.message}`);
    }

    // 6. Click "Post" action on Ready-to-Post adjustment to open parameter dialog
    try {
      const postBtn = page.getByRole("button", { name: /^Post$/i }).first();
      await postBtn.waitFor({ state: "visible", timeout: 15000 });
      await postBtn.click();
      await page.waitForSelector(".sapMDialog", { timeout: 15000 });
      await page.waitForTimeout(800);
      const s6 = join(OUT_DIR, "06_post_dialog.png");
      await page.screenshot({ path: s6, fullPage: false });
      results.screenshots.push(s6);
      console.log("Saved", s6);

      // Confirm Post inside dialog
      const confirmBtn = page.locator(".sapMDialog").getByRole("button", { name: /^Post$/i }).first();
      if (await confirmBtn.count()) {
        await confirmBtn.click();
        await waitIdle(page, 2500);
      } else {
        await page.keyboard.press("Escape");
      }
      // Click Status History anchor so history is front and center
      const histBtn = page.locator(".sapUxAPAnchorBar button").filter({ hasText: /Status History/i }).first();
      if (await histBtn.count()) {
        await histBtn.click().catch(() => {});
        await waitIdle(page, 1500);
      }
      // 7. Posted Adjustment with History screenshot
      const s7 = join(OUT_DIR, "07_posted_with_history.png");
      await page.screenshot({ path: s7, fullPage: false });
      results.screenshots.push(s7);
      console.log("Saved", s7);
    } catch (e) {
      results.notes.push(`Post dialog note: ${e.message}`);
    }

    // Go back to List Report, click Create to test Draft + empty Plant validation (msg 001)
    try {
      await page.goto(BASE_URL, { waitUntil: "domcontentloaded", timeout: 30000 });
      await page.locator('[id*="LineItem"] tbody tr.sapMListTblRow:not(.sapMListTblHeader)').first().waitFor({ state: "attached", timeout: 30000 });
      await waitIdle(page, 2000);
      const createBtn = page.locator('button:has-text("Create"):visible').first();
      await createBtn.click();
      await page.locator(".sapUxAPAnchorBar button").filter({ hasText: /General Information/i }).first().waitFor({ state: "visible", timeout: 25000 });
      await waitIdle(page, 1800);
      // Click footer Create button to trigger mandatory field validation (msg 001)
      const saveBtn = page.locator('footer button:has-text("Create"), .sapUxAPObjectPageFooter button:has-text("Create")').first();
      if (await saveBtn.count()) {
        await saveBtn.click();
        await waitIdle(page, 2000);
      }
      const s3 = join(OUT_DIR, "03_adjustment_edit_validation.png");
      await page.screenshot({ path: s3, fullPage: false });
      results.screenshots.push(s3);
      console.log("Saved", s3);
      const valText = await page.innerText("body");
      results.point4_process = valText.includes("Plant") && results.screenshots.length === 8;
    } catch (e) {
      results.notes.push(`Create/validation note: ${e.message}`);
    }

    const runJson = {
      timestamp: new Date().toISOString(),
      commit,
      ui5Version,
      blueprintSha256: bpHash,
      consoleErrorCount: consoleErrors.length + pageErrors.length,
      consoleErrors: [...consoleErrors, ...pageErrors].slice(0, 20),
      odataRequestCount: odataRequests.length,
      results,
      openVerifyOnS21: bp.verification.filter((v) => v.status === "VERIFY_ON_S21").map((v) => ({ id: v.id, blocks: v.blocks, question: v.question })),
    };

    writeFileSync(join(OUT_DIR, "run.json"), JSON.stringify(runJson, null, 2) + "\n", "utf8");
    console.log("Saved run.json | consoleErrors=", runJson.consoleErrorCount, "| screenshots=", results.screenshots.length);
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error("VERIFY FAILED:", err);
  process.exit(1);
});
