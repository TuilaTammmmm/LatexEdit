import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "fs";
import { parseDocx } from "@/lib/docx/parser";
import { buildSmartSplitPlan, applySplitPlan } from "@/lib/splitter";
import { getBuiltinLatexTemplate } from "@/lib/presets/latex-template";
import { renderStructuredPreview } from "@/lib/preview/latex-to-html";
import type { VariablesData } from "@/lib/splitter";

// P0 audit fix (Windows): the real baocao.docx lives outside the repo, so
// the path is NOT hardcoded to a Linux home. Override it with
// LATEXEDIT_BAOCAO_DOCX (e.g. C:\Tam\baocao.docx on Windows); when the
// file is absent the test skips instead of failing with ENOENT.
const BAOCAO_DOCX =
  process.env.LATEXEDIT_BAOCAO_DOCX ??
  "/home/hatch/workspace/user/files/baocao.docx";
const HAS_BAOCAO = existsSync(BAOCAO_DOCX);

const VARS: VariablesData = {
  title: "BÁO CÁO BÀI TẬP LỚN",
  subtitle: "X",
  authors: ["Đào Duy Tâm – B23DVCN169"],
  supervisor: "ThS. Vũ Đình Tân",
  supervisormail: "tanvd@ptit.edu.vn",
  university: "HỌC VIỆN CÔNG NGHỆ BƯU CHÍNH VIỄN THÔNG",
  department: "Khoa Công nghệ Thông tin 1",
  degree: "Lớp D23VH11 - Nhóm 11 (VH11)",
  course: "Phân tích và Thiết kế Hệ thống Thông tin",
  date: "Hà Nội, 2026",
};

/**
 * v13 — two table bugs that left near-empty pages:
 *
 * (1) splitTableBlock read the table's font size from the WHOLE html, so
 * a captioned 11pt table matched the caption div's text-[10pt] and split
 * at 10pt — underestimating its height by ~15%. A table the block weight
 * said was 4045 (over a page) looked like 3501 (fits) to the splitter,
 * which returned it whole; the paginator then moved it to the next page
 * and left the current page nearly empty (Bảng 3.2 after §2.1.2's intro).
 * The split must read the font size from the table's own cells only.
 *
 * (2) The converter only made a table a longtable when rows > 12 or a
 * cell > 600 chars. The 12-row NFR table (Bảng 2.1) is ~1000px tall —
 * over a page — so as a [H] float it was pushed whole to the next page
 * and left §2.1.2's page nearly empty. A height rule (est. px > 800)
 * now catches tall-but-few-rows tables.
 */
describe("v13 table fixes on the real baocao.docx", () => {
  it.skipIf(!HAS_BAOCAO)(
    "fills the §2.1.2 page and splits Bảng 2.1 and Bảng 3.2",
    async () => {
      const buf = readFileSync(BAOCAO_DOCX);
    const parsed = await parseDocx(
      buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
    );
    const plan = buildSmartSplitPlan(parsed, getBuiltinLatexTemplate());
    const { files } = applySplitPlan(
      plan.items,
      parsed.media,
      VARS,
      getBuiltinLatexTemplate()
    );
    const textMap: Record<string, string> = {};
    for (const f of files)
      if (typeof f.content === "string") textMap[f.path] = f.content;
    const pages = renderStructuredPreview(
      "TopicDetail.tex",
      textMap["TopicDetail.tex"],
      {},
      textMap
    );

    // (2) The §2.1.2 page (heading + intro paragraph + NFR table start)
    // must be filled, not a near-empty 867-weight page. Match the
    // subsection block itself, not the TOC page that also lists it.
    const p212 = pages.find((p) =>
      p.blocks.some(
        (b) =>
          b.kind === "subsection" && (b.html ?? "").includes("2.1.2 Danh sách")
      )
    );
    expect(p212).toBeDefined();
    const w212 = p212!.blocks.reduce((a, b) => a + b.weight, 0);
    expect(w212).toBeGreaterThan(3000);

    // (2) Bảng 2.1 is a longtable now, so it splits instead of moving whole.
    const b21 = pages
      .flatMap((p) => p.blocks)
      .filter((b) => (b.caption ?? "").includes("Bảng 2.1"));
    expect(b21.length).toBeGreaterThanOrEqual(1);
    expect(b21[0]!.splittable).toBe(true);

    // (1) Bảng 3.2 splits into at least 2 chunks (part1 + part2). Only
    // the first chunk keeps the caption, so find it by caption, then take
    // every chunk sharing its base id (the id minus the "-partN" suffix).
    // (v14: the old hardcoded byte offset "6533-24" went stale when the
    // .tex changed — code became lstlisting and columns gained
    // \raggedright — so the table is located by caption now, not offset.)
    const allBlocks = pages.flatMap((p) => p.blocks);
    const b32first = allBlocks.find((b) =>
      (b.caption ?? "").includes("Bảng 3.2")
    );
    expect(b32first).toBeDefined();
    const b32base = b32first!.id.replace(/-part\d+$/, "");
    const b32 = allBlocks.filter((b) => b.id.startsWith(b32base));
    expect(b32.length).toBeGreaterThanOrEqual(2);
    expect(b32[0]!.id).toMatch(/-part1$/);
    expect(b32[1]!.id).toMatch(/-part2$/);

    // No near-empty page that is just a heading + intro (a table that
    // refused to split used to strand those). Chapter-end and last-page
    // tails are legitimate and excluded by kind.
    for (let pi = 0; pi < pages.length; pi++) {
      const p = pages[pi];
      const totalW = p.blocks.reduce((a, b) => a + b.weight, 0);
      const kinds = p.blocks.map((b) => b.kind);
      const isTail =
        kinds.includes("cover") ||
        kinds.includes("toc") ||
        kinds.includes("blank") ||
        kinds.includes("lof") ||
        kinds.includes("lot");
      if (!isTail && totalW < 1000) {
        // Only a split-table tail chunk, a chapter-end list, or the last
        // page of a chapter may be short. (v15: p.60 is §3.5.4 + a short
        // nested list, and p.61 starts Chapter 4 — a chapter-end tail, not
        // a stranded heading.)
        const nextStartsChapter =
          pages[pi + 1]?.blocks[0]?.kind === "chapter";
        const ok =
          p.blocks.every((b) => b.kind === "table" && /-part\d+$/.test(b.id)) ||
          p.blocks.every((b) => b.kind === "itemize" || b.kind === "enumerate") ||
          nextStartsChapter;
        expect(ok).toBe(true);
      }
    }
    }
  );
});
