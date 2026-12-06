// Probe: computed font sizes of Use Case heading vs list vs paragraph.
// BASE_URL=http://localhost:3101 node tests/e2e/probe-font-sizes.mjs
import { chromium } from "playwright";

const BASE = process.env.BASE_URL || "http://localhost:3101";
const browser = await chromium.launch({
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--single-process"],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
page.on("pageerror", (e) => console.log("PAGEERROR:", e.message));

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

const info = await page.evaluate(() => {
  const out = { bodyFont: getComputedStyle(document.body).fontSize, zoom: "?" };
  const blocks = [...document.querySelectorAll("[data-block-id]")];
  const find = (re) => blocks.find((el) => re.test(el.innerText || ""));
  const uc4 = find(/Use Case 4:/);
  const list = uc4 ? blocks[blocks.indexOf(uc4) + 1] : null;
  const para = blocks.find((el) => /<p/i.test(el.innerHTML) && (el.innerText || "").length > 200);
  const h2 = blocks.find((el) => /<h2/i.test(el.innerHTML));
  const h3 = blocks.find((el) => /<h3/i.test(el.innerHTML));
  const h4 = blocks.find((el) => /<h4/i.test(el.innerHTML));
  const measure = (el) => {
    if (!el) return null;
    const child = el.querySelector("h1,h2,h3,h4,p,ul,ol,li") || el;
    const ccs = getComputedStyle(child);
    return { tag: child.tagName, fontSize: ccs.fontSize, fontWeight: ccs.fontWeight, text: (el.innerText || "").slice(0, 50).replace(/\n/g, " ") };
  };
  out.uc4 = measure(uc4);
  out.nextBlock = measure(list);
  out.paragraph = measure(para);
  out.h2 = measure(h2);
  out.h3 = measure(h3);
  out.h4 = measure(h4);
  // Zoom level shown in the header.
  out.zoom = document.body.innerText.match(/(\d+)%/)?.[1] ?? "?";
  return out;
});
console.log(JSON.stringify(info, null, 2));
await browser.close();
console.log("DONE");
