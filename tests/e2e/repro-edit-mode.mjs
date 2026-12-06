// Repro for: edit mode ("Sửa") click on a block does not open the editor.
// Run: node tests/e2e/repro-edit-mode.mjs  (app must run on localhost:3100)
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
await page.screenshot({ path: `${OUT}/01-loaded.png` });

// 1. New project -> upload the user's exported zip.
await page.locator('button[title="Tạo dự án mới"]').click();
await page.waitForTimeout(500);
const zipInput = page.locator('input[type="file"][accept=".zip"]');
await zipInput.setInputFiles("/home/hatch/workspace/user/files/baocao-6a086a55.zip");
await page.waitForSelector("[data-block-id]", { timeout: 30000 });
await page.waitForTimeout(2000);
const blockCount = await page.locator("[data-block-id]").count();
console.log("BLOCKS RENDERED:", blockCount);
await page.screenshot({ path: `${OUT}/02-project-loaded.png` });

// 2. Switch to edit mode.
const suaBtn = page.locator("button", { hasText: "Sửa" }).first();
console.log("SUA BUTTON VISIBLE:", await suaBtn.isVisible());
await suaBtn.click();
await page.waitForTimeout(500);
await page.screenshot({ path: `${OUT}/03-edit-mode.png` });

// 3. Click the first paragraph-ish block (skip cover blocks: they are the
//    two big cover cards; the first data-block-id is a paragraph).
const blocks = page.locator("[data-block-id]");
for (let n = 0; n < 5; n++) {
  const b = blocks.nth(n);
  const text = (await b.innerText()).slice(0, 60).replace(/\n/g, " ");
  console.log(`BLOCK ${n}: ${JSON.stringify(text)}`);
  await b.click({ timeout: 5000 }).catch((e) => console.log(`BLOCK ${n} CLICK FAILED:`, e.message.split("\n")[0]));
  await page.waitForTimeout(600);
  const editorCount = await page.locator('[aria-label="Sửa nội dung khối"]').count();
  console.log(`  -> editor open after click ${n}:`, editorCount);
  await page.screenshot({ path: `${OUT}/04-after-click-${n}.png` });
  if (editorCount > 0) {
    // Type something and save.
    const ed = page.locator('[aria-label="Sửa nội dung khối"]');
    await ed.click();
    await page.keyboard.type(" [KIỂM TRA]");
    await page.locator('button:has-text("Lưu (Ctrl+Enter)")').click();
    await page.waitForTimeout(1000);
    console.log("  -> saved, editor still open:", await page.locator('[aria-label="Sửa nội dung khối"]').count());
    break;
  }
  // Close any selection by pressing Escape, then try next block.
  await page.keyboard.press("Escape");
}

console.log("ERRORS:", JSON.stringify(errors, null, 2));
await page.screenshot({ path: `${OUT}/05-final.png` });
await browser.close();
console.log("DONE");
