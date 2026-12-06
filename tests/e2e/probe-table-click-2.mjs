// Probe 2: click the table block properly (scroll first, fresh rect),
// then click the cover title. What opens?
// BASE_URL=http://localhost:3101 node tests/e2e/probe-table-click-2.mjs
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

const blocks = await page.evaluate(() => {
  const els = [...document.querySelectorAll("[data-block-id]")];
  return els.map((el, idx) => ({
    idx,
    id: el.getAttribute("data-block-id"),
    isTable: /<table/i.test(el.innerHTML),
    isCover: /BÁO CÁO BÀI TẬP LỚN/i.test(el.innerText || "") && /<img/i.test(el.innerHTML),
    text: (el.innerText || "").slice(0, 40).replace(/\n/g, " "),
  }));
});
const tableBlock = blocks.find((b) => b.isTable);
const coverBlock = blocks.find((b) => b.isCover);
console.log("table block:", JSON.stringify(tableBlock));
console.log("cover block:", JSON.stringify(coverBlock));

async function clickBlock(idx, label) {
  const el = page.locator("[data-block-id]").nth(idx);
  await el.scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  const box = await el.boundingBox();
  console.log(`${label}: box=${JSON.stringify(box)}`);
  const at = await page.evaluate(([x, y]) => {
    const t = document.elementFromPoint(x, y);
    const b = t?.closest?.("[data-block-id]");
    return { tag: t?.tagName, blockId: b?.getAttribute("data-block-id") ?? "none" };
  }, [box.x + box.width / 2, box.y + box.height / 2]);
  console.log(`${label}: elementFromPoint at centre =`, JSON.stringify(at), "expected:", blocks[idx].id);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(600);
  const ed = await page.locator('[aria-label="Sửa nội dung khối"]').count();
  const ov = await page.locator('text=Ảnh •').count();
  const jumpLabel = await page.locator('button[title="Nhảy tới dòng code"]').first().innerText().catch(() => "(none)");
  console.log(`${label} -> editor: ${ed}, overlay: ${ov}, editor jump label: ${JSON.stringify(jumpLabel)}`);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
}

if (tableBlock) await clickBlock(tableBlock.idx, "TABLE");
if (coverBlock) await clickBlock(coverBlock.idx, "COVER");
console.log("ERRORS:", JSON.stringify(errors));
await browser.close();
console.log("DONE");
