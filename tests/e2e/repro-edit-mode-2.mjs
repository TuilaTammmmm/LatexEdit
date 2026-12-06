// Repro round 2: click one block of EACH kind + verify the save persists.
// Run: node tests/e2e/repro-edit-mode-2.mjs  (app must run on localhost:3100)
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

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

await page.goto("http://localhost:3100/", { waitUntil: "networkidle" });
await page.waitForTimeout(1500);
await page.locator('button[title="Tạo dự án mới"]').click();
await page.waitForTimeout(500);
await page.locator('input[type="file"][accept=".zip"]').setInputFiles("/home/hatch/workspace/user/files/baocao-6a086a55.zip");
await page.waitForSelector("[data-block-id]", { timeout: 30000 });
await page.waitForTimeout(2000);
console.log("BLOCKS:", await page.locator("[data-block-id]").count());

await page.locator("button", { hasText: "Sửa" }).first().click();
await page.waitForTimeout(500);

// Classify blocks by their inner HTML: h1/h2/h3 = heading, img = figure,
// table = table, ul/ol = list, else paragraph.
const info = await page.evaluate(() => {
  const out = [];
  document.querySelectorAll("[data-block-id]").forEach((el, idx) => {
    const html = el.innerHTML;
    let kind = "paragraph";
    if (/<h1/i.test(html)) kind = "heading-h1";
    else if (/<h2/i.test(html)) kind = "heading-h2";
    else if (/<h3/i.test(html)) kind = "heading-h3";
    else if (/<img/i.test(html)) kind = "figure";
    else if (/<table/i.test(html)) kind = "table";
    else if (/<ul|<ol/i.test(html)) kind = "list";
    out.push({ idx, kind, text: (el.innerText || "").slice(0, 50).replace(/\n/g, " ") });
  });
  return out;
});
const seen = new Set();
for (const b of info) {
  if (seen.has(b.kind) || b.kind === "paragraph") continue;
  seen.add(b.kind);
  console.log(`--- clicking ${b.kind} (block ${b.idx}): ${JSON.stringify(b.text)}`);
  const el = page.locator("[data-block-id]").nth(b.idx);
  await el.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await el.click({ timeout: 5000 }).catch((e) => console.log("  CLICK FAILED:", e.message.split("\n")[0]));
  await page.waitForTimeout(600);
  const editor = await page.locator('[aria-label="Sửa nội dung khối"]').count();
  const overlay = await page.locator('text=Ảnh •').count();
  console.log(`  -> editor: ${editor}, image overlay: ${overlay}`);
  await page.screenshot({ path: `${OUT}/r2-${b.kind}.png` });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
}

// Save-persistence check on a paragraph block.
const para = info.find((b) => b.kind === "paragraph");
console.log("--- save check on paragraph block", para.idx);
await page.locator("[data-block-id]").nth(para.idx).scrollIntoViewIfNeeded();
await page.locator("[data-block-id]").nth(para.idx).click();
await page.waitForTimeout(600);
console.log("editor open:", await page.locator('[aria-label="Sửa nội dung khối"]').count());
await page.locator('[aria-label="Sửa nội dung khối"]').click();
await page.keyboard.type(" [KIEMTRA123]");
await page.locator('button:has-text("Lưu (Ctrl+Enter)")').click();
await page.waitForTimeout(1500);
const markerInPreview = await page.locator("[data-block-id]", { hasText: "KIEMTRA123" }).count();
console.log("marker visible in preview after save:", markerInPreview);
// The editor pane (CodeMirror) should also contain the marker if the file
// was patched and the active file is the one we edited.
const cmText = await page.locator(".cm-content").first().innerText().catch(() => "(no cm-content)");
console.log("marker in CodeMirror:", cmText.includes("KIEMTRA123"));
await page.screenshot({ path: `${OUT}/r2-after-save.png` });

console.log("ERRORS:", JSON.stringify(errors, null, 2));
await browser.close();
console.log("DONE");
