import { describe, it, expect } from "vitest";
import { getBuiltinLatexTemplate } from "@/lib/presets/latex-template";
import { buildSplitPlan, buildSmartSplitPlan, inspectTemplate, applySplitPlan, type VariablesData } from "@/lib/splitter";
import type { ParsedDocx } from "@/lib/docx/parser";
import type { TemplateRecord } from "@/lib/types";

const SAMPLE_PARSED: ParsedDocx = {
  rawBlocks: [],
  bodyFontSizePt: 12,
  media: [
    {
      originalPath: "word/media/image1.png",
      targetPath: "Figures/fig-01.png",
      data: new Uint8Array([1, 2, 3]),
      mimeType: "image/png",
    },
  ],
  warnings: [],
  sections: [
    {
      id: "sec-1",
      title: "Lời cảm ơn",
      level: 1,
      blocks: [{ type: "paragraph", runs: [{ type: "text", text: "Xin cảm ơn thầy cô." }] }],
    },
    {
      id: "sec-2",
      title: "Tóm tắt báo cáo",
      level: 1,
      blocks: [{ type: "paragraph", runs: [{ type: "text", text: "Tóm tắt đề tài." }] }],
    },
    {
      id: "sec-3",
      title: "Chương 1: Khảo sát hệ thống",
      level: 1,
      blocks: [
        { type: "heading", level: 1, text: "Chương 1: Khảo sát hệ thống", runs: [] },
        { type: "paragraph", runs: [{ type: "text", text: "Nội dung chương 1." }] },
      ],
    },
    {
      id: "sec-4",
      title: "Chương 2: Thiết kế CSDL",
      level: 1,
      blocks: [
        { type: "heading", level: 1, text: "Chương 2: Thiết kế CSDL", runs: [] },
        { type: "paragraph", runs: [{ type: "text", text: "Nội dung chương 2." }] },
      ],
    },
  ],
};

const SAMPLE_VARS: VariablesData = {
  title: "BÁO CÁO BÀI TẬP LỚN",
  subtitle: "ĐỀ TÀI 13",
  authors: ["Nguyễn Văn A - B26001", "Trần Thị B - B26002"],
  supervisor: "TS. Phan Thị Hà",
  supervisormail: "hapt@ptit.edu.vn",
  university: "Học viện Công nghệ Bưu chính Viễn thông",
  department: "Khoa Sau Đại học",
  degree: "Lớp: M26CQ02",
  course: "Các hệ thống CSDL",
  date: "Hà Nội, 2026",
};

describe("smart section splitter & template mapper", () => {
  it("maps sections to Latex_Template paths using splitRules and slugifies chapters", () => {
    const template = getBuiltinLatexTemplate();
    const plan = buildSplitPlan(SAMPLE_PARSED, template);

    expect(plan.map((p) => p.targetPath)).toEqual([
      "Matter/03-Acknowledgements.tex",
      "Chapters/00-Abstract.tex",
      "Chapters/01-KhaoSatHeThong.tex",
      "Chapters/02-ThietKeCSDL.tex",
    ]);
  });

  it("no template: keeps the Word cover, drops the Word's own nav lists, and main.tex has no \\maketitle", () => {
    const parsed: ParsedDocx = {
      rawBlocks: [],
      bodyFontSizePt: 12,
      media: [],
      warnings: [],
      sections: [
        {
          id: "sec-0",
          title: "Phần mở đầu",
          level: 1,
          blocks: [
            { type: "paragraph", runs: [{ type: "text", text: "HỌC VIỆN CÔNG NGHỆ BƯU CHÍNH VIỄN THÔNG" }] },
            { type: "paragraph", runs: [{ type: "text", text: "Đào Duy Tâm – B23DVCN169" }] },
          ],
        },
        {
          id: "sec-1",
          title: "Mục lục",
          level: 1,
          blocks: [{ type: "paragraph", runs: [{ type: "text", text: "1. Chương 1 .... 2" }] }],
        },
        {
          id: "sec-2",
          title: "Danh sách bảng biểu",
          level: 1,
          blocks: [{ type: "paragraph", runs: [{ type: "text", text: "Bảng 1.1 .... 8" }] }],
        },
        {
          id: "sec-3",
          title: "Chương 1: Khảo sát hệ thống",
          level: 1,
          blocks: [
            { type: "heading", level: 1, text: "Chương 1: Khảo sát hệ thống", runs: [] },
            { type: "paragraph", runs: [{ type: "text", text: "Nội dung chương 1." }] },
          ],
        },
      ],
    };
    const plan = buildSmartSplitPlan(parsed, undefined);
    // The Word's cover stays (it IS the title page); the Word's own
    // "Mục lục / Danh sách bảng" are dropped — LaTeX regenerates them.
    const cover = plan.items.find((i) => i.title.includes("Phần mở đầu"));
    expect(cover?.included).toBe(true);
    expect(plan.items.find((i) => i.title === "Mục lục")?.included).toBe(false);
    expect(plan.items.find((i) => i.title === "Danh sách bảng biểu")?.included).toBe(false);
    // The cover file must not carry a phantom "\chapter{Phần mở đầu}".
    expect(cover?.latexContent).not.toContain("\\chapter{Phần mở đầu}");
    expect(cover?.latexContent).toContain("Đào Duy Tâm");
    const { files } = applySplitPlan(plan.items, [], SAMPLE_VARS, undefined);
    const main = files.find((f) => f.path === "main.tex")?.content as string;
    expect(main).not.toContain("\\maketitle");
    expect(main).toContain("\\tableofcontents");
    expect(main).toContain("\\listoffigures");
    expect(main).toContain("\\listoftables");
    // The cover does not start with \chapter (its heading was stripped),
    // so it is \input — it flows continuously instead of forcing a page
    // break. A real chapter still uses \include.
    expect(main).toContain("\\input{Chapters/01-PhanMoDau}");
    expect(main).not.toContain("\\include{Chapters/01-PhanMoDau}");
  });

  it("generates standalone main.tex + Chapters/ when no template is provided", () => {
    const plan = buildSplitPlan(SAMPLE_PARSED, undefined);
    const { files, mainFile } = applySplitPlan(plan, SAMPLE_PARSED.media, SAMPLE_VARS, undefined);

    expect(mainFile).toBe("main.tex");
    const main = files.find((f) => f.path === "main.tex");
    expect(typeof main?.content).toBe("string");
    expect(main?.content as string).toContain("\\documentclass[12pt,a4paper]{report}");
    expect(main?.content as string).toContain("\\include{Chapters/");
    expect(files.some((f) => f.path === "Figures/fig-01.png")).toBe(true);
  });

  it("synchronizes TopicDetail.tex \\include lines when a chapter is excluded and populates Variables.tex", () => {
    const template = getBuiltinLatexTemplate();
    const plan = buildSplitPlan(SAMPLE_PARSED, template);
    plan[3].included = false; // Exclude Chương 2

    const { files, mainFile } = applySplitPlan(plan, SAMPLE_PARSED.media, SAMPLE_VARS, template);
    expect(mainFile).toBe("TopicDetail.tex");

    const topic = files.find((f) => f.path === "TopicDetail.tex")?.content as string;
    expect(topic).toContain("\\include{Chapters/01-KhaoSatHeThong}");
    expect(topic).not.toContain("02-ThietKeCSDL");
    expect(topic).not.toContain("01-Chuong1}");

    const vars = files.find((f) => f.path === "Variables/Variables.tex")?.content as string;
    expect(vars).toContain("\\title{BÁO CÁO BÀI TẬP LỚN}");
    expect(vars).toContain("\\firstauthor{Nguyễn Văn A - B26001}");
    expect(vars).toContain("\\secondauthor{Trần Thị B - B26002}");
    expect(vars).toContain("\\supervisor{TS. Phan Thị Hà}");
  });

  it("places chapter includes in the main body, not before the abstract, for templates without BEGIN/END markers", () => {
    const template = getBuiltinLatexTemplate();
    // Simulate an imported template like the real IPLeiria one: front-matter
    // Abstract include first, main-body chapter includes after \tableofcontents.
    const topicDetail = template.files.find((f) => f.path === "TopicDetail.tex");
    if (topicDetail && typeof topicDetail.content === "string") {
      topicDetail.content = topicDetail.content
        .replace("% BEGIN_CHAPTERS\n\\include{Chapters/01-Chuong1}\n% END_CHAPTERS", "\\include{Chapters/01-KhaoSatVaER}\n\\include{Chapters/02-ChuyenDoiVaBCNF}")
        .replace("\\pagenumbering{arabic}", "\\pagenumbering{arabic}");
    }
    const plan = buildSplitPlan(SAMPLE_PARSED, template);
    const { files } = applySplitPlan(plan, SAMPLE_PARSED.media, SAMPLE_VARS, template);
    const topic = files.find((f) => f.path === "TopicDetail.tex")?.content as string;

    const abstractIdx = topic.indexOf("\\include{Chapters/00-Abstract}");
    const ch1Idx = topic.indexOf("\\include{Chapters/01-KhaoSatHeThong}");
    const tocIdx = topic.indexOf("\\tableofcontents");
    expect(abstractIdx).toBeGreaterThan(-1);
    expect(ch1Idx).toBeGreaterThan(tocIdx);
    expect(ch1Idx).toBeGreaterThan(abstractIdx);
    expect(topic).not.toContain("01-KhaoSatVaER");
    expect(topic).not.toContain("02-ChuyenDoiVaBCNF");
  });

  it("writes real BibTeX for the references section and converts the acronym list", () => {
    const template = getBuiltinLatexTemplate();
    const parsed: ParsedDocx = {
      rawBlocks: [],
      bodyFontSizePt: 12,
      media: [],
      warnings: [],
      sections: [
        {
          id: "sec-1",
          title: "Chương 1: Mở đầu",
          level: 1,
          blocks: [
            { type: "heading", level: 1, text: "Chương 1: Mở đầu", runs: [] },
            { type: "paragraph", runs: [{ type: "text", text: "Nội dung." }] },
          ],
        },
        {
          id: "sec-2",
          title: "DANH MỤC TỪ VIẾT TẮT",
          level: 1,
          blocks: [
            { type: "heading", level: 1, text: "DANH MỤC TỪ VIẾT TẮT", runs: [] },
            {
              type: "paragraph",
              runs: [{ type: "text", text: "-  UML : Unified Modeling Language" }],
            },
          ],
        },
        {
          id: "sec-3",
          title: "TÀI LIỆU THAM KHẢO",
          level: 1,
          blocks: [
            { type: "heading", level: 1, text: "TÀI LIỆU THAM KHẢO", runs: [] },
            {
              type: "paragraph",
              runs: [{ type: "text", text: "[1]  Martin Fowler (2004), UML Distilled, 3rd Edition, Addison-Wesley Professional." }],
            },
          ],
        },
      ],
    };

    const plan = buildSplitPlan(parsed, template);
    const bib = plan.find((p) => p.kind === "bibliography");
    expect(bib?.targetPath).toBe("Bibliography/Bibliography.bib");
    expect(bib?.latexContent).toContain("@book{fowler2004,");
    expect(bib?.latexContent).not.toContain("\\chapter");

    const acr = plan.find((p) => p.kind === "acronyms");
    expect(acr?.targetPath).toBe("Matter/05-Acronyms.tex");
    expect(acr?.included).toBe(true);
    expect(acr?.latexContent).toContain("\\newacronym{acr_uml}{UML}{Unified Modeling Language}");

    const { files } = applySplitPlan(plan, [], SAMPLE_VARS, template);
    const topic = files.find((f) => f.path === "TopicDetail.tex")?.content as string;
    // Neither the .bib nor the acronym file is a chapter, so neither may be
    // \include'd in the main file (the template loads acronyms via
    // \loadglsentries and the bibliography via \printbibliography instead).
    expect(topic).not.toContain("\\include{Bibliography/Bibliography");
    expect(topic).not.toContain("\\include{Matter/05-Acronyms");
  });

  // --- Task 4: template introspection, missing slots, standalone article ---
  const CUSTOM_TEMPLATE: TemplateRecord = {
    id: "custom-article",
    name: "Custom article",
    description: "",
    isBuiltin: false,
    mainFile: "main.tex",
    createdAt: 0,
    // PTIT default splitRules pointing at paths this template does not have
    // (must be filtered out by buildSmartSplitPlan).
    splitRules: [
      { keywords: ["lời cảm ơn"], targetPath: "Matter/03-Acknowledgements.tex", kind: "matter" },
    ],
    files: [
      {
        path: "main.tex",
        type: "text",
        content: [
          "\\documentclass{article}",
          "\\usepackage{graphicx}",
          "\\begin{document}",
          "\\input{sections/intro}",
          "\\input{sections/methods}",
          "\\printbibliography",
          "\\end{document}",
          "",
        ].join("\n"),
      },
      { path: "sections/intro.tex", type: "text", content: "\\section{Intro}\n" },
      { path: "sections/methods.tex", type: "text", content: "\\section{Methods}\n" },
    ],
  };

  it("inspectTemplate detects \\input, custom chapterDir, and \\section topLevelCmd", () => {
    const inspection = inspectTemplate(CUSTOM_TEMPLATE);
    expect(inspection.includeCmd).toBe("\\input");
    expect(inspection.chapterDir).toBe("sections");
    expect(inspection.topLevelCmd).toBe("\\section");
    expect(inspection.referencedSlots).toEqual([
      "sections/intro.tex",
      "sections/methods.tex",
    ]);
    expect(inspection.hasPrintBibliography).toBe(true);

    const builtin = inspectTemplate(getBuiltinLatexTemplate());
    expect(builtin.includeCmd).toBe("\\include");
    expect(builtin.chapterDir).toBe("Chapters");
    expect(builtin.topLevelCmd).toBe("\\chapter");
    expect(builtin.referencedSlots).toContain("Matter/03-Acknowledgements.tex");
    expect(builtin.referencedSlots).toContain("Chapters/00-Abstract.tex");
    expect(builtin.hasPrintBibliography).toBe(true);
    expect(builtin.hasPrintGlossary).toBe(true);
    expect(builtin.hasPrintAcronyms).toBe(true);
  });

  it("buildSmartSplitPlan uses custom chapterDir and \\section for \\input templates", () => {
    const parsed: ParsedDocx = {
      rawBlocks: [],
      bodyFontSizePt: 12,
      media: [],
      warnings: [],
      sections: [
        {
          id: "sec-1",
          title: "Chương 1: Khảo sát",
          level: 1,
          blocks: [
            { type: "heading", level: 1, text: "Chương 1: Khảo sát", runs: [] },
            { type: "paragraph", runs: [{ type: "text", text: "Nội dung." }] },
          ],
        },
      ],
    };
    const plan = buildSmartSplitPlan(parsed, CUSTOM_TEMPLATE);
    expect(plan.items).toHaveLength(1);
    expect(plan.items[0].targetPath).toBe("sections/01-KhaoSat.tex");
    // Heading text is not cleaned here (parseDocx's cleanSectionTitles does
    // that); the level shift itself is what this test checks.
    expect(plan.items[0].latexContent).toContain("\\section{Chương 1: Khảo sát}");
    expect(plan.items[0].latexContent).not.toContain("\\chapter");
    // The PTIT default rule for "Lời cảm ơn" was filtered out (its target
    // does not exist in this template), so no item maps to Matter/.
    expect(plan.items[0].targetPath).not.toContain("Matter/");
  });

  it("applySplitPlan comments out missing template slots, \\printbibliography, and \\printglossary when omitted in Word", () => {
    const template = getBuiltinLatexTemplate();
    // Word has only chapters: no Acknowledgements, Abstract, glossary,
    // acronyms, or bibliography sections.
    const parsed: ParsedDocx = {
      rawBlocks: [],
      bodyFontSizePt: 12,
      media: [],
      warnings: [],
      sections: [
        {
          id: "sec-1",
          title: "Chương 1: Khảo sát",
          level: 1,
          blocks: [
            { type: "heading", level: 1, text: "Chương 1: Khảo sát", runs: [] },
            { type: "paragraph", runs: [{ type: "text", text: "Nội dung." }] },
          ],
        },
      ],
    };
    const plan = buildSmartSplitPlan(parsed, template);
    expect(plan.missingSlots.map((s) => s.targetPath)).toContain(
      "Matter/03-Acknowledgements.tex"
    );
    expect(plan.missingSlots.map((s) => s.targetPath)).toContain(
      "Chapters/00-Abstract.tex"
    );
    expect(plan.missingSlots.map((s) => s.directive)).toContain("bibliography");
    expect(plan.missingSlots.every((s) => s.keepBoilerplate === false)).toBe(true);

    const { files } = applySplitPlan(plan.items, [], SAMPLE_VARS, template, {
      missingSlots: plan.missingSlots,
      inspection: plan.inspection,
    });
    const topic = files.find((f) => f.path === "TopicDetail.tex")?.content as string;
    expect(topic).toContain(
      "% [Omitted: missing in Word] \\include{Matter/03-Acknowledgements}"
    );
    expect(topic).toContain(
      "% [Omitted: missing in Word] \\include{Chapters/00-Abstract}"
    );
    expect(topic).toContain(
      "% [Omitted: missing in Word] \\loadglsentries{Matter/04-Glossary}"
    );
    expect(topic).toContain(
      "% [Omitted: missing in Word] \\printbibliography"
    );
    expect(topic).toContain("% [Omitted: missing in Word] \\printglossary");
    // The real chapter is still included.
    expect(topic).toContain("\\include{Chapters/01-KhaoSat}");
  });

  it("applySplitPlan keeps missing template slot when keepBoilerplate is true", () => {
    const template = getBuiltinLatexTemplate();
    const parsed: ParsedDocx = {
      rawBlocks: [],
      bodyFontSizePt: 12,
      media: [],
      warnings: [],
      sections: [
        {
          id: "sec-1",
          title: "Chương 1: Khảo sát",
          level: 1,
          blocks: [
            { type: "heading", level: 1, text: "Chương 1: Khảo sát", runs: [] },
            { type: "paragraph", runs: [{ type: "text", text: "Nội dung." }] },
          ],
        },
      ],
    };
    const plan = buildSmartSplitPlan(parsed, template);
    const kept = plan.missingSlots.map((s) =>
      s.targetPath === "Matter/03-Acknowledgements.tex"
        ? { ...s, keepBoilerplate: true }
        : s
    );
    const { files } = applySplitPlan(plan.items, [], SAMPLE_VARS, template, {
      missingSlots: kept,
      inspection: plan.inspection,
    });
    const topic = files.find((f) => f.path === "TopicDetail.tex")?.content as string;
    expect(topic).toContain("\\include{Matter/03-Acknowledgements}");
    expect(topic).not.toContain(
      "% [Omitted: missing in Word] \\include{Matter/03-Acknowledgements}"
    );
    // Other missing slots are still commented out.
    expect(topic).toContain(
      "% [Omitted: missing in Word] \\include{Chapters/00-Abstract}"
    );
  });

  it("applySplitPlan emits single-file article main.tex when standaloneMode is auto and document has 0 headings", () => {
    const flatParsed: ParsedDocx = {
      rawBlocks: [],
      bodyFontSizePt: 12,
      media: [],
      warnings: [],
      sections: [
        {
          id: "sec-0",
          title: "Phần mở đầu",
          level: 1,
          blocks: [
            { type: "paragraph", runs: [{ type: "text", text: "Nội dung tài liệu." }] },
            { type: "heading", level: 2, text: "Mục nhỏ", runs: [] },
            { type: "paragraph", runs: [{ type: "text", text: "Chi tiết." }] },
          ],
        },
      ],
    };
    const plan = buildSplitPlan(flatParsed, undefined);
    const { files, mainFile } = applySplitPlan(plan, [], SAMPLE_VARS, undefined, {
      standaloneMode: "auto",
    });
    expect(mainFile).toBe("main.tex");
    expect(files.map((f) => f.path)).toEqual(["main.tex"]);
    const main = files.find((f) => f.path === "main.tex")?.content as string;
    expect(main).toContain("\\documentclass[12pt,a4paper]{article}");
    expect(main).toContain("Nội dung tài liệu.");
    expect(main).toContain("\\subsection{Mục nhỏ}");
    expect(main).not.toContain("\\chapter{Phần mở đầu}");
    expect(main).not.toContain("\\tableofcontents");
    expect(main).not.toContain("\\include{Chapters/");

    // As soon as there are >= 2 sections, auto mode switches back to report.
    const twoSections: ParsedDocx = {
      ...flatParsed,
      sections: [
        flatParsed.sections[0],
        {
          id: "sec-1",
          title: "Chương 1: Khảo sát",
          level: 1,
          blocks: [
            { type: "heading", level: 1, text: "Chương 1: Khảo sát", runs: [] },
            { type: "paragraph", runs: [{ type: "text", text: "Nội dung." }] },
          ],
        },
      ],
    };
    const plan2 = buildSplitPlan(twoSections, undefined);
    const out2 = applySplitPlan(plan2, [], SAMPLE_VARS, undefined, {
      standaloneMode: "auto",
    });
    const main2 = out2.files.find((f) => f.path === "main.tex")?.content as string;
    expect(main2).toContain("\\documentclass[12pt,a4paper]{report}");
    expect(main2).toContain("\\include{Chapters/");
  });

  it("buildSmartSplitPlan places Phụ lục / Appendix sections as kind appendix", () => {
    const template = getBuiltinLatexTemplate();
    const parsed: ParsedDocx = {
      rawBlocks: [],
      bodyFontSizePt: 12,
      media: [],
      warnings: [],
      sections: [
        {
          id: "sec-1",
          title: "Chương 1: Khảo sát",
          level: 1,
          blocks: [
            { type: "heading", level: 1, text: "Chương 1: Khảo sát", runs: [] },
            { type: "paragraph", runs: [{ type: "text", text: "Nội dung." }] },
          ],
        },
        {
          id: "sec-2",
          title: "Phụ lục A: Bảng hỏi",
          level: 1,
          blocks: [
            { type: "heading", level: 1, text: "Phụ lục A: Bảng hỏi", runs: [] },
            { type: "paragraph", runs: [{ type: "text", text: "Nội dung phụ lục." }] },
          ],
        },
      ],
    };
    const plan = buildSmartSplitPlan(parsed, template);
    const appendix = plan.items.find((it) => it.title.includes("Phụ lục"));
    expect(appendix?.kind).toBe("appendix");
    expect(appendix?.targetPath).toBe("Chapters/02-PhuLucABangHoi.tex");

    const { files } = applySplitPlan(plan.items, [], SAMPLE_VARS, template, {
      missingSlots: plan.missingSlots,
      inspection: plan.inspection,
    });
    const topic = files.find((f) => f.path === "TopicDetail.tex")?.content as string;
    expect(topic).toContain("\\appendix");
    expect(topic).toContain("\\include{Chapters/02-PhuLucABangHoi}");
    // Appendix include comes after the \appendix line.
    expect(topic.indexOf("\\appendix")).toBeLessThan(
      topic.indexOf("\\include{Chapters/02-PhuLucABangHoi}")
    );
  });
});

describe("Word cover → split plan note (v8)", () => {
  // Mirror of the real baocao.docx cover: two cover tables (bìa ngoài +
  // bìa trong) in the first section, metadata already extracted from them.
  const coverParsed: ParsedDocx = {
    rawBlocks: [],
    bodyFontSizePt: 12,
    media: [],
    warnings: [],
    metadata: {
      title: "BÁO CÁO BÀI TẬP LỚN PHÂN TÍCH VÀ THIẾT KẾ HỆ THỐNG THÔNG TIN",
      subtitle: "ĐỀ TÀI: HỆ THỐNG QUẢN LÝ PHÒNG KHÁM TƯ NHÂN (CLINICMAN)",
      authors: ["Đào Duy Tâm – B23DVCN169"],
      supervisor: "ThS. Vũ Đình Tân",
      course: "Học phần: Phân tích và Thiết kế Hệ thống Thông tin",
      degree: "Lớp: D23VHCN01-B – Nhóm lớp: VH11",
      date: "Hà Nội, 2026",
      departmentLine: "KHOA CÔNG NGHỆ THÔNG TIN 1",
    },
    sections: [
      {
        id: "sec-0",
        title: "Phần mở đầu",
        level: 1,
        blocks: [
          {
            type: "table",
            rows: [
              {
                cells: [
                  { runs: [{ type: "text", text: "Giảng viên hướng dẫn:" }], colSpan: 1 },
                  { runs: [{ type: "text", text: "ThS. Vũ Đình Tân" }], colSpan: 1 },
                ],
              },
              {
                cells: [
                  { runs: [{ type: "text", text: "Sinh viên thực hiện:" }], colSpan: 1 },
                  { runs: [{ type: "text", text: "Đào Duy Tâm" }], colSpan: 1 },
                ],
              },
            ],
          },
        ],
      },
      {
        id: "sec-1",
        title: "Chương 1: Khảo sát hệ thống",
        level: 1,
        blocks: [
          { type: "heading", level: 1, text: "Chương 1: Khảo sát hệ thống", runs: [] },
          { type: "paragraph", runs: [{ type: "text", text: "Nội dung chương 1." }] },
        ],
      },
    ],
  };

  const coverVars: VariablesData = {
    title: "BÁO CÁO BÀI TẬP LỚN PHÂN TÍCH VÀ THIẾT KẾ HỆ THỐNG THÔNG TIN",
    subtitle: "ĐỀ TÀI: HỆ THỐNG QUẢN LÝ PHÒNG KHÁM TƯ NHÂN (CLINICMAN)",
    authors: ["Đào Duy Tâm – B23DVCN169"],
    supervisor: "ThS. Vũ Đình Tân",
    supervisormail: "email@university.edu.vn",
    university: "Học viện Công nghệ Bưu chính Viễn thông",
    department: "Khoa Công nghệ Thông tin 1",
    degree: "Lớp: D23VHCN01-B – Nhóm lớp: VH11",
    course: "Học phần: Phân tích và Thiết kế Hệ thống Thông tin",
    date: "Hà Nội, 2026",
  };

  it("excludes the Word-cover section with a note explaining why", () => {
    const template = getBuiltinLatexTemplate();
    const plan = buildSmartSplitPlan(coverParsed, template);
    const cover = plan.items[0];
    expect(cover.title).toBe("Phần mở đầu");
    expect(cover.included).toBe(false);
    expect(cover.note).toMatch(/Bìa Word đã đưa vào Variables/);
    expect(cover.note).toMatch(/khỏi trùng bìa/);
    // The cover file is not written, so the template covers are the only ones.
    const { files } = applySplitPlan(plan.items, [], coverVars, template);
    expect(files.some((f) => f.path === cover.targetPath)).toBe(false);
    const varsFile = files.find((f) => f.path === "Variables/Variables.tex");
    expect(varsFile).toBeDefined();
    expect(varsFile?.content).toContain("Đào Duy Tâm – B23DVCN169");
    expect(varsFile?.content).toContain("ThS. Vũ Đình Tân");
    expect(varsFile?.content).not.toContain("Sinh viên thực hiện - Mã SV");
    expect(varsFile?.content).not.toContain("TS. Giảng viên hướng dẫn");
  });

  it("no cover note when the document has no cover metadata", () => {
    const template = getBuiltinLatexTemplate();
    const parsed: ParsedDocx = { ...coverParsed, metadata: undefined };
    const plan = buildSmartSplitPlan(parsed, template);
    expect(plan.items[0].note).toBeUndefined();
  });

  it("no cover note in standalone mode (no template, section stays included)", () => {
    const plan = buildSmartSplitPlan(coverParsed, undefined);
    expect(plan.items[0].included).toBe(true);
    expect(plan.items[0].note).toBeUndefined();
  });
});
