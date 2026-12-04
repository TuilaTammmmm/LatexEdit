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
}

export type DocxBlock =
  | { type: "heading"; level: number; text: string; runs: DocxRun[] }
  | { type: "paragraph"; runs: DocxRun[] }
  | { type: "listItem"; ordered: boolean; level: number; runs: DocxRun[] }
  | { type: "mathBlock"; latex: string }
  | { type: "image"; path: string; caption?: string }
  | { type: "table"; rows: DocxTableRow[] };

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
}

export interface ExtractedMedia {
  originalPath: string;
  targetPath: string;
  data: Uint8Array;
  mimeType: string;
}

export interface ParsedDocx {
  sections: DocxSection[];
  media: ExtractedMedia[];
  warnings: string[];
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

function detectHeadingLevel(p: Element, plainText: string): number {
  const trimmed = plainText.trim();
  // Skip Word Table-of-Contents entries that end with tab/spaces + page number (e.g. "Chương 3: ...\t10")
  if (/\t\d+$/.test(plainText) || /\s{2,}\d{1,3}$/.test(trimmed)) {
    return 0;
  }

  if (/^(PHẦN|PART)\s+\d+/i.test(trimmed)) return 1;
  if (/^(CHƯƠNG|CHAPTER)\s+\d+/i.test(trimmed)) return 1;
  if (
    /^(LỜI CẢM ƠN|TÓM TẮT.*|LỜI MỞ ĐẦU.*|MỞ ĐẦU|KẾT LUẬN.*|TÀI LIỆU THAM KHẢO|PHỤ LỤC|DANH MỤC TỪ VIẾT TẮT|DANH SÁCH BẢNG BIỂU|DANH SÁCH HÌNH VẼ|MỤC LỤC NỘI DUNG|MỤC LỤC)$/i.test(
      trimmed
    )
  ) {
    return 1;
  }

  const pPr = findChild(p, "pPr");
  if (pPr) {
    const pStyle = findChild(pPr, "pStyle");
    const val = pStyle ? getAttr(pStyle, "val") ?? "" : "";
    const match = val.match(/^(?:Heading|Titre|Tiêu đề|H)\s*([1-6])$/i);
    if (match) return Number(match[1]);
    if (/^Title$/i.test(val)) return 1;
  }

  if (/^Mục\s+\d+\.\d+/i.test(trimmed) && trimmed.length < 120) return 2;
  if (/^\d+\.\d+\.\d+\.?\s+\S+/.test(trimmed) && trimmed.length < 120) return 3;
  if (/^\d+\.\d+\.?\s+\S+/.test(trimmed) && trimmed.length < 120) return 2;
  return 0;
}

function parseRuns(container: Element, relImageMap: Map<string, string>): DocxRun[] {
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
      runs.push(...parseRuns(child, relImageMap));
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
        runs.push({ type: "image", imagePath: relImageMap.get(rId)! });
      }
    }

    let text = "";
    for (const rChild of childElements(child)) {
      const rcName = localName(rChild);
      if (rcName === "t" || rcName === "delText") {
        text += rChild.textContent ?? "";
      } else if (rcName === "tab") {
        text += " ";
      } else if (rcName === "br") {
        text += "\n";
      }
    }

    if (text) {
      runs.push({ type: "text", text, bold, italic, underline, code });
    }
  }
  return runs;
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

function parseTable(tbl: Element, relImageMap: Map<string, string>): DocxTableRow[] {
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
        cellRuns.push(...parseRuns(p, relImageMap));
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
    .sort();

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
  if (relsEntry) {
    try {
      const relsDoc = parseXml(await relsEntry.async("string"));
      for (const rel of findDescendants(relsDoc, "Relationship")) {
        const id = rel.getAttribute("Id");
        const target = rel.getAttribute("Target")?.replace(/^\.\//, "");
        if (id && target && mediaTargetMap.has(target)) {
          relImageMap.set(id, mediaTargetMap.get(target)!);
        }
      }
    } catch {
      warnings.push("Could not parse word/_rels/document.xml.rels");
    }
  }

  const numEntry = zip.file("word/numbering.xml");
  const numberingMap = parseNumberingMap(numEntry ? await numEntry.async("string") : null);

  const body = findDescendants(doc, "body")[0];
  if (!body) {
    return { sections: [], media, warnings };
  }

  const sections: DocxSection[] = [];
  let currentSection: DocxSection = {
    id: "sec-0",
    title: "Phần mở đầu",
    level: 1,
    blocks: [],
  };

  for (const el of childElements(body)) {
    const name = localName(el);
    if (name === "p") {
      // Check standalone display math block
      const directMathParas = childElements(el).filter((c) => localName(c) === "oMathPara");
      const runs = parseRuns(el, relImageMap);
      const plainText = runs
        .filter((r) => r.type === "text")
        .map((r) => r.text ?? "")
        .join("")
        .trim();

      if (directMathParas.length > 0 && !plainText) {
        for (const mp of directMathParas) {
          const latex = ommlToLatex(mp);
          if (latex) currentSection.blocks.push({ type: "mathBlock", latex });
        }
        continue;
      }

      const headingLevel = detectHeadingLevel(el, plainText);
      if (headingLevel === 1 && plainText) {
        if (currentSection.blocks.length > 0 || currentSection.id !== "sec-0") {
          sections.push(currentSection);
        }
        currentSection = {
          id: `sec-${sections.length + 1}`,
          title: plainText,
          level: 1,
          blocks: [{ type: "heading", level: 1, text: plainText, runs }],
        };
        continue;
      }

      if (headingLevel >= 2 && plainText) {
        currentSection.blocks.push({
          type: "heading",
          level: headingLevel,
          text: plainText,
          runs,
        });
        continue;
      }

      // Check list item
      const pPr = findChild(el, "pPr");
      const numPr = pPr ? findChild(pPr, "numPr") : undefined;
      if (numPr) {
        const ilvlEl = findChild(numPr, "ilvl");
        const numIdEl = findChild(numPr, "numId");
        const level = Number(ilvlEl ? getAttr(ilvlEl, "val") ?? "0" : "0");
        const numId = numIdEl ? getAttr(numIdEl, "val") ?? "" : "";
        const ordered = numberingMap.get(numId) ?? false;
        currentSection.blocks.push({ type: "listItem", ordered, level, runs });
        continue;
      }

      // Standalone image paragraph
      const imageRuns = runs.filter((r) => r.type === "image");
      if (imageRuns.length > 0 && !plainText) {
        for (const ir of imageRuns) {
          if (ir.imagePath) {
            currentSection.blocks.push({ type: "image", path: ir.imagePath });
          }
        }
        continue;
      }

      if (runs.length > 0) {
        currentSection.blocks.push({ type: "paragraph", runs });
      }
    } else if (name === "tbl") {
      const rows = parseTable(el, relImageMap);
      if (rows.length > 0) {
        currentSection.blocks.push({ type: "table", rows });
      }
    }
  }

  if (currentSection.blocks.length > 0 || sections.length === 0) {
    sections.push(currentSection);
  }

  // If the document is organized into top-level PHẦN (Parts) containing Chương (Chapters),
  // demote Chương sections into level-2 headings inside their parent PHẦN so chapters match the 5-part structure.
  const hasParts = sections.some((s) => /^(PHẦN|PART)\s+\d+/i.test(s.title.trim()));
  if (hasParts) {
    const merged: DocxSection[] = [];
    for (const sec of sections) {
      const isChapterUnderPart =
        /^(CHƯƠNG|CHAPTER)\s+\d+/i.test(sec.title.trim()) &&
        merged.length > 0 &&
        /^(PHẦN|PART)\s+\d+/i.test(merged[merged.length - 1].title.trim());

      if (isChapterUnderPart) {
        const parent = merged[merged.length - 1];
        const demotedBlocks = sec.blocks.map((b) =>
          b.type === "heading" ? { ...b, level: Math.min(4, b.level + 1) } : b
        );
        parent.blocks.push(...demotedBlocks);
      } else {
        merged.push(sec);
      }
    }
    return { sections: merged, media, warnings };
  }

  return { sections, media, warnings };
}
