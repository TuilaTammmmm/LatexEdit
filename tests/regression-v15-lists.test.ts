import { describe, it, expect } from "vitest";
import JSZip from "jszip";
import { parseDocx } from "@/lib/docx/parser";
import { emitSectionLatex } from "@/lib/docx/latex-emit";
import { renderStructuredPreview } from "@/lib/preview/latex-to-html";

// Same minimal-.docx helper as docx-converter.test.ts (local there).
async function makeDocxBuffer(
  documentXml: string,
  options?: { numberingXml?: string }
): Promise<ArrayBuffer> {
  const zip = new JSZip();
  zip.file("word/document.xml", documentXml);
  if (options?.numberingXml) zip.file("word/numbering.xml", options.numberingXml);
  return zip.generateAsync({ type: "arraybuffer" });
}

// Build a minimal .docx with a 3-level list (ilvl 0/1/2).
async function nestedListDocx(): Promise<ArrayBuffer> {
  const numbering = `<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/></w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="bullet"/><w:lvlText w:val="o"/></w:lvl><w:lvl w:ilvl="2"><w:numFmt w:val="bullet"/><w:lvlText w:val="▪"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;
  const p = (text: string, ilvl: number) =>
    `<w:p><w:pPr><w:numPr><w:ilvl w:val="${ilvl}"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`;
  const body = [
    `<w:p><w:r><w:t>Trước danh sách.</w:t></w:r></w:p>`,
    p("Mục cha một", 0),
    p("Mục con một-một", 1),
    p("Mục cháu một-một-một", 2),
    p("Mục con một-hai", 1),
    p("Mục cha hai", 0),
    `<w:p><w:r><w:t>Sau danh sách.</w:t></w:r></w:p>`,
  ].join("");
  return makeDocxBuffer(
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`,
    { numberingXml: numbering }
  );
}

describe("v15 nested lists", () => {
  it("emits nested itemize and renders nested <ul> in the preview", async () => {
    const parsed = await parseDocx(await nestedListDocx());
    const latex = emitSectionLatex(parsed.sections[0]);
    // The .tex nests: a level-1 itemize inside the level-0 item, and a
    // level-2 itemize inside the level-1 item.
    expect(latex).toContain("\\begin{itemize}");
    const begins = (latex.match(/\\begin\{itemize\}/g) ?? []).length;
    expect(begins).toBe(3);
    expect(latex).toContain("\\item Mục cha một");
    expect(latex).toContain("\\item Mục con một-một");
    expect(latex).toContain("\\item Mục cháu một-một-một");
    // The nested begin sits after the parent item, not before it.
    const parentIdx = latex.indexOf("\\item Mục cha một");
    const nestedIdx = latex.indexOf("\\begin{itemize}", latex.indexOf("\\begin{itemize}") + 1);
    expect(nestedIdx).toBeGreaterThan(parentIdx);

    // The preview renders nested <ul> inside the parent <li>, with no
    // literal \begin/\end leaking as text.
    const pages = renderStructuredPreview("main.tex", latex, {}, { "main.tex": latex });
    const blocks = pages.flatMap((p) => p.blocks);
    const list = blocks.find((b) => b.kind === "itemize");
    expect(list).toBeDefined();
    expect(list!.html).toContain("<ul");
    expect(list!.html).toContain("Mục cháu một-một-một");
    expect(list!.html).not.toContain("begin{itemize}");
    // The nested <ul> is inside a parent <li> (not a sibling).
    expect(list!.html).toMatch(/<li>[^<]*Mục cha một[\s\S]*<ul[^>]*>[\s\S]*Mục con một-một/);
    console.log("nested list html:", list!.html.slice(0, 300));
  });
});
