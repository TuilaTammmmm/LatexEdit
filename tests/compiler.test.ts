import { describe, it, expect } from "vitest";
import { preflight } from "@/lib/compiler/preflight";
import { parseTexLog } from "@/lib/compiler/log-parser";

describe("compiler preflight", () => {
  it("detects pdflatex + vietnam + biblatex + glossaries from the thesis template", () => {
    const mainTex = `\\documentclass[en]{IPLeiriaThesis}
\\RequirePackage[main=english]{babel}
\\RequirePackage[utf8]{vietnam}
\\RequirePackage{graphicx}
\\RequirePackage{glossaries}
\\RequirePackage{biblatex}
\\makeglossaries
\\begin{document}
\\includegraphics[width=0.9\\textwidth]{Figures/fig-01.png}
\\printbibliography
\\end{document}`;
    const files = new Set([
      "TopicDetail.tex",
      "IPLeiriaThesis.cls",
      "Figures/fig-01.png",
      "Bibliography/references.bib",
    ]);
    const pf = preflight(mainTex, files);
    expect(pf.engine).toBe("pdflatex");
    expect(pf.needsVietnam).toBe(true);
    expect(pf.needsBiber).toBe(true);
    expect(pf.needsBibtex).toBe(false);
    expect(pf.needsMakeindex).toBe(true);
    expect(pf.missingImages).toEqual([]);
    expect(pf.diagnostics).toEqual([]);
  });

  it("forces xelatex on fontspec and flags a missing image", () => {
    const mainTex = `\\documentclass{article}
\\usepackage{fontspec}
\\begin{document}
\\includegraphics{Figures/missing.png}
\\end{document}`;
    const pf = preflight(mainTex, new Set(["main.tex"]));
    expect(pf.engine).toBe("xelatex");
    expect(pf.usesFontspec).toBe(true);
    expect(pf.missingImages).toEqual(["Figures/missing.png"]);
    expect(pf.diagnostics.some((d) => d.severity === "error")).toBe(true);
  });

  it("forces xelatex when fontspec lives in the .cls (IPLeiriaThesis)", () => {
    const mainTex = `\\documentclass[en]{IPLeiriaThesis}
\\RequirePackage[utf8]{vietnam}
\\begin{document}
Hello.
\\end{document}`;
    const cls = `\\usepackage[T1]{fontenc}
\\usepackage{fontspec}
\\setmainfont{TeX Gyre Pagella}[LetterSpace=0.7]`;
    const pf = preflight(mainTex, new Set(["TopicDetail.tex", "IPLeiriaThesis.cls"]), "TopicDetail.tex", cls);
    expect(pf.engine).toBe("xelatex");
    expect(pf.needsVietnam).toBe(true);
    // fontspec + vietnam in the same project is contradictory.
    expect(pf.diagnostics.some((d) => /fontspec.*vietnam|vietnam.*fontspec/.test(d.message))).toBe(true);
  });

  it("errors when there is no documentclass", () => {
    const pf = preflight("Hello, world.\n", new Set(["main.tex"]));
    expect(pf.diagnostics.some((d) => /documentclass/.test(d.message))).toBe(true);
  });
});

describe("tex log parser", () => {
  it("parses ! errors with their l. line and file:line errors", () => {
    const log = `This is pdfTeX, Version 3.141592653-2.6-1.40.26 (TeX Live 2026)
(./TopicDetail.tex
! LaTeX Error: File \`vietnam.sty' not found.
l.106 \\RequirePackage[utf8]{vietnam}
! Undefined control sequence.
l.12 \\mycommand
./Chapters/01-Intro.tex:45: LaTeX Error: Something went wrong.
LaTeX Warning: Citation \`foo' on page 3 undefined on input line 10.
Overfull \\hbox (12.5pt too wide) in paragraph at lines 20--22
)`;
    const diags = parseTexLog(log);
    const errors = diags.filter((d) => d.severity === "error");
    const warnings = diags.filter((d) => d.severity === "warning");
    expect(errors.length).toBeGreaterThanOrEqual(3);
    expect(errors.some((d) => /vietnam\.sty/.test(d.message) && d.line === 106)).toBe(true);
    expect(errors.some((d) => /Undefined control sequence/.test(d.message))).toBe(true);
    expect(errors.some((d) => d.file === "Chapters/01-Intro.tex" && d.line === 45)).toBe(true);
    expect(warnings.some((d) => /Citation/.test(d.message))).toBe(true);
    expect(warnings.some((d) => /Overfull/.test(d.message))).toBe(true);
    // No duplicate diagnostics for the same error.
    const keys = diags.map((d) => `${d.severity}|${d.file}|${d.line}|${d.message}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
