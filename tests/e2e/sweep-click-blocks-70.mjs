// Focused sweep: first 70 editable blocks only, failures logged immediately.
// BASE_URL=http://localhost:3100 node tests/e2e/sweep-click-blocks-70.mjs
import { chromium } from "playwright";

const BASE = process.env.BASE_URL || "http://localhost:3100";
const log = (s) => process.stderr.write(s + "\n");
const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--single-process"],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
page.on("pageerror", (e) => log("PAGEERROR: " + e.message));
page.on("console", (m) => { if (m.type() === "error") log("CONSOLE: " + m.text()); });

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
      out.push({ idx, kind, id: el.getAttribute("data-block-id"), text: (el.innerText || "").slice(0, 70).replace(/\n/g, " ") });
    }
  });
  return out;
});
log("TARGETS: " + targets.length);
const failures = [];
const N = Math.min(70, targets.length);
for (let n = 0; n < N; n++) {
  const t = targets[n];
  const el = page.locator("[data-block-id]").nth(t.idx);
  try {
    await el.scrollIntoViewIfNeeded({ timeout: 5000 });
  } catch { failures.push({ ...t, why: "scroll failed" }); log("FAIL scroll: " + JSON.stringify(t)); continue; }
  await page.waitForTimeout(120);
  try {
    await el.click({ timeout: 5000 });
  } catch { failures.push({ ...t, why: "click failed" }); log("FAIL click: " + JSON.stringify(t)); continue; }
  await page.waitForTimeout(200);
  const ed = await page.locator('[aria-label="Sửa nội dung khối"]').count();
  if (ed === 0) {
    failures.push({ ...t, why: "no editor" });
    log("FAIL no-editor: " + JSON.stringify(t));
  }
  await page.keyboard.press("Escape");
  await page.waitForTimeout(120);
}
log("DONE first " + N + ", failures: " + failures.length);
log(JSON.stringify(failures, null, 2));
await browser.close();
