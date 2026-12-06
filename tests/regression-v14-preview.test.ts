import { describe, it, expect } from "vitest";
import { renderStructuredPreview } from "@/lib/preview/latex-to-html";

const TEX = `\\documentclass{report}
\\begin{document}
\\chapter{Chương 4}
\\section{Mã nguồn}
\\begin{lstlisting}[language=Java]
package com.clinicman.dao;
import java.sql.*;
public class MedicalRecordDAO {
    public boolean saveCompleteRecord() {
        Connection conn = null;
        try {
            conn = DBContext.getConnection();
        } catch (Exception e) {
            return false;
        }
        return true;
    }
}
\\end{lstlisting}
Đoạn văn sau code.
\\end{document}
`;

describe("v14 preview: lstlisting renders and splits", () => {
  it("renders a code block as monospace and splits a long listing", () => {
    const pages = renderStructuredPreview("main.tex", TEX, {}, { "main.tex": TEX });
    const blocks = pages.flatMap((p) => p.blocks);
    const code = blocks.filter((b) => b.kind === "code");
    // The listing is one block (or split into parts); at least one part
    // renders the code in monospace.
    expect(code.length).toBeGreaterThan(0);
    expect(code.some((b) => b.html.includes("<pre"))).toBe(true);
    expect(code.some((b) => b.html.includes("MedicalRecordDAO"))).toBe(true);
    // No lstlisting source leaks as plain text.
    expect(blocks.some((b) => b.html.includes("begin{lstlisting}"))).toBe(false);
    console.log("code blocks:", code.length, "pages:", pages.length);
  });

  it("splits a very long listing across pages instead of stranding one", () => {
    const longLines = Array.from({ length: 80 }, (_, i) => `    line${i} = compute(${i});`).join("\n");
    const longTex = `\\documentclass{report}\n\\begin{document}\n\\chapter{C}\n\\begin{lstlisting}[language=Java]\n${longLines}\n\\end{lstlisting}\n\\end{document}\n`;
    const pages = renderStructuredPreview("main.tex", longTex, {}, { "main.tex": longTex });
    const blocks = pages.flatMap((p) => p.blocks);
    const code = blocks.filter((b) => b.kind === "code");
    // An 80-line listing (~1600px) cannot fit one page: it must split.
    expect(code.length).toBeGreaterThan(1);
    expect(code.every((b) => b.id.includes("-part"))).toBe(true);
    // Every line is still present across the parts.
    const joined = code.map((b) => b.html).join("\n");
    expect(joined).toContain("line0");
    expect(joined).toContain("line79");
    console.log("long listing parts:", code.length, "pages:", pages.length);
  });
});
