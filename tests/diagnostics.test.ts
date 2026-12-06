import { describe, it, expect } from "vitest";
import { analyzeLatexProject } from "@/lib/preview/diagnostics";

describe("LaTeX project diagnostics", () => {
  it("reports zero errors on a valid multi-file project", () => {
    const files: Record<string, string> = {
      "TopicDetail.tex": `
\\documentclass{report}
\\begin{document}
\\include{Chapters/01-Intro}
\\end{document}
`,
      "Chapters/01-Intro.tex": `
\\chapter{Giới thiệu}
Đoạn văn \\textbf{hợp lệ} với công thức $x^2 + y^2$.
\\includegraphics{Figures/fig-01.png}
`,
    };
    const diags = analyzeLatexProject("TopicDetail.tex", files, new Set(["Figures/fig-01.png"]));
    expect(diags).toEqual([]);
  });

  it("detects missing \\include files, missing \\includegraphics, unclosed environments, and unbalanced braces", () => {
    const files: Record<string, string> = {
      "TopicDetail.tex": `
\\begin{document}
\\include{Chapters/01-Missing}
\\end{document}
`,
      "Chapters/02-Broken.tex": `
\\chapter{Lỗi
\\begin{itemize}
\\item Thiếu end
\\includegraphics{Figures/not-found.png}
`,
    };
    const diags = analyzeLatexProject("TopicDetail.tex", files, new Set());
    expect(diags.some((d) => d.file === "TopicDetail.tex" && d.message.includes("01-Missing"))).toBe(true);
    expect(diags.some((d) => d.file === "Chapters/02-Broken.tex" && d.message.includes("itemize"))).toBe(true);
    expect(diags.some((d) => d.file === "Chapters/02-Broken.tex" && d.message.includes("not-found.png"))).toBe(true);
    expect(diags.some((d) => d.file === "Chapters/02-Broken.tex" && d.message.includes("ngoặc nhọn"))).toBe(true);
  });

  it("warns when the same chapter title appears in two files (TOC duplicated as chapters)", () => {
    const files: Record<string, string> = {
      "TopicDetail.tex": `
\\begin{document}
\\include{Chapters/01-Part1}
\\include{Chapters/02-Part1Dup}
\\end{document}
`,
      "Chapters/01-Part1.tex": "\\chapter{GIAI ĐOẠN LẬP KẾ HOẠCH}\nNội dung.\n",
      "Chapters/02-Part1Dup.tex": "\\chapter{GIAI ĐOẠN LẬP KẾ HOẠCH}\nNội dung trùng.\n",
    };
    const diags = analyzeLatexProject("TopicDetail.tex", files, new Set());
    expect(
      diags.some((d) => d.severity === "warning" && d.message.includes("giai đoạn lập kế hoạch"))
    ).toBe(true);
  });
});
