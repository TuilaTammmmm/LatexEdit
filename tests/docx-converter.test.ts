import { describe, it, expect } from "vitest";
import JSZip from "jszip";
import { DOMParser as XmlDomParser } from "@xmldom/xmldom";
import { escapeLatex } from "@/lib/docx/escape";
import { ommlToLatex } from "@/lib/docx/omml";
import { parseDocx, cleanHeadingText, extractParagraphSignals, computeBodyFontSize, scoreHeadingCandidate, buildSectionsFromBlocks, type RawDocxBlock, type DocxSection, type DocxTableCell, type DocxTableRow } from "@/lib/docx/parser";
import { emitSectionLatex, emitBibliographyBib, emitAcronymsTex, imageDimensions, figureWidthArg } from "@/lib/docx/latex-emit";

async function makeDocxBuffer(
  documentXml: string,
  options?: {
    relsXml?: string;
    numberingXml?: string;
    footnotesXml?: string;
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
  if (options?.footnotesXml) {
    zip.file("word/footnotes.xml", options.footnotesXml);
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

  it("converts OMML eqArr, acc, func and limLow/limUpp (P1 audit)", () => {
    // A two-line system (eqArr) with a vector accent, a sin function and
    // a limit below.
    const xml = `
      <m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">
        <m:eqArr>
          <m:e><m:r><m:t>x</m:t></m:r><m:r><m:t>+</m:t></m:r><m:r><m:t>y</m:t></m:r><m:r><m:t>=</m:t></m:r><m:r><m:t>1</m:t></m:r></m:e>
          <m:e><m:r><m:t>x</m:t></m:r><m:r><m:t>-</m:t></m:r><m:r><m:t>y</m:t></m:r><m:r><m:t>=</m:t></m:r><m:r><m:t>0</m:t></m:r></m:e>
        </m:eqArr>
        <m:r><m:t> </m:t></m:r>
        <m:acc>
          <m:accPr><m:chr m:val="→"/></m:accPr>
          <m:e><m:r><m:t>v</m:t></m:r></m:e>
        </m:acc>
        <m:r><m:t> </m:t></m:r>
        <m:func>
          <m:fName><m:r><m:t>sin</m:t></m:r></m:fName>
          <m:e><m:r><m:t>x</m:t></m:r></m:e>
        </m:func>
        <m:r><m:t> </m:t></m:r>
        <m:limLow>
          <m:e><m:r><m:t>lim</m:t></m:r></m:e>
          <m:lim><m:r><m:t>x→0</m:t></m:r></m:lim>
        </m:limLow>
      </m:oMath>`;
    const doc = new XmlDomParser().parseFromString(xml, "text/xml");
    const latex = ommlToLatex(doc.documentElement as unknown as Element);
    expect(latex).toContain("\\begin{aligned} x+y=1 \\\\ x-y=0 \\end{aligned}");
    expect(latex).toContain("\\vec{v}");
    expect(latex).toContain("\\sin{x}");
    expect(latex).toContain("\\underset{x\\to 0}{lim}");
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
    // LaTeX numbers the chapter itself, so the "CHƯƠNG 1:" prefix is stripped.
    expect(parsed.sections[0].title).toBe("KHẢO SÁT");

    const latex = emitSectionLatex(parsed.sections[0]);
    expect(latex).toContain("\\chapter{KHẢO SÁT}");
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
    expect(latex).toContain("\\includegraphics[width=0.9\\textwidth]{Figures/fig-01.png}");
    expect(latex).toContain("\\begin{tabularx}");
    // A wide table's X columns are proportional, not equal: the first
    // column (long label text) gets a larger \hsize than the second.
    // (v14: X columns also carry \raggedright\arraybackslash, Pandoc-style,
    // so the regex allows it between \hsize and }X.)
    expect(latex).toMatch(/\\begin\{tabularx\}\{\\textwidth\}\{>\{\\hsize=[\d.]+\\hsize\\raggedright\\arraybackslash\}X >\{\\hsize=[\d.]+\\hsize\\raggedright\\arraybackslash\}X\}/);
    const hsizes = [...latex.matchAll(/>\{\\hsize=([\d.]+)\\hsize\\raggedright\\arraybackslash\}X/g)].map((m) => Number(m[1]));
    expect(hsizes).toHaveLength(2);
    expect(hsizes[0]).toBeGreaterThan(hsizes[1]);
    expect(latex).toContain("\\toprule");
    expect(latex).toContain("\\multicolumn{2}{l}{Tiêu đề gộp}");
    expect(latex).toContain("\\multirow{2}{*}{Nhóm A}");
    expect(latex).toContain("\\bottomrule");
  });

  it("keeps a hyperlink's URL as \\href (P1 audit)", async () => {
    const docXml = `<?xml version="1.0" encoding="UTF-8"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
        <w:body>
          <w:p>
            <w:r><w:t>Xem thêm tại </w:t></w:r>
            <w:hyperlink r:id="rIdLink1">
              <w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t>trang chủ PTIT</w:t></w:r>
            </w:hyperlink>
            <w:r><w:t>.</w:t></w:r>
          </w:p>
        </w:body>
      </w:document>`;

    const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
      <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rIdLink1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://ptit.edu.vn/gioi-thieu" TargetMode="External"/>
      </Relationships>`;

    const parsed = await parseDocx(await makeDocxBuffer(docXml, { relsXml }));
    const latex = emitSectionLatex(parsed.sections[0]);
    // The link text keeps its Word underline inside the \href.
    expect(latex).toContain("\\href{https://ptit.edu.vn/gioi-thieu}{\\underline{trang chủ PTIT}}");
    expect(latex).toContain("Xem thêm tại");
  });

  it("reads footnotes.xml and emits \\footnote (P1 audit)", async () => {
    const docXml = `<?xml version="1.0" encoding="UTF-8"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          <w:p>
            <w:r><w:t>Khái niệm này</w:t></w:r>
            <w:r><w:footnoteReference w:id="1"/></w:r>
            <w:r><w:t> rất quan trọng.</w:t></w:r>
          </w:p>
        </w:body>
      </w:document>`;

    const footnotesXml = `<?xml version="1.0" encoding="UTF-8"?>
      <w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:footnote w:type="separator" w:id="0"><w:p><w:r><w:t>—</w:t></w:r></w:p></w:footnote>
        <w:footnote w:id="1"><w:p><w:r><w:t>Chú thích: xem thêm Phụ lục A.</w:t></w:r></w:p></w:footnote>
      </w:footnotes>`;

    const parsed = await parseDocx(
      await makeDocxBuffer(docXml, { footnotesXml })
    );
    const latex = emitSectionLatex(parsed.sections[0]);
    expect(latex).toContain("\\footnote{Chú thích: xem thêm Phụ lục A.}");
    expect(latex).not.toContain("—");
  });

  it("caps a figure at the display width Word shows (wp:extent), not 0.9\\textwidth", async () => {
    // A large image Word shrank to a 5cm-wide display must not be
    // stretched back up to 0.9\\textwidth when it is exported: the
    // emitted width is min(display 5/14.6, native cap 0.9) = 0.34.
    const docXml = `<?xml version="1.0" encoding="UTF-8"?>
      <w:document
        xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
        xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
        xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
        xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
        <w:body>
          <w:p>
            <w:pPr><w:pStyle w:val="Heading1"/></w:pPr>
            <w:r><w:t>Chương 2: Thiết kế</w:t></w:r>
          </w:p>
          <w:p>
            <w:r>
              <w:drawing>
                <wp:inline>
                  <wp:extent cx="1800000" cy="1200000"/>
                  <a:graphic><a:graphicData><a:blip r:embed="rIdImg1"/></a:graphicData></a:graphic>
                </wp:inline>
              </w:drawing>
            </w:r>
          </w:p>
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
    const latex = emitSectionLatex(parsed.sections[0]);
    // 1800000 EMU = 5.0cm; 5 / 14.6 = 0.34 (not the 0.9 native cap).
    expect(latex).toContain("\\includegraphics[width=0.34\\textwidth]{Figures/fig-01.png}");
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
      "GIAI ĐOẠN LẬP KẾ HOẠCH",
      "GIAI ĐOẠN PHÂN TÍCH",
    ]);

    const part2Latex = emitSectionLatex(parsed.sections[2]);
    expect(part2Latex).toContain("\\chapter{GIAI ĐOẠN PHÂN TÍCH}");
    expect(part2Latex).toContain("\\section{Đặc tả yêu cầu}");
  });

  it("strips Word auto-numbering prefixes from headings", () => {
    expect(cleanHeadingText("PHẦN 1: GIAI ĐOẠN LẬP KẾ HOẠCH", 1)).toBe("GIAI ĐOẠN LẬP KẾ HOẠCH");
    expect(cleanHeadingText("CHƯƠNG 3: Xác định & Đặc tả Yêu cầu", 2)).toBe("Xác định & Đặc tả Yêu cầu");
    expect(cleanHeadingText("Mục 1.1: Yêu cầu Hệ thống", 2)).toBe("Yêu cầu Hệ thống");
    expect(cleanHeadingText("3.1. Danh sách Yêu cầu Chức năng", 3)).toBe("Danh sách Yêu cầu Chức năng");
    expect(cleanHeadingText("13.3. Hoạt động Hỗ trợ, Bảo trì", 3)).toBe("Hoạt động Hỗ trợ, Bảo trì");
    expect(cleanHeadingText("LỜI CẢM ƠN", 1)).toBe("LỜI CẢM ƠN");
  });

  it("skips real TOC entries (TOC styles, <w:tab/> page numbers, glued numbers) and keeps long 'Kết luận ...' paragraphs as text", async () => {
    const p = (inner: string) => `<w:p>${inner}</w:p>`;
    const t = (text: string) => `<w:r><w:t>${text}</w:t></w:r>`;
    const docXml = `<?xml version="1.0" encoding="UTF-8"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          ${p(`<w:pPr><w:pStyle w:val="TOC1"/></w:pPr>${t("PHẦN 1: GIAI ĐOẠN LẬP KẾ HOẠCH")}<w:r><w:tab/></w:r>${t("3")}`)}
          ${p(`<w:pPr><w:pStyle w:val="TOC2"/></w:pPr>${t("Mục 1.1: Yêu cầu Hệ thống")}<w:r><w:tab/></w:r>${t("3")}`)}
          ${p(`${t("KẾT LUẬN VÀ HƯỚNG PHÁT TRIỂN")}<w:r><w:tab/></w:r>${t("54")}`)}
          ${p(`<w:pPr><w:pStyle w:val="Heading1"/></w:pPr>${t("PHẦN 1: GIAI ĐOẠN LẬP KẾ HOẠCH")}`)}
          ${p(t("Kết luận đánh giá khả thi: Dự án ClinicMan đạt tính khả thi cao trên cả 3 phương diện Kỹ thuật, Kinh tế và Tổ chức; đủ điều kiện để phê duyệt triển khai."))}
          ${p(`<w:pPr><w:pStyle w:val="Heading1"/></w:pPr>${t("KẾT LUẬN VÀ HƯỚNG PHÁT TRIỂN ĐỀ TÀI")}`)}
          ${p(t("Nội dung kết luận."))}
        </w:body>
      </w:document>`;

    const parsed = await parseDocx(await makeDocxBuffer(docXml));

    // No phantom TOC chapters, no split at the long feasibility paragraph.
    expect(parsed.sections.map((s) => s.title)).toEqual([
      "Phần mở đầu",
      "GIAI ĐOẠN LẬP KẾ HOẠCH",
      "KẾT LUẬN VÀ HƯỚNG PHÁT TRIỂN ĐỀ TÀI",
    ]);
    const part1Latex = emitSectionLatex(parsed.sections[1]);
    expect(part1Latex).toContain("Kết luận đánh giá khả thi:");
    expect(part1Latex).not.toContain("\\chapter{Kết luận đánh giá khả thi");
  });

  it("numbers extracted images in natural order (image2 before image10)", async () => {
    const docXml = `<?xml version="1.0" encoding="UTF-8"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Chương 1</w:t></w:r></w:p>
        </w:body>
      </w:document>`;
    const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
      <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
        <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image2.png"/>
        <Relationship Id="rId10" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image10.png"/>
      </Relationships>`;
    const png = new Uint8Array([137, 80, 78, 71]);
    const parsed = await parseDocx(
      await makeDocxBuffer(docXml, {
        relsXml,
        media: { "image1.png": png, "image2.png": png, "image10.png": png },
      })
    );

    expect(parsed.media.map((m) => m.originalPath)).toEqual([
      "word/media/image1.png",
      "word/media/image2.png",
      "word/media/image10.png",
    ]);
    expect(parsed.media.map((m) => m.targetPath)).toEqual([
      "Figures/fig-01.png",
      "Figures/fig-02.png",
      "Figures/fig-03.png",
    ]);
  });

  it("attaches Hình/Bảng caption paragraphs to their float as \\caption", async () => {
    const docXml = `<?xml version="1.0" encoding="UTF-8"?>
      <w:document
        xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
        xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
        xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
        <w:body>
          <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Chương 1</w:t></w:r></w:p>
          <w:p><w:r><w:drawing><a:blip r:embed="rIdImg1"/></w:drawing></w:r></w:p>
          <w:p><w:r><w:t>Hình 1.1: Biểu đồ test</w:t></w:r></w:p>
          <w:p><w:r><w:t>Bảng 1.1: Bảng test</w:t></w:r></w:p>
          <w:tbl><w:tr><w:tc><w:p><w:r><w:t>Ô 1</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
        </w:body>
      </w:document>`;
    const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
      <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rIdImg1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
      </Relationships>`;
    const parsed = await parseDocx(
      await makeDocxBuffer(docXml, {
        relsXml,
        media: { "image1.png": new Uint8Array([137, 80, 78, 71]) },
      })
    );

    const latex = emitSectionLatex(parsed.sections[0]);
    expect(latex).toContain("\\caption{Biểu đồ test}");
    expect(latex).toContain("\\caption{Bảng test}");
    expect(latex).not.toContain("Hình 1.1:");
    expect(latex).not.toContain("Bảng 1.1:");
  });

  it("emits real BibTeX for the references section instead of LaTeX prose", () => {
    const bib = emitBibliographyBib({
      id: "sec-9",
      title: "TÀI LIỆU THAM KHẢO",
      level: 1,
      blocks: [
        { type: "heading", level: 1, text: "TÀI LIỆU THAM KHẢO", runs: [] },
        {
          type: "paragraph",
          runs: [{ type: "text", text: "[1]  Alan Dennis, Barbara Haley Wixom, David Tegarden (2015), Systems Analysis and Design: An Object-Oriented Approach with UML, 5th Edition, John Wiley & Sons, Inc." }],
        },
        {
          type: "paragraph",
          runs: [{ type: "text", text: "[2]  Bộ môn Hệ thống Thông tin – Học viện Công nghệ Bưu chính Viễn thông (2023), Giáo trình Phân tích và Thiết kế Hệ thống Thông tin, Nhà xuất bản Thông tin và Truyền thông, Hà Nội." }],
        },
      ],
    });

    expect(bib).not.toContain("\\chapter");
    expect(bib).toContain("@book{dennis2015,");
    expect(bib).toContain("author = {Alan Dennis, Barbara Haley Wixom, David Tegarden},");
    expect(bib).toContain("title = {Systems Analysis and Design: An Object-Oriented Approach with UML},");
    expect(bib).toContain("edition = {5th Edition},");
    expect(bib).toContain("publisher = {John Wiley \\& Sons, Inc},");
    expect(bib).toContain("@misc{ref2,");
    expect(bib).toContain("year = {2023},");
  });

  it("converts the acronym list to \\newacronym entries", () => {
    const tex = emitAcronymsTex({
      id: "sec-4",
      title: "DANH MỤC TỪ VIẾT TẮT",
      level: 1,
      blocks: [
        { type: "heading", level: 1, text: "DANH MỤC TỪ VIẾT TẮT", runs: [] },
        {
          type: "paragraph",
          runs: [{ type: "text", text: "-  PTTK HTTT        :  Phân tích và Thiết kế Hệ thống Thông tin" }],
        },
        {
          type: "paragraph",
          runs: [{ type: "text", text: "-  UML              :  Unified Modeling Language (Ngôn ngữ Mô hình hóa Thống nhất)" }],
        },
      ],
    });

    expect(tex).toContain("\\newacronym{acr_pttk}{PTTK HTTT}{Phân tích và Thiết kế Hệ thống Thông tin}");
    expect(tex).toContain("\\newacronym{acr_uml}{UML}{Unified Modeling Language (Ngôn ngữ Mô hình hóa Thống nhất)}");
    expect(tex).not.toContain("\\chapter");
  });

  it("extracts cover metadata (title, author, supervisor, course) from the cover page", async () => {
    const p = (text: string) =>
      `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;
    const docXml = `<?xml version="1.0" encoding="UTF-8"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          ${p("HỌC VIỆN CÔNG NGHỆ BƯU CHÍNH VIỄN THÔNG")}
          ${p("KHOA CÔNG NGHỆ THÔNG TIN 1")}
          ${p("BÁO CÁO BÀI TẬP LỚN")}
          ${p("PHÂN TÍCH VÀ THIẾT KẾ HỆ THỐNG THÔNG TIN")}
          ${p("ĐỀ TÀI: HỆ THỐNG QUẢN LÝ PHÒNG KHÁM TƯ NHÂN")}
          ${p("(CLINICMAN)")}
          ${p("Giảng viên hướng dẫn:")}
          ${p("ThS. Vũ Đình Tân")}
          ${p("Sinh viên thực hiện:")}
          ${p("Đào Duy Tâm")}
          ${p("Mã sinh viên:")}
          ${p("B23DVCN169")}
          ${p("Lớp:")}
          ${p("D23VHCN01-B")}
          ${p("Nhóm môn học:")}
          ${p("Nhóm 11 (VH11)")}
          ${p("Học phần:")}
          ${p("Phân tích và Thiết kế Hệ thống Thông tin")}
          ${p("HÀ NỘI, NĂM 2026")}
          <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>PHẦN 1: GIAI ĐOẠN LẬP KẾ HOẠCH</w:t></w:r></w:p>
          ${p("Nội dung phần 1.")}
        </w:body>
      </w:document>`;

    const parsed = await parseDocx(await makeDocxBuffer(docXml));

    expect(parsed.metadata?.title).toBe(
      "BÁO CÁO BÀI TẬP LỚN PHÂN TÍCH VÀ THIẾT KẾ HỆ THỐNG THÔNG TIN"
    );
    expect(parsed.metadata?.subtitle).toBe(
      "ĐỀ TÀI: HỆ THỐNG QUẢN LÝ PHÒNG KHÁM TƯ NHÂN (CLINICMAN)"
    );
    expect(parsed.metadata?.authors).toEqual(["Đào Duy Tâm – B23DVCN169"]);
    expect(parsed.metadata?.supervisor).toBe("ThS. Vũ Đình Tân");
    expect(parsed.metadata?.degree).toBe("Lớp: D23VHCN01-B – Nhóm lớp: VH11");
    expect(parsed.metadata?.course).toBe("Học phần: Phân tích và Thiết kế Hệ thống Thông tin");
    expect(parsed.metadata?.date).toBe("Hà Nội, 2026");
    expect(parsed.metadata?.departmentLine).toBe("KHOA CÔNG NGHỆ THÔNG TIN 1");
  });

  it("keeps long 'Chương N ...' lead paragraphs as body text and keeps Heading3 at subsection level", async () => {
    const p = (inner: string) => `<w:p>${inner}</w:p>`;
    const t = (text: string) => `<w:r><w:t>${text}</w:t></w:r>`;
    const h = (style: string, text: string) =>
      `<w:p><w:pPr><w:pStyle w:val="${style}"/></w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`;
    const docXml = `<?xml version="1.0" encoding="UTF-8"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          ${h("Heading1", "PHẦN 3: GIAI ĐOẠN THIẾT KẾ HỆ THỐNG")}
          ${h("Heading2", "Chương 8: Thiết kế Lớp và Phương thức")}
          ${p(t("Chương 8 tập trung vào việc tinh chỉnh các lớp phân tích thành lớp thiết kế chi tiết trên các tầng của kiến trúc phần mềm, đảm bảo chất lượng thiết kế hướng đối tượng."))}
          ${h("Heading3", "8.1. Tiêu chuẩn Chất lượng Thiết kế Lớp")}
          ${p(t("Nội dung tiêu chuẩn."))}
          ${p(t("8.2.1. Sơ đồ 8.1: Biểu đồ Lớp Thiết kế"))}
          ${p(t("Nội dung sơ đồ."))}
        </w:body>
      </w:document>`;

    const parsed = await parseDocx(await makeDocxBuffer(docXml));

    // One chapter, no phantom section for the lead paragraph.
    expect(parsed.sections.map((s) => s.title)).toEqual(["GIAI ĐOẠN THIẾT KẾ HỆ THỐNG"]);
    const tex = emitSectionLatex(parsed.sections[0]);
    expect(tex).toContain("\\chapter{GIAI ĐOẠN THIẾT KẾ HỆ THỐNG}");
    expect(tex).toContain("\\section{Thiết kế Lớp và Phương thức}");
    expect(tex).not.toContain("\\section{tập trung vào việc");
    expect(tex).not.toContain("\\chapter{Thiết kế Lớp và Phương thức}");
    expect(tex).toContain("Chương 8 tập trung vào việc tinh chỉnh");
    // Heading3 stays a subsection; the unstyled 3-level number drops one deeper.
    expect(tex).toContain("\\subsection{Tiêu chuẩn Chất lượng Thiết kế Lớp}");
    expect(tex).toContain("\\subsubsection{Sơ đồ 8.1: Biểu đồ Lớp Thiết kế}");
  });

  it("emits figures at 0.9 textwidth and shrinks wide tables but keeps short ones as floats", () => {
    const cell = (text: string): DocxTableCell => ({ runs: [{ type: "text", text }], colSpan: 1 });
    const row = (...texts: string[]): DocxTableRow => ({ cells: texts.map(cell) });
    const section: DocxSection = {
      id: "sec-1",
      title: "Test",
      level: 1,
      blocks: [
        { type: "heading", level: 1, text: "Test", runs: [] },
        { type: "image", path: "Figures/fig-01.png", caption: "Hình test" },
        { type: "table", rows: [row("A", "B", "C"), row("1", "2", "3")] },
        {
          type: "table",
          rows: [row("H1", "H2", "H3", "H4", "H5", "H6", "H7"), row("a", "b", "c", "d", "e", "f", "g")],
        },
      ],
    };
    const tex = emitSectionLatex(section);
    expect(tex).toContain("\\includegraphics[width=0.9\\textwidth]{Figures/fig-01.png}");
    expect(tex).toContain("\\begin{table}[H]");
    expect(tex).toContain("\\scriptsize");
    expect(tex).toContain("\\setlength{\\tabcolsep}{1.5pt}");
    expect(tex).not.toContain("longtable");
  });

  it("emits long tables as breakable longtable when they exceed a page", () => {
    const cell = (text: string): DocxTableCell => ({ runs: [{ type: "text", text }], colSpan: 1 });
    const row = (...texts: string[]): DocxTableRow => ({ cells: texts.map(cell) });
    const sectionWith = (rows: DocxTableRow[]): DocxSection => ({
      id: "sec-1",
      title: "Test",
      level: 1,
      blocks: [
        { type: "heading", level: 1, text: "Test", runs: [] },
        { type: "table", rows },
      ],
    });
    // 14 rows, and separately one 700-char cell: both exceed one page.
    const manyRows = Array.from({ length: 14 }, (_, i) => row(`Mục ${i + 1}`, `Nội dung ${i + 1}`));
    const tallCell = [row("Thành phần", "Nội dung"), row("1. Tên", "x".repeat(700))];
    for (const rows of [manyRows, tallCell]) {
      const tex = emitSectionLatex(sectionWith(rows));
      expect(tex).toContain("\\begin{longtable}");
      expect(tex).toContain("\\begin{small}");
      expect(tex).toContain("\\endfirsthead");
      expect(tex).not.toContain("\\begin{table}[H]");
    }
    // 12 short rows still fit in a float.
    const shortRows = Array.from({ length: 12 }, (_, i) => row(`Mục ${i + 1}`, `Nội dung ${i + 1}`));
    const shortTex = emitSectionLatex(sectionWith(shortRows));
    expect(shortTex).toContain("\\begin{table}[H]");
    expect(shortTex).not.toContain("longtable");
  });

  it("extracts cover metadata when label/value pairs live in a cover table", async () => {
    const p = (text: string) =>
      `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;
    const cell = (text: string) =>
      `<w:tc><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:tc>`;
    const docXml = `<?xml version="1.0" encoding="UTF-8"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          ${p("BÁO CÁO BÀI TẬP LỚN")}
          ${p("PHÂN TÍCH VÀ THIẾT KẾ HỆ THỐNG THÔNG TIN")}
          ${p("ĐỀ TÀI: HỆ THỐNG QUẢN LÝ PHÒNG KHÁM TƯ NHÂN")}
          ${p("(CLINICMAN)")}
          <w:tbl>
            <w:tr>${cell("Giảng viên hướng dẫn:")}${cell("ThS. Vũ Đình Tân")}</w:tr>
            <w:tr>${cell("Sinh viên thực hiện:")}${cell("Đào Duy Tâm")}</w:tr>
            <w:tr>${cell("Mã sinh viên:")}${cell("B23DVCN169")}</w:tr>
            <w:tr>${cell("Lớp chuyên ngành:")}${cell("D23VHCN01-B")}</w:tr>
            <w:tr>${cell("Nhóm môn học:")}${cell("Nhóm 11 (VH11)")}</w:tr>
            <w:tr>${cell("Học phần:")}${cell("Phân tích và Thiết kế Hệ thống Thông tin")}</w:tr>
          </w:tbl>
          ${p("HÀ NỘI, NĂM 2026")}
          <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>PHẦN 1: GIAI ĐOẠN LẬP KẾ HOẠCH</w:t></w:r></w:p>
          ${p("Nội dung phần 1.")}
        </w:body>
      </w:document>`;

    const parsed = await parseDocx(await makeDocxBuffer(docXml));

    expect(parsed.metadata?.supervisor).toBe("ThS. Vũ Đình Tân");
    expect(parsed.metadata?.authors).toEqual(["Đào Duy Tâm – B23DVCN169"]);
    expect(parsed.metadata?.degree).toBe("Lớp: D23VHCN01-B – Nhóm lớp: VH11");
    expect(parsed.metadata?.course).toBe("Học phần: Phân tích và Thiết kế Hệ thống Thông tin");
  });

  // --- Task 1: multi-signal heading confidence scoring ---
  const parseP = (xml: string) =>
    new XmlDomParser().parseFromString(xml, "text/xml")
      .documentElement as unknown as Element;
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

  it("detects unstyled all-bold larger-font paragraph as certain heading", () => {
    const el = parseP(
      `<w:p ${W}><w:r><w:rPr><w:b/><w:sz w:val="32"/></w:rPr><w:t>Tổng quan về hệ thống</w:t></w:r></w:p>`
    );
    const text = "Tổng quan về hệ thống";
    const signals = extractParagraphSignals(el, [
      { type: "text", text, bold: true },
    ], text);
    expect(signals.fontSizePt).toBe(16);
    expect(signals.isAllBold).toBe(true);
    expect(signals.styleLevel).toBe(0);
    const scored = scoreHeadingCandidate(signals, text, 12);
    expect(scored.confidence).toBe("certain");
    expect(scored.suggestedLevel).toBe(1);
    expect(scored.reasons).toContain("16pt");
    expect(scored.reasons).toContain("In đậm");
  });

  it("flags single-signal bold short line as suspect without auto-splitting", () => {
    const el = parseP(
      `<w:p ${W}><w:r><w:rPr><w:b/><w:sz w:val="24"/></w:rPr><w:t>Ghi chú quan trọng</w:t></w:r></w:p>`
    );
    const text = "Ghi chú quan trọng";
    const signals = extractParagraphSignals(el, [
      { type: "text", text, bold: true },
    ], text);
    expect(signals.fontSizePt).toBe(12);
    const scored = scoreHeadingCandidate(signals, text, 12);
    expect(scored.confidence).toBe("suspect");
    expect(scored.suggestedLevel).toBe(2);
  });

  it("disqualifies bold lead-in sentence ending with period and list items", () => {
    // Partial-bold lead-in ending with a period: body text, never a heading.
    const leadIn = scoreHeadingCandidate(
      {
        styleLevel: 0,
        fontSizePt: 12,
        isAllBold: false,
        hasBold: true,
        isAllCaps: false,
        alignment: "left",
        isListItem: false,
        isToc: false,
      },
      "Lưu ý: Đây là câu văn.",
      12
    );
    expect(leadIn.confidence).toBe("none");

    // Word numbered list item (w:numPr), even when short.
    const el = parseP(
      `<w:p ${W}><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Mục thứ nhất</w:t></w:r></w:p>`
    );
    const text = "Mục thứ nhất";
    const signals = extractParagraphSignals(el, [{ type: "text", text }], text);
    expect(signals.isListItem).toBe(true);
    expect(scoreHeadingCandidate(signals, text, 12).confidence).toBe("none");
  });

  it("never scores table/figure captions as headings, even when all-bold and centered", () => {
    // Real caption copies in baocao.docx are all-bold + centered, which
    // used to score 3 (certain) and become \section — they then showed up
    // in the main TOC instead of the List of Tables / List of Figures.
    const caption = (text: string) => {
      const el = parseP(
        `<w:p ${W}><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>${text}</w:t></w:r></w:p>`
      );
      return extractParagraphSignals(el, [{ type: "text", text, bold: true }], text);
    };
    for (const text of [
      "Bảng 1.1: Bảng Yêu cầu Hệ thống (System Request) – Dự án ClinicMan",
      "Hình 4.1: Biểu đồ Ca sử dụng (Use Case Diagram) tổng quan hệ thống ClinicMan",
      "Biểu đồ 4.5: Biểu đồ Hoạt động (Activity Diagram) tổng thể",
    ]) {
      const scored = scoreHeadingCandidate(caption(text), text, 12);
      expect(scored.confidence).toBe("none");
      expect(scored.reasons).toContain("Chú thích bảng/hình");
    }
    // A caption stays a caption even if someone styled it as a heading.
    const styled = scoreHeadingCandidate(
      {
        styleLevel: 2,
        fontSizePt: 12,
        isAllBold: true,
        hasBold: true,
        isAllCaps: false,
        alignment: "center",
        isListItem: false,
        isToc: false,
      },
      "Bảng 1.2: Bảng phân tích",
      12
    );
    expect(styled.confidence).toBe("none");
  });

  it("single-number bold label is suspect, not a heading", () => {
    // "1. Kết quả đạt được của đề tài:" (13pt, all-bold) used to score 3
    // via the single-number visual point and become a \section; the six
    // "1. ... 6. Phân hệ ..." lines became sections the same way. All of
    // them are list items / lead-in labels, not headings.
    for (const text of [
      "1. Kết quả đạt được của đề tài:",
      "1. Phân hệ Cổng thông tin Bệnh nhân (FR-1: Patient Portal)",
    ]) {
      const scored = scoreHeadingCandidate(
        {
          styleLevel: 0,
          fontSizePt: 13,
          isAllBold: true,
          hasBold: true,
          isAllCaps: false,
          alignment: "left",
          isListItem: false,
          isToc: false,
        },
        text,
        12
      );
      expect(scored.confidence).toBe("suspect");
    }
  });

  it("extracts alignment, TOC style and body font-size baseline", () => {
    const centered = parseP(
      `<w:p ${W}><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t>BÁO CÁO BÀI TẬP LỚN</w:t></w:r></w:p>`
    );
    const centeredSignals = extractParagraphSignals(centered, [
      { type: "text", text: "BÁO CÁO BÀI TẬP LỚN" },
    ], "BÁO CÁO BÀI TẬP LỚN");
    expect(centeredSignals.alignment).toBe("center");
    expect(centeredSignals.isAllCaps).toBe(true);
    // Caps + center = 2 points -> suspect (shown for promotion, not auto-split).
    expect(scoreHeadingCandidate(centeredSignals, "BÁO CÁO BÀI TẬP LỚN", 12).confidence).toBe("suspect");

    const toc = parseP(
      `<w:p ${W}><w:pPr><w:pStyle w:val="TOC1"/></w:pPr><w:r><w:t>PHẦN 1: GIAI ĐOẠN LẬP KẾ HOẠCH</w:t></w:r><w:r><w:tab/></w:r><w:t>3</w:t></w:p>`
    );
    const tocSignals = extractParagraphSignals(toc, [
      { type: "text", text: "PHẦN 1: GIAI ĐOẠN LẬP KẾ HOẠCH\t3" },
    ], "PHẦN 1: GIAI ĐOẠN LẬP KẾ HOẠCH\t3");
    expect(tocSignals.isToc).toBe(true);
    expect(scoreHeadingCandidate(tocSignals, "PHẦN 1: GIAI ĐOẠN LẬP KẾ HOẠCH\t3", 12).confidence).toBe("none");

    const body = computeBodyFontSize([
      { signals: { styleLevel: 0, fontSizePt: 12, isAllBold: false, hasBold: false, isAllCaps: false, alignment: "left", isListItem: false, isToc: false }, plainText: "a".repeat(100) },
      { signals: { styleLevel: 0, fontSizePt: 12, isAllBold: false, hasBold: false, isAllCaps: false, alignment: "left", isListItem: false, isToc: false }, plainText: "b".repeat(50) },
      { signals: { styleLevel: 0, fontSizePt: 14, isAllBold: false, hasBold: false, isAllCaps: false, alignment: "left", isListItem: false, isToc: false }, plainText: "c".repeat(10) },
      // Styled paragraphs do not count toward the body baseline.
      { signals: { styleLevel: 1, fontSizePt: 16, isAllBold: true, hasBold: true, isAllCaps: false, alignment: "left", isListItem: false, isToc: false }, plainText: "d".repeat(200) },
      // Neither do all-bold paragraphs (heading candidates).
      { signals: { styleLevel: 0, fontSizePt: 16, isAllBold: true, hasBold: true, isAllCaps: false, alignment: "left", isListItem: false, isToc: false }, plainText: "e".repeat(500) },
    ]);
    expect(body).toBe(12);
    expect(computeBodyFontSize([])).toBe(12);
  });

  // --- Task 2: buildSectionsFromBlocks ---
  const noSignals = {
    styleLevel: 0,
    isAllBold: false,
    hasBold: false,
    isAllCaps: false,
    alignment: "left" as const,
    isListItem: false,
    isToc: false,
  };
  const pBlock = (
    blockIndex: number,
    plainText: string,
    confidence: "certain" | "suspect" | "none",
    suggestedLevel: 0 | 1 | 2 | 3,
    signals: Partial<typeof noSignals> = {}
  ): Extract<RawDocxBlock, { type: "paragraph" }> => ({
    type: "paragraph",
    blockIndex,
    plainText,
    runs: [{ type: "text", text: plainText }],
    signals: { ...noSignals, ...signals },
    confidence,
    suggestedLevel,
    reasons: [],
  });

  it("buildSectionsFromBlocks promotes a suspect/normal paragraph to H1 and splits sections without re-parsing", () => {
    const rawBlocks: RawDocxBlock[] = [
      pBlock(0, "Nội dung mở đầu.", "none", 0),
      pBlock(1, "Khảo sát hệ thống", "suspect", 2, { isAllBold: true, hasBold: true }),
      pBlock(2, "Nội dung chương 1.", "none", 0),
      pBlock(3, "Thiết kế hệ thống", "suspect", 2, { isAllBold: true, hasBold: true }),
      pBlock(4, "Nội dung chương 2.", "none", 0),
    ];
    // Default: suspect paragraphs stay body text — one flat section.
    const flat = buildSectionsFromBlocks(rawBlocks, {});
    expect(flat.sections).toHaveLength(1);
    expect(flat.sections[0].title).toBe("Phần mở đầu");

    // User promotes both to H1: three sections, stable startBlockIndex keys.
    const split = buildSectionsFromBlocks(rawBlocks, { 1: 1, 3: 1 });
    expect(split.sections.map((s) => s.title)).toEqual([
      "Phần mở đầu",
      "Khảo sát hệ thống",
      "Thiết kế hệ thống",
    ]);
    expect(split.sections.map((s) => s.startBlockIndex)).toEqual([0, 1, 3]);
    expect(split.sections[1].blocks[0]).toMatchObject({
      type: "heading",
      level: 1,
      text: "Khảo sát hệ thống",
    });
  });

  it("buildSectionsFromBlocks demotes a misdetected cover heading to 0 and re-extracts cover metadata", () => {
    const rawBlocks: RawDocxBlock[] = [
      // All-bold all-caps cover title misdetected as a certain heading.
      pBlock(0, "BÁO CÁO BÀI TẬP LỚN", "certain", 1, { isAllBold: true, hasBold: true, isAllCaps: true }),
      pBlock(1, "PHÂN TÍCH VÀ THIẾT KẾ HỆ THỐNG THÔNG TIN", "none", 0),
      pBlock(2, "ĐỀ TÀI: HỆ THỐNG QUẢN LÝ PHÒNG KHÁM", "none", 0),
      pBlock(3, "Giảng viên hướng dẫn:", "none", 0),
      pBlock(4, "ThS. Vũ Đình Tân", "none", 0),
      pBlock(5, "PHẦN 1: GIAI ĐOẠN LẬP KẾ HOẠCH", "certain", 1),
      pBlock(6, "Nội dung phần 1.", "none", 0),
    ];
    // Without the override the cover title becomes its own section and the
    // cover metadata is lost.
    const misdetected = buildSectionsFromBlocks(rawBlocks, {});
    expect(misdetected.sections[0].title).toBe("BÁO CÁO BÀI TẬP LỚN");
    expect(misdetected.metadata).toBeUndefined();

    // Demote block 0 to body text: cover metadata comes back.
    const fixed = buildSectionsFromBlocks(rawBlocks, { 0: 0 });
    expect(fixed.sections.map((s) => s.title)).toEqual([
      "Phần mở đầu",
      "GIAI ĐOẠN LẬP KẾ HOẠCH",
    ]);
    expect(fixed.metadata?.title).toBe(
      "BÁO CÁO BÀI TẬP LỚN PHÂN TÍCH VÀ THIẾT KẾ HỆ THỐNG THÔNG TIN"
    );
    expect(fixed.metadata?.supervisor).toBe("ThS. Vũ Đình Tân");
  });

  it("keeps big bold centred caps cover lines as body text (cover guard)", async () => {
    const p = (inner: string) => `<w:p>${inner}</w:p>`;
    const coverLine = (text: string, halfPt: string) =>
      `<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="${halfPt}"/></w:rPr><w:t>${text}</w:t></w:r></w:p>`;
    const docXml = `<?xml version="1.0" encoding="UTF-8"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          ${coverLine("BÁO CÁO BÀI TẬP LỚN", "36")}
          ${coverLine("ĐỀ TÀI: HỆ THỐNG QUẢN LÝ PHÒNG KHÁM", "30")}
          ${p(`<w:r><w:rPr><w:b/><w:sz w:val="24"/></w:rPr><w:t>Giảng viên hướng dẫn:</w:t></w:r>`)}
          ${p(`<w:r><w:rPr><w:b/><w:sz w:val="24"/></w:rPr><w:t>ThS. Vũ Đình Tân</w:t></w:r>`)}
          <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>PHẦN 1: GIAI ĐOẠN LẬP KẾ HOẠCH</w:t></w:r></w:p>
          ${p(`<w:r><w:t>Nội dung phần 1.</w:t></w:r>`)}
        </w:body>
      </w:document>`;

    const parsed = await parseDocx(await makeDocxBuffer(docXml));
    // No phantom chapters for the cover lines; the cover stays one section
    // so its metadata is still extracted.
    expect(parsed.sections.map((s) => s.title)).toEqual([
      "Phần mở đầu",
      "GIAI ĐOẠN LẬP KẾ HOẠCH",
    ]);
    expect(parsed.metadata?.supervisor).toBe("ThS. Vũ Đình Tân");
    const coverBlock = parsed.rawBlocks.find(
      (b) => b.type === "paragraph" && b.plainText === "BÁO CÁO BÀI TẬP LỚN"
    );
    expect(coverBlock?.type).toBe("paragraph");
    if (coverBlock?.type === "paragraph") {
      expect(coverBlock.confidence).toBe("none");
      expect(coverBlock.reasons).toContain("Trang bìa");
    }
  });

  it("still splits on visual headings when the document has no structural heading at all", async () => {
    const p = (inner: string) => `<w:p>${inner}</w:p>`;
    const docXml = `<?xml version="1.0" encoding="UTF-8"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          ${p(`<w:r><w:rPr><w:b/><w:sz w:val="32"/></w:rPr><w:t>Tổng quan về hệ thống</w:t></w:r>`)}
          ${p(`<w:r><w:t>Nội dung chương 1.</w:t></w:r>`)}
          ${p(`<w:r><w:rPr><w:b/><w:sz w:val="32"/></w:rPr><w:t>Thiết kế hệ thống</w:t></w:r>`)}
          ${p(`<w:r><w:t>Nội dung chương 2.</w:t></w:r>`)}
        </w:body>
      </w:document>`;

    const parsed = await parseDocx(await makeDocxBuffer(docXml));
    // No "Phần mở đầu": the document starts directly with a heading.
    expect(parsed.sections.map((s) => s.title)).toEqual([
      "Tổng quan về hệ thống",
      "Thiết kế hệ thống",
    ]);
  });

  // --- Task 3: emitSectionLatex options ---
  it("emitSectionLatex shifts heading levels when topLevelCmd is \\section", () => {
    const section: DocxSection = {
      id: "sec-1",
      title: "Test",
      level: 1,
      blocks: [
        { type: "heading", level: 1, text: "Giới thiệu", runs: [] },
        { type: "paragraph", runs: [{ type: "text", text: "Nội dung." }] },
        { type: "heading", level: 2, text: "Bối cảnh", runs: [] },
        { type: "heading", level: 3, text: "Chi tiết", runs: [] },
        { type: "heading", level: 4, text: "Ghi chú", runs: [] },
      ],
    };
    const tex = emitSectionLatex(section, { topLevelCmd: "\\section" });
    expect(tex).toContain("\\section{Giới thiệu}");
    expect(tex).toContain("\\subsection{Bối cảnh}");
    expect(tex).toContain("\\subsubsection{Chi tiết}");
    expect(tex).toContain("\\paragraph{Ghi chú}");
    expect(tex).not.toContain("\\chapter");

    // Default stays \chapter-based.
    const defaultTex = emitSectionLatex(section);
    expect(defaultTex).toContain("\\chapter{Giới thiệu}");
    expect(defaultTex).toContain("\\section{Bối cảnh}");
  });

  it("emitSectionLatex omits level-1 heading when stripTopHeading is true", () => {
    const section: DocxSection = {
      id: "sec-1",
      title: "Phần mở đầu",
      level: 1,
      blocks: [
        { type: "heading", level: 1, text: "Phần mở đầu", runs: [] },
        { type: "paragraph", runs: [{ type: "text", text: "Nội dung mở đầu." }] },
        { type: "heading", level: 2, text: "Mục nhỏ", runs: [] },
      ],
    };
    const tex = emitSectionLatex(section, { stripTopHeading: true });
    expect(tex).not.toContain("Phần mở đầu");
    expect(tex).toContain("Nội dung mở đầu.");
    expect(tex).toContain("\\section{Mục nhỏ}");
  });

  it("reads PNG/JPEG native sizes and caps figure width at 150 DPI", () => {
    // Minimal PNG: signature + IHDR (width 482, height 719).
    const png = new Uint8Array(33);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    const view = new DataView(png.buffer);
    view.setUint32(8, 13, false);
    png.set([0x49, 0x48, 0x44, 0x52], 12);
    view.setUint32(16, 482, false);
    view.setUint32(20, 719, false);
    expect(imageDimensions(png)).toEqual({ width: 482, height: 719 });
    expect(figureWidthArg(482)).toBe("0.56"); // 482/862, capped at 150 DPI
    expect(figureWidthArg(745)).toBe("0.86");
    expect(figureWidthArg(2000)).toBe("0.9");
    expect(figureWidthArg(undefined)).toBe("0.9");

    // Minimal JPEG: SOI + APP0 (len 16) + SOF0 (800x600).
    const jpg = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00,
      0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xc0,
      0x00, 0x11, 0x08, 0x02, 0x58, 0x03, 0x20, 0x03, 0x01, 0x22, 0x00,
    ]);
    expect(imageDimensions(jpg)).toEqual({ width: 800, height: 600 });
    expect(imageDimensions(new Uint8Array([1, 2, 3]))).toBeNull();

    // A 482px image prints at 0.56\textwidth instead of stretching to
    // 0.9\textwidth (which upscaled it and looked pixelated / "vỡ").
    const section: DocxSection = {
      id: "sec-1",
      title: "Chương 1",
      level: 1,
      blocks: [{ type: "image", path: "Figures/fig-01.png" }],
    };
    const dims = new Map([["Figures/fig-01.png", { width: 482, height: 719 }]]);
    expect(emitSectionLatex(section, { imageDimensions: dims })).toContain(
      "\\includegraphics[width=0.56\\textwidth]{Figures/fig-01.png}"
    );
    expect(emitSectionLatex(section)).toContain(
      "\\includegraphics[width=0.9\\textwidth]{Figures/fig-01.png}"
    );
  });

  it("guards styled Heading1 institutional cover lines and promotes bulleted front-matter headings", async () => {
    const zip = new JSZip();
    zip.file(
      "word/styles.xml",
      `<?xml version="1.0" encoding="UTF-8"?>
      <w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style>
      </w:styles>`
    );
    zip.file(
      "word/numbering.xml",
      `<?xml version="1.0" encoding="UTF-8"?>
      <w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum>
        <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
      </w:numbering>`
    );
    zip.file(
      "word/document.xml",
      `<?xml version="1.0" encoding="UTF-8"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>HỌC VIỆN CÔNG NGHỆ BƯU CHÍNH VIỄN THÔNG</w:t></w:r></w:p>
          <w:p><w:r><w:t>BÁO CÁO BÀI TẬP LỚN</w:t></w:r></w:p>
          <w:p><w:r><w:t>ĐỀ TÀI: HỆ THỐNG QUẢN LÝ PHÒNG KHÁM</w:t></w:r></w:p>
          <w:p><w:r><w:t>Giảng viên hướng dẫn:</w:t></w:r></w:p>
          <w:p><w:r><w:t>ThS. Vũ Đình Tân</w:t></w:r></w:p>
          <w:p><w:r><w:t>Sinh viên thực hiện:</w:t></w:r></w:p>
          <w:p><w:r><w:t>Vũ Minh Quyết</w:t></w:r></w:p>
          <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>LỜI MỞ ĐẦU</w:t></w:r></w:p>
          <w:p><w:r><w:t>Nội dung lời mở đầu.</w:t></w:r></w:p>
          <w:p><w:r><w:t>CHƯƠNG 1: TỔNG QUAN</w:t></w:r></w:p>
          <w:p><w:r><w:t>Nội dung chương 1.</w:t></w:r></w:p>
        </w:body>
      </w:document>`
    );
    const buf = await zip.generateAsync({ type: "arraybuffer" });
    const parsed = await parseDocx(buf);
    expect(parsed.sections[0].title).toBe("Phần mở đầu");
    expect(parsed.metadata?.supervisor).toBe("ThS. Vũ Đình Tân");
    expect(parsed.metadata?.authors).toEqual(["Vũ Minh Quyết"]);
    expect(parsed.sections.map((s) => s.title)).toEqual([
      "Phần mở đầu",
      "LỜI MỞ ĐẦU",
      "TỔNG QUAN",
    ]);
  });

  it("respects blockRoleOverrides for cover and skip in buildSectionsFromBlocks", async () => {
    const zip = new JSZip();
    zip.file(
      "word/document.xml",
      `<?xml version="1.0" encoding="UTF-8"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          <w:p><w:r><w:t>CHƯƠNG 1: MỞ ĐẦU</w:t></w:r></w:p>
          <w:p><w:r><w:t>Giảng viên hướng dẫn:</w:t></w:r></w:p>
          <w:p><w:r><w:t>TS. Nguyễn Văn A</w:t></w:r></w:p>
          <w:p><w:r><w:t>Dòng rác cần bỏ qua</w:t></w:r></w:p>
          <w:p><w:r><w:t>Nội dung chính.</w:t></w:r></w:p>
        </w:body>
      </w:document>`
    );
    const buf = await zip.generateAsync({ type: "arraybuffer" });
    const parsed = await parseDocx(buf);
    const { sections, metadata } = buildSectionsFromBlocks(
      parsed.rawBlocks,
      {},
      { 1: "cover", 2: "cover", 3: "skip" }
    );
    expect(metadata?.supervisor).toBe("TS. Nguyễn Văn A");
    expect(sections).toHaveLength(1);
    const bodyText = JSON.stringify(sections[0].blocks);
    expect(bodyText).toContain("Nội dung chính.");
    expect(bodyText).not.toContain("TS. Nguyễn Văn A");
    expect(bodyText).not.toContain("Dòng rác cần bỏ qua");
  });

  it("groups multi-line SQL DDL with commas and parentheses into one lstlisting block", () => {
    const section: DocxSection = {
      id: "sec-1",
      title: "CSDL",
      level: 1,
      blocks: [
        { type: "paragraph", runs: [{ type: "text", text: "CREATE TABLE ChiTietDichVu (", code: true }] },
        { type: "paragraph", runs: [{ type: "text", text: "    MaHoSo VARCHAR(10),", code: true }] },
        { type: "paragraph", runs: [{ type: "text", text: "    MaDichVu VARCHAR(10),", code: true }] },
        { type: "paragraph", runs: [{ type: "text", text: "    PRIMARY KEY (MaHoSo, MaDichVu),", code: true }] },
        { type: "paragraph", runs: [{ type: "text", text: "    FOREIGN KEY (MaHoSo) REFERENCES HoSoKham(MaHoSo)", code: true }] },
        { type: "paragraph", runs: [{ type: "text", text: ");", code: true }] },
      ],
    };
    const tex = emitSectionLatex(section);
    expect(tex.match(/\\begin\{lstlisting\}\[language=SQL\]/g)?.length).toBe(1);
    expect(tex).toContain("MaHoSo VARCHAR(10),");
    expect(tex).toContain("PRIMARY KEY (MaHoSo, MaDichVu),");
    expect(tex).toContain("\\end{lstlisting}");
  });

  it("merges consecutive manual codeBlocks into one lstlisting", () => {
    const section: DocxSection = {
      id: "sec-1",
      title: "SQL",
      level: 1,
      blocks: [
        { type: "codeBlock", lines: ["INSERT INTO LuotKham VALUES"] },
        { type: "codeBlock", lines: ["('LK001', N'Đã hoàn tất', '2025-11-01'),"] },
        { type: "codeBlock", lines: ["('LK002', N'Đã hoàn tất', '2025-11-01');"] },
      ],
    };
    const tex = emitSectionLatex(section);
    expect(tex.match(/\\begin\{lstlisting\}\[language=SQL\]/g)?.length).toBe(1);
    expect(tex).toContain("('LK001', N'Đã hoàn tất', '2025-11-01'),");
    expect(tex).toContain("('LK002', N'Đã hoàn tất', '2025-11-01');");
  });
});
