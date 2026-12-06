// Diagnostic: does the WASM engine compile a MINIMAL document at all?
// Creates a tiny project (article + Hello world, no packages) via folder
// upload, clicks "Biên dịch PDF thật", and reports console output +
// status. Run: node tests/e2e/diag-minimal-compile.mjs
import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";

const BASE = "http://localhost:3100";
const PROJ = "/tmp/e2e-minimal-proj";
mkdirSync(PROJ, { recursive: true });
writeFileSync(
  `${PROJ}/main.tex`,
  [
    "\\documentclass{article}",
    "\\begin{document}",
    "Hello, world. Minimal compile test.",
    "\\end{document}",
    "",
  ].join("\n")
);

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ acceptDownloads: true });
const page = await ctx.newPage();
const logs = [];
page.on("pageerror", (e) => logs.push(`pageerror: ${e.message}`));
page.on("console", (m) => {
  const t = m.text();
  if (m.type() === "error" || /busytex|BusyTeX|texlive|worker|compile/i.test(t)) {
    logs.push(`console[${m.type()}]: ${t.slice(0, 300)}`);
  }
});
let downloadPath = null;
page.on("download", async (dl) => {
  downloadPath = `/tmp/latexedit-minimal-${dl.suggestedFilename()}`;
  await dl.saveAs(downloadPath);
  console.log(`[download] saved ${downloadPath}`);
});

try {
  await page.goto(BASE, { waitUntil: "networkidle", timeout: 60000 });
  console.log("[1] app loaded");
  await page.locator('button[title="Tạo dự án mới"]').click();
  await page.locator("input[webkitdirectory]").setInputFiles(PROJ);
  await page.waitForSelector("[data-block-id]", { timeout: 60000 });
  console.log("[2] minimal project loaded, preview rendered");

  await page.locator('button:has-text("Biên dịch PDF thật")').click();
  console.log("[3] compile clicked");

  const start = Date.now();
  let lastStatus = "";
  const TIMEOUT = 5 * 60 * 1000;
  while (Date.now() - start < TIMEOUT) {
    const statusEl = page.locator("div:has-text('Đang biên dịch'), div:has-text('Đã biên dịch'), div:has-text('Đang tải engine')").last();
    const text = (await statusEl.textContent().catch(() => "")) ?? "";
    if (text && text.trim() !== lastStatus) {
      lastStatus = text.trim().slice(0, 300);
      console.log(`[status ${Math.round((Date.now() - start) / 1000)}s] ${lastStatus}`);
    }
    if (/Đã biên dịch xong/.test(text)) {
      console.log("RESULT: SUCCESS — minimal PDF compiled");
      break;
    }
    if (/Biên dịch thất bại|Biên dịch quá/.test(text)) {
      console.log(`RESULT: FAILED — ${lastStatus}`);
      break;
    }
    await page.waitForTimeout(2000);
  }
  if (Date.now() - start >= TIMEOUT) {
    console.log(`RESULT: TIMEOUT after ${TIMEOUT / 1000}s — last status: ${lastStatus}`);
  }
  if (downloadPath) console.log(`PDF downloaded to: ${downloadPath}`);
} catch (e) {
  console.log(`RESULT: SCRIPT ERROR — ${e.message}`);
} finally {
  if (logs.length) {
    console.log("--- relevant console/page logs ---");
    logs.slice(0, 20).forEach((l) => console.log(l));
  }
  await browser.close();
}
