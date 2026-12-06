// Cursor-jump regression (v14): after jumping from the preview to a source
// line (double-click), pressing Delete/Backspace once used to yank the
// cursor back to the jumped-to line instead of staying where the user is
// editing — because the jump effect re-ran on every value change while the
// jumpTarget was never cleared. Fixed by running each jump nonce once.
import { test, expect } from "@playwright/test";
import { writeFileSync, mkdirSync } from "node:fs";

const PROJ = "/tmp/e2e-cursor-proj";

test.beforeAll(() => {
  mkdirSync(PROJ, { recursive: true });
  writeFileSync(
    `${PROJ}/main.tex`,
    [
      "\\documentclass[12pt,a4paper]{report}",
      "\\begin{document}",
      "\\chapter{Chương kiểm tra}",
      "",
      "Đoạn văn kiểm tra dùng để bấm thử chế độ Sửa.",
      "",
      "Đoạn văn thứ hai để di chuyển chuột tới.",
      "",
      "\\end{document}",
      "",
    ].join("\n")
  );
});

async function cursorLine(page: any): Promise<{ line: number; text: string }> {
  // CodeMirror 6 renders the cursor in a separate absolutely-positioned
  // layer (not inside a .cm-line), so map it to a line by vertical
  // position: the .cm-line whose rect contains the cursor's top.
  return await page.evaluate(() => {
    const cursor = document.querySelector(".cm-cursor");
    if (!cursor) return { line: -1, text: "no-cursor" };
    const top = cursor.getBoundingClientRect().top;
    const lines = [...document.querySelectorAll(".cm-content .cm-line")];
    // The cursor's top sits exactly on its line's top edge, which is also
    // the previous line's bottom edge — so take the LAST line whose top
    // is at or just above the cursor, not the first rect that contains it.
    let best = -1;
    for (let i = 0; i < lines.length; i++) {
      const r = lines[i].getBoundingClientRect();
      if (r.top <= top + 1) best = i;
      else break;
    }
    if (best === -1) return { line: -1, text: "no-line-match" };
    return { line: best + 1, text: (lines[best].textContent ?? "").slice(0, 50) };
  });
}

test("cursor stays after delete following a preview jump", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));

  await page.goto("/");
  await page.locator('button[title="Tạo dự án mới"]').click();
  await page.locator("input[webkitdirectory]").setInputFiles(PROJ);
  await page.waitForSelector("[data-block-id]", { timeout: 30000 });
  await page.waitForTimeout(1000);

  // Double-click the FIRST paragraph in the preview to jump to its source line.
  const para = page
    .locator("[data-block-id]", { hasText: "Đoạn văn kiểm tra dùng" })
    .first();
  await para.dblclick();
  await page.waitForTimeout(500);
  const afterJump = await cursorLine(page);
  console.log("after jump:", JSON.stringify(afterJump));
  // The jump lands on/just before the paragraph line (4 or 5).
  expect([4, 5]).toContain(afterJump.line);

  // Click into the editor on the SECOND paragraph (a different line),
  // place the cursor at its end, and press Backspace once.
  const secondLine = page.locator(".cm-content .cm-line", {
    hasText: "Đoạn văn thứ hai",
  });
  await secondLine.click();
  await page.keyboard.press("End");
  await page.waitForTimeout(200);
  const beforeDelete = await cursorLine(page);
  console.log("before delete:", JSON.stringify(beforeDelete));
  expect(beforeDelete.text).toContain("Đoạn văn thứ hai");

  await page.keyboard.press("Backspace");
  // The jump effect fires on the next animation frame after the value
  // changes; give it time to (incorrectly) yank the cursor back.
  await page.waitForTimeout(500);
  const afterDelete = await cursorLine(page);
  console.log("after delete:", JSON.stringify(afterDelete));
  expect(afterDelete.text).toContain("Đoạn văn thứ hai");
  expect(pageErrors).toEqual([]);
});
