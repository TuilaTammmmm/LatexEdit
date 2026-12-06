import { describe, it, expect } from "vitest";
import {
  patchSourceSlice,
  insertAfterSourceSpan,
  moveBlockWithinFile,
  parseImageBlockOptions,
  updateImageBlockLatex,
  tokenizeInlineLatex,
  serializeInlineNodesToLatex,
  buildBlockLatex,
} from "@/lib/preview/latex-patcher";
import type { PreviewBlock, SourceSpan } from "@/lib/preview/latex-to-html";

function span(file: string, start: number, end: number): SourceSpan {
  return {
    file,
    startOffset: start,
    endOffset: end,
    startLine: 1,
    endLine: 1,
  };
}

function block(
  id: string,
  file: string,
  start: number,
  end: number,
  kind: PreviewBlock["kind"]
): PreviewBlock {
  return {
    id,
    kind,
    editable: true,
    html: "",
    weight: 100,
    source: span(file, start, end),
    rawLatex: "",
  };
}

describe("patchSourceSlice", () => {
  it("succeeds when expectedRaw matches and returns null when stale", () => {
    const content = "\\chapter{Mở đầu}\n\nĐoạn văn cũ.\n";
    const s = span("Chapters/01.tex", 18, 30);
    expect(content.slice(s.startOffset, s.endOffset)).toBe("Đoạn văn cũ.");
    expect(patchSourceSlice(content, s, "Đoạn văn cũ.", "Đoạn văn mới.")).toBe(
      "\\chapter{Mở đầu}\n\nĐoạn văn mới.\n"
    );
    expect(patchSourceSlice(content, s, "Đoạn văn khác.", "Đoạn văn mới.")).toBeNull();
  });
});

describe("tokenizeInlineLatex / serializeInlineNodesToLatex", () => {
  it("round-trips protected math, refs, cites, nested formatting and escaped chars", () => {
    const cases = [
      "$x^2$",
      "$x + y$",
      "\\ref{fig:1}",
      "\\cite{key}",
      "\\textbf{quan trọng}",
      "\\textbf{\\textit{lồng nhau}}",
      "50\\%",
      "Giá \\$100 và 50\\% giảm.",
      "Công thức $x^2$ và \\textbf{chú ý} cuối.",
    ];
    for (const x of cases) {
      expect(serializeInlineNodesToLatex(tokenizeInlineLatex(x))).toBe(x);
    }
  });

  it("escapes $ and % typed as plain text while keeping protected chips raw", () => {
    const nodes = tokenizeInlineLatex("Giá $100 và 50% giảm, còn $x^2$ giữ nguyên.");
    const out = serializeInlineNodesToLatex(nodes);
    expect(out).toBe("Giá \\$100 và 50\\% giảm, còn $x^2$ giữ nguyên.");
    const math = nodes.find((n) => n.type === "protected");
    expect(math).toEqual({ type: "protected", raw: "$x^2$", label: "$x^2$" });
  });
});

describe("updateImageBlockLatex", () => {
  it("updates width, switches alignment, and updates caption in a figure", () => {
    const raw =
      "\\begin{figure}[H]\n  \\centering\n  \\includegraphics[width=0.8\\textwidth]{Figures/a.png}\n  \\caption{Ảnh A}\n\\end{figure}";
    const resized = updateImageBlockLatex(raw, { widthRatio: 0.45 });
    expect(resized).toContain("width=0.45\\textwidth");
    expect(resized).not.toContain("width=0.8\\textwidth");

    const right = updateImageBlockLatex(raw, { align: "right" });
    expect(right).toContain("\\raggedleft");
    expect(right).not.toContain("\\centering");

    const left = updateImageBlockLatex(right, { align: "left" });
    expect(left).toContain("\\raggedright");
    expect(left).not.toContain("\\raggedleft");

    const captioned = updateImageBlockLatex(raw, { caption: "Ảnh B mới" });
    expect(captioned).toContain("\\caption{Ảnh B mới}");
    expect(captioned).not.toContain("Ảnh A");
  });

  it("upgrades a standalone \\includegraphics to a figure when a caption is added", () => {
    const raw = "\\includegraphics{Figures/b.png}";
    const upgraded = updateImageBlockLatex(raw, { caption: "Ảnh B" });
    expect(upgraded).toContain("\\begin{figure}[htbp]");
    expect(upgraded).toContain("\\includegraphics[width=0.9\\textwidth]{Figures/b.png}");
    expect(upgraded).toContain("\\caption{Ảnh B}");
    expect(upgraded).toContain("\\end{figure}");

    const withFloat = updateImageBlockLatex(raw, { caption: "Ảnh B" }, { floatPlacement: "H" });
    expect(withFloat).toContain("\\begin{figure}[H]");
  });

  it("parses image options from figure and standalone blocks", () => {
    const opts = parseImageBlockOptions(
      "\\begin{figure}[H]\n  \\raggedleft\n  \\includegraphics[width=0.6\\textwidth]{Figures/a.png}\n  \\caption{Ảnh A}\n\\end{figure}"
    );
    expect(opts).toEqual({
      path: "Figures/a.png",
      widthRatio: 0.6,
      widthRaw: undefined,
      align: "right",
      caption: "Ảnh A",
      isFigure: true,
    });
    expect(parseImageBlockOptions("\\includegraphics{Figures/b.png}").isFigure).toBe(false);
  });
});

describe("moveBlockWithinFile", () => {
  const content = "Đoạn một.\n\nĐoạn hai.\n\nĐoạn ba.\n";
  const blocks = [
    block("b1", "Chapters/01.tex", 0, 9, "paragraph"),
    block("b2", "Chapters/01.tex", 11, 20, "paragraph"),
    block("b3", "Chapters/01.tex", 22, 30, "paragraph"),
  ];

  it("swaps adjacent blocks within the same file, keeping blank-line separators", () => {
    expect(moveBlockWithinFile(content, blocks, "b2", "up")).toBe(
      "Đoạn hai.\n\nĐoạn một.\n\nĐoạn ba.\n"
    );
    expect(moveBlockWithinFile(content, blocks, "b2", "down")).toBe(
      "Đoạn một.\n\nĐoạn ba.\n\nĐoạn hai.\n"
    );
  });

  it("returns null at boundaries, for headings, and for cross-file blocks", () => {
    expect(moveBlockWithinFile(content, blocks, "b1", "up")).toBeNull();
    expect(moveBlockWithinFile(content, blocks, "b3", "down")).toBeNull();
    const heading = block("h1", "Chapters/01.tex", 0, 10, "chapter");
    expect(moveBlockWithinFile(content, [heading, blocks[1]], "h1", "down")).toBeNull();
    const otherFile = block("x1", "Chapters/02.tex", 0, 10, "paragraph");
    expect(moveBlockWithinFile(content, [blocks[0], otherFile], "b1", "down")).toBeNull();
  });
});

describe("insertAfterSourceSpan", () => {
  it("inserts after the span with blank-line separation, before \\end{document} when last", () => {
    const content = "Đoạn một.\n\nĐoạn hai.\n";
    const s = span("Chapters/01.tex", 0, 9);
    expect(insertAfterSourceSpan(content, s, "Đoạn mới.")).toBe(
      "Đoạn một.\n\nĐoạn mới.\n\nĐoạn hai.\n"
    );

    const doc = "\\begin{document}\nĐoạn một.\n\\end{document}\n";
    const s2 = span("main.tex", 17, 26);
    expect(doc.slice(s2.startOffset, s2.endOffset)).toBe("Đoạn một.");
    expect(insertAfterSourceSpan(doc, s2, "Đoạn mới.")).toBe(
      "\\begin{document}\nĐoạn một.\n\nĐoạn mới.\n\n\\end{document}\n"
    );
  });
});

describe("buildBlockLatex", () => {
  it("builds paragraph, section, list and figure blocks", () => {
    expect(buildBlockLatex("paragraph", "Nội dung.")).toBe("Nội dung.");
    expect(buildBlockLatex("section", "Tiêu đề")).toBe("\\section{Tiêu đề}");
    expect(buildBlockLatex("itemize", "Mục A\nMục B")).toBe(
      "\\begin{itemize}\n\\item Mục A\n\\item Mục B\n\\end{itemize}"
    );
    expect(
      buildBlockLatex("figure", "", { imagePath: "Figures/a.png", caption: "Ảnh A" })
    ).toContain("\\includegraphics[width=0.9\\textwidth]{Figures/a.png}");
  });
});
