import { escapeLatex } from "./docx/escape";
import { cleanHeadingText } from "./docx/parser";
import { emitAcronymsTex, emitBibliographyBib, emitSectionLatex, imageDimensions } from "./docx/latex-emit";
import type { ExtractedMedia, ParsedDocx } from "./docx/parser";
import type { TemplateRecord, VirtualFileInput } from "./types";

export interface SplitSectionItem {
  id: string;
  title: string;
  targetPath: string;
  kind: "chapter" | "matter" | "abstract" | "bibliography" | "appendix" | "acronyms";
  included: boolean;
  latexContent: string;
  /** blockIndex of the section's first raw block (stable key for UI overrides). */
  startBlockIndex?: number;
  /** Short explanation shown under the item when it was auto-excluded. */
  note?: string;
}

export interface TemplateInspection {
  includeCmd: "\\include" | "\\input";
  chapterDir: string;
  topLevelCmd: "\\chapter" | "\\section" | "\\part";
  /** Template file paths referenced from main.tex (normalized with .tex). */
  referencedSlots: string[];
  /** \loadglsentries targets from main.tex (acronym = loaded with [\acronymtype]). */
  glossarySlots: Array<{ path: string; acronym: boolean }>;
  hasPrintBibliography: boolean;
  hasPrintGlossary: boolean;
  hasPrintAcronyms: boolean;
}

export interface MissingTemplateSlot {
  targetPath: string;
  label: string;
  directive: "include" | "glossary" | "bibliography" | "acronyms";
  keepBoilerplate: boolean;
}

export interface SmartSplitPlan {
  items: SplitSectionItem[];
  missingSlots: MissingTemplateSlot[];
  inspection?: TemplateInspection;
}

/**
 * Introspect a template's main file instead of hardcoding Chapters/ or
 * \include: detects \input vs \include (by frequency), the chapter
 * directory, \chapter vs \section top level, and every referenced slot.
 */
export function inspectTemplate(template: TemplateRecord): TemplateInspection {
  const mainEntry = template.files.find((f) => f.path === template.mainFile);
  const mainContent =
    mainEntry && typeof mainEntry.content === "string" ? mainEntry.content : "";

  const includeArgs = [...mainContent.matchAll(/\\include\{([^}]+)\}/g)].map(
    (m) => m[1]
  );
  const inputArgs = [...mainContent.matchAll(/\\input\{([^}]+)\}/g)].map(
    (m) => m[1]
  );
  const includeCmd: TemplateInspection["includeCmd"] =
    inputArgs.length > includeArgs.length ? "\\input" : "\\include";

  const norm = (p: string) => (p.endsWith(".tex") ? p : `${p}.tex`);
  const isStaticArg = (a: string) =>
    /^(Matter|Variables|Bibliography)\//.test(a) ||
    /(Cover|FPage|BPage)/i.test(a);
  const chapterArg = [...includeArgs, ...inputArgs].find((a) => !isStaticArg(a));
  const chapterDir = chapterArg
    ? chapterArg.includes("/")
      ? chapterArg.split("/")[0]
      : ""
    : "Chapters";

  const docClass =
    mainContent.match(/\\documentclass(?:\[[^\]]*\])?\{([^}]*)\}/)?.[1] ?? "";
  const isArticleClass = /^(article|ctexart|scrartcl)$/i.test(docClass.trim());
  const usesSectionOnly =
    /\\section\{/.test(mainContent) && !/\\chapter\{/.test(mainContent);
  const topLevelCmd: TemplateInspection["topLevelCmd"] =
    isArticleClass || usesSectionOnly ? "\\section" : "\\chapter";

  const glossarySlots: TemplateInspection["glossarySlots"] = [
    ...mainContent.matchAll(/\\loadglsentries(\[[^\]]*\])?\{([^}]+)\}/g),
  ].map((m) => ({
    path: norm(m[2]),
    acronym: /acronymtype/.test(m[1] ?? ""),
  }));
  const referencedSlots = Array.from(
    new Set(
      [...includeArgs, ...inputArgs, ...glossarySlots.map((g) => g.path)].map(norm)
    )
  );

  return {
    includeCmd,
    chapterDir,
    topLevelCmd,
    referencedSlots,
    glossarySlots,
    hasPrintBibliography: /\\printbibliography/.test(mainContent),
    // A bare \printglossary line (the acronyms variant carries [type=\acronymtype]).
    hasPrintGlossary: /^.*\\printglossary(?![^\n]*acronymtype).*$/m.test(mainContent),
    hasPrintAcronyms: /\\printglossary\[[^\]]*acronymtype[^\]]*\]/.test(mainContent),
  };
}

function slotLabel(targetPath: string): string {
  const base = targetPath.split("/").pop()?.replace(/\.(tex|bib)$/i, "") ?? targetPath;
  const known: Record<string, string> = {
    "03-Acknowledgements": "Lời cảm ơn",
    "00-Abstract": "Tóm tắt",
    "04-Glossary": "Thuật ngữ",
    "05-Acronyms": "Từ viết tắt",
    Bibliography: "Tài liệu tham khảo",
  };
  return known[base] ?? base;
}

/** Semantic match of a Word front/back-matter title against template slots. */
function matchReferencedSlot(
  lowerTitle: string,
  slots: string[]
): { targetPath: string; kind: SplitSectionItem["kind"] } | null {
  const matchers: Array<{
    test: RegExp;
    slot: RegExp;
    kind: SplitSectionItem["kind"];
  }> = [
    { test: /cảm ơn|acknowledg/i, slot: /acknowledg/i, kind: "matter" },
    { test: /tóm tắt|abstract/i, slot: /abstract/i, kind: "abstract" },
    { test: /tài liệu tham khảo|bibliography|references/i, slot: /bibliograph/i, kind: "bibliography" },
    { test: /danh mục từ viết tắt|acronym/i, slot: /acronym/i, kind: "acronyms" },
    { test: /thuật ngữ|glossary/i, slot: /glossar/i, kind: "matter" },
    { test: /phụ lục|appendix/i, slot: /appendix|appendices/i, kind: "appendix" },
  ];
  for (const m of matchers) {
    if (!m.test.test(lowerTitle)) continue;
    const hit = slots.find((s) => m.slot.test(s));
    if (hit) return { targetPath: hit, kind: m.kind };
  }
  return null;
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

const TEMPLATE_AUTO_GENERATED_KEYWORDS = [
  "phần mở đầu",
  "mục lục",
  "danh sách bảng biểu",
  "danh sách hình vẽ",
  "danh mục bảng",
  "danh mục hình",
  // NOTE: "danh mục từ viết tắt" is deliberately NOT here — its content is
  // converted to \newacronym entries in Matter/05-Acronyms.tex instead of
  // being dropped (the template's stale glossary for another subject would
  // otherwise survive untouched). "danh sách ..." stays excluded because
  // LaTeX regenerates those lists with \listoffigures / \listoftables.
];

// Without a template there is no template cover to fall back on, so the
// Word's own cover ("Phần mở đầu") must stay — only the navigational
// lists are dropped, because LaTeX regenerates them with correct page
// numbers (\tableofcontents / \listoffigures / \listoftables) while the
// Word's copies carry stale ones. This is the "no template → exactly
// like Word" rule: the Word's own content and order are kept, nothing
// from a template is imposed.
const STANDALONE_AUTO_GENERATED_KEYWORDS = [
  "mục lục",
  "danh sách bảng biểu",
  "danh sách hình vẽ",
  "danh mục bảng",
  "danh mục hình",
];

const UNNUMBERED_MATTER_KEYWORDS = [
  "lời cảm ơn",
  "cảm ơn",
  "tóm tắt",
  "lời mở đầu",
  "danh mục từ viết tắt",
  "danh sách bảng biểu",
  "danh sách hình vẽ",
  "mục lục",
  "tài liệu tham khảo",
  "acknowledgement",
  "abstract",
  "bibliography",
  "references",
];

export function buildSmartSplitPlan(
  parsed: ParsedDocx,
  template?: TemplateRecord
): SmartSplitPlan {
  const inspection = template ? inspectTemplate(template) : undefined;
  // Native pixel size per image (keyed by targetPath) so the emitter can
  // cap figure widths at >=150 DPI instead of stretching small images to
  // 0.9\textwidth (which is what looked pixelated / "vỡ").
  const imageDims = new Map<string, { width: number; height: number }>();
  for (const m of parsed.media) {
    const dims = imageDimensions(m.data);
    if (dims) imageDims.set(m.targetPath, dims);
  }
  const existingPaths = new Set(
    template ? template.files.map((f) => f.path) : []
  );
  const slotSet = new Set(inspection?.referencedSlots ?? []);
  // importTemplateZip assigns the default PTIT splitRules to arbitrary
  // user-uploaded templates; only rules whose target actually exists in
  // this template (files or referenced slots) may apply.
  const usableRules = template
    ? template.splitRules.filter(
        (rule) => existingPaths.has(rule.targetPath) || slotSet.has(rule.targetPath)
      )
    : [];
  const topCmd = inspection?.topLevelCmd ?? "\\chapter";
  const chapterDir = inspection?.chapterDir ?? "Chapters";

  let chapterNum = 1;
  const usedPaths = new Set<string>();

  const items: SplitSectionItem[] = parsed.sections.map((sec, idx) => {
    const lowerTitle = sec.title.toLowerCase();
    // Word's "Chương 1: ..."/"PHẦN 1: ..." prefixes are stripped: LaTeX
    // numbers chapters itself, and the slug (hence the filename) follows.
    const displayTitle = cleanHeadingText(sec.title, 1);
    let targetPath = "";
    let kind: SplitSectionItem["kind"] = "chapter";
    let included = true;

    // Acronym list: convert to \newacronym entries instead of dropping it.
    // Only with a template: the template owns Matter/05-Acronyms.tex and
    // loads it via \loadglsentries. Standalone projects have no glossaries
    // setup, so there the section stays an ordinary chapter.
    if (
      template &&
      lowerTitle.includes("danh mục từ viết tắt") &&
      (existingPaths.has("Matter/05-Acronyms.tex") ||
        slotSet.has("Matter/05-Acronyms.tex"))
    ) {
      targetPath = "Matter/05-Acronyms.tex";
      kind = "acronyms";
    }

    if (template) {
      const isAutoGenerated = TEMPLATE_AUTO_GENERATED_KEYWORDS.some((kw) =>
        lowerTitle.includes(kw)
      );
      if (isAutoGenerated) {
        included = false;
      }

      const matchedRule = usableRules.find((rule) =>
        rule.keywords.some((kw) => lowerTitle.includes(kw.toLowerCase()))
      );
      if (matchedRule && !targetPath) {
        targetPath = matchedRule.targetPath;
        kind = matchedRule.kind;
      }

      // No rule matched: semantically match front/back-matter Word sections
      // against the slots this template actually references in main.tex.
      if (!targetPath) {
        const semantic = matchReferencedSlot(lowerTitle, [
          ...inspection!.referencedSlots,
        ]);
        if (semantic) {
          targetPath = semantic.targetPath;
          kind = semantic.kind;
        }
      }
    } else {
      // No template: keep the Word's own structure, only the navigational
      // lists are dropped (LaTeX regenerates them; the Word's copies have
      // stale page numbers). The cover ("Phần mở đầu") stays — it IS the
      // title page when there is no template cover.
      const isNavList = STANDALONE_AUTO_GENERATED_KEYWORDS.some((kw) =>
        lowerTitle.includes(kw)
      );
      if (isNavList) {
        included = false;
      }
    }

    const isAppendix = /^(phụ lục|appendix)\b/i.test(sec.title.trim());
    if (!targetPath) {
      const prefix = included ? String(chapterNum++).padStart(2, "0") : "99";
      const slug = normalizeVietnameseSlug(displayTitle);
      targetPath = `${chapterDir}/${prefix}-${slug}.tex`;
      kind = isAppendix ? "appendix" : "chapter";
    } else if (isAppendix && kind === "chapter") {
      kind = "appendix";
    }

    // Ensure unique targetPath
    if (usedPaths.has(targetPath)) {
      const extIdx = targetPath.lastIndexOf(".");
      const base = extIdx >= 0 ? targetPath.slice(0, extIdx) : targetPath;
      const ext = extIdx >= 0 ? targetPath.slice(extIdx) : "";
      targetPath = `${base}-${idx + 1}${ext}`;
    }
    usedPaths.add(targetPath);

    // No template: the Word's cover ("Phần mở đầu") is the title page, so
    // it must not carry a "\chapter{Phần mở đầu}" heading — the Word's
    // cover has no such heading, and a stray one would print a phantom
    // chapter title above the cover. stripTopHeading drops the first
    // level-1 heading only when nothing has been emitted yet.
    const isStandaloneCover =
      !template && lowerTitle.includes("phần mở đầu");
    let latexContent =
      kind === "bibliography"
        ? emitBibliographyBib(sec)
        : kind === "acronyms"
          ? emitAcronymsTex(sec)
          : emitSectionLatex(sec, {
              topLevelCmd: topCmd,
              imageDimensions: imageDims,
              stripTopHeading: isStandaloneCover,
            });
    const isUnnumberedMatter = UNNUMBERED_MATTER_KEYWORDS.some((kw) =>
      lowerTitle.includes(kw)
    );
    // Bibliography content is BibTeX and acronym content is \newacronym
    // entries — neither is a LaTeX chapter, so the \chapter* rewrite below
    // must not touch them (it used to inject \chapter* into the .bib file).
    if (
      kind !== "bibliography" &&
      kind !== "acronyms" &&
      (kind === "matter" || kind === "abstract" || isUnnumberedMatter)
    ) {
      // Unnumbered front/back matter must use \chapter*{...} (or \section*{...}
      // for article templates) so it doesn't increment chapter numbers.
      const topRe = new RegExp(`^\\\\${topCmd.slice(1)}\\{([^}]*)\\}`, "m");
      latexContent = latexContent.replace(
        topRe,
        `\\thispagestyle{plain}\n\\${topCmd.slice(1)}*{$1}`
      );
      if (!latexContent.includes(`${topCmd}*`)) {
        latexContent = `\\thispagestyle{plain}\n\\${topCmd}*{${escapeLatex(displayTitle)}}\n\n${latexContent}`;
      }
    }

    // The Word cover lives in the first section ("Phần mở đầu") and its
    // fields were already extracted into Variables (parsed.metadata), so
    // the template's own Cover/FPage print the same info. Say so on the
    // item: without the note the unchecked box looks like a mistake and
    // the user re-checks it — which is how the Word cover ended up
    // printed twice below the template covers.
    const note =
      idx === 0 &&
      lowerTitle.trim() === "phần mở đầu" &&
      parsed.metadata &&
      Object.keys(parsed.metadata).length > 0 &&
      !included
        ? "Bìa Word đã đưa vào Variables — mẫu tự in trang bìa nên mục này mặc định bỏ chọn để khỏi trùng bìa."
        : undefined;

    return {
      id: sec.id,
      title: displayTitle,
      targetPath,
      kind,
      included,
      latexContent,
      startBlockIndex: sec.startBlockIndex,
      ...(note ? { note } : {}),
    };
  });

  // Missing template slots: referenced content slots no included Word
  // section maps to (excluding static cover/frontpage/backpage files,
  // Variables, and the sample chapters inside the BEGIN/END marker block,
  // which updateMainIncludes replaces wholesale). They default to
  // keepBoilerplate: false — applySplitPlan comments them out of main.tex
  // so stale sample text never reaches the compiled PDF.
  const missingSlots: MissingTemplateSlot[] = [];
  if (template && inspection) {
    const mainEntry = template.files.find((f) => f.path === template.mainFile);
    const mainContent =
      mainEntry && typeof mainEntry.content === "string"
        ? mainEntry.content
        : "";
    const markerBlock =
      mainContent.match(/% BEGIN_CHAPTERS[\s\S]*?% END_CHAPTERS/)?.[0] ?? "";
    const markerArgs = new Set(
      [...markerBlock.matchAll(/\\(?:include|input)\{([^}]+)\}/g)].map(
        (m) => (m[1].endsWith(".tex") ? m[1] : `${m[1]}.tex`)
      )
    );
    const isStaticSlot = (p: string) =>
      /(Cover|FPage|BPage)/i.test(p) ||
      p.startsWith("Variables/") ||
      p === template.mainFile ||
      markerArgs.has(p);
    const matchedByIncludedItem = (slot: string) =>
      items.some((it) => it.targetPath === slot && it.included);

    for (const slot of inspection.referencedSlots) {
      if (isStaticSlot(slot) || matchedByIncludedItem(slot)) continue;
      const gls = inspection.glossarySlots.find((g) => g.path === slot);
      missingSlots.push({
        targetPath: slot,
        label: slotLabel(slot),
        directive: gls ? (gls.acronym ? "acronyms" : "glossary") : "include",
        keepBoilerplate: false,
      });
    }
    if (
      inspection.hasPrintBibliography &&
      !items.some((it) => it.kind === "bibliography" && it.included)
    ) {
      missingSlots.push({
        targetPath: "Bibliography/Bibliography.bib",
        label: "Tài liệu tham khảo",
        directive: "bibliography",
        keepBoilerplate: false,
      });
    }
    // \printglossary with no glossary source at all (no \loadglsentries
    // slot): track it directly so the empty list is not printed.
    if (
      inspection.hasPrintGlossary &&
      !inspection.glossarySlots.some((g) => !g.acronym) &&
      !items.some((it) => it.kind === "acronyms" && it.included)
    ) {
      missingSlots.push({
        targetPath: "",
        label: "Thuật ngữ",
        directive: "glossary",
        keepBoilerplate: false,
      });
    }
    if (
      inspection.hasPrintAcronyms &&
      !inspection.glossarySlots.some((g) => g.acronym) &&
      !items.some((it) => it.kind === "acronyms" && it.included)
    ) {
      missingSlots.push({
        targetPath: "",
        label: "Từ viết tắt",
        directive: "acronyms",
        keepBoilerplate: false,
      });
    }
  }

  return { items, missingSlots, inspection };
}

/** Backward-compatible wrapper: the item list only. */
export function buildSplitPlan(
  parsed: ParsedDocx,
  template?: TemplateRecord
): SplitSectionItem[] {
  return buildSmartSplitPlan(parsed, template).items;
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

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Comment out missing template slots in main.tex so stale sample text never
 * compiles. Each omitted line is prefixed with
 * `% [Omitted: missing in Word] ` (slots with keepBoilerplate stay active).
 */
function commentMissingSlots(
  mainContent: string,
  missingSlots: MissingTemplateSlot[]
): string {
  const slots = missingSlots.filter((s) => !s.keepBoilerplate);
  if (slots.length === 0) return mainContent;
  const commentLine = (line: string) =>
    line.trimStart().startsWith("%") ? line : `% [Omitted: missing in Word] ${line}`;
  return mainContent
    .split("\n")
    .map((line) => {
      const trimmed = line.trim();
      for (const slot of slots) {
        const pathNoExt = slot.targetPath.replace(/\.tex$/i, "");
        if (slot.directive === "bibliography") {
          if (/\\printbibliography/.test(trimmed)) return commentLine(line);
        } else if (slot.directive === "glossary" || slot.directive === "acronyms") {
          if (
            slot.targetPath &&
            new RegExp(
              `\\\\loadglsentries(?:\\[[^\\]]*\\])?\\{${escapeRegExp(pathNoExt)}\\}`
            ).test(trimmed)
          ) {
            return commentLine(line);
          }
          if (slot.directive === "acronyms") {
            if (/\\printglossary\[[^\]]*acronymtype/.test(trimmed)) {
              return commentLine(line);
            }
          } else if (/\\printglossary/.test(trimmed) && !/acronymtype/.test(trimmed)) {
            return commentLine(line);
          }
        } else if (
          pathNoExt &&
          new RegExp(`\\\\(?:include|input)\\{${escapeRegExp(pathNoExt)}\\}`).test(
            trimmed
          )
        ) {
          return commentLine(line);
        }
      }
      return line;
    })
    .join("\n");
}

function updateMainIncludes(
  mainContent: string,
  chapterPaths: string[],
  appendixPaths: string[] = [],
  includeCmd: "\\include" | "\\input" = "\\include",
  chapterDir: string = "Chapters"
): string {
  const lineFor = (p: string) => `${includeCmd}{${stripTexExt(p)}}`;
  const includeLines = [
    ...chapterPaths.map(lineFor),
    ...(appendixPaths.length > 0
      ? ["\\appendix", ...appendixPaths.map(lineFor)]
      : []),
  ].join("\n");

  const markerRegex = /% BEGIN_CHAPTERS[\s\S]*?% END_CHAPTERS/;
  if (markerRegex.test(mainContent)) {
    return mainContent.replace(
      markerRegex,
      `% BEGIN_CHAPTERS\n${includeLines}\n% END_CHAPTERS`
    );
  }

  // Fallback for imported templates without marker comments: replace the
  // main-body block of \include{Chapters/...} lines — the contiguous run
  // AFTER \tableofcontents (or after the last \pagenumbering{arabic}).
  // The old code replaced at the FIRST Chapters include, which is
  // Chapters/00-Abstract in the front matter: every chapter then landed
  // before the abstract (roman-numbered front matter) and the main body
  // ended up empty.
  const lines = mainContent.split("\n");
  const chapterIncludeRe = new RegExp(
    `\\\\(?:include|input)\\{${escapeRegExp(chapterDir)}/`
  );
  const isChapterInclude = (l: string) => chapterIncludeRe.test(l);

  const findRunAfter = (anchorIdx: number): [number, number] | null => {
    // Contiguous run of Chapters includes, tolerating blank lines and
    // comments between them. Returns [first, lastExclusive].
    const idxs: number[] = [];
    for (let i = anchorIdx + 1; i < lines.length; i++) {
      const trimmed = lines[i].trim();
      if (isChapterInclude(lines[i])) {
        idxs.push(i);
      } else if (trimmed === "" || trimmed.startsWith("%")) {
        continue;
      } else {
        break;
      }
    }
    return idxs.length > 0 ? [idxs[0], idxs[idxs.length - 1] + 1] : null;
  };

  const tocIdx = lines.findIndex((l) => /\\tableofcontents/.test(l));
  let run = tocIdx >= 0 ? findRunAfter(tocIdx) : null;
  if (!run) {
    let lastArabic = -1;
    lines.forEach((l, i) => {
      if (/\\pagenumbering\{arabic\}/.test(l)) lastArabic = i;
    });
    run = lastArabic >= 0 ? findRunAfter(lastArabic) : null;
  }
  if (run) {
    lines.splice(run[0], run[1] - run[0], includeLines);
    return lines.join("\n");
  }

  const bibIdx = lines.findIndex((l) => /\\printbibliography/.test(l));
  if (bibIdx >= 0) {
    lines.splice(bibIdx, 0, includeLines, "");
    return lines.join("\n");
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
  // Only real content sections are included: a .bib file or a
  // \newacronym file is not a LaTeX chapter and must not be included.
  // \include forces a page break (\clearpage), so it is only for
  // parts that start a new chapter; a part that does not start with
  // \chapter (the Word cover "Phần mở đầu", whose heading was
  // stripped, or front matter) uses \input so it flows continuously
  // instead of opening with a blank-looking page break.
  const contentItems = includedItems.filter(
    (item) => item.kind === "chapter" || item.kind === "abstract" || item.kind === "matter"
  );
  const coverItem =
    contentItems.length > 0 &&
    contentItems[0].title.toLowerCase().includes("phần mở đầu") &&
    !/^\\chapter\*?\{/.test(contentItems[0].latexContent.trim())
      ? contentItems[0]
      : null;
  const bodyItems = coverItem ? contentItems.slice(1) : contentItems;
  const toIncludeLine = (item: SplitSectionItem) => {
    const startsChapter = /^\\chapter\*?\{/.test(item.latexContent.trim());
    const cmd = startsChapter ? "\\include" : "\\input";
    return `${cmd}{${stripTexExt(item.targetPath)}}`;
  };
  const coverInclude = coverItem
    ? `\\begin{titlepage}\n${toIncludeLine(coverItem)}\n\\end{titlepage}`
    : "";
  const includes = bodyItems.map(toIncludeLine).join("\n");

  // No \maketitle: the Word's own cover ("Phần mở đầu", inside titlepage)
  // IS the title page when there is no template — placing it BEFORE
  // \tableofcontents ensures the cover stays on Page 1 instead of being
  // pushed after the TOC/LOF/LOT.
  return [
    "\\documentclass[12pt,a4paper]{report}",
    "\\usepackage[utf8]{vietnam}",
    "\\usepackage{amsmath,amssymb}",
    "\\usepackage{graphicx}",
    "\\usepackage{booktabs,tabularx,multirow,longtable}",
    "\\usepackage{float}",
    "\\usepackage{listings,xcolor}",
    "\\usepackage{hyperref}",
    "\\usepackage[top=2.5cm,bottom=2.5cm,left=3cm,right=2.5cm]{geometry}",
    "",
    `\\title{${escapeLatex(vars.title)}}`,
    `\\author{${escapeLatex(vars.authors.join(", "))}}`,
    `\\date{${escapeLatex(vars.date)}}`,
    "",
    "\\begin{document}",
    ...(coverInclude ? [coverInclude, ""] : []),
    "\\tableofcontents",
    "\\listoffigures",
    "\\listoftables",
    "",
    includes,
    "",
    "\\end{document}",
    "",
  ].join("\n");
}

/**
 * Body of the single flat "Phần mở đầu" item, adapted for the article
 * class: drop the unnumbered-matter header the splitter prepended
 * (\thispagestyle + \chapter*{Phần mở đầu}) and shift sectioning commands
 * one level deeper (\section -> \subsection, ...).
 */
function flatArticleBody(latexContent: string): string {
  let body = latexContent.replace(
    /^\\thispagestyle\{plain\}\n\\chapter\*\{[^}]*\}\n\n?/,
    ""
  );
  body = body
    .split("\n")
    .map((line) => {
      if (line.startsWith("\\subsubsection{")) {
        return line.replace("\\subsubsection{", "\\paragraph{");
      }
      if (line.startsWith("\\subsection{")) {
        return line.replace("\\subsection{", "\\subsubsection{");
      }
      if (line.startsWith("\\section{")) {
        return line.replace("\\section{", "\\subsection{");
      }
      return line;
    })
    .join("\n");
  return body.trim();
}

/** Single-file article output for a flat document (0 headings). */
function buildStandaloneArticleMainTex(
  vars: VariablesData,
  body: string
): string {
  return [
    "\\documentclass[12pt,a4paper]{article}",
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
    "",
    body,
    "",
    "\\end{document}",
    "",
  ].join("\n");
}

export interface ApplySplitPlanOptions {
  missingSlots?: MissingTemplateSlot[];
  standaloneMode?: "auto" | "report" | "article";
  inspection?: TemplateInspection;
}

export function applySplitPlan(
  items: SplitSectionItem[],
  media: ExtractedMedia[],
  variables: VariablesData,
  template?: TemplateRecord,
  options?: ApplySplitPlanOptions
): { files: VirtualFileInput[]; mainFile: string } {
  const fileMap = new Map<string, VirtualFileInput>();
  const included = items.filter((item) => item.included);
  const inspection = options?.inspection ?? (template ? inspectTemplate(template) : undefined);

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
    // Only "chapter" items go here: matter/abstract slots (Acknowledgements,
    // Abstract, ...) are already \include'd in the template's front matter
    // and would be duplicated if added to the main-body chapter list.
    const chapterPaths = included
      .filter((i) => i.kind === "chapter")
      .map((i) => i.targetPath);
    const appendixPaths = included
      .filter((i) => i.kind === "appendix")
      .map((i) => i.targetPath);
    const mainEntry = fileMap.get(template.mainFile);
    if (mainEntry && typeof mainEntry.content === "string") {
      let mainContent = mainEntry.content;
      // Comment out missing template slots first: updateMainIncludes then
      // replaces the main-body chapter run wholesale, so a commented-out
      // sample chapter inside that run disappears entirely instead of
      // lingering as a comment.
      if (options?.missingSlots?.length) {
        mainContent = commentMissingSlots(mainContent, options.missingSlots);
      }
      mainContent = updateMainIncludes(
        mainContent,
        chapterPaths,
        appendixPaths,
        inspection?.includeCmd ?? "\\include",
        inspection?.chapterDir ?? "Chapters"
      );
      // The Word document has no \cite commands, so without \nocite{*} the
      // generated .bib would never print: \printbibliography only lists
      // cited entries. Insert it when this import produced a bibliography.
      const hasBibliography = included.some((i) => i.kind === "bibliography");
      if (
        hasBibliography &&
        /\\printbibliography/.test(mainContent) &&
        !/\\nocite\{\*\}/.test(mainContent)
      ) {
        mainContent = mainContent.replace(
          /\\printbibliography/,
          "\\nocite{*}\n\\printbibliography"
        );
      }
      fileMap.set(template.mainFile, {
        path: template.mainFile,
        type: "text",
        content: mainContent,
      });
    }
  } else {
    // Standalone project without template
    const standaloneMode = options?.standaloneMode;
    const useArticle =
      standaloneMode === "article" ||
      (standaloneMode === "auto" &&
        included.length === 1 &&
        included[0].title === "Phần mở đầu");
    if (useArticle) {
      // One flat document, no headings: a clean single-file article main.tex
      // — no fake \chapter{Phần mở đầu}, no \tableofcontents, no Chapters/.
      fileMap.set("main.tex", {
        path: "main.tex",
        type: "text",
        content: buildStandaloneArticleMainTex(
          variables,
          flatArticleBody(included[0].latexContent)
        ),
      });
    } else {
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
