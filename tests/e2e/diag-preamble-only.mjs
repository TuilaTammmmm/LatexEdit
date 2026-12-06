// Bisection: same preamble as the imported thesis (report + vietnam +
// amsmath + graphicx + booktabs/tabularx/multirow/longtable + float +
// hyperref + geometry) but a tiny body. If this hangs, the preamble /
// vietnam injection is the problem; if it works, the chapters/images are.
// Run: node tests/e2e/diag-preamble-only.mjs
import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";

const BASE = "http://localhost:3100";
const PROJ = "/tmp/e2e-preamble-proj";
mkdirSync(PROJ, { recursive: true });
writeFileSync(
  `${PROJ}/main.tex`,
  [
    "\\documentclass[12pt,a4paper]{report}",
    "\\usepackage[utf8]{vietnam}",
    "\\usepackage{amsmath,amssymb}",
    "\\usepackage{graphicx}",
    "\\usepackage{booktabs,tabularx,multirow,longtable}",
    "\\usepackage{float}",
    "\\usepackage{hyperref}",
    "\\usepackage[top=2.5cm,bottom=2.5cm,left=3cm,right=2.5cm]{geometry}",
    "",
    "\\title{Báo cáo kiểm tra}",
    "\\author{Đào Duy Tâm}",
    "\\begin{document}",
    "\\tableofcontents",
    "\\chapter{Mở đầu}",
    "Xin chào, đây là đoạn văn kiểm tra tiếng Việt có dấu.",
    "\\begin{equation}",
    "E = mc^2",
    "\\end{equation}",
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
  if (/busytex|BusyTeX|biber|makeindex|xelatex|pdflatex|Compiling|initialized|vietnam|not found|Error/i.test(t)) {
    logs.push(`[${Math.round((Date.now() - start) / 1000)}s] ${m.type()}: ${t.slice(0, 250)}`);
  }
});
let downloadPath = null;
page.on("download", async (dl) => {
  downloadPath = `/tmp/latexedit-preamble-${dl.suggestedFilename()}`;
  await dl.saveAs(downloadPath);
  console.log(`[download] saved ${downloadPath}`);
});

const start = Date.now();
try {
  await page.goto(BASE, { waitUntil: "networkidle", timeout: 60000 });
  console.log("[1] app loaded");
  await page.locator('button[title="Tạo dự án mới"]').click();
  await page.locator("input[webkitdirectory]").setInputFiles(PROJ);
  await page.waitForSelector("[data-block-id]", { timeout: 60000 });
  console.log("[2] preamble project loaded");

  await page.locator('button:has-text("Biên dịch PDF thật")').click();
  console.log("[3] compile clicked");

  let lastStatus = "";
  const TIMEOUT = 5 * 60 * 1000;
  while (Date.now() - start < TIMEOUT) {
    const statusEl = page.locator("div:has-text('Đang biên dịch'), div:has-text('Đã biên dịch'), div:has-text('Đang tải engine')").last();
    const text = (await statusEl.textContent().catch(() => "")) ?? "";
    if (text && text.trim() !== lastStatus) {
      lastStatus = text.trim().slice(0, 300);
      console.log(`[${Math.round((Date.now() - start) / 1000)}s] STATUS: ${lastStatus}`);
    }
    if (/Đã biên dịch xong/.test(text)) {
      console.log("RESULT: SUCCESS — preamble-only PDF compiled");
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
    logs.slice(0, 25).forEach((l) => console.log(l));
  }
  await browser.close();
}
