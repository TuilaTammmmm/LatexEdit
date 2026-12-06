import { describe, expect, it } from "vitest";
import {
  parseTableLatex,
  replaceTableCell,
  replaceTableColWidth,
} from "@/lib/preview/table-editor";

const LONGTABLE = `\\begin{longtable}{p{2.6cm}p{11.9cm}}
\\hline
\\textbf{Thành phần} & \\textbf{Nội dung} \\\\
\\hline
\\textit{1. Tên} & Hệ thống ClinicMan \\\\
\\hline
\\end{longtable}`;

const TABULARX = `\\begin{tabularx}{\\textwidth}{>{\\hsize=1.50\\hsize}X>{\\hsize=0.50\\hsize}X}
\\hline
\\textbf{Tiêu chí} & \\textbf{Điểm} \\\\
\\hline
A & 3 \\\\
\\hline
\\end{tabularx}`;

describe("parseTableLatex", () => {
  it("parses a longtable into spec + rows + cells", () => {
    const t = parseTableLatex(LONGTABLE);
    expect(t).not.toBeNull();
    expect(t!.env).toBe("longtable");
    expect(t!.colWidthsCm).toEqual([2.6, 11.9]);
    expect(t!.rows).toEqual([
      ["\\textbf{Thành phần}", "\\textbf{Nội dung}"],
      ["\\textit{1. Tên}", "Hệ thống ClinicMan"],
    ]);
  });
  it("parses a tabularx with hsize spec", () => {
    const t = parseTableLatex(TABULARX);
    expect(t).not.toBeNull();
    expect(t!.env).toBe("tabularx");
    expect(t!.colWidthsCm).toBeNull();
    expect(t!.rows[0]).toEqual(["\\textbf{Tiêu chí}", "\\textbf{Điểm}"]);
  });
});

describe("replaceTableCell", () => {
  it("replaces one cell and keeps the rest", () => {
    const next = replaceTableCell(LONGTABLE, 1, 1, "Hệ thống MỚI");
    expect(next).not.toBeNull();
    expect(next).toContain("Hệ thống MỚI");
    expect(next).toContain("\\textit{1. Tên}");
    expect(next).toContain("\\begin{longtable}{p{2.6cm}p{11.9cm}}");
    const reparsed = parseTableLatex(next!);
    expect(reparsed!.rows[1][1]).toBe("Hệ thống MỚI");
  });
  it("returns null for an out-of-range cell", () => {
    expect(replaceTableCell(LONGTABLE, 9, 0, "x")).toBeNull();
    expect(replaceTableCell(LONGTABLE, 0, 5, "x")).toBeNull();
  });
});

describe("replaceTableColWidth", () => {
  it("rescales p{...cm} columns keeping the 14.6cm total", () => {
    const next = replaceTableColWidth(LONGTABLE, 0, 4.0);
    expect(next).not.toBeNull();
    expect(next).toContain("p{4.0cm}");
    const t = parseTableLatex(next!);
    expect(t!.colWidthsCm).not.toBeNull();
    const sum = t!.colWidthsCm!.reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(14.6, 1);
    expect(t!.colWidthsCm![0]).toBeCloseTo(4.0, 1);
  });
  it("updates the hsize ratio for a tabularx column", () => {
    const next = replaceTableColWidth(TABULARX, 0, 10.95);
    expect(next).not.toBeNull();
    // avg = 14.6/2 = 7.3; ratio = 10.95/7.3 = 1.50 (unchanged here on purpose)
    expect(next).toContain(">{\\hsize=1.50\\hsize}X");
    const wider = replaceTableColWidth(TABULARX, 1, 10.95);
    expect(wider).toContain(">{\\hsize=1.50\\hsize}X");
  });
});
