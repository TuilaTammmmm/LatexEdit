// Dump the imported baocao project (text files) to /tmp, waiting until
// the import actually lands (main.tex contains the baocao title).
// Run: node tests/e2e/diag-dump-project.mjs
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

// Poll the DB until the active project's main.tex is the baocao import
// (title present), not the default template.
const files = await page.evaluate(async () => {
  const readAll = async () => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open("latex-edit-console-db");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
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
    // The import updates the newest project; find the one whose main.tex
    // contains the baocao title.
    for (const proj of projects) {
      const projFiles = all.filter((f) => f.projectId === proj.id);
      const main = projFiles.find((f) => f.path === proj.mainFile);
      if (main && typeof main.content === "string" && /BÁO CÁO BÀI TẬP LỚN/.test(main.content)) {
        return {
          project: { id: proj.id, name: proj.name, mainFile: proj.mainFile },
          files: projFiles.map((f) => ({
            path: f.path,
            type: f.type,
            content: f.type === "text" ? f.content : null,
            size: f.type === "binary" ? f.content?.size : null,
          })),
        };
      }
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error("import did not land within 120s");
});

console.log("PROJECT:", JSON.stringify(files.project));
for (const f of files.files) {
  if (f.type === "text") {
    const dest = `${OUT}/${f.path}`;
    mkdirSync(dest.slice(0, dest.lastIndexOf("/")), { recursive: true });
    writeFileSync(dest, f.content);
  }
}
const textCount = files.files.filter((f) => f.type === "text").length;
const binCount = files.files.filter((f) => f.type === "binary").length;
console.log(`dumped ${textCount} text files (+ ${binCount} binary) to ${OUT}`);
await browser.close();
