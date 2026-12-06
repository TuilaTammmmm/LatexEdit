// Sweep: click EVERY paragraph + heading block in the docx-imported project
// and record any that fail to open the editor.
// BASE_URL=http://localhost:3101 node tests/e2e/sweep-click-blocks.mjs
import { chromium } from "playwright";

const BASE = process.env.BASE_URL || "http://localhost:3101";
const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--single-process"],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errors = [];
page.on("pageerror", (e) => errors.push("PAGEERROR: " + e.message));
page.on("console", (m) => { if (m.type() === "error") errors.push("CONSOLE: " + m.text()); });

await page.goto(BASE + "/", { waitUntil: "networkidle" });
await page.waitForTimeout(1500);
await page.locator("button", { hasText: "Nhập Word (.docx)" }).click();
await page.waitForTimeout(800);
await page.locator('input[type="file"][accept=".docx"]').setInputFiles("/home/hatch/workspace/user/files/baocao.docx");
await page.waitForFunction(
  () => [...document.querySelectorAll("button")].some((b) => b.textContent.includes("Tạo bộ file LaTeX") && !b.disabled),
  { timeout: 60000 }
);
await page.locator("button", { hasText: "Tạo bộ file LaTeX" }).click();
await page.waitForSelector("[data-block-id]", { timeout: 60000 });
await page.waitForTimeout(2000);
await page.locator("button", { hasText: "Sửa" }).first().click();
await page.waitForTimeout(500);

const targets = await page.evaluate(() => {
  const out = [];
  document.querySelectorAll("[data-block-id]").forEach((el, idx) => {
    const html = el.innerHTML;
    let kind = "other";
    if (/<h1/i.test(html)) kind = "heading";
    else if (/<h2/i.test(html)) kind = "heading";
    else if (/<h3/i.test(html)) kind = "heading";
    else if (/<h4/i.test(html)) kind = "heading";
    else if (/<figure/i.test(html)) kind = "figure";
    else if (/<table/i.test(html)) kind = "table";
    else if (/<ul|<ol/i.test(html)) kind = "list";
    else if (/<p/i.test(html)) kind = "paragraph";
    if (kind === "paragraph" || kind === "heading" || kind === "list") {
      out.push({ idx, kind, text: (el.innerText || "").slice(0, 60).replace(/\n/g, " ") });
    }
  });
  return out;
});
console.log("TARGETS:", targets.length);

const failures = [];
for (let n = 0; n < targets.length; n++) {
  const t = targets[n];
  const el = page.locator("[data-block-id]").nth(t.idx);
  try {
    await el.scrollIntoViewIfNeeded({ timeout: 5000 });
  } catch { failures.push({ ...t, why: "scroll failed" }); continue; }
  await page.waitForTimeout(120);
  await el.click({ timeout: 5000 }).catch(() => failures.push({ ...t, why: "click failed" }));
  await page.waitForTimeout(200);
  const ed = await page.locator('[aria-label="Sửa nội dung khối"]').count();
  if (ed === 0) failures.push({ ...t, why: "no editor" });
  // Close the editor (Esc) before the next block.
  await page.keyboard.press("Escape");
  await page.waitForTimeout(120);
  if (n % 50 === 0) console.log(`... ${n}/${targets.length} done, failures so far: ${failures.length}`);
}
console.log("FAILURES:", JSON.stringify(failures, null, 2));
console.log("ERRORS:", JSON.stringify(errors, null, 2));
await browser.close();
console.log("DONE");
