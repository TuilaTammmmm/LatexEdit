// Edit-mode e2e: paragraph opens the inline editor, a figure opens the
// image overlay, a table shows the jump-only hint instead of doing nothing.
// Run `npm run build` first, then `npm run test:e2e` (the config starts
// `next start` on :3100, or reuses a server already running there).
import { test, expect } from "@playwright/test";
import { writeFileSync, mkdirSync } from "node:fs";

const PROJ = "/tmp/e2e-spec-proj";
// 1x1 transparent PNG.
const PNG_1x1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

test.beforeAll(() => {
  mkdirSync(PROJ, { recursive: true });
  writeFileSync(
    `${PROJ}/main.tex`,
    [
      "\\documentclass[12pt,a4paper]{report}",
      "\\usepackage{graphicx}",
      "\\begin{document}",
      "\\chapter{Chương kiểm tra}",
      "",
      "Đoạn văn kiểm tra dùng để bấm thử chế độ Sửa.",
      "",
      "\\begin{table}[h]",
      "\\centering",
      "\\begin{tabular}{|c|c|}",
      "\\hline",
      "A & B \\\\",
      "\\hline",
      "\\end{tabular}",
      "\\caption{Bảng kiểm tra}",
      "\\end{table}",
      "",
      "\\begin{figure}[h]",
      "\\centering",
      "\\includegraphics[width=0.5\\textwidth]{fig.png}",
      "\\caption{Hình kiểm tra}",
      "\\end{figure}",
      "",
      "\\end{document}",
      "",
    ].join("\n")
  );
  writeFileSync(`${PROJ}/fig.png`, PNG_1x1);
});

test("edit mode: paragraph edits, figure overlays, table hints", async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));

  await page.goto("/");
  await page.locator('button[title="Tạo dự án mới"]').click();
  // Folder upload: the modal's hidden webkitdirectory input takes a
  // directory path, not individual files.
  await page.locator("input[webkitdirectory]").setInputFiles(PROJ);
  await page.waitForSelector("[data-block-id]", { timeout: 30000 });
  await page.waitForTimeout(1000);

  await page.locator("button", { hasText: "Sửa" }).first().click();
  await page.waitForTimeout(500);

  // 1. Paragraph: click opens the inline editor, save persists to preview.
  const para = page
    .locator("[data-block-id]", { hasText: "Đoạn văn kiểm tra" })
    .first();
  await para.scrollIntoViewIfNeeded();
  await para.click();
  await expect(
    page.locator('[aria-label="Sửa nội dung khối"]')
  ).toHaveCount(1);
  await page.locator('[aria-label="Sửa nội dung khối"]').click();
  await page.keyboard.type(" [ĐÃ SỬA]");
  await page.locator('button:has-text("Lưu (Ctrl+Enter)")').click();
  await expect(
    page.locator("[data-block-id]", { hasText: "ĐÃ SỬA" })
  ).toHaveCount(1);

  // 2. Figure: click opens the image overlay.
  const fig = page
    .locator("[data-block-id]", { hasText: "Hình kiểm tra" })
    .first();
  await fig.scrollIntoViewIfNeeded();
  await fig.click();
  await expect(page.locator("text=Ảnh •")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);

  // 3. Table: clicking a cell opens the cell editor (v12: tables are
  // editable in the preview now — cell text + column widths), not the
  // old jump-only hint. Clicking the table frame (not a cell) shows the
  // column-width row instead.
  const tbl = page.locator("[data-block-id]:has(table)").first();
  await tbl.scrollIntoViewIfNeeded();
  await tbl.locator("td, th").first().click();
  await expect(page.locator("text=Sửa ô — hàng")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);

  expect(pageErrors).toEqual([]);
});
