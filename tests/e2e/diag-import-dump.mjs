// Diagnostic: import baocao.docx, then dump the resulting project from
// IndexedDB — file list + types, main.tex head, and whether the .cls
// exists as text (preflight needs it to detect fontspec -> XeLaTeX).
// Run: node tests/e2e/diag-import-dump.mjs
import { chromium } from "playwright";

const BASE = "http://localhost:3100";
const DOCX = "/home/hatch/workspace/user/files/baocao.docx";

const browser = await chromium.launch({ headless: true });
const page = await (await browser.newContext()).newPage();
page.on("pageerror", (e) => console.log("pageerror:", e.message));

await page.goto(BASE, { waitUntil: "networkidle", timeout: 60000 });
await page.locator('button:has-text("Nhập Word")').first().click();
await page.locator('input[accept=".docx"]').setInputFiles(DOCX);
await page.locator('button:has-text("Tạo bộ file LaTeX")').click();
await page.waitForSelector("[data-block-id]", { timeout: 120000 });
console.log("import done, preview rendered");

// Read the Dexie DB directly from the page.
const dump = await page.evaluate(async () => {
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
  const files = await new Promise((res) => {
    const r = tx.objectStore("files").getAll();
    r.onsuccess = () => res(r.result);
  });
  const proj = projects[projects.length - 1];
  const projFiles = files.filter((f) => f.projectId === proj.id);
  return {
    project: { id: proj.id, name: proj.name, mainFile: proj.mainFile },
    files: projFiles.map((f) => ({
      path: f.path,
      type: f.type,
      contentType: typeof f.content,
      size: typeof f.content === "string" ? f.content.length : f.content?.size,
    })),
  };
});

console.log("PROJECT:", JSON.stringify(dump.project));
console.log("FILES:");
dump.files.forEach((f) =>
  console.log(`  ${f.path} [${f.type}, content=${f.contentType}, size=${f.size}]`)
);

// Read main.tex head + the .cls head from the DB.
const texts = await page.evaluate(async () => {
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
  const files = await new Promise((res) => {
    const r = tx.objectStore("files").getAll();
    r.onsuccess = () => res(r.result);
  });
  const proj = projects[projects.length - 1];
  const projFiles = files.filter((f) => f.projectId === proj.id);
  const get = (p) => {
    const f = projFiles.find((x) => x.path === p);
    return f && typeof f.content === "string" ? f.content : null;
  };
  return {
    mainHead: (get(proj.mainFile) ?? "").slice(0, 600),
    clsHead: (get("IPLeiriaThesis.cls") ?? "").slice(0, 400),
    clsFound: projFiles.some((f) => f.path === "IPLeiriaThesis.cls"),
  };
});
console.log("--- main.tex head ---");
console.log(texts.mainHead);
console.log("--- IPLeiriaThesis.cls found:", texts.clsFound, "---");
console.log(texts.clsHead);
await browser.close();
