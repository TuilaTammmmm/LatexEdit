import { describe, it, expect } from "vitest";
import { getBuiltinLatexTemplate } from "@/lib/presets/latex-template";
import { buildSplitPlan, applySplitPlan, type VariablesData } from "@/lib/splitter";
import type { ParsedDocx } from "@/lib/docx/parser";

const SAMPLE_PARSED: ParsedDocx = {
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
      "Chapters/01-Chuong1KhaoSatHeThong.tex",
      "Chapters/02-Chuong2ThietKeCSDL.tex",
    ]);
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
    expect(topic).toContain("\\include{Chapters/01-Chuong1KhaoSatHeThong}");
    expect(topic).not.toContain("02-Chuong2ThietKeCSDL");
    expect(topic).not.toContain("01-Chuong1}");

    const vars = files.find((f) => f.path === "Variables/Variables.tex")?.content as string;
    expect(vars).toContain("\\title{BÁO CÁO BÀI TẬP LỚN}");
    expect(vars).toContain("\\firstauthor{Nguyễn Văn A - B26001}");
    expect(vars).toContain("\\secondauthor{Trần Thị B - B26002}");
    expect(vars).toContain("\\supervisor{TS. Phan Thị Hà}");
  });
});
