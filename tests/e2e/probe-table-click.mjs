// Probe: what exactly happens when clicking the table block?
// Run against dev: BASE_URL=http://localhost:3101 node tests/e2e/probe-table-click.mjs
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

// Find a table block and inspect the element at its centre point.
const probe = await page.evaluate(() => {
  const els = [...document.querySelectorAll("[data-block-id]")];
  const out = [];
  for (let idx = 0; idx < els.length; idx++) {
    const el = els[idx];
    if (!/<table/i.test(el.innerHTML)) continue;
    const r = el.getBoundingClientRect();
    const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
    const at = document.elementFromPoint(cx, cy);
    const blockAncestor = at?.closest?.("[data-block-id]");
    out.push({
      idx,
      id: el.getAttribute("data-block-id"),
      rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
      centerPoint: { x: Math.round(cx), y: Math.round(cy) },
      elementAtPoint: at ? `${at.tagName}.${(at.className || "").toString().slice(0, 40)}` : "null",
      elementBlockId: blockAncestor?.getAttribute("data-block-id") ?? "none",
      sameBlock: blockAncestor === el,
    });
    if (out.length >= 2) break;
  }
  return out;
});
console.log(JSON.stringify(probe, null, 2));

// Click the centre of the first table block with the real mouse and see
// what opens.
if (probe.length > 0) {
  const p = probe[0];
  await page.mouse.click(p.centerPoint.x, p.centerPoint.y);
  await page.waitForTimeout(600);
  console.log("after real-mouse click on table centre -> editor:",
    await page.locator('[aria-label="Sửa nội dung khối"]').count(),
    "overlay:", await page.locator('text=Ảnh •').count());
  const editorLabel = await page.locator('button[title="Nhảy tới dòng code"]').first().innerText().catch(() => "(none)");
  console.log("editor jump label:", JSON.stringify(editorLabel));
}
console.log("ERRORS:", JSON.stringify(errors));
await browser.close();
console.log("DONE");
