// Dump the imported baocao project's binary images to /tmp/baocao-imported/Figures/.
// Run: node tests/e2e/diag-dump-images.mjs
import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";

const BASE = "http://localhost:3100";
const DOCX = "/home/hatch/workspace/user/files/baocao.docx";
const OUT = "/tmp/baocao-imported";

const browser = await chromium.launch({ headless: true });
const page = await (await browser.newContext()).newPage();
await page.goto(BASE, { waitUntil: "networkidle", timeout: 60000 });
await page.locator('button:has-text("Nhập Word")').first().click();
await page.locator('input[accept=".docx"]').setInputFiles(DOCX);
await page.locator('button:has-text("Tạo bộ file LaTeX")').click();

const bins = await page.evaluate(async () => {
  const readAll = async () => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open("latex-edit-console-db");
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const tx = db.transaction(["projects", "files"], "readonly");
    const projects = await new Promise((res) => {
      const r = tx.objectStore("projects").getAll();
      r.onsuccess = () => res(r.result);
    });
    const all = await new Promise((res) => {
      const r = tx.objectStore("files").getAll();
      r.onsuccess = () => res(r.result);
    });
    db.close();
    return { projects, all };
  };
  for (let i = 0; i < 120; i++) {
    const { projects, all } = await readAll();
    for (const proj of projects) {
      const pf = all.filter((f) => f.projectId === proj.id);
      const main = pf.find((f) => f.path === proj.mainFile);
      if (main && typeof main.content === "string" && /BÁO CÁO BÀI TẬP LỚN/.test(main.content)) {
        const out = [];
        for (const f of pf.filter((x) => x.type === "binary")) {
          const buf = new Uint8Array(await f.content.arrayBuffer());
          out.push({ path: f.path, bytes: Array.from(buf) });
        }
        return out;
      }
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error("import did not land within 120s");
});

for (const b of bins) {
  const dest = `${OUT}/${b.path}`;
  mkdirSync(dest.slice(0, dest.lastIndexOf("/")), { recursive: true });
  writeFileSync(dest, Buffer.from(b.bytes));
}
console.log(`saved ${bins.length} images to ${OUT}`);
await browser.close();
