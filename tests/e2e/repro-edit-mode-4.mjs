// Repro round 4: the user's actual flow — import baocao.docx via the modal,
// then click blocks in edit mode. Run against dev: BASE_URL=http://localhost:3101
// node tests/e2e/repro-edit-mode-4.mjs
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const BASE = process.env.BASE_URL || "http://localhost:3100";
const OUT = "/tmp/e2e";
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--single-process"],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errors = [];
page.on("console", (m) => {
  if (m.type() === "error") errors.push("CONSOLE: " + m.text());
});
page.on("pageerror", (e) => errors.push("PAGEERROR: " + e.message));

await page.goto(BASE + "/", { waitUntil: "networkidle" });
await page.waitForTimeout(1500);

// Open the docx import modal and upload the real file.
await page.locator("button", { hasText: "Nhập Word (.docx)" }).click();
await page.waitForTimeout(800);
await page.locator('input[type="file"][accept=".docx"]').setInputFiles("/home/hatch/workspace/user/files/baocao.docx");
// Wait for the parse to finish: the confirm button becomes enabled.
await page.waitForFunction(
  () => [...document.querySelectorAll("button")].some((b) => b.textContent.includes("Tạo bộ file LaTeX") && !b.disabled),
  { timeout: 60000 }
);
console.log("DOCX PARSED, sections preview shown");
await page.screenshot({ path: `${OUT}/r4-import.png` });
await page.locator("button", { hasText: "Tạo bộ file LaTeX" }).click();
await page.waitForSelector("[data-block-id]", { timeout: 60000 });
await page.waitForTimeout(2000);
console.log("BLOCKS AFTER DOCX IMPORT:", await page.locator("[data-block-id]").count());
await page.screenshot({ path: `${OUT}/r4-imported.png` });

// Edit mode: click a paragraph, a heading, a figure.
await page.locator("button", { hasText: "Sửa" }).first().click();
await page.waitForTimeout(500);
const info = await page.evaluate(() => {
  const out = [];
  document.querySelectorAll("[data-block-id]").forEach((el, idx) => {
    const html = el.innerHTML;
    let kind = "paragraph";
    if (/<h1/i.test(html)) kind = "heading-h1";
    else if (/<h2/i.test(html)) kind = "heading-h2";
    else if (/<h3/i.test(html)) kind = "heading-h3";
    else if (/<figure/i.test(html)) kind = "figure";
    else if (/<table/i.test(html)) kind = "table";
    else if (/<ul|<ol/i.test(html)) kind = "list";
    out.push({ idx, kind });
  });
  return out;
});
for (const want of ["paragraph", "heading-h2", "figure", "table"]) {
  const b = info.find((x) => x.kind === want);
  if (!b) { console.log(`no ${want} block found`); continue; }
  const el = page.locator("[data-block-id]").nth(b.idx);
  await el.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await el.click({ timeout: 5000 }).catch((e) => console.log(`${want} CLICK FAILED:`, e.message.split("\n")[0]));
  await page.waitForTimeout(600);
  console.log(`${want} (block ${b.idx}) -> editor:`, await page.locator('[aria-label="Sửa nội dung khối"]').count(),
    "overlay:", await page.locator('text=Ảnh •').count());
  await page.screenshot({ path: `${OUT}/r4-${want}.png` });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
}
console.log("ERRORS:", JSON.stringify(errors, null, 2));
await browser.close();
console.log("DONE", BASE);
