import { describe, it, expect } from "vitest";
import { renderLatexPages, renderLatexPreview, renderStructuredPreview } from "@/lib/preview/latex-to-html";

describe("LaTeX-to-HTML & KaTeX previewer", () => {
  it("renders headings, bold/italic formatting, and escapes raw HTML to prevent XSS", () => {
    const tex = `
\\chapter{Khảo sát}
\\section{Mục tiêu}
Đoạn văn \\textbf{quan trọng} và \\textit{lưu ý} <script>alert(1)</script>.
`;
    const html = renderLatexPreview(tex, {});
    expect(html).toContain("<h1");
    expect(html).toContain("Khảo sát");
    expect(html).toContain("<h2");
    expect(html).toContain("Mục tiêu");
    expect(html).toContain("<strong>quan trọng</strong>");
    expect(html).toContain("<em>lưu ý</em>");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("renders inline and display math using KaTeX without throwing on invalid math", () => {
    const tex = `
Công thức $x^2 + y^2 = z^2$ và:
\\[
  \\frac{a}{b}
\\]
Và lỗi cú pháp $\\unknowncommand{$ vẫn không crash.
`;
    const html = renderLatexPreview(tex, {});
    expect(html).toContain("katex");
    expect(html).toContain("vẫn không crash");
  });

  it("renders itemize, enumerate, tables, and resolves \\includegraphics from assetUrlMap", () => {
    const tex = `
\\begin{itemize}
  \\item Mục A
  \\item Mục B
\\end{itemize}
\\begin{figure}[H]
  \\centering
  \\includegraphics[width=0.8\\textwidth]{Figures/fig-01.png}
  \\caption{Sơ đồ kiến trúc}
\\end{figure}
\\begin{tabularx}{\\textwidth}{X X}
\\toprule
Cột 1 & Cột 2 \\\\
\\midrule
Dòng 1 & Giá trị \\\\
\\bottomrule
\\end{tabularx}
`;
    const html = renderLatexPreview(tex, {
      "Figures/fig-01.png": "blob:http://localhost:3000/123",
    });

    expect(html).toContain("<ul");
    expect(html).toContain("<li>Mục A</li>");
    expect(html).toContain('src="blob:http://localhost:3000/123"');
    expect(html).toContain("Sơ đồ kiến trúc");
    expect(html).toContain("<table");
    expect(html).toContain("Cột 1");
    expect(html).toContain("Giá trị");
  });

  it("resolves \\include directives and strips preamble noise when previewing main.tex", () => {
    const mainTex = `
\\documentclass[12pt,a4paper]{report}
\\usepackage[utf8]{vietnam}
\\begin{document}
\\include{Chapters/01-Intro}
\\end{document}
`;
    const html = renderLatexPreview(
      mainTex,
      {},
      { "Chapters/01-Intro.tex": "\\chapter{Mở đầu}\n\nNội dung chương 1." }
    );
    expect(html).not.toContain("\\documentclass");
    expect(html).toContain("Mở đầu");
    expect(html).toContain("Nội dung chương 1.");
  });

  it("splits chapters and \\newpage into distinct pages via renderLatexPages", () => {
    const tex = `
\\chapter{Chương 1}
Nội dung 1.
\\chapter{Chương 2}
Nội dung 2.
`;
    const pages = renderLatexPages(tex, {});
    expect(pages).toHaveLength(2);
    expect(pages[0]).toContain("Chương 1");
    expect(pages[1]).toContain("Chương 2");
  });

  it("does not split table cells on escaped \\& and generates clickable TOC hyperlinks", () => {
    const tex = `
\\tableofcontents
\\chapter{Phần một}
\\begin{tabularx}{\\textwidth}{X X}
\\toprule
Mục & Nội dung \\\\
\\midrule
1 & Tiếp đón \\& đặt lịch \\\\
\\bottomrule
\\end{tabularx}
`;
    const pages = renderLatexPages(tex, {});
    expect(pages.length).toBeGreaterThanOrEqual(2);
    // TOC page contains clickable anchor to chapter
    expect(pages[0]).toContain('href="#toc-heading-0"');
    expect(pages[0]).toContain("1. Phần một");
    // Table row has exactly 2 <td> cells (not split on \&)
    const tdMatches = pages[1].match(/<td/g) ?? [];
    expect(tdMatches).toHaveLength(2);
    expect(pages[1]).toContain("Tiếp đón &amp; đặt lịch");
  });
});

describe("\\lstset / \\lstdefinestyle never leak into the preview", () => {
  // The exact preamble of the user's Latex_Template (TopicDetail.tex):
  // both commands close their brace on its own line here, and the old
  // regexes handled that — but a template that closes on the same line as
  // the last option ("breaklines=true }") leaked the whole body into the
  // preview as a paragraph on page 1 ("{ basicstyle=\\ttfamily...").
  const templatePreamble = `
\\documentclass[en]{IPLeiriaThesis}
\\usepackage{listings}
\\lstset{
    basicstyle=\\ttfamily\\footnotesize,
    backgroundcolor=\\color{gray!3},
    frame=single,
    rulecolor=\\color{gray!30},
    numbers=left,
    breaklines=true,
    breakatwhitespace=false
}
\\lstdefinestyle{terminal}{
    basicstyle=\\ttfamily\\footnotesize,
    backgroundcolor=\\color{gray!5},
    frame=single,
    rulecolor=\\color{gray!30},
    numbers=none,
    breaklines=true
}
\\begin{document}
\\chapter{Khảo sát}
Nội dung.
\\end{document}
`;

  const sameLineClosePreamble = `
\\documentclass[en]{IPLeiriaThesis}
\\usepackage{listings}
\\lstset{
    basicstyle=\\ttfamily\\footnotesize,
    backgroundcolor=\\color{gray!3},
    frame=single,
    rulecolor=\\color{gray!30},
    numbers=none, breaklines=true }
\\lstdefinestyle{terminal}{ basicstyle=\\ttfamily\\footnotesize, backgroundcolor=\\color{gray!5}, frame=single, rulecolor=\\color{gray!50}, numbers=none, breaklines=true }
\\begin{document}
\\chapter{Khảo sát}
Nội dung.
\\end{document}
`;

  it("legacy path: strips both commands in the template's own format", () => {
    const html = renderLatexPreview(templatePreamble, {});
    expect(html).not.toContain("basicstyle");
    expect(html).not.toContain("lstset");
    expect(html).not.toContain("gray!5");
    expect(html).toContain("Khảo sát");
    expect(html).toContain("Nội dung.");
  });

  it("legacy path: strips both commands when the brace closes on the same line", () => {
    const html = renderLatexPreview(sameLineClosePreamble, {});
    expect(html).not.toContain("basicstyle");
    expect(html).not.toContain("lstset");
    expect(html).not.toContain("gray!5");
    expect(html).not.toContain("gray!50");
    expect(html).toContain("Khảo sát");
  });

  it("structured path: \\lstdefinestyle body is not a paragraph", () => {
    const pages = renderStructuredPreview(
      "main.tex",
      sameLineClosePreamble,
      {},
      { "main.tex": sameLineClosePreamble }
    );
    const allHtml = pages.flatMap((p) => p.blocks.map((b) => b.html)).join("\n");
    expect(allHtml).not.toContain("basicstyle");
    expect(allHtml).not.toContain("gray!5");
    expect(allHtml).toContain("Khảo sát");
  });
});
