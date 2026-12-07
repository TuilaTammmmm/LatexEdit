import JSZip from "jszip";
import { DOMParser as XmlDomParser } from "@xmldom/xmldom";
import { ommlToLatex } from "./omml";

export interface DocxRun {
  type: "text" | "math" | "image";
  text?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  code?: boolean;
  mathLatex?: string;
  imagePath?: string;
  /** The URL this run links to (from <w:hyperlink r:id>), emitted as
   *  \href{url}{text}. Absent for plain text. */
  link?: string;
  /** Footnote/endnote text this run points at (from a
   *  <w:footnoteReference>), emitted as \footnote{...}. The run itself
   *  carries no display text — LaTeX numbers the marker. */
  footnote?: string;
  /** Display width (cm) Word shows this image at, from the drawing's
   *  wp:extent (EMU). A small image Word shrank must not be stretched
   *  back up to 0.9\textwidth when it is exported. */
  displayWidthCm?: number;
}

export type DocxBlock =
  | {
      type: "heading";
      level: number;
      text: string;
      runs: DocxRun[];
      /**
       * True when the level came from a Word heading style (Heading1/2/3).
       * Style levels are absolute (Heading3 is always a \subsection); levels
       * guessed from the text ("Mục 1.1:", "8.2.1. Sơ đồ ...") are relative
       * and sit one deeper inside a Chương merged under a PHẦN.
       */
      styled?: boolean;
    }
  | { type: "paragraph"; runs: DocxRun[] }
  | { type: "listItem"; ordered: boolean; level: number; runs: DocxRun[] }
  | { type: "mathBlock"; latex: string }
  | { type: "image"; path: string; caption?: string; displayWidthCm?: number }
  | { type: "table"; rows: DocxTableRow[] }
  | { type: "quote"; runs: DocxRun[] }
  | { type: "codeBlock"; lines: string[]; language?: string }
  | { type: "caption"; runs: DocxRun[] };

export interface DocxTableCell {
  runs: DocxRun[];
  colSpan: number;
  vMerge?: "restart" | "continue";
  rowSpan?: number;
}

export interface DocxTableRow {
  cells: DocxTableCell[];
}

export interface DocxSection {
  id: string;
  title: string;
  level: number;
  blocks: DocxBlock[];
  /** blockIndex of the first RawDocxBlock in this section (stable key for UI overrides). */
  startBlockIndex?: number;
}

export interface ExtractedMedia {
  originalPath: string;
  targetPath: string;
  data: Uint8Array;
  mimeType: string;
}

export interface DocxCoverMetadata {
  title?: string;
  subtitle?: string;
  authors?: string[];
  supervisor?: string;
  degree?: string;
  course?: string;
  date?: string;
  /** Raw all-caps department line from the cover, e.g. "KHOA CÔNG NGHỆ THÔNG TIN 1". */
  departmentLine?: string;
}

export interface ParsedDocx {
  sections: DocxSection[];
  media: ExtractedMedia[];
  warnings: string[];
  metadata?: DocxCoverMetadata;
  /** Flat block stream in document order; the UI re-partitions from this. */
  rawBlocks: RawDocxBlock[];
  bodyFontSizePt: number;
}

/**
 * Flat block stream collected by parseDocx. Paragraphs carry their
 * formatting signals + heading score so the UI can re-partition in memory
 * (buildSectionsFromBlocks) without re-reading the .docx ZIP.
 */
export type RawDocxBlock =
  | {
      type: "paragraph";
      blockIndex: number;
      plainText: string;
      runs: DocxRun[];
      signals: ParagraphSignals;
      confidence: HeadingConfidence;
      suggestedLevel: 0 | 1 | 2 | 3;
      reasons: string[];
      /** Present when the paragraph carries w:numPr (usually a list item). */
      listInfo?: { ordered: boolean; level: number };
    }
  | { type: "listItem"; blockIndex: number; ordered: boolean; level: number; runs: DocxRun[] }
  | { type: "mathBlock"; blockIndex: number; latex: string }
  | { type: "image"; blockIndex: number; path: string; displayWidthCm?: number }
  | { type: "table"; blockIndex: number; rows: DocxTableRow[] };

/**
 * True when a `certain` paragraph earned its level from a structural signal
 * (Word heading style, PHẦN/CHƯƠNG/front-matter keyword, or a numbered
 * pattern) rather than from visual formatting alone.
 */
function isStructuralCertain(
  block: Extract<RawDocxBlock, { type: "paragraph" }>
): boolean {
  if (block.signals.styleLevel > 0) return true;
  return block.reasons.some(
    (r) =>
      r === "PHẦN" ||
      r === "CHƯƠNG" ||
      r === "Tiêu đề mục" ||
      r === "Mục 1.1" ||
      r === "1.1" ||
      r === "1.1.1" ||
      /^Heading [1-6]$/.test(r)
  );
}

function mergePartsAndClean(sections: DocxSection[]): DocxSection[] {
  // If the document is organized into top-level PHẦN (Parts) containing Chương (Chapters),
  // demote Chương sections into level-2 headings inside their parent PHẦN so chapters match the 5-part structure.
  const hasParts = sections.some((s) => /^(PHẦN|PART)\s+\d+/i.test(s.title.trim()));
  let outSections = sections;
  if (hasParts) {
    const merged: DocxSection[] = [];
    for (const sec of sections) {
      const isChapterUnderPart =
        /^(CHƯƠNG|CHAPTER)\s+\d+/i.test(sec.title.trim()) &&
        merged.length > 0 &&
        /^(PHẦN|PART)\s+\d+/i.test(merged[merged.length - 1].title.trim());

      if (isChapterUnderPart) {
        const parent = merged[merged.length - 1];
        // Only the Chương title itself drops a level (chapter -> \section).
        // The old code demoted EVERY heading in the merged section by one,
        // so a real Heading3 ("8.1. Tiêu chuẩn ...") came out as
        // \subsubsection instead of \subsection. Style levels are absolute
        // and stay put; only text-pattern guesses sit one deeper than the
        // parser assumed, because it treated the Chương as a chapter
        // ("8.2.1. Sơ đồ ..." is a \subsubsection under its "8.2" parent).
        const demotedBlocks = sec.blocks.map((b) => {
          if (b.type !== "heading") return b;
          if (b.level === 1) return { ...b, level: 2 };
          if (b.styled) return b;
          return { ...b, level: Math.min(4, b.level + 1) };
        });
        parent.blocks.push(...demotedBlocks);
      } else {
        merged.push(sec);
      }
    }
    outSections = merged;
  }

  // Strip Word's auto-numbering from headings (LaTeX numbers them itself).
  // Done after the merge above, which still needs the raw "CHƯƠNG n:" titles.
  cleanSectionTitles(outSections);
  return outSections;
}

/**
 * Pure in-memory re-partitioning: turn a flat rawBlocks stream into sections.
 * `headingOverrides[blockIndex]`: 0 forces body text, 1/2/3 forces that
 * heading level. No override → a `certain` paragraph splits at its
 * suggestedLevel, `suspect`/`none` stay body text. Runs the PHẦN + CHƯƠNG
 * demotion and cleanSectionTitles, sets startBlockIndex on each section,
 * and re-runs extractCoverMetadata on the first section (so demoting a
 * misdetected cover heading back to 0 restores the cover metadata).
 */
export type BlockRoleOverride = "cover" | "skip" | "quote" | "code" | "caption";

/**
 * Partition a flat RawDocxBlock stream into DocxSections using optional
 * per-paragraph heading overrides (keyed by blockIndex) and optional
 * block role overrides ("cover" keeps the block for cover metadata only;
 * "skip" omits it; "quote" / "code" / "caption" emit semantic LaTeX blocks).
 * Pure synchronous work, so the UI can re-split immediately.
 */
export function buildSectionsFromBlocks(
  rawBlocks: RawDocxBlock[],
  headingOverrides: Record<number, 0 | 1 | 2 | 3 | 4> = {},
  blockRoleOverrides: Record<number, BlockRoleOverride> = {}
): { sections: DocxSection[]; metadata?: DocxCoverMetadata } {
  const sections: DocxSection[] = [];
  const coverBlocks: DocxBlock[] = [];
  let currentSection: DocxSection = {
    id: "sec-0",
    title: "Phần mở đầu",
    level: 1,
    blocks: [],
  };
  const pushBlock = (block: DocxBlock, rawIndex: number) => {
    if (currentSection.blocks.length === 0) {
      currentSection.startBlockIndex = rawIndex;
    }
    currentSection.blocks.push(block);
  };
  const toCoverBlock = (block: RawDocxBlock): DocxBlock | null => {
    if (block.type === "paragraph") return { type: "paragraph", runs: block.runs };
    if (block.type === "listItem") {
      return { type: "listItem", ordered: block.ordered, level: block.level, runs: block.runs };
    }
    if (block.type === "mathBlock") return { type: "mathBlock", latex: block.latex };
    if (block.type === "image") {
      return { type: "image", path: block.path, displayWidthCm: block.displayWidthCm };
    }
    if (block.type === "table") return { type: "table", rows: block.rows };
    return null;
  };

  for (const block of rawBlocks) {
    const role = blockRoleOverrides[block.blockIndex];
    if (role === "skip") {
      continue;
    }
    if (role === "cover") {
      const cb = toCoverBlock(block);
      if (cb) coverBlocks.push(cb);
      continue;
    }
    if (role === "quote" && (block.type === "paragraph" || block.type === "listItem")) {
      pushBlock({ type: "quote", runs: block.runs }, block.blockIndex);
      continue;
    }
    if (role === "caption" && (block.type === "paragraph" || block.type === "listItem")) {
      pushBlock({ type: "caption", runs: block.runs }, block.blockIndex);
      continue;
    }
    if (role === "code") {
      let lines: string[] = [];
      if (block.type === "paragraph") {
        lines = block.plainText.split(/\r?\n/);
      } else if (block.type === "listItem") {
        lines = block.runs
          .filter((r) => r.type === "text")
          .map((r) => r.text ?? "")
          .join("")
          .split(/\r?\n/);
      } else if (block.type === "table") {
        lines = block.rows.map((r) =>
          r.cells
            .map((c) =>
              c.runs
                .filter((x) => x.type === "text")
                .map((x) => x.text ?? "")
                .join("")
            )
            .join(" ")
        );
      } else if (block.type === "mathBlock") {
        lines = [block.latex];
      }
      if (lines.length > 0) {
        pushBlock({ type: "codeBlock", lines }, block.blockIndex);
      }
      continue;
    }
    if (block.type === "paragraph") {
      const override = headingOverrides[block.blockIndex];
      const level =
        override !== undefined
          ? override
          : block.confidence === "certain"
            ? block.suggestedLevel
            : 0;
      if (level === 1 && block.plainText.trim()) {
        if (currentSection.blocks.length > 0 || currentSection.id !== "sec-0") {
          sections.push(currentSection);
        }
        currentSection = {
          id: `sec-${sections.length + 1}`,
          title: block.plainText.trim(),
          level: 1,
          blocks: [],
          startBlockIndex: block.blockIndex,
        };
        currentSection.blocks.push({
          type: "heading",
          level: 1,
          text: block.plainText.trim(),
          runs: block.runs,
          styled: block.signals.styleLevel > 0,
        });
        continue;
      }
      if (level >= 2 && block.plainText.trim()) {
        pushBlock(
          {
            type: "heading",
            level,
            text: block.plainText.trim(),
            runs: block.runs,
            styled: block.signals.styleLevel > 0,
          },
          block.blockIndex
        );
        continue;
      }
      if (block.signals.isListItem && block.listInfo) {
        // A list item that was never scored as a heading (styled list
        // items reach here only via an explicit 0 override, which keeps
        // them out of the heading branches above).
        pushBlock(
          {
            type: "listItem",
            ordered: block.listInfo.ordered,
            level: block.listInfo.level,
            runs: block.runs,
          },
          block.blockIndex
        );
        continue;
      }
      if (block.runs.length > 0) {
        pushBlock({ type: "paragraph", runs: block.runs }, block.blockIndex);
      }
      continue;
    }
    if (block.type === "listItem") {
      const override = headingOverrides[block.blockIndex];
      const listText = block.runs
        .filter((r) => r.type === "text")
        .map((r) => r.text ?? "")
        .join("")
        .trim();
      if (override === 1 && listText) {
        if (currentSection.blocks.length > 0 || currentSection.id !== "sec-0") {
          sections.push(currentSection);
        }
        currentSection = {
          id: `sec-${sections.length + 1}`,
          title: listText,
          level: 1,
          blocks: [],
          startBlockIndex: block.blockIndex,
        };
        currentSection.blocks.push({
          type: "heading",
          level: 1,
          text: listText,
          runs: block.runs,
          styled: false,
        });
        continue;
      }
      if (override !== undefined && override >= 2 && listText) {
        pushBlock(
          {
            type: "heading",
            level: override,
            text: listText,
            runs: block.runs,
            styled: false,
          },
          block.blockIndex
        );
        continue;
      }
      pushBlock(
        { type: "listItem", ordered: block.ordered, level: block.level, runs: block.runs },
        block.blockIndex
      );
      continue;
    }
    if (block.type === "mathBlock") {
      pushBlock({ type: "mathBlock", latex: block.latex }, block.blockIndex);
      continue;
    }
    if (block.type === "image") {
      pushBlock(
        { type: "image", path: block.path, displayWidthCm: block.displayWidthCm },
        block.blockIndex
      );
      continue;
    }
    if (block.type === "table") {
      pushBlock({ type: "table", rows: block.rows }, block.blockIndex);
      continue;
    }
  }

  if (currentSection.blocks.length > 0 || sections.length === 0) {
    sections.push(currentSection);
  }

  const outSections = mergePartsAndClean(sections);
  const coverSourceSection: DocxSection | undefined =
    coverBlocks.length > 0
      ? {
          id: "sec-cover",
          title: "Phần mở đầu",
          level: 1,
          blocks: [
            ...coverBlocks,
            ...(outSections[0]?.title === "Phần mở đầu" ? outSections[0].blocks : []),
          ],
        }
      : outSections[0];
  return {
    sections: outSections,
    metadata: extractCoverMetadata(coverSourceSection),
  };
}

/** Plain text of one block (paragraph / heading / list item), ignoring images and math. */
export function docBlockText(block: DocxBlock): string {
  if (block.type === "table") {
    return block.rows
      .map((row) =>
        row.cells
          .map((c) =>
            c.runs
              .filter((r) => r.type === "text")
              .map((r) => r.text ?? "")
              .join("")
          )
          .join(" ")
      )
      .join(" ");
  }
  if (block.type === "heading") return block.text;
  if (block.type === "codeBlock") return block.lines.join("\n");
  if (block.type === "image" || block.type === "mathBlock") return "";
  return block.runs
    .filter((r) => r.type === "text")
    .map((r) => r.text ?? "")
    .join("");
}

/** Natural sort key: "image2.png" sorts before "image10.png" (lexical sort puts 10 first). */
function naturalKey(s: string): Array<string | number> {
  return s.split(/(\d+)/).map((part) => (/^\d+$/.test(part) ? Number(part) : part));
}

/**
 * Strip the auto-numbering Word puts in front of a heading before LaTeX sees it:
 * LaTeX numbers chapters/sections itself, so "PHẦN 1: ", "Chương 3: ", "Mục 1.1: "
 * and "3.1. " prefixes would otherwise print twice (e.g. "Chương 2.1: ...").
 */
export function cleanHeadingText(text: string, level: number): string {
  let out = text.trim();
  if (level <= 1) {
    out = out.replace(/^(PHẦN|PART|CHƯƠNG|CHAPTER)\s+\d+\s*[:.\-–—]?\s*/i, "");
  } else if (level === 2) {
    out = out.replace(/^(CHƯƠNG|CHAPTER)\s+\d+\s*[:.\-–—]?\s*/i, "");
    out = out.replace(/^(Mục\s+)?\d+(?:\.\d+)?\s*[:.\-–—]?\s*/i, "");
  } else {
    out = out.replace(/^\d+(?:\.\d+){1,2}\s*\.?\s*/, "");
  }
  return out.length > 0 ? out : text.trim();
}

function cleanSectionTitles(sections: DocxSection[]): void {
  for (const sec of sections) {
    sec.title = cleanHeadingText(sec.title, 1);
    for (const block of sec.blocks) {
      if (block.type === "heading") {
        block.text = cleanHeadingText(block.text, block.level);
      }
    }
  }
}

function extractCoverMetadata(firstSection: DocxSection | undefined): DocxCoverMetadata | undefined {
  if (!firstSection || firstSection.title !== "Phần mở đầu") return undefined;
  // Cover lines in reading order. The label/value pairs ("Giảng viên hướng
  // dẫn:" / "ThS. Vũ Đình Tân", "Sinh viên thực hiện:" / "Đào Duy Tâm", ...)
  // live in a borderless table on the cover page, so each table CELL is one
  // line — joining a whole table into one string would lose the pairing.
  const lines: string[] = [];
  for (const b of firstSection.blocks) {
    if (b.type === "paragraph") {
      const t = docBlockText(b).trim();
      if (t) lines.push(t);
    } else if (b.type === "table") {
      for (const row of b.rows) {
        for (const cell of row.cells) {
          const t = cell.runs
            .filter((r) => r.type === "text")
            .map((r) => r.text ?? "")
            .join("")
            .trim();
          if (t) lines.push(t);
        }
      }
    }
  }
  if (lines.length === 0) return undefined;

  const meta: DocxCoverMetadata = {};
  const valueAfter = (...labels: string[]): string | undefined => {
    const idx = lines.findIndex((l) => labels.includes(l));
    return idx >= 0 && idx + 1 < lines.length ? lines[idx + 1] : undefined;
  };

  const supervisor = valueAfter("Giảng viên hướng dẫn:");
  if (supervisor) meta.supervisor = supervisor;

  const author = valueAfter("Sinh viên thực hiện:");
  const studentId = valueAfter("Mã sinh viên:");
  if (author) meta.authors = studentId ? [`${author} – ${studentId}`] : [author];

  const course = valueAfter("Học phần:");
  // The template's \course field carries the "Học phần: " prefix itself
  // (its placeholder is "Học phần: ..."), so keep it when the value lacks it.
  if (course) {
    meta.course = course.startsWith("Học phần:") ? course : `Học phần: ${course}`;
  }

  const className = valueAfter("Lớp:", "Lớp chuyên ngành:");
  const groupRaw = valueAfter("Nhóm môn học:");
  if (className) {
    const codeMatch = groupRaw?.match(/\(([^)]+)\)/);
    meta.degree = codeMatch
      ? `Lớp: ${className} – Nhóm lớp: ${codeMatch[1]}`
      : `Lớp: ${className}`;
  }

  const topicIdx = lines.findIndex((l) => l.startsWith("ĐỀ TÀI:"));
  if (topicIdx >= 0) {
    let subtitle = lines[topicIdx];
    const next = lines[topicIdx + 1];
    if (next && next.startsWith("(")) subtitle += ` ${next}`;
    meta.subtitle = subtitle;
    const titleParts = lines.slice(Math.max(0, topicIdx - 2), topicIdx);
    if (titleParts.length > 0) meta.title = titleParts.join(" ");
  }

  const deptLine = lines.find((l) => /^KHOA\s/i.test(l));
  if (deptLine) meta.departmentLine = deptLine;

  const dateLine = lines.find((l) => /^HÀ NỘI,?\s+NĂM\s+\d{4}/i.test(l));
  const yearMatch = dateLine?.match(/(\d{4})/);
  if (yearMatch) meta.date = `Hà Nội, ${yearMatch[1]}`;

  return Object.keys(meta).length > 0 ? meta : undefined;
}

function parseXml(xml: string): Document {
  if (typeof globalThis.DOMParser !== "undefined") {
    return new globalThis.DOMParser().parseFromString(xml, "text/xml");
  }
  return new XmlDomParser().parseFromString(xml, "text/xml") as unknown as Document;
}

function localName(node: Node): string {
  const el = node as Element;
  const name = el.localName || el.nodeName || "";
  const idx = name.indexOf(":");
  return idx >= 0 ? name.slice(idx + 1) : name;
}

function childElements(node: Node): Element[] {
  const out: Element[] = [];
  for (let i = 0; i < node.childNodes.length; i++) {
    const c = node.childNodes[i];
    if (c.nodeType === 1) out.push(c as Element);
  }
  return out;
}

function findChild(node: Node, name: string): Element | undefined {
  return childElements(node).find((c) => localName(c) === name);
}

function getAttr(el: Element, name: string): string | null {
  return el.getAttribute(`w:${name}`) ?? el.getAttribute(`r:${name}`) ?? el.getAttribute(name);
}

function findDescendants(root: Node, name: string): Element[] {
  const out: Element[] = [];
  for (const child of childElements(root)) {
    if (localName(child) === name) out.push(child);
    out.push(...findDescendants(child, name));
  }
  return out;
}

function guessMimeType(ext: string): string {
  switch (ext.toLowerCase()) {
    case "png":
      return "image/png";
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "gif":
      return "image/gif";
    case "svg":
      return "image/svg+xml";
    case "webp":
      return "image/webp";
    default:
      return "application/octet-stream";
  }
}

/**
 * Style-derived heading level for one paragraph element (Heading1..6 / Title),
 * 0 when the paragraph carries no heading style. Kept separate from
 * scoreHeadingCandidate so the caller can tell a style level (absolute) apart
 * from a text-pattern guess (relative) when merging Chương sections.
 */
export function paragraphHeadingStyleLevel(p: Element): number {
  const pPr = findChild(p, "pPr");
  const pStyle = pPr ? findChild(pPr, "pStyle") : undefined;
  const styleVal = pStyle ? getAttr(pStyle, "val") ?? "" : "";
  const match = styleVal.match(/^(?:Heading|Titre|Tiêu đề|H)\s*([1-6])$/i);
  if (match) return Number(match[1]);
  if (/^Title$/i.test(styleVal)) return 1;
  return 0;
}

export type HeadingConfidence = "certain" | "suspect" | "none";

export interface ParagraphSignals {
  styleLevel: number;
  fontSizePt?: number;
  isAllBold: boolean;
  /** Any text run is bold (but not all) — a partial-bold lead-in. */
  hasBold: boolean;
  isAllCaps: boolean;
  alignment: "left" | "center" | "right" | "both";
  isListItem: boolean;
  isToc: boolean;
}

export interface HeadingScoreResult {
  confidence: HeadingConfidence;
  suggestedLevel: 0 | 1 | 2 | 3;
  reasons: string[];
}

/**
 * Extract per-paragraph formatting signals from the raw Word XML.
 * `runs` come from parseRuns (same document order as the <w:r> elements);
 * font size is read from the XML itself because DocxRun carries no size.
 */
export function extractParagraphSignals(
  p: Element,
  runs: DocxRun[],
  plainText: string
): ParagraphSignals {
  const pPr = findChild(p, "pPr");
  const styleLevel = paragraphHeadingStyleLevel(p);

  // Dominant run font size (w:sz is half-points), weighted by run text
  // length; falls back to the paragraph mark's run properties.
  let fontSizePt: number | undefined;
  const sizeWeights = new Map<number, number>();
  for (const r of childElements(p).filter((c) => localName(c) === "r")) {
    const rPr = findChild(r, "rPr");
    const szEl = rPr ? findChild(rPr, "sz") : undefined;
    const szVal = szEl ? getAttr(szEl, "val") : null;
    if (szVal) {
      const pt = Number(szVal) / 2;
      if (Number.isFinite(pt) && pt > 0) {
        const textLen = findDescendants(r, "t").reduce(
          (n, t) => n + (t.textContent ?? "").length,
          0
        );
        sizeWeights.set(pt, (sizeWeights.get(pt) ?? 0) + Math.max(textLen, 1));
      }
    }
  }
  if (sizeWeights.size > 0) {
    fontSizePt = [...sizeWeights.entries()].sort((a, b) => b[1] - a[1])[0][0];
  } else {
    const pMarkRPr = pPr ? findChild(pPr, "rPr") : undefined;
    const pSzEl = pMarkRPr ? findChild(pMarkRPr, "sz") : undefined;
    const pSzVal = pSzEl ? getAttr(pSzEl, "val") : null;
    if (pSzVal) {
      const pt = Number(pSzVal) / 2;
      if (Number.isFinite(pt) && pt > 0) fontSizePt = pt;
    }
  }

  const textRuns = runs.filter(
    (r) => r.type === "text" && (r.text ?? "").trim().length > 0
  );
  const hasBold = textRuns.some((r) => r.bold === true);
  const isAllBold =
    plainText.trim().length > 0 &&
    textRuns.length > 0 &&
    textRuns.every((r) => r.bold === true);

  const letters = plainText.replace(/[^A-Za-zÀ-ỹ]/g, "");
  const isAllCaps =
    letters.length > 0 && plainText === plainText.toUpperCase();

  const jcEl = pPr ? findChild(pPr, "jc") : undefined;
  const jcVal = jcEl ? getAttr(jcEl, "val") ?? "left" : "left";
  const alignment: ParagraphSignals["alignment"] =
    jcVal === "center" || jcVal === "right" || jcVal === "both"
      ? jcVal
      : "left";

  const isListItem = !!(pPr && findChild(pPr, "numPr"));
  const isToc = isTocEntry(p, plainText);

  return {
    styleLevel,
    fontSizePt,
    isAllBold,
    hasBold,
    isAllCaps,
    alignment,
    isListItem,
    isToc,
  };
}

/** Character-weighted mode of run font sizes across body paragraphs (default 12pt).
 *  Styled paragraphs and all-bold paragraphs are excluded: a bold short line
 *  is a heading candidate, not body text, and counting it would drag the
 *  baseline up to the heading size (in a small file the headings can be
 *  half the text, so the mode would come out 16pt and no heading would
 *  ever clear the +2pt bar). */
export function computeBodyFontSize(
  paragraphs: Array<{ signals: ParagraphSignals; plainText: string }>
): number {
  const weights = new Map<number, number>();
  for (const { signals, plainText } of paragraphs) {
    if (signals.styleLevel !== 0) continue;
    if (signals.isAllBold) continue;
    const text = plainText.trim();
    if (!text || signals.fontSizePt === undefined) continue;
    weights.set(
      signals.fontSizePt,
      (weights.get(signals.fontSizePt) ?? 0) + text.length
    );
  }
  if (weights.size === 0) return 12;
  return [...weights.entries()].sort((a, b) => b[1] - a[1])[0][0];
}

const FRONT_BACK_MATTER_KEYWORDS =
  /^(LỜI CẢM ƠN|TÓM TẮT.*|LỜI MỞ ĐẦU.*|MỞ ĐẦU|KẾT LUẬN.*|TÀI LIỆU THAM KHẢO|PHỤ LỤC|DANH MỤC TỪ VIẾT TẮT|DANH SÁCH BẢNG BIỂU|DANH SÁCH HÌNH VẼ|DANH MỤC HÌNH.*|DANH MỤC BẢNG.*|MỤC LỤC NỘI DUNG|MỤC LỤC)$/i;

/**
 * Word Table-of-Contents entries: a TOC\d* style, or a heading-like line
 * ending in a page number ("PHẦN 1: ...\t3", "KẾT LUẬN ...\t54", or the
 * number glued on with no separator, "...TRIỂN54"). Real headings never
 * end in a page number.
 */
function isTocEntry(p: Element, plainText: string): boolean {
  const pPr = findChild(p, "pPr");
  const pStyle = pPr ? findChild(pPr, "pStyle") : undefined;
  const styleVal = pStyle ? getAttr(pStyle, "val") ?? "" : "";
  if (/^TOC\d*$/i.test(styleVal)) return true;
  const trimmed = plainText.trim();
  const pageNumMatch = trimmed.match(/^(.*?)[\t\u00a0 ]+(\d{1,3})$/);
  if (pageNumMatch) {
    const head = pageNumMatch[1].trim();
    if (
      /^(PHẦN|PART|CHƯƠNG|CHAPTER)\s+\d+/i.test(head) ||
      FRONT_BACK_MATTER_KEYWORDS.test(head) ||
      /^Mục\s+\d+\.\d+/i.test(head) ||
      /^\d+\.\d+(\.\d+)?\.?\s+\S+/.test(head)
    ) {
      return true;
    }
  }
  const gluedMatch = trimmed.match(/^(.*?)(\d{1,3})$/);
  if (gluedMatch && FRONT_BACK_MATTER_KEYWORDS.test(gluedMatch[1].trim())) {
    return true;
  }
  return false;
}

/**
 * Multi-signal heading scorer (design §4.1). Order matters: hard
 * disqualifiers first, then the structural signals the old
 * detectHeadingLevel already trusted (style / PHẦN-CHƯƠNG keywords /
 * numbered patterns), then visual-only scoring.
 *
 * Two deliberate deviations from the design doc, both forced by the
 * existing test suite (which encodes real baocao.docx behaviour):
 * - Numbered patterns (`Mục 1.1`, `1.1`, `1.1.1`) are `certain`, not
 *   `suspect`, when they match the old length/text rules: in the real
 *   report those paragraphs are plain Normal text and MUST split
 *   (e.g. "8.2.1. Sơ đồ 8.1: ..." → \subsubsection).
 * - All-bold counts 2 points, not 1, so a bold-only short line lands in
 *   `suspect` (plan Task 1 test) instead of `none`.
 */
export function scoreHeadingCandidate(
  signals: ParagraphSignals,
  plainText: string,
  bodyFontSizePt: number
): HeadingScoreResult {
  const trimmed = plainText.trim();
  const none = (reasons: string[]): HeadingScoreResult => ({
    confidence: "none",
    suggestedLevel: 0,
    reasons,
  });

  if (signals.isToc) return none(["Mục lục"]);
  if (trimmed.length === 0) return none(["Đoạn trống"]);
  if (trimmed.length > 110) return none(["Quá dài (>110 ký tự)"]);

  // Captions are never headings. In this Word file a caption copy is
  // all-bold + centered ("Bảng 1.1:" / "Hình 4.1:"), so without this guard
  // the visual scorer below makes it a \section/\subsection — it then
  // shows up in the main TOC instead of the List of Tables / List of
  // Figures, which LaTeX builds from \caption (the template has
  // \listoftables + \listoffigures). Runs before every other rule,
  // including style: a "Bảng 1.1:" line is a caption even if someone
  // styled it as a heading. attachCaptions consumes it as a caption.
  if (/^(Bảng|Hình|Biểu đồ|Sơ đồ|Ảnh|Đồ thị)\s+\d+(\.\d+)*\s*:/i.test(trimmed)) {
    return none(["Chú thích bảng/hình"]);
  }

  // Structural keyword patterns beat the Word style, and also beat
  // accidental Word bullet/list numbering (e.g. "Mục Lục" or "LỜI MỞ ĐẦU"
  // carrying <w:numPr>).
  if (/^(PHẦN|PART)\s+\d+/i.test(trimmed) && trimmed.length <= 90) {
    return { confidence: "certain", suggestedLevel: 1, reasons: ["PHẦN"] };
  }
  if (/^(CHƯƠNG|CHAPTER)\s+\d+/i.test(trimmed) && trimmed.length <= 90) {
    return { confidence: "certain", suggestedLevel: 1, reasons: ["CHƯƠNG"] };
  }
  if (trimmed.length <= 90 && FRONT_BACK_MATTER_KEYWORDS.test(trimmed)) {
    return { confidence: "certain", suggestedLevel: 1, reasons: ["Tiêu đề mục"] };
  }

  if (signals.isListItem && signals.styleLevel === 0) {
    return none(["Mục liệt kê"]);
  }

  if (signals.styleLevel > 0) {
    return {
      confidence: "certain",
      suggestedLevel: Math.min(3, signals.styleLevel) as 1 | 2 | 3,
      reasons: [`Heading ${signals.styleLevel}`],
    };
  }

  if (/^Mục\s+\d+\.\d+/i.test(trimmed) && trimmed.length < 120) {
    return { confidence: "certain", suggestedLevel: 2, reasons: ["Mục 1.1"] };
  }
  if (/^\d+\.\d+\.\d+\.?\s+\S+/.test(trimmed) && trimmed.length < 120) {
    return { confidence: "certain", suggestedLevel: 3, reasons: ["1.1.1"] };
  }
  if (/^\d+\.\d+\.?\s+\S+/.test(trimmed) && trimmed.length < 120) {
    return { confidence: "certain", suggestedLevel: 2, reasons: ["1.1"] };
  }

  // Trailing sentence punctuation: a real heading does not end in ".", ",",
  // ";" or "?" — but this check runs AFTER the structural patterns above,
  // so "1.1. Giới thiệu."-style numbered headings still split.
  if (/[.,;?!]$/.test(trimmed)) {
    return none(["Kết thúc bằng dấu câu"]);
  }
  if (signals.hasBold && !signals.isAllBold) {
    return none(["In đậm một phần (lead-in)"]);
  }

  // Visual-only signals.
  let score = 0;
  const reasons: string[] = [];
  const size = signals.fontSizePt;
  if (size !== undefined && size >= bodyFontSizePt + 2) {
    score += 2;
    reasons.push(`${size}pt`);
  }
  if (signals.isAllBold) {
    score += 2;
    reasons.push("In đậm");
  }
  if (signals.isAllCaps && trimmed.length <= 70) {
    score += 1;
    reasons.push("HOA");
  }
  if (signals.alignment === "center") {
    score += 1;
    reasons.push("Căn giữa");
  }
  // NOTE: no point for a single-number prefix ("1. ..."). The v4 splitter
  // gave +1 for it, so a bold "1. Kết quả đạt được của đề tài:" scored 3
  // (certain) and became a \section, and the six "1. ... 6. Phân hệ ..."
  // lines became sections too — all of them are list items / lead-in
  // labels in the real report, not headings. Multi-level numbers
  // (1.1 / 1.1.1 / Mục 1.1) stay certain via the structural rules above,
  // and a bold-only short line still lands in suspect (2 points).

  if (score >= 3) {
    const level: 1 | 2 =
      (size !== undefined && size >= bodyFontSizePt + 4) ||
      (signals.alignment === "center" && signals.isAllCaps)
        ? 1
        : 2;
    return { confidence: "certain", suggestedLevel: level, reasons };
  }
  if (score === 2) {
    return {
      confidence: "suspect",
      suggestedLevel:
        size !== undefined && size >= bodyFontSizePt + 4 ? 1 : 2,
      reasons,
    };
  }
  return none(reasons.length > 0 ? reasons : ["Không có tín hiệu tiêu đề"]);
}

/** Display width (cm) of the drawing that holds this blip, from its
 *  wp:extent. Returns undefined when the drawing has no extent (a VML
 *  image, or a hand-built document) — the caller falls back to the
 *  image's native pixel size. */
function displayWidthCmOf(blip: Element): number | undefined {
  let node: Node | null = blip.parentNode;
  while (node && node.nodeType === 1) {
    const name = localName(node);
    if (name === "inline" || name === "anchor") {
      const extent = findChild(node, "extent");
      const cx = extent ? getAttr(extent, "cx") : null;
      const emu = cx ? Number(cx) : NaN;
      if (Number.isFinite(emu) && emu > 0) {
        return (emu / 914400) * 2.54;
      }
      return undefined;
    }
    node = node.parentNode;
  }
  return undefined;
}

function parseRuns(
  container: Element,
  relImageMap: Map<string, string>,
  relHyperlinkMap: Map<string, string> = new Map(),
  footnoteMap: Map<string, string> = new Map()
): DocxRun[] {
  const runs: DocxRun[] = [];
  for (const child of childElements(container)) {
    const name = localName(child);
    if (name === "oMath") {
      const latex = ommlToLatex(child);
      if (latex) runs.push({ type: "math", mathLatex: latex });
      continue;
    }
    if (name === "oMathPara") {
      for (const m of childElements(child).filter((c) => localName(c) === "oMath")) {
        const latex = ommlToLatex(m);
        if (latex) runs.push({ type: "math", mathLatex: latex });
      }
      continue;
    }
    if (name === "hyperlink") {
      // P1 audit: the old code flattened <w:hyperlink> to its inner text
      // and threw the URL away. Resolve r:id through the .rels map and
      // keep it on the inner runs (emitted as \href). An internal anchor
      // (w:anchor, no r:id) has no URL, so its text stays plain.
      const rId = child.getAttribute("r:id");
      const url = rId ? relHyperlinkMap.get(rId) : undefined;
      const inner = parseRuns(child, relImageMap, relHyperlinkMap, footnoteMap);
      if (url) for (const r of inner) if (r.type === "text") r.link = url;
      runs.push(...inner);
      continue;
    }
    if (name !== "r") continue;

    const rPr = findChild(child, "rPr");
    const bold = !!(rPr && findChild(rPr, "b"));
    const italic = !!(rPr && findChild(rPr, "i"));
    const underline = !!(rPr && findChild(rPr, "u"));
    const rFonts = rPr ? findChild(rPr, "rFonts") : undefined;
    const fontName = rFonts ? getAttr(rFonts, "ascii") ?? "" : "";
    const code = /consolas|courier|fira code|jetbrains|monospace/i.test(fontName);

    const blips = findDescendants(child, "blip");
    for (const blip of blips) {
      const rId = getAttr(blip, "embed");
      if (rId && relImageMap.has(rId)) {
        runs.push({
          type: "image",
          imagePath: relImageMap.get(rId)!,
          displayWidthCm: displayWidthCmOf(blip),
        });
      }
    }

    let text = "";
    for (const rChild of childElements(child)) {
      const rcName = localName(rChild);
      if (rcName === "t" || rcName === "delText") {
        text += rChild.textContent ?? "";
      } else if (rcName === "tab") {
        // Keep the tab character: heading detection uses it to tell a real
        // heading apart from a TOC entry ("PHẦN 1: ...\t3"). LaTeX treats a
        // tab as ordinary whitespace, so it is harmless in emitted text.
        text += "\t";
      } else if (rcName === "br") {
        text += "\n";
      }
    }

    if (text) {
      runs.push({ type: "text", text, bold, italic, underline, code });
    }

    // Footnote / endnote (P1 audit): a <w:footnoteReference> inside the
    // run points at word/footnotes.xml. Emit it as a \footnote run; the
    // marker is numbered by LaTeX, so the run carries no display text.
    for (const rChild of childElements(child)) {
      const rcName = localName(rChild);
      if (rcName !== "footnoteReference" && rcName !== "endnoteReference") {
        continue;
      }
      const fnId = getAttr(rChild, "id");
      const fnText = fnId ? footnoteMap.get(fnId) : undefined;
      if (fnText) runs.push({ type: "text", footnote: fnText });
    }
  }
  return runs;
}

/**
 * Footnotes / endnotes (P1 audit): word/footnotes.xml (and endnotes.xml)
 * hold the note bodies keyed by w:id. Returns id -> plain text. The
 * separator and continuationSeparator notes (w:type) are Word's own
 * divider lines, not real notes, so they are skipped.
 */
function parseNotesMap(xml: string | null): Map<string, string> {
  const map = new Map<string, string>();
  if (!xml) return map;
  try {
    const doc = parseXml(xml);
    for (const note of [
      ...findDescendants(doc, "footnote"),
      ...findDescendants(doc, "endnote"),
    ]) {
      const type = getAttr(note, "type");
      if (type === "separator" || type === "continuationSeparator") continue;
      const id = getAttr(note, "id");
      if (!id) continue;
      const text = findDescendants(note, "t")
        .map((t) => t.textContent ?? "")
        .join("");
      if (text) map.set(id, text);
    }
  } catch {
    // A malformed notes file must not break the whole import; the notes
    // are simply dropped.
  }
  return map;
}

function parseNumberingMap(xml: string | null): Map<string, boolean> {
  const map = new Map<string, boolean>();
  if (!xml) return map;
  try {
    const doc = parseXml(xml);
    const abstractMap = new Map<string, boolean>();
    for (const abs of findDescendants(doc, "abstractNum")) {
      const absId = getAttr(abs, "abstractNumId");
      if (!absId) continue;
      const lvl = findChild(abs, "lvl");
      const numFmt = lvl ? findChild(lvl, "numFmt") : undefined;
      const fmtVal = numFmt ? getAttr(numFmt, "val") ?? "" : "";
      abstractMap.set(absId, fmtVal !== "bullet");
    }
    for (const num of findDescendants(doc, "num")) {
      const numId = getAttr(num, "numId");
      const absRef = findChild(num, "abstractNumId");
      const absId = absRef ? getAttr(absRef, "val") : null;
      if (numId && absId && abstractMap.has(absId)) {
        map.set(numId, abstractMap.get(absId)!);
      }
    }
  } catch {
    // Graceful fallback when numbering.xml is malformed
  }
  return map;
}

function parseTable(
  tbl: Element,
  relImageMap: Map<string, string>,
  relHyperlinkMap: Map<string, string> = new Map(),
  footnoteMap: Map<string, string> = new Map()
): DocxTableRow[] {
  const rows: DocxTableRow[] = [];
  const trs = childElements(tbl).filter((c) => localName(c) === "tr");

  for (const tr of trs) {
    const cells: DocxTableCell[] = [];
    const tcs = childElements(tr).filter((c) => localName(c) === "tc");
    for (const tc of tcs) {
      const tcPr = findChild(tc, "tcPr");
      const gridSpanEl = tcPr ? findChild(tcPr, "gridSpan") : undefined;
      const colSpan = Math.max(1, Number(gridSpanEl ? getAttr(gridSpanEl, "val") ?? "1" : "1"));
      const vMergeEl = tcPr ? findChild(tcPr, "vMerge") : undefined;
      let vMerge: "restart" | "continue" | undefined;
      if (vMergeEl) {
        const val = getAttr(vMergeEl, "val");
        vMerge = val === "restart" ? "restart" : "continue";
      }

      const cellRuns: DocxRun[] = [];
      const paragraphs = childElements(tc).filter((c) => localName(c) === "p");
      paragraphs.forEach((p, idx) => {
        if (idx > 0) cellRuns.push({ type: "text", text: " " });
        cellRuns.push(...parseRuns(p, relImageMap, relHyperlinkMap, footnoteMap));
      });

      cells.push({ runs: cellRuns, colSpan, vMerge });
    }
    rows.push({ cells });
  }

  // Compute rowSpan for vMerge="restart"
  for (let r = 0; r < rows.length; r++) {
    let colIdx = 0;
    for (const cell of rows[r].cells) {
      if (cell.vMerge === "restart") {
        let span = 1;
        for (let nr = r + 1; nr < rows.length; nr++) {
          let nc = 0;
          const match = rows[nr].cells.find((c2) => {
            const hit = nc === colIdx;
            nc += c2.colSpan;
            return hit;
          });
          if (match && match.vMerge === "continue") {
            span++;
          } else {
            break;
          }
        }
        cell.rowSpan = span;
      }
      colIdx += cell.colSpan;
    }
  }

  return rows;
}

export async function parseDocx(buffer: ArrayBuffer): Promise<ParsedDocx> {
  const zip = await JSZip.loadAsync(buffer);
  const warnings: string[] = [];

  const docEntry = zip.file("word/document.xml");
  if (!docEntry) {
    throw new Error("Invalid .docx archive: missing word/document.xml");
  }
  const docXml = await docEntry.async("string");
  const doc = parseXml(docXml);

  // Extract media and map relationships
  const media: ExtractedMedia[] = [];
  const relImageMap = new Map<string, string>();
  const mediaTargetMap = new Map<string, string>();

  let mediaCounter = 1;
  const mediaEntries = Object.keys(zip.files)
    .filter((p) => p.startsWith("word/media/") && !zip.files[p].dir)
    // Natural order: image2.png before image10.png. JSZip lists entries in
    // lexical order, which renumbered fig-02 to image10 and fig-12 to image2.
    .sort((a, b) => {
      const ka = naturalKey(a);
      const kb = naturalKey(b);
      for (let i = 0; i < Math.max(ka.length, kb.length); i++) {
        const x = ka[i];
        const y = kb[i];
        if (x === undefined) return -1;
        if (y === undefined) return 1;
        if (typeof x === "number" && typeof y === "number" && x !== y) return x - y;
        const cmp = String(x).localeCompare(String(y));
        if (cmp !== 0) return cmp;
      }
      return 0;
    });

  for (const mediaPath of mediaEntries) {
    const ext = mediaPath.split(".").pop()?.toLowerCase() ?? "png";
    const numStr = String(mediaCounter++).padStart(2, "0");
    const targetPath = `Figures/fig-${numStr}.${ext}`;
    const data = await zip.files[mediaPath].async("uint8array");
    media.push({
      originalPath: mediaPath,
      targetPath,
      data,
      mimeType: guessMimeType(ext),
    });
    mediaTargetMap.set(mediaPath.replace(/^word\//, ""), targetPath);
  }

  const relsEntry = zip.file("word/_rels/document.xml.rels");
  const relHyperlinkMap = new Map<string, string>();
  if (relsEntry) {
    try {
      const relsDoc = parseXml(await relsEntry.async("string"));
      for (const rel of findDescendants(relsDoc, "Relationship")) {
        const id = rel.getAttribute("Id");
        const target = rel.getAttribute("Target")?.replace(/^\.\//, "");
        const type = rel.getAttribute("Type") ?? "";
        if (id && target && mediaTargetMap.has(target)) {
          relImageMap.set(id, mediaTargetMap.get(target)!);
        }
        // Hyperlinks are external relationships (TargetMode="External")
        // whose Target is the URL itself, not a part in the zip.
        if (
          id &&
          target &&
          type.endsWith("/hyperlink") &&
          rel.getAttribute("TargetMode") === "External"
        ) {
          relHyperlinkMap.set(id, target);
        }
      }
    } catch {
      warnings.push("Could not parse word/_rels/document.xml.rels");
    }
  }

  const numEntry = zip.file("word/numbering.xml");
  const numberingMap = parseNumberingMap(numEntry ? await numEntry.async("string") : null);

  // Footnotes + endnotes share one id space in the document, so merge
  // both files into a single map.
  const footnoteMap = new Map<string, string>();
  for (const name of ["word/footnotes.xml", "word/endnotes.xml"]) {
    const entry = zip.file(name);
    if (!entry) continue;
    for (const [id, text] of parseNotesMap(await entry.async("string"))) {
      footnoteMap.set(id, text);
    }
  }

  const body = findDescendants(doc, "body")[0];

  // MathType / Equation 3.0 OLE objects (P1 audit): the old converter
  // silently dropped them — the formula text lives inside a binary OLE
  // blob, not in the XML, so it cannot be converted. At least warn the
  // user instead of losing the formula without a trace.
  const oleCount = findDescendants(body ?? doc, "object").length;
  if (oleCount > 0) {
    warnings.push(
      `${oleCount} công thức MathType/Equation 3.0 (OLE) không chuyển được — hãy mở bằng Word và chuyển thành công thức OMML (Insert → Equation) rồi import lại.`
    );
  }
  if (!body) {
    return { sections: [], media, warnings, rawBlocks: [], bodyFontSizePt: 12 };
  }

  const rawBlocks: RawDocxBlock[] = [];
  const paragraphBlocks: Extract<RawDocxBlock, { type: "paragraph" }>[] = [];
  let blockIndex = 0;

  for (const el of childElements(body)) {
    const name = localName(el);
    if (name === "p") {
      // Check standalone display math block
      const directMathParas = childElements(el).filter((c) => localName(c) === "oMathPara");
      const runs = parseRuns(el, relImageMap, relHyperlinkMap, footnoteMap);
      const plainText = runs
        .filter((r) => r.type === "text")
        .map((r) => r.text ?? "")
        .join("")
        .trim();

      if (directMathParas.length > 0 && !plainText) {
        for (const mp of directMathParas) {
          const latex = ommlToLatex(mp);
          if (latex) {
            rawBlocks.push({ type: "mathBlock", blockIndex: blockIndex++, latex });
          }
        }
        continue;
      }

      const signals = extractParagraphSignals(el, runs, plainText);

      // List item (w:numPr without a heading style): a hard disqualifier
      // for heading scoring, so it is collected as a list item directly —
      // even when its text matches a numbered-heading pattern ("1.1. ...").
      const pPr = findChild(el, "pPr");
      const numPr = pPr ? findChild(pPr, "numPr") : undefined;
      const listInfo = numPr
        ? {
            ordered:
              numberingMap.get(
                (findChild(numPr, "numId") ? getAttr(findChild(numPr, "numId")!, "val") : null) ??
                  ""
              ) ?? false,
            level: Number(
              findChild(numPr, "ilvl") ? getAttr(findChild(numPr, "ilvl")!, "val") ?? "0" : "0"
            ),
          }
        : undefined;
      const trimmedPlain = plainText.trim();
      const isStructuralListHeading =
        trimmedPlain.length <= 90 &&
        (/^(PHẦN|PART|CHƯƠNG|CHAPTER)\s+\d+/i.test(trimmedPlain) ||
          FRONT_BACK_MATTER_KEYWORDS.test(trimmedPlain));
      if (numPr && signals.styleLevel === 0 && !isStructuralListHeading) {
        rawBlocks.push({
          type: "listItem",
          blockIndex: blockIndex++,
          ordered: listInfo!.ordered,
          level: listInfo!.level,
          runs,
        });
        continue;
      }

      // Standalone image paragraph
      const imageRuns = runs.filter((r) => r.type === "image");
      if (imageRuns.length > 0 && !plainText) {
        for (const ir of imageRuns) {
          if (ir.imagePath) {
            rawBlocks.push({
              type: "image",
              blockIndex: blockIndex++,
              path: ir.imagePath,
              displayWidthCm: ir.displayWidthCm,
            });
          }
        }
        continue;
      }

      if (runs.length > 0) {
        const pb: Extract<RawDocxBlock, { type: "paragraph" }> = {
          type: "paragraph",
          blockIndex: blockIndex++,
          plainText,
          runs,
          signals,
          confidence: "none",
          suggestedLevel: 0,
          reasons: [],
          ...(listInfo ? { listInfo } : {}),
        };
        rawBlocks.push(pb);
        paragraphBlocks.push(pb);
      }
    } else if (name === "tbl") {
      const rows = parseTable(el, relImageMap, relHyperlinkMap, footnoteMap);
      if (rows.length > 0) {
        rawBlocks.push({ type: "table", blockIndex: blockIndex++, rows });
      }
    }
  }

  // Score headings against the document's own body font size, then partition.
  const bodyFontSizePt = computeBodyFontSize(
    paragraphBlocks.map((b) => ({ signals: b.signals, plainText: b.plainText }))
  );
  for (const pb of paragraphBlocks) {
    const scored = scoreHeadingCandidate(pb.signals, pb.plainText, bodyFontSizePt);
    pb.confidence = scored.confidence;
    pb.suggestedLevel = scored.suggestedLevel;
    pb.reasons = scored.reasons;
  }

  // Cover guard: before the first structural heading, visual-only signals
  // (and even accidental Word Heading styles on institutional cover lines
  // like "HỌC VIỆN CÔNG NGHỆ BƯU CHÍNH VIỄN THÔNG") are cover-page
  // formatting, not chapters. Look for the first real chapter / matter /
  // numbered-section heading first; only fall back to styled Heading 1-6
  // if the document has no keyword/numbered structural heading.
  const isCoverInstitutionalLine = (text: string): boolean =>
    /^(HỌC VIỆN|TRƯỜNG ĐẠI HỌC|ĐẠI HỌC|KHOA\s|BỘ GIÁO DỤC|BÁO CÁO|ĐỀ TÀI:|HÀ NỘI,?\s+NĂM)/i.test(
      text.trim()
    );
  const nonCoverStructuralIdx = paragraphBlocks.findIndex(
    (b) =>
      b.confidence === "certain" &&
      isStructuralCertain(b) &&
      !isCoverInstitutionalLine(b.plainText)
  );
  const structuralIdx =
    nonCoverStructuralIdx >= 0
      ? nonCoverStructuralIdx
      : paragraphBlocks.findIndex(
          (b) => b.confidence === "certain" && isStructuralCertain(b)
        );
  if (structuralIdx >= 0) {
    const firstStructuralBlockIndex =
      paragraphBlocks[structuralIdx].blockIndex;
    for (const pb of paragraphBlocks) {
      if (pb.blockIndex >= firstStructuralBlockIndex) break;
      if (
        pb.confidence !== "none" &&
        (!isStructuralCertain(pb) || isCoverInstitutionalLine(pb.plainText))
      ) {
        pb.confidence = "none";
        pb.suggestedLevel = 0;
        pb.reasons = [...pb.reasons, "Trang bìa"];
      }
    }
  }

  const { sections, metadata } = buildSectionsFromBlocks(rawBlocks, {});

  return {
    sections,
    media,
    warnings,
    metadata,
    rawBlocks,
    bodyFontSizePt,
  };
}
