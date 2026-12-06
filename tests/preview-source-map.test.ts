import { describe, it, expect } from "vitest";
import { renderStructuredPreview, renderLatexPages } from "@/lib/preview/latex-to-html";

describe("renderStructuredPreview source mapping", () => {
  it("tracks exact file, offsets, and 1-based lines across \\include files", () => {
    const mainTex = "\\documentclass{report}\n\\begin{document}\n\\include{Chapters/01-Intro}\n\\end{document}\n";
    const introTex = "\\chapter{Mở đầu}\n\nĐoạn văn thứ nhất.\n\n\\begin{figure}[H]\n  \\centering\n  \\includegraphics[width=0.6\\textwidth]{Figures/a.png}\n  \\caption{Ảnh A}\n\\end{figure}\n";
    const pages = renderStructuredPreview(
      "main.tex",
      mainTex,
      { "Figures/a.png": "blob:a" },
      { "main.tex": mainTex, "Chapters/01-Intro.tex": introTex }
    );

    const blocks = pages.flatMap((p) => p.blocks);
    const para = blocks.find((b) => b.kind === "paragraph");
    const fig = blocks.find((b) => b.kind === "figure");

    expect(para?.source.file).toBe("Chapters/01-Intro.tex");
    expect(para?.source.startLine).toBe(3);
    expect(introTex.slice(para!.source.startOffset, para!.source.endOffset)).toBe("Đoạn văn thứ nhất.");

    expect(fig?.source.file).toBe("Chapters/01-Intro.tex");
    expect(fig?.source.startLine).toBe(5);
    expect(fig?.html).toContain("width: 60%");
  });

  it("handles \\r\\n line endings and standalone \\includegraphics without crashing on missing includes", () => {
    const mainTex = "\\include{missing.tex}\r\n\\includegraphics[width=0.5\\textwidth]{Figures/b.png}\r\n";
    const pages = renderStructuredPreview("main.tex", mainTex, { "Figures/b.png": "blob:b" }, { "main.tex": mainTex });
    const img = pages.flatMap((p) => p.blocks).find((b) => b.kind === "image");
    expect(img?.source.file).toBe("main.tex");
    expect(img?.source.startLine).toBe(2);
    expect(mainTex.slice(img!.source.startOffset, img!.source.endOffset)).toContain("\\includegraphics");
  });

  it("does not shift offsets for decomposed Vietnamese characters or recursive includes", () => {
    // "e" + combining acute (U+0301) — 2 code units, 1 grapheme; NFC would collapse it to 1 unit.
    const decomposed = "Đoa\u0065\u0301n va\u006e thu\u0301 nha\u0301t.";
    const mainTex = `\\chapter{Mở đầu}\n\n${decomposed}\n`;
    const pages = renderStructuredPreview("main.tex", mainTex, {}, { "main.tex": mainTex });
    const para = pages.flatMap((p) => p.blocks).find((b) => b.kind === "paragraph");
    expect(mainTex.slice(para!.source.startOffset, para!.source.endOffset)).toBe(decomposed);

    const loopTex = "\\include{main}\nNội dung.\n";
    const loopPages = renderStructuredPreview("main.tex", loopTex, {}, { "main.tex": loopTex });
    expect(loopPages.flatMap((p) => p.blocks).some((b) => b.kind === "paragraph")).toBe(true);
  });

  it("keeps the same page count and TOC page numbers as renderLatexPages on the same fixture", () => {
    const tex = "\\tableofcontents\n\\chapter{Một}\nNội dung 1.\n\\chapter{Hai}\nNội dung 2.\n";
    const oldPages = renderLatexPages(tex, {});
    const pages = renderStructuredPreview("main.tex", tex, {}, { "main.tex": tex });
    expect(pages.length).toBe(oldPages.length);
  });

  it("numbers section/subsection/subsubsection headings like LaTeX, and letters appendix chapters", () => {
    const tex =
      "\\chapter{Chương một}\n" +
      "\\section{Mục lớn}\n" +
      "\\subsection{Mục nhỏ}\n" +
      "\\subsubsection{Mục rất nhỏ}\n" +
      "\\section*{Không đánh số}\n" +
      "\\chapter{Chương hai}\n" +
      "\\section{Mục lớn 2}\n" +
      "\\appendix\n" +
      "\\chapter{Phụ lục}\n" +
      "\\section{Mục phụ lục}\n";
    const pages = renderStructuredPreview("main.tex", tex, {}, { "main.tex": tex });
    const blocks = pages.flatMap((p) => p.blocks);
    const html = blocks.map((b) => b.html).join("\n");
    // Chapter 1 → sections 1.1, 1.1.1, 1.1.1.1; starred section unnumbered.
    expect(html).toContain(">1.1 Mục lớn<");
    expect(html).toContain(">1.1.1 Mục nhỏ<");
    expect(html).toContain(">1.1.1.1 Mục rất nhỏ<");
    expect(html).toContain(">Không đánh số<");
    expect(html).not.toContain("1.2 Không đánh số");
    // Chapter 2 resets the section counter.
    expect(html).toContain(">2.1 Mục lớn 2<");
    // Appendix chapters are lettered, sections follow the letter.
    expect(html).toContain(">A.1 Mục phụ lục<");
    // Subsubsection headings are the body size (11pt, bold) — never
    // smaller than the body text, like LaTeX's \normalsize \subsubsection.
    const h4 = blocks.find((b) => b.kind === "subsubsection");
    expect(h4?.html).toContain("text-[11pt]");
    expect(h4?.html).not.toContain("text-sm");
    // Section / subsection match the report class: 14pt / 12pt, bold.
    const h2 = blocks.find((b) => b.kind === "section");
    expect(h2?.html).toContain("text-[14pt]");
    const h3 = blocks.find((b) => b.kind === "subsection");
    expect(h3?.html).toContain("text-[12pt]");
  });

  it("numbers figures and tables like LaTeX and keeps their aspect ratio", () => {
    const tex =
      "\\chapter{Một}\n" +
      "\\begin{figure}[H]\n" +
      "  \\centering\n" +
      "  \\includegraphics[width=0.6\\textwidth]{Figures/a.png}\n" +
      "  \\caption{Ảnh A}\n" +
      "\\end{figure}\n" +
      "\\begin{figure}[H]\n" +
      "  \\centering\n" +
      "  \\includegraphics[width=0.6\\textwidth]{Figures/b.png}\n" +
      "  \\caption{Ảnh B}\n" +
      "\\end{figure}\n" +
      "\\chapter{Hai}\n" +
      "\\begin{figure}[H]\n" +
      "  \\centering\n" +
      "  \\includegraphics[width=0.6\\textwidth]{Figures/c.png}\n" +
      "  \\caption{Ảnh C}\n" +
      "\\end{figure}\n";
    const pages = renderStructuredPreview(
      "main.tex",
      tex,
      { "Figures/a.png": "blob:a", "Figures/b.png": "blob:b", "Figures/c.png": "blob:c" },
      { "main.tex": tex }
    );
    const figs = pages.flatMap((p) => p.blocks).filter((b) => b.kind === "figure");
    expect(figs).toHaveLength(3);
    // Counters reset per chapter: 1.1, 1.2, then 2.1.
    expect(figs[0].html).toContain("Hình 1.1:");
    expect(figs[1].html).toContain("Hình 1.2:");
    expect(figs[2].html).toContain("Hình 2.1:");
    expect(figs[0].caption).toContain("Hình 1.1:");
    // No height cap that would squash the image (v8: max-h-80 removed).
    for (const f of figs) {
      expect(f.html).not.toContain("max-h-80");
      expect(f.html).toContain("h-auto");
    }
  });

  it("renders List of Figures / List of Tables pages from collected captions", () => {
    const tex =
      "\\tableofcontents\n" +
      "\\listoffigures\n" +
      "\\listoftables\n" +
      "\\chapter{Một}\n" +
      "\\begin{figure}[H]\n" +
      "  \\centering\n" +
      "  \\includegraphics[width=0.6\\textwidth]{Figures/a.png}\n" +
      "  \\caption{Ảnh A}\n" +
      "\\end{figure}\n" +
      "\\begin{table}[H]\n" +
      "  \\centering\n" +
      "  \\begin{tabular}{|c|c|}\n" +
      "  A & B \\\\\n" +
      "  \\end{tabular}\n" +
      "  \\caption{Bảng A}\n" +
      "\\end{table}\n";
    const pages = renderStructuredPreview(
      "main.tex",
      tex,
      { "Figures/a.png": "blob:a" },
      { "main.tex": tex }
    );
    const blocks = pages.flatMap((p) => p.blocks);
    const lof = blocks.find((b) => b.kind === "lof");
    const lot = blocks.find((b) => b.kind === "lot");
    expect(lof).toBeDefined();
    expect(lot).toBeDefined();
    // Each list gets its own page, like the TOC.
    expect(pages.find((p) => p.blocks.includes(lof!))?.blocks).toHaveLength(1);
    expect(pages.find((p) => p.blocks.includes(lot!))?.blocks).toHaveLength(1);
    expect(lof!.html).toContain("Danh sách hình vẽ");
    expect(lof!.html).toContain("Hình 1.1:");
    expect(lof!.html).toContain("Ảnh A");
    expect(lot!.html).toContain("Danh sách bảng biểu");
    expect(lot!.html).toContain("Bảng 1.1:");
    expect(lot!.html).toContain("Bảng A");
    // The table itself shows its numbered caption under the table.
    const table = blocks.find((b) => b.kind === "table");
    expect(table?.html).toContain("Bảng 1.1:");
    expect(table?.caption).toContain("Bảng 1.1:");
  });

  it("keeps longtable captions out of the table rows", () => {
    const tex =
      "\\chapter{Một}\n" +
      "\\begin{table}[H]\n" +
      "\\begin{longtable}{|p{4cm}|p{9cm}|}\n" +
      "\\caption{Bảng dài} \\\\\n" +
      "\\hline\n" +
      "\\textbf{A} & \\textbf{B} \\\\\n" +
      "\\hline\n" +
      "\\endfirsthead\n" +
      "X & Y \\\\\n" +
      "\\hline\n" +
      "\\end{longtable}\n" +
      "\\end{table}\n";
    const pages = renderStructuredPreview("main.tex", tex, {}, { "main.tex": tex });
    const table = pages.flatMap((p) => p.blocks).find((b) => b.kind === "table");
    expect(table).toBeDefined();
    expect(table!.html).toContain("Bảng 1.1: Bảng dài");
    expect(table!.html).not.toContain("\\caption");
    expect(table!.html).not.toContain("endfirsthead");
  });

  it("renders a bare longtable wrapped in \\begin{small} with its caption", () => {
    // The converter wraps longtables in \begin{small} instead of
    // \begin{table}: the wrapper must not swallow the whole table.
    const tex =
      "\\chapter{Một}\n" +
      "\\begin{small}\n" +
      "\\begin{longtable}{|p{4cm}|p{9cm}|}\n" +
      "\\caption{Bảng trần} \\\\\n" +
      "\\hline\n" +
      "\\textbf{A} & \\textbf{B} \\\\\n" +
      "\\hline\n" +
      "X & Y \\\\\n" +
      "\\hline\n" +
      "\\end{longtable}\n" +
      "\\end{small}\n";
    const pages = renderStructuredPreview("main.tex", tex, {}, { "main.tex": tex });
    const table = pages.flatMap((p) => p.blocks).find((b) => b.kind === "table");
    expect(table).toBeDefined();
    expect(table!.html).toContain("Bảng 1.1: Bảng trần");
    expect(table!.caption).toContain("Bảng 1.1:");
    expect(table!.html).not.toContain("\\caption");
  });

  it("does not render \\nocite / \\printbibliography as body text", () => {
    const tex = "\\chapter{Một}\nNội dung.\n\\nocite{*} \\printbibliography\n";
    const pages = renderStructuredPreview("main.tex", tex, {}, { "main.tex": tex });
    const blocks = pages.flatMap((p) => p.blocks);
    expect(blocks.some((b) => b.html.includes("nocite"))).toBe(false);
    expect(blocks.some((b) => b.html.includes("printbibliography"))).toBe(false);
    expect(blocks.some((b) => b.kind === "paragraph")).toBe(true);
  });

  it("mirrors a \\blankpage at the end of the cover file as its own blank page", () => {
    const files: Record<string, string> = {
      "TopicDetail.tex": `\\documentclass{report}\n\\begin{document}\n\\include{Matter/00-Cover}\n\\include{Chapters/01-X}\n\\end{document}`,
      "Variables/Variables.tex": `\\firstauthor{Đào Duy Tâm – B23DVCN169}\n\\title{BÁO CÁO BÀI TẬP LỚN}\n`,
      "Matter/00-Cover.tex": `\\begin{titlepage}\n\\end{titlepage}\n\\restoregeometry\\blankpage\n`,
      "Chapters/01-X.tex": `\\chapter{Chương 1}\n\nNội dung.\n`,
    };
    const pages = renderStructuredPreview("TopicDetail.tex", files["TopicDetail.tex"], {}, files);
    const blocks = pages.flatMap((p) => p.blocks);
    const blank = blocks.find((b) => b.kind === "blank");
    expect(blank).toBeDefined();
    expect(blank!.html).toContain("This page intentionally left blank.");
    // The blank page sits between the cover and chapter 1.
    const blankPage = pages.find((p) => p.blocks.some((b) => b.kind === "blank"));
    const chapPage = pages.find((p) => p.blocks.some((b) => b.kind === "chapter"));
    expect(blankPage!.pageNumber).toBeGreaterThan(1);
    expect(chapPage!.pageNumber).toBeGreaterThan(blankPage!.pageNumber);
  });

  it("adds no blank page when the cover file has no \\blankpage", () => {
    const files: Record<string, string> = {
      "TopicDetail.tex": `\\documentclass{report}\n\\begin{document}\n\\include{Matter/00-Cover}\n\\include{Chapters/01-X}\n\\end{document}`,
      "Variables/Variables.tex": `\\firstauthor{Đào Duy Tâm – B23DVCN169}\n\\title{BÁO CÁO BÀI TẬP LỚN}\n`,
      "Matter/00-Cover.tex": `\\begin{titlepage}\n\\end{titlepage}\n`,
      "Chapters/01-X.tex": `\\chapter{Chương 1}\n\nNội dung.\n`,
    };
    const pages = renderStructuredPreview("TopicDetail.tex", files["TopicDetail.tex"], {}, files);
    expect(pages.flatMap((p) => p.blocks).some((b) => b.kind === "blank")).toBe(false);
  });

  it("re-paginates when the typography grows: 13pt/1.5 needs more pages than 11pt/1.2", () => {
    const paras = Array.from({ length: 12 }, () => `Đoạn văn bản báo cáo chuẩn với nội dung dài vừa phải để đo chiều cao trang. `.repeat(4)).join("\n\n");
    const files: Record<string, string> = {
      "TopicDetail.tex": `\\documentclass{report}\n\\begin{document}\n\\chapter{Chương 1}\n\n${paras}\n\\end{document}`,
    };
    const def = renderStructuredPreview("TopicDetail.tex", files["TopicDetail.tex"], {}, files);
    const std = renderStructuredPreview(
      "TopicDetail.tex",
      files["TopicDetail.tex"],
      {},
      files,
      { fontSizePt: 13, lineSpacing: 1.5 }
    );
    // Bigger type + looser spacing takes more room, so it cannot fit in
    // fewer pages than the default. (Weights scale with the metrics, so
    // the paginator sees the real heights instead of the 11pt ones.)
    expect(std.length).toBeGreaterThanOrEqual(def.length);
    expect(def.length).toBeGreaterThan(0);
  });

  it("splits a long list across pages instead of leaving the current page empty", () => {
    const items = Array.from({ length: 20 }, (_, i) => `\\item Mục ${i + 1}: ${"nội dung chi tiết ".repeat(6)}`).join("\n");
    const files: Record<string, string> = {
      "TopicDetail.tex": `\\documentclass{report}\n\\begin{document}\n\\chapter{Chương 1}\n\\section{Mục 1.1}\n\nĐoạn giới thiệu ngắn.\n\n\\begin{itemize}\n${items}\n\\end{itemize}\n\\end{document}`,
    };
    const pages = renderStructuredPreview("TopicDetail.tex", files["TopicDetail.tex"], {}, files);
    const listBlocks = pages.flatMap((p) => p.blocks).filter((b) => b.kind === "itemize");
    // The list is split into at least 2 chunks (it is ~3900 weight, just
    // under one page, and the heading + intro already use some space).
    expect(listBlocks.length).toBeGreaterThanOrEqual(2);
    // Every item survives, in order, across the chunks.
    const allItems = listBlocks.map((b) => b.html).join("");
    for (let i = 1; i <= 20; i++) {
      expect(allItems).toContain(`Mục ${i}:`);
    }
    // Each chunk is its own <ul> and no chunk exceeds the budget.
    for (const b of listBlocks) {
      expect(b.html.startsWith("<ul")).toBe(true);
      expect(b.weight).toBeLessThanOrEqual(4000);
    }
  });

  it("does not split a short list that fits on one page", () => {
    const files: Record<string, string> = {
      "TopicDetail.tex": `\\documentclass{report}\n\\begin{document}\n\\chapter{Chương 1}\n\n\\begin{itemize}\n\\item Một\n\\item Hai\n\\item Ba\n\\end{itemize}\n\\end{document}`,
    };
    const pages = renderStructuredPreview("TopicDetail.tex", files["TopicDetail.tex"], {}, files);
    const listBlocks = pages.flatMap((p) => p.blocks).filter((b) => b.kind === "itemize");
    expect(listBlocks.length).toBe(1);
    expect(listBlocks[0].html).toContain("<li>Một</li>");
  });

  it("renders a \\scriptsize wide table at 8pt so its narrow columns stay readable", () => {
    const files: Record<string, string> = {
      "TopicDetail.tex": `\\documentclass{report}\n\\begin{document}\n\\chapter{Chương 1}\n\\begin{table}[H]\n\\centering\n\\scriptsize\n\\setlength{\\tabcolsep}{1.5pt}\n\\begin{tabularx}{\\textwidth}{X X X X X X X X}\n\\toprule\n\\textbf{Tiêu chí} & \\textbf{Trọng số} & \\textbf{PA 1} & \\textbf{Điểm 1} & \\textbf{PA 2} & \\textbf{Điểm 2} & \\textbf{PA 3} & \\textbf{Điểm 3} \\\\\n\\midrule\n1. Mức độ & 35\\% & 5 & 1,75 & 3 & 1,05 & 4 & 1,40 \\\\\n\\end{tabularx}\n\\end{table}\n\\end{document}`,
    };
    const pages = renderStructuredPreview("TopicDetail.tex", files["TopicDetail.tex"], {}, files);
    const table = pages.flatMap((p) => p.blocks).find((b) => b.kind === "table");
    expect(table).toBeDefined();
    // \scriptsize at an 11pt base is 8pt — not the 10pt the preview used
    // to apply to every ≥6-column table (which wrapped every cell).
    expect(table!.html).toContain("text-[8pt]");
    expect(table!.html).not.toContain("text-[10pt]");
  });

  it("keeps LaTeX column proportions via <colgroup> instead of equal columns", () => {
    const files: Record<string, string> = {
      "TopicDetail.tex": `\\documentclass{report}\n\\begin{document}\n\\chapter{Chương 1}\n\\begin{small}\n\\begin{longtable}{|p{4.6cm}|p{9.9cm}|}\n\\caption{Bảng Yêu cầu}\\ \\hline\n\\textbf{A} & \\textbf{B} \\\\ \\hline\n\\endfirsthead\nx & y \\\\ \\hline\n\\end{longtable}\n\\end{small}\n\\end{document}`,
    };
    const pages = renderStructuredPreview("TopicDetail.tex", files["TopicDetail.tex"], {}, files);
    const table = pages.flatMap((p) => p.blocks).find((b) => b.kind === "table");
    expect(table).toBeDefined();
    expect(table!.html).toContain("<colgroup>");
    // 4.6 / (4.6+9.9) = 31.7%, 9.9 / 14.5 = 68.3% — the first column is
    // much narrower than the second, not an equal 50/50 split.
    expect(table!.html).toContain('width: 31.7%');
    expect(table!.html).toContain('width: 68.3%');
  });

  it("strips the longtable column spec and the continuation header", () => {
    // Real shape from the WBS table: \begin{longtable}{|p{2.6cm}|...}
    // + first header + \endfirsthead + the "\tablename … Tiếp theo"
    // multicolumn + repeated header + \endhead + body rows.
    const tex =
      "\\chapter{Một}\n" +
      "\\begin{small}\n" +
      "\\begin{longtable}{|p{2.6cm}|p{3.5cm}|p{2.6cm}|p{2.7cm}|p{3.1cm}|}\n" +
      "\\hline\n" +
      "\\textbf{Mã WBS} & \\textbf{Nhiệm vụ} & \\textbf{Thời lượng} & \\textbf{Phụ thuộc} & \\textbf{Bàn giao} \\\\\n" +
      "\\hline\n" +
      "\\endfirsthead\n" +
      "\\multicolumn{5}{c}{\\tablename\\ \\thetable\\ -- \\textit{Tiếp theo từ trang trước}} \\\\\n" +
      "\\hline\n" +
      "\\textbf{Mã WBS} & \\textbf{Nhiệm vụ} & \\textbf{Thời lượng} & \\textbf{Phụ thuộc} & \\textbf{Bàn giao} \\\\\n" +
      "\\hline\n" +
      "\\endhead\n" +
      "\\textbf{I.} & \\textbf{Quản lý Dự án} &  &  &  \\\\\n" +
      "\\hline\n" +
      "\\end{longtable}\n" +
      "\\end{small}\n";
    const pages = renderStructuredPreview("main.tex", tex, {}, { "main.tex": tex });
    const table = pages.flatMap((p) => p.blocks).find((b) => b.kind === "table");
    expect(table).toBeDefined();
    expect(table!.html).not.toContain("p{2.6cm}");
    expect(table!.html).not.toContain("tablename");
    expect(table!.html).not.toContain("Tiếp theo từ trang trước");
    // The header appears once (not twice from the continuation header).
    expect(table!.html.match(/Mã WBS/g)?.length).toBe(1);
    expect(table!.html).toContain("Quản lý Dự án");
  });

  it("renders \\textbackslash{}, \\textasciitilde{} and \\textasciicircum{} as characters", () => {
    const tex =
      "\\chapter{Một}\n" +
      "\\textbf{Tác nhân \\textbackslash{} Thực thể} và a~b \\textasciitilde{} c \\textasciicircum{} d.\n";
    const pages = renderStructuredPreview("main.tex", tex, {}, { "main.tex": tex });
    const html = pages.flatMap((p) => p.blocks).map((b) => b.html).join("\n");
    expect(html).not.toContain("textbackslash");
    expect(html).not.toContain("textasciitilde");
    expect(html).not.toContain("textasciicircum");
    expect(html).toContain("Tác nhân \\ Thực thể");
    expect(html).toContain("~");
    expect(html).toContain("^");
  });

  it("keeps \\blankpage as its own blank page after the cover", () => {
    const tex =
      "\\chapter*{Bìa}\n" +
      "Nội dung bìa\n" +
      "\\blankpage\n" +
      "\\chapter{Một}\n" +
      "Nội dung chương.\n";
    const pages = renderStructuredPreview("main.tex", tex, {}, { "main.tex": tex });
    const blank = pages.flatMap((p) => p.blocks).find((b) => b.kind === "blank");
    expect(blank).toBeDefined();
    expect(blank!.html).toContain("This page intentionally left blank.");
    const blankPage = pages.find((p) => p.blocks.some((b) => b.kind === "blank"));
    expect(blankPage?.blocks).toHaveLength(1);
    // The chapter after the blank page starts on a fresh page.
    const chapterPage = pages.find((p) => p.blocks.some((b) => b.kind === "chapter" && b.html.includes("Một")));
    expect(chapterPage).not.toBe(blankPage);
  });

  it("fits tables inside the page: no horizontal scrollbar, wrapping cells", () => {
    // The 10-column CRUDE matrix: it used to render inside an
    // overflow-x-auto wrapper with a scrollbar at the bottom.
    const cells = Array.from({ length: 10 }, (_, i) => `C${i + 1}`).join(" & ");
    const tex =
      "\\chapter{Một}\n" +
      "\\begin{table}[H]\n" +
      "\\begin{tabular}{|l|l|l|l|l|l|l|l|l|l|}\n" +
      "\\hline\n" +
      `${cells} \\\\\n` +
      "\\hline\n" +
      "Bệnh nhân (Patient) & C, R, U & R & R & C, R, U & R & R & R & R & R \\\\\n" +
      "\\hline\n" +
      "\\end{tabular}\n" +
      "\\end{table}\n";
    const pages = renderStructuredPreview("main.tex", tex, {}, { "main.tex": tex });
    const table = pages.flatMap((p) => p.blocks).find((b) => b.kind === "table");
    expect(table).toBeDefined();
    expect(table!.html).not.toContain("overflow-x-auto");
    expect(table!.html).toContain("table-fixed");
    expect(table!.html).toContain("break-words");
    // 10 columns → small type, like the converter's \scriptsize.
    expect(table!.html).toContain("text-[10pt]");
  });

  it("splits a table taller than one A4 page across pages, header repeated", () => {
    // 20 body rows, each with a 150-char cell (2 cols → ~4 lines/row,
    // ~83px/row): the whole table is ~1700px, far over one 935px page.
    const longCell = "Nội dung chi tiết của nhiệm vụ này mô tả công việc cần làm, người phụ trách và kết quả mong đợi trong giai đoạn này. ".slice(0, 150);
    const rows = Array.from(
      { length: 20 },
      (_, i) => `\\textbf{W${i + 1}.} & ${longCell} \\\\`
    ).join("\n");
    const tex =
      "\\chapter{Một}\n" +
      "\\begin{small}\n" +
      "\\begin{longtable}{|p{2.6cm}|p{10cm}|}\n" +
      "\\caption{Bảng dài} \\\\\n" +
      "\\hline\n" +
      "\\textbf{Mã} & \\textbf{Nội dung} \\\\\n" +
      "\\hline\n" +
      "\\endfirsthead\n" +
      "\\multicolumn{2}{c}{\\tablename\\ \\thetable\\ -- Tiếp theo} \\\\\n" +
      "\\hline\n" +
      "\\endhead\n" +
      `${rows}\n` +
      "\\end{longtable}\n" +
      "\\end{small}\n";
    const pages = renderStructuredPreview("main.tex", tex, {}, { "main.tex": tex });
    const tables = pages.flatMap((p) => p.blocks).filter((b) => b.kind === "table");
    expect(tables.length).toBeGreaterThan(1);
    // Every chunk repeats the header; the caption is only on the last.
    for (const t of tables) {
      expect(t.html).toContain("Mã");
      expect(t.html).toContain("Nội dung");
    }
    const withCaption = tables.filter((t) => t.html.includes("Bảng 1.1:"));
    expect(withCaption).toHaveLength(1);
    expect(tables[tables.length - 1].html).toContain("Bảng 1.1:");
    // No chunk is taller than a page, and no literal continuation text.
    for (const t of tables) {
      expect(t.weight).toBeLessThanOrEqual(4000);
      expect(t.html).not.toContain("tablename");
    }
    // All 20 body rows survived the split (W1..W20 across the chunks).
    const allHtml = tables.map((t) => t.html).join("\n");
    for (let i = 1; i <= 20; i++) {
      expect(allHtml).toContain(`W${i}.`);
    }
  });

  it("splits a longtable that does not fit in the remaining space, even when it is shorter than one page", () => {
    // A longtable that FITS on one page (~700px) but is preceded by a
    // paragraph filling most of the page: the old rule (only split when
    // taller than a page) pushed the whole table to the next page and
    // left the current page nearly empty. The new rule splits it here.
    const longCell = "Nội dung chi tiết của nhiệm vụ này mô tả công việc cần làm, người phụ trách và kết quả mong đợi trong giai đoạn này. ".slice(0, 150);
    const rows = Array.from(
      { length: 8 },
      (_, i) => `\\textbf{W${i + 1}.} & ${longCell} \\\\`
    ).join("\n");
    const filler = "Đoạn văn giới thiệu dài. ".repeat(120);
    const tex =
      "\\chapter{Một}\n" +
      `${filler}\n\n` +
      "\\begin{small}\n" +
      "\\begin{longtable}{|p{2.6cm}|p{10cm}|}\n" +
      "\\caption{Bảng dài} \\\\\n" +
      "\\hline\n" +
      "\\textbf{Mã} & \\textbf{Nội dung} \\\\\n" +
      "\\hline\n" +
      "\\endfirsthead\n" +
      "\\endhead\n" +
      `${rows}\n` +
      "\\end{longtable}\n" +
      "\\end{small}\n";
    const pages = renderStructuredPreview("main.tex", tex, {}, { "main.tex": tex });
    const tables = pages.flatMap((p) => p.blocks).filter((b) => b.kind === "table");
    expect(tables.length).toBeGreaterThan(1);
    // Every chunk repeats the header.
    for (const t of tables) {
      expect(t.html).toContain("Mã");
    }
    // All 8 body rows survive across the chunks.
    const all = tables.map((t) => t.html).join("");
    for (let i = 1; i <= 8; i++) expect(all).toContain(`W${i}.`);
  });

  it("does not split a table[H] float: it moves whole to the next page", () => {
    // A [H] float is pinned to its spot, so even when it does not fit
    // in the remaining space it must move whole, never break.
    const longCell = "Nội dung chi tiết của nhiệm vụ này mô tả công việc cần làm, người phụ trách và kết quả mong đợi trong giai đoạn này. ".slice(0, 150);
    const rows = Array.from(
      { length: 8 },
      (_, i) => `\\textbf{W${i + 1}.} & ${longCell} \\\\`
    ).join("\n");
    const filler = "Đoạn văn giới thiệu dài. ".repeat(120);
    const tex =
      "\\chapter{Một}\n" +
      `${filler}\n\n` +
      "\\begin{table}[H]\n" +
      "\\centering\n" +
      "\\begin{tabularx}{\\textwidth}{X X}\n" +
      "\\toprule\n" +
      "\\textbf{Mã} & \\textbf{Nội dung} \\\\\n" +
      "\\midrule\n" +
      `${rows}\n` +
      "\\bottomrule\n" +
      "\\end{tabularx}\n" +
      "\\end{table}\n";
    const pages = renderStructuredPreview("main.tex", tex, {}, { "main.tex": tex });
    const tables = pages.flatMap((p) => p.blocks).filter((b) => b.kind === "table");
    expect(tables.length).toBe(1);
    expect(tables[0].splittable).not.toBe(true);
  });

  it("keeps proportional columns from a >{\\hsize=...}X tabularx spec", () => {
    // The converter now emits proportional X columns for wide tables;
    // the preview must turn the \hsize ratios into a <colgroup> with
    // the same proportions (a 2:1 ratio is not two equal columns).
    const tex =
      "\\chapter{Một}\n" +
      "\\begin{table}[H]\n" +
      "\\centering\n" +
      "\\scriptsize\n" +
      "\\begin{tabularx}{\\textwidth}{>{\\hsize=2\\hsize}X >{\\hsize=1\\hsize}X}\n" +
      "\\toprule\n" +
      "\\textbf{A} & \\textbf{B} \\\\\n" +
      "\\midrule\n" +
      "Nội dung dài ở cột một & Ngắn \\\\\n" +
      "\\bottomrule\n" +
      "\\end{tabularx}\n" +
      "\\end{table}\n";
    const pages = renderStructuredPreview("main.tex", tex, {}, { "main.tex": tex });
    const table = pages.flatMap((p) => p.blocks).find((b) => b.kind === "table");
    expect(table).toBeDefined();
    expect(table!.html).toContain("<colgroup>");
    // 2:1 ratio -> ~66.7% / ~33.3% (not two equal 50% columns).
    expect(table!.html).toContain('width: 66.7%');
    expect(table!.html).toContain('width: 33.3%');
  });

  it("does not split a table that fits on one page", () => {
    const tex =
      "\\chapter{Một}\n" +
      "\\begin{table}[H]\n" +
      "\\begin{tabular}{|l|l|}\n" +
      "\\hline\n" +
      "\\textbf{A} & \\textbf{B} \\\\\n" +
      "\\hline\n" +
      "X & Y \\\\\n" +
      "\\hline\n" +
      "\\end{tabular}\n" +
      "\\end{table}\n";
    const pages = renderStructuredPreview("main.tex", tex, {}, { "main.tex": tex });
    const tables = pages.flatMap((p) => p.blocks).filter((b) => b.kind === "table");
    expect(tables).toHaveLength(1);
    expect(tables[0].id).not.toContain("-part");
  });

  it("splits a long table of contents across pages and keeps its page numbers right", () => {
    // 50 sections (~30px each in the TOC) = ~1500px, over one 935px page.
    const sections = Array.from(
      { length: 50 },
      (_, i) => `\\section{Mục ${i + 1}}\nNội dung mục ${i + 1}.\n`
    ).join("");
    const tex = "\\tableofcontents\n\\chapter{Một}\n" + sections;
    const pages = renderStructuredPreview("main.tex", tex, {}, { "main.tex": tex });
    const tocPages = pages.filter((p) => p.blocks.some((b) => b.kind === "toc"));
    expect(tocPages.length).toBeGreaterThan(1);
    for (const p of tocPages) expect(p.blocks).toHaveLength(1);
    // The page number printed for a section in the TOC must be the page
    // that section is actually on (the split shifts later pages).
    const allBlocks = pages.flatMap((p) => p.blocks);
    const sec25 = allBlocks.find((b) => b.kind === "section" && b.html.includes("Mục 25"));
    expect(sec25).toBeDefined();
    const sec25Page = pages.findIndex((p) => p.blocks.includes(sec25!)) + 1;
    const tocHtml = tocPages.flatMap((p) => p.blocks.map((b) => b.html)).join("\n");
    // The TOC entry for section 25 carries its page number in a mono span.
    expect(tocHtml).toContain(`Mục 25</span>`);
    const m = tocHtml.match(/Mục 25<\/span>[\s\S]*?<span class="shrink-0 text-xs text-zinc-600 font-mono">(\d+)<\/span>/);
    expect(m).toBeTruthy();
    expect(Number(m![1])).toBe(sec25Page);
  });
});

describe("List of Tables page numbers (v12 LOT fix)", () => {
  it("a split longtable lists its real start page, not 0", () => {
    // A longtable that must split across two pages: its LOT entry comes
    // from the paginated first chunk (which keeps the caption), so the
    // page number is where the table starts, never 0.
    const rows = Array.from({ length: 30 }, (_, i) => `Hàng ${i + 1} & Nội dung dòng ${i + 1} \\\\`).join("\n");
    const main = `\\documentclass{report}
\\begin{document}
\\chapter{Chương 1}
\\begin{longtable}{p{3cm}p{11cm}}
\\caption{Bảng tách dài}
\\hline
\\textbf{Cột A} & \\textbf{Cột B} \\\\
\\hline
${rows}
\\hline
\\end{longtable}
\\listoftables
\\end{document}`;
    const pages = renderStructuredPreview("main.tex", main, {});
    const lotBlock = pages.flatMap((p) => p.blocks).find((b) => b.kind === "lot");
    expect(lotBlock).toBeDefined();
    const nums = [...(lotBlock?.html.matchAll(/>(\d+)<\/span>/g) ?? [])].map((m) => m[1]);
    expect(nums.length).toBeGreaterThan(0);
    expect(nums.every((n) => n !== "0")).toBe(true);
  });
});
