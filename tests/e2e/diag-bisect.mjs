// Bisection: compile the imported thesis with only a SUBSET of chapters,
// to find which chapter hangs pdflatex.
// Usage: node tests/e2e/diag-bisect.mjs <chapters...>
//   e.g. node tests/e2e/diag-bisect.mjs 01 02 03 04
//   (chapter numbers; "all" = the full thesis)
// Run from ~/workspace/latexedit. Requires the server on :3100.
import { chromium } from "playwright";
import { mkdirSync, writeFileSync, readFileSync, cpSync, rmSync } from "node:fs";

const BASE = "http://localhost:3100";
const SRC = "/tmp/baocao-imported";
const TIMEOUT = 6 * 60 * 1000;

const wanted = process.argv.slice(2);
const allChapters = [
  "01-PhanMoDau",
  "02-LOICAMON",
  "03-LOIMODAUTOMTATBAOCAO",
  "04-DANHMUCTUVIETTAT",
  "05-GIAIDOANLAPKEHOACH",
  "06-GIAIDOANPHANTICHHETHONG",
  "07-GIAIDOANTHIETKEHETHONG",
  "08-GIAIDOANXAYDUNGCAIDATVAVANHANH",
  "09-KETLUANVAHUONGPHATTRIENDETAI",
  "10-TAILIEUTHAMKHAO",
];
const include =
  wanted.includes("all")
    ? allChapters
    : allChapters.filter((c) => wanted.some((w) => c.startsWith(w)));
if (include.length === 0) {
  console.log("No chapters matched. Usage: node tests/e2e/diag-bisect.mjs 01 02 03 04 | all");
  process.exit(1);
}

// Build the test project: main.tex trimmed to the included chapters +
// those chapter files + all images (images are only read when referenced).
const PROJ = `/tmp/e2e-bisect-${include.map((c) => c.slice(0, 2)).join("-")}`;
rmSync(PROJ, { recursive: true, force: true });
mkdirSync(`${PROJ}/Chapters`, { recursive: true });
const mainTex = readFileSync(`${SRC}/main.tex`, "utf8");
const keptLines = mainTex.split("\n").filter((line) => {
  const m = line.match(/\\(?:input|include)\{Chapters\/([^}]+)\}/);
  return !m || include.includes(m[1]);
});
writeFileSync(`${PROJ}/main.tex`, keptLines.join("\n"));
for (const c of include) {
  cpSync(`${SRC}/Chapters/${c}.tex`, `${PROJ}/Chapters/${c}.tex`);
}
cpSync(`${SRC}/Figures`, `${PROJ}/Figures`, { recursive: true });
console.log(`project: ${PROJ} (chapters: ${include.map((c) => c.slice(0, 2)).join(", ")})`);

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ acceptDownloads: true });
const page = await ctx.newPage();
const logs = [];
page.on("pageerror", (e) => logs.push(`pageerror: ${e.message}`));
page.on("console", (m) => {
  const t = m.text();
  if (/busytex|BusyTeX|Compiling|initialized|not found|Error|! /i.test(t)) {
    logs.push(`[${Math.round((Date.now() - start) / 1000)}s] ${m.type()}: ${t.slice(0, 200)}`);
  }
});
let downloadPath = null;
page.on("download", async (dl) => {
  downloadPath = `/tmp/latexedit-bisect-${dl.suggestedFilename()}`;
  await dl.saveAs(downloadPath);
});

const start = Date.now();
try {
  await page.goto(BASE, { waitUntil: "networkidle", timeout: 60000 });
  await page.locator('button[title="Tạo dự án mới"]').click();
  await page.locator("input[webkitdirectory]").setInputFiles(PROJ);
  await page.waitForSelector("[data-block-id]", { timeout: 60000 });
  console.log(`[${Math.round((Date.now() - start) / 1000)}s] project loaded`);

  await page.locator('button:has-text("Biên dịch PDF thật")').click();
  let lastStatus = "";
  while (Date.now() - start < TIMEOUT) {
    const statusEl = page.locator("div:has-text('Đang biên dịch'), div:has-text('Đã biên dịch'), div:has-text('Đang tải engine')").last();
    const text = (await statusEl.textContent().catch(() => "")) ?? "";
    if (text && text.trim() !== lastStatus) {
      lastStatus = text.trim().slice(0, 200);
      console.log(`[${Math.round((Date.now() - start) / 1000)}s] STATUS: ${lastStatus}`);
    }
    if (/Đã biên dịch xong/.test(text)) {
      console.log(`RESULT: SUCCESS (${Math.round((Date.now() - start) / 1000)}s)`);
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
  if (downloadPath) console.log(`PDF: ${downloadPath}`);
} catch (e) {
  console.log(`RESULT: SCRIPT ERROR — ${e.message}`);
} finally {
  if (logs.length) {
    console.log("--- relevant logs ---");
    logs.slice(0, 15).forEach((l) => console.log(l));
  }
  await browser.close();
}
