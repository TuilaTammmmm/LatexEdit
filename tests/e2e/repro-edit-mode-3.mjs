// Repro round 3: click a REAL figure block + run against dev server.
// Usage: BASE_URL=http://localhost:3101 node tests/e2e/repro-edit-mode-3.mjs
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
// Fresh profile: app auto-creates a starter project; delete it is not
// needed — just import the zip as a second project.
await page.locator('button[title="Tạo dự án mới"]').click();
await page.waitForTimeout(500);
await page.locator('input[type="file"][accept=".zip"]').setInputFiles("/home/hatch/workspace/user/files/baocao-6a086a55.zip");
await page.waitForSelector("[data-block-id]", { timeout: 30000 });
await page.waitForTimeout(2000);

await page.locator("button", { hasText: "Sửa" }).first().click();
await page.waitForTimeout(500);

// Find the first REAL figure block (<figure ...> in its HTML).
const figIdx = await page.evaluate(() => {
  const els = [...document.querySelectorAll("[data-block-id]")];
  return els.findIndex((el) => /<figure/i.test(el.innerHTML));
});
console.log("REAL FIGURE BLOCK INDEX:", figIdx);
if (figIdx >= 0) {
  const el = page.locator("[data-block-id]").nth(figIdx);
  await el.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await el.click({ timeout: 5000 });
  await page.waitForTimeout(600);
  console.log("editor:", await page.locator('[aria-label="Sửa nội dung khối"]').count(),
    "overlay (Ảnh •):", await page.locator('text=Ảnh •').count(),
    "overlay toolbar visible:", await page.locator('button[title="Căn giữa"]').count());
  await page.screenshot({ path: `${OUT}/r3-figure.png` });
  // Try dragging the right resize handle.
  const handle = page.locator('div[role="slider"][aria-label="Kéo để đổi kích cỡ ảnh"]').first();
  console.log("resize handle count:", await page.locator('div[role="slider"]').count());
  if (await handle.count()) {
    const box = await handle.boundingBox();
    console.log("handle box:", JSON.stringify(box));
    if (box) {
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + 80, box.y + box.height / 2, { steps: 10 });
      await page.mouse.up();
      await page.waitForTimeout(800);
      console.log("after drag, overlay still there:", await page.locator('text=Ảnh •').count());
      await page.screenshot({ path: `${OUT}/r3-figure-drag.png` });
    }
  }
}
console.log("ERRORS:", JSON.stringify(errors, null, 2));
await browser.close();
console.log("DONE", BASE);
