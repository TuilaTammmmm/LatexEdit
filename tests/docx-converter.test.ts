import { describe, it, expect } from "vitest";
import JSZip from "jszip";
import { DOMParser as XmlDomParser } from "@xmldom/xmldom";
import { escapeLatex } from "@/lib/docx/escape";
import { ommlToLatex } from "@/lib/docx/omml";
import { parseDocx } from "@/lib/docx/parser";
import { emitSectionLatex } from "@/lib/docx/latex-emit";

async function makeDocxBuffer(
  documentXml: string,
  options?: {
    relsXml?: string;
    numberingXml?: string;
    media?: Record<string, Uint8Array>;
  }
): Promise<ArrayBuffer> {
  const zip = new JSZip();
  zip.file("word/document.xml", documentXml);
  if (options?.relsXml) {
    zip.file("word/_rels/document.xml.rels", options.relsXml);
  }
  if (options?.numberingXml) {
    zip.file("word/numbering.xml", options.numberingXml);
  }
  if (options?.media) {
    for (const [name, data] of Object.entries(options.media)) {
      zip.file(`word/media/${name}`, data);
    }
  }
  return zip.generateAsync({ type: "arraybuffer" });
}

describe("docx-to-latex converter", () => {
  it("escapes LaTeX special characters in Vietnamese text", () => {
    const input = "Tỉ lệ 50% & giá $100 #1_test {a} ~ ^ \\";
    const escaped = escapeLatex(input);
    expect(escaped).toBe(
      "Tỉ lệ 50\\% \\& giá \\$100 \\#1\\_test \\{a\\} \\textasciitilde{} \\textasciicircum{} \\textbackslash{}"
    );
  });

  it("converts OMML math elements (fraction, superscript, subscript, radical) to LaTeX", () => {
    const xml = `
      <m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">
        <m:f>
          <m:num><m:r><m:t>a</m:t></m:r></m:num>
          <m:den><m:r><m:t>b</m:t></m:r></m:den>
        </m:f>
        <m:r><m:t>+</m:t></m:r>
        <m:sSup>
          <m:e><m:r><m:t>x</m:t></m:r></m:e>
          <m:sup><m:r><m:t>2</m:t></m:r></m:sup>
        </m:sSup>
        <m:r><m:t>+</m:t></m:r>
        <m:sSub>
          <m:e><m:r><m:t>y</m:t></m:r></m:e>
          <m:sub><m:r><m:t>i</m:t></m:r></m:sub>
        </m:sSub>
        <m:r><m:t>+</m:t></m:r>
        <m:rad>
          <m:deg/>
          <m:e><m:r><m:t>z</m:t></m:r></m:e>
        </m:rad>
      </m:oMath>`;
    const doc = new XmlDomParser().parseFromString(xml, "text/xml");
    const latex = ommlToLatex(doc.documentElement as unknown as Element);
    expect(latex).toBe("\\frac{a}{b}+x^{2}+y_{i}+\\sqrt{z}");
  });

  it("parses headings, formatting, lists, and emits LaTeX sections even when styles/numbering xml are missing", async () => {
    const docXml = `<?xml version="1.0" encoding="UTF-8"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          <w:p>
            <w:pPr><w:pStyle w:val="Heading1"/></w:pPr>
            <w:r><w:t>CHƯƠNG 1: KHẢO SÁT</w:t></w:r>
          </w:p>
          <w:p>
            <w:pPr><w:pStyle w:val="Heading2"/></w:pPr>
            <w:r><w:t>Mô tả bài toán</w:t></w:r>
          </w:p>
          <w:p>
            <w:r><w:t>Đoạn văn bản </w:t></w:r>
            <w:r><w:rPr><w:b/></w:rPr><w:t>in đậm</w:t></w:r>
            <w:r><w:t> và </w:t></w:r>
            <w:r><w:rPr><w:i/></w:rPr><w:t>in nghiêng</w:t></w:r>
            <w:r><w:t> đạt 100%.</w:t></w:r>
          </w:p>
          <w:p>
            <w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>
            <w:r><w:t>Mục thứ nhất</w:t></w:r>
          </w:p>
          <w:p>
            <w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>
            <w:r><w:t>Mục thứ hai</w:t></w:r>
          </w:p>
        </w:body>
      </w:document>`;

    const buffer = await makeDocxBuffer(docXml);
    const parsed = await parseDocx(buffer);

    expect(parsed.sections).toHaveLength(1);
    expect(parsed.sections[0].title).toBe("CHƯƠNG 1: KHẢO SÁT");

    const latex = emitSectionLatex(parsed.sections[0]);
    expect(latex).toContain("\\chapter{CHƯƠNG 1: KHẢO SÁT}");
    expect(latex).toContain("\\section{Mô tả bài toán}");
    expect(latex).toContain("Đoạn văn bản \\textbf{in đậm} và \\textit{in nghiêng} đạt 100\\%.");
    expect(latex).toContain("\\begin{itemize}");
    expect(latex).toContain("\\item Mục thứ nhất");
    expect(latex).toContain("\\item Mục thứ hai");
    expect(latex).toContain("\\end{itemize}");
  });

  it("extracts images to Figures/ and converts tables with gridSpan and vMerge", async () => {
    const docXml = `<?xml version="1.0" encoding="UTF-8"?>
      <w:document
        xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
        xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
        xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
        xmlns:blip="http://schemas.openxmlformats.org/drawingml/2006/main">
        <w:body>
          <w:p>
            <w:pPr><w:pStyle w:val="Heading1"/></w:pPr>
            <w:r><w:t>Chương 2: Thiết kế</w:t></w:r>
          </w:p>
          <w:p>
            <w:r>
              <w:drawing>
                <a:blip r:embed="rIdImg1"/>
              </w:drawing>
            </w:r>
          </w:p>
          <w:tbl>
            <w:tr>
              <w:tc>
                <w:tcPr><w:gridSpan w:val="2"/></w:tcPr>
                <w:p><w:r><w:t>Tiêu đề gộp</w:t></w:r></w:p>
              </w:tc>
            </w:tr>
            <w:tr>
              <w:tc>
                <w:tcPr><w:vMerge w:val="restart"/></w:tcPr>
                <w:p><w:r><w:t>Nhóm A</w:t></w:r></w:p>
              </w:tc>
              <w:tc>
                <w:p><w:r><w:t>Giá trị 1</w:t></w:r></w:p>
              </w:tc>
            </w:tr>
            <w:tr>
              <w:tc>
                <w:tcPr><w:vMerge/></w:tcPr>
                <w:p><w:r><w:t></w:t></w:r></w:p>
              </w:tc>
              <w:tc>
                <w:p><w:r><w:t>Giá trị 2</w:t></w:r></w:p>
              </w:tc>
            </w:tr>
          </w:tbl>
        </w:body>
      </w:document>`;

    const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
      <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rIdImg1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
      </Relationships>`;

    const pngBytes = new Uint8Array([137, 80, 78, 71]);
    const buffer = await makeDocxBuffer(docXml, {
      relsXml,
      media: { "image1.png": pngBytes },
    });

    const parsed = await parseDocx(buffer);
    expect(parsed.media).toHaveLength(1);
    expect(parsed.media[0].targetPath).toBe("Figures/fig-01.png");

    const latex = emitSectionLatex(parsed.sections[0]);
    expect(latex).toContain("\\includegraphics[width=0.8\\textwidth]{Figures/fig-01.png}");
    expect(latex).toContain("\\begin{tabularx}");
    expect(latex).toContain("\\toprule");
    expect(latex).toContain("\\multicolumn{2}{l}{Tiêu đề gộp}");
    expect(latex).toContain("\\multirow{2}{*}{Nhóm A}");
    expect(latex).toContain("\\bottomrule");
  });

  it("ignores TOC lines with tab+page-number and nests Chương under PHẦN", async () => {
    const docXml = `<?xml version="1.0" encoding="UTF-8"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>MỤC LỤC NỘI DUNG</w:t></w:r></w:p>
          <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>PHẦN 1: LẬP KẾ HOẠCH\t3</w:t></w:r></w:p>
          <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Chương 3: Yêu cầu\t10</w:t></w:r></w:p>
          <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>PHẦN 1: GIAI ĐOẠN LẬP KẾ HOẠCH</w:t></w:r></w:p>
          <w:p><w:r><w:t>Nội dung phần 1.</w:t></w:r></w:p>
          <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>PHẦN 2: GIAI ĐOẠN PHÂN TÍCH</w:t></w:r></w:p>
          <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Chương 3: Đặc tả yêu cầu</w:t></w:r></w:p>
          <w:p><w:r><w:t>Nội dung chương 3.</w:t></w:r></w:p>
        </w:body>
      </w:document>`;

    const buffer = await makeDocxBuffer(docXml);
    const parsed = await parseDocx(buffer);

    expect(parsed.sections.map((s) => s.title)).toEqual([
      "MỤC LỤC NỘI DUNG",
      "PHẦN 1: GIAI ĐOẠN LẬP KẾ HOẠCH",
      "PHẦN 2: GIAI ĐOẠN PHÂN TÍCH",
    ]);

    const part2Latex = emitSectionLatex(parsed.sections[2]);
    expect(part2Latex).toContain("\\chapter{PHẦN 2: GIAI ĐOẠN PHÂN TÍCH}");
    expect(part2Latex).toContain("\\section{Chương 3: Đặc tả yêu cầu}");
  });
});
