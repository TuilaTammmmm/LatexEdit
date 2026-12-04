import { escapeLatex } from "./docx/escape";
import { emitSectionLatex } from "./docx/latex-emit";
import type { ExtractedMedia, ParsedDocx } from "./docx/parser";
import type { TemplateRecord, VirtualFileInput } from "./types";

export interface SplitSectionItem {
  id: string;
  title: string;
  targetPath: string;
  kind: "chapter" | "matter" | "abstract" | "bibliography" | "appendix";
  included: boolean;
  latexContent: string;
}

export interface VariablesData {
  title: string;
  subtitle: string;
  authors: string[];
  supervisor: string;
  supervisormail: string;
  university: string;
  department: string;
  degree: string;
  course: string;
  date: string;
}

export const DEFAULT_VARIABLES: VariablesData = {
  title: "BÁO CÁO BÀI TẬP LỚN",
  subtitle: "TÊN ĐỀ TÀI",
  authors: ["Sinh viên thực hiện - Mã SV"],
  supervisor: "TS. Giảng viên hướng dẫn",
  supervisormail: "email@university.edu.vn",
  university: "Học viện Công nghệ Bưu chính Viễn thông",
  department: "Khoa Công nghệ Thông tin",
  degree: "Lớp: ... -- Nhóm ...",
  course: "Học phần: ...",
  date: `Hà Nội, ${new Date().getFullYear()}`,
};

export function normalizeVietnameseSlug(input: string): string {
  const noAccent = input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D");

  const words = noAccent
    .replace(/[^a-zA-Z0-9\s]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (words.length === 0) return "Section";
  return words
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join("")
    .slice(0, 40);
}

export function buildSplitPlan(
  parsed: ParsedDocx,
  template?: TemplateRecord
): SplitSectionItem[] {
  let chapterNum = 1;
  const usedPaths = new Set<string>();

  return parsed.sections.map((sec, idx) => {
    const lowerTitle = sec.title.toLowerCase();
    let targetPath = "";
    let kind: SplitSectionItem["kind"] = "chapter";

    if (template) {
      const matchedRule = template.splitRules.find((rule) =>
        rule.keywords.some((kw) => lowerTitle.includes(kw.toLowerCase()))
      );
      if (matchedRule) {
        targetPath = matchedRule.targetPath;
        kind = matchedRule.kind;
      }
    }

    if (!targetPath) {
      const prefix = String(chapterNum++).padStart(2, "0");
      const slug = normalizeVietnameseSlug(sec.title);
      targetPath = `Chapters/${prefix}-${slug}.tex`;
      kind = "chapter";
    }

    // Ensure unique targetPath
    if (usedPaths.has(targetPath)) {
      const extIdx = targetPath.lastIndexOf(".");
      const base = extIdx >= 0 ? targetPath.slice(0, extIdx) : targetPath;
      const ext = extIdx >= 0 ? targetPath.slice(extIdx) : "";
      targetPath = `${base}-${idx + 1}${ext}`;
    }
    usedPaths.add(targetPath);

    let latexContent = emitSectionLatex(sec);
    if (kind === "matter" || kind === "abstract") {
      // Strip \chapter{...} if it came from a heading, replace with \chapter*{...}
      latexContent = latexContent.replace(/^\\chapter\{([^}]*)\}/m, "\\thispagestyle{plain}\n\\chapter*{$1}");
      if (!latexContent.includes("\\chapter*")) {
        latexContent = `\\thispagestyle{plain}\n\\chapter*{${escapeLatex(sec.title)}}\n\n${latexContent}`;
      }
    }

    return {
      id: sec.id,
      title: sec.title,
      targetPath,
      kind,
      included: true,
      latexContent,
    };
  });
}

function buildVariablesTex(vars: VariablesData): string {
  const ordinals = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh"];
  const authorLines = vars.authors
    .filter((a) => a.trim().length > 0)
    .slice(0, ordinals.length)
    .map((author, i) => `\\${ordinals[i]}author{${escapeLatex(author.trim())}}`);

  return [
    "% Tự động sinh từ Word-to-LaTeX Console",
    "\\makeatletter",
    "\\providecommand{\\sixthauthor}[1]{\\gdef\\sixthauthorname{#1}}",
    "\\providecommand{\\seventhauthor}[1]{\\gdef\\seventhauthorname{#1}}",
    "\\makeatother",
    "",
    ...authorLines,
    "",
    `\\supervisor{${escapeLatex(vars.supervisor)}}`,
    `\\supervisormail{${escapeLatex(vars.supervisormail)}}`,
    "",
    `\\title{${escapeLatex(vars.title)}}`,
    `\\subtitle{${escapeLatex(vars.subtitle)}}`,
    `\\university{${escapeLatex(vars.university)}}`,
    `\\department{${escapeLatex(vars.department)}}`,
    `\\degree{${escapeLatex(vars.degree)}}`,
    `\\course{${escapeLatex(vars.course)}}`,
    `\\date{${escapeLatex(vars.date)}}`,
    "",
  ].join("\n");
}

function stripTexExt(path: string): string {
  return path.replace(/\.tex$/i, "");
}

function updateMainIncludes(
  mainContent: string,
  chapterPaths: string[]
): string {
  const includeLines = chapterPaths
    .map((p) => `\\include{${stripTexExt(p)}}`)
    .join("\n");

  const markerRegex = /% BEGIN_CHAPTERS[\s\S]*?% END_CHAPTERS/;
  if (markerRegex.test(mainContent)) {
    return mainContent.replace(
      markerRegex,
      `% BEGIN_CHAPTERS\n${includeLines}\n% END_CHAPTERS`
    );
  }

  // Fallback for imported templates without marker comments: replace existing Chapters/ includes
  const lines = mainContent.split("\n");
  const firstChapIdx = lines.findIndex((l) => /\\include\{Chapters\//.test(l));
  if (firstChapIdx >= 0) {
    const filtered = lines.filter(
      (l) => !/\\include\{Chapters\/(?!00-Abstract)/.test(l)
    );
    filtered.splice(firstChapIdx, 0, includeLines);
    return filtered.join("\n");
  }

  return mainContent.replace(
    "\\end{document}",
    `${includeLines}\n\n\\end{document}`
  );
}

function buildStandaloneMainTex(
  vars: VariablesData,
  includedItems: SplitSectionItem[]
): string {
  const includes = includedItems
    .map((item) => `\\include{${stripTexExt(item.targetPath)}}`)
    .join("\n");

  return [
    "\\documentclass[12pt,a4paper]{report}",
    "\\usepackage[utf8]{vietnam}",
    "\\usepackage{amsmath,amssymb}",
    "\\usepackage{graphicx}",
    "\\usepackage{booktabs,tabularx,multirow,longtable}",
    "\\usepackage{float}",
    "\\usepackage{hyperref}",
    "\\usepackage[top=2.5cm,bottom=2.5cm,left=3cm,right=2.5cm]{geometry}",
    "",
    `\\title{${escapeLatex(vars.title)}}`,
    `\\author{${escapeLatex(vars.authors.join(", "))}}`,
    `\\date{${escapeLatex(vars.date)}}`,
    "",
    "\\begin{document}",
    "\\maketitle",
    "\\tableofcontents",
    "",
    includes,
    "",
    "\\end{document}",
    "",
  ].join("\n");
}

export function applySplitPlan(
  items: SplitSectionItem[],
  media: ExtractedMedia[],
  variables: VariablesData,
  template?: TemplateRecord
): { files: VirtualFileInput[]; mainFile: string } {
  const fileMap = new Map<string, VirtualFileInput>();
  const included = items.filter((item) => item.included);

  if (template) {
    // 1. Copy template files
    for (const tf of template.files) {
      if (tf.type === "text" && typeof tf.content === "string") {
        fileMap.set(tf.path, { path: tf.path, type: "text", content: tf.content });
      } else if (tf.content instanceof Uint8Array) {
        const copy = new Uint8Array(tf.content);
        fileMap.set(tf.path, {
          path: tf.path,
          type: "binary",
          content: new Blob([copy.buffer]),
        });
      }
    }

    // 2. Write split sections
    for (const item of included) {
      fileMap.set(item.targetPath, {
        path: item.targetPath,
        type: "text",
        content: item.latexContent,
      });
    }

    // 3. Update Variables/Variables.tex if it exists in template
    if (fileMap.has("Variables/Variables.tex")) {
      fileMap.set("Variables/Variables.tex", {
        path: "Variables/Variables.tex",
        type: "text",
        content: buildVariablesTex(variables),
      });
    }

    // 4. Update mainFile chapter includes
    const chapterPaths = included
      .filter((i) => i.kind === "chapter")
      .map((i) => i.targetPath);
    const mainEntry = fileMap.get(template.mainFile);
    if (mainEntry && typeof mainEntry.content === "string") {
      fileMap.set(template.mainFile, {
        path: template.mainFile,
        type: "text",
        content: updateMainIncludes(mainEntry.content, chapterPaths),
      });
    }
  } else {
    // Standalone project without template
    for (const item of included) {
      fileMap.set(item.targetPath, {
        path: item.targetPath,
        type: "text",
        content: item.latexContent,
      });
    }
    fileMap.set("main.tex", {
      path: "main.tex",
      type: "text",
      content: buildStandaloneMainTex(variables, included),
    });
  }

  // 5. Add extracted media to Figures/
  for (const m of media) {
    const copy = new Uint8Array(m.data);
    fileMap.set(m.targetPath, {
      path: m.targetPath,
      type: "binary",
      content: new Blob([copy.buffer], { type: m.mimeType }),
    });
  }

  return {
    files: Array.from(fileMap.values()),
    mainFile: template ? template.mainFile : "main.tex",
  };
}
