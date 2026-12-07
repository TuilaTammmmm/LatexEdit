import { escapeLatex } from "./escape";
import { docBlockText, type DocxBlock, type DocxRun, type DocxSection, type DocxTableCell, type DocxTableRow } from "./parser";

function emitRuns(runs: DocxRun[], dims?: Map<string, { width: number; height: number }>): string {
  return runs
    .map((run) => {
      if (run.type === "math") {
        return `$${run.mathLatex ?? ""}$`;
      }
      if (run.type === "image" && run.imagePath) {
        const w = dims?.get(run.imagePath)?.width;
        const arg = figureWidthArgFor(w, run.displayWidthCm);
        return `\\includegraphics[width=${arg}\\textwidth]{${run.imagePath}}`;
      }
      const raw = run.text ?? "";
      // A footnote run carries no display text; it is only the
      // \footnote{...} command (the marker is numbered by LaTeX).
      if (run.footnote !== undefined) {
        return `\\footnote{${escapeLatex(run.footnote)}}`;
      }
      if (!raw) return "";
      let out = escapeLatex(raw);
      if (run.code) {
        out = `\\texttt{${out}}`;
      } else {
        if (run.bold) out = `\\textbf{${out}}`;
        if (run.italic) out = `\\textit{${out}}`;
        if (run.underline) out = `\\underline{${out}}`;
      }
      // Hyperlink (P1 audit): wrap the formatted text in \href. Only the
      // characters that break a \href URL are escaped (%, #, &, _); the
      // full escapeLatex would mangle ~ and ^, which are legal in URLs.
      if (run.link) {
        const url = run.link.replace(/[%#&_]/g, (c) => `\\${c}`);
        out = `\\href{${url}}{${out}}`;
      }
      return out;
    })
    .join("");
}

/**
 * Code-block detection (v14). Pandoc renders Word code as plain paragraphs
 * (not even monospace), and LatexEdit did the same — each code line became
 * a body paragraph, which reflows and loses indentation. The report's Java
 * listings are in Times New Roman, so the font cannot identify them; only
 * their content can. A run of consecutive code-like paragraphs, starting
 * with a strong code keyword, becomes one lstlisting (the builtin template
 * loads the listings package, and the hand-finished report already uses
 * lstlisting for its SQL). The run must start with a keyword — a stray
 * prose line ending in ";" cannot start a block — and must be at least 3
 * lines, so a one-line method mention stays prose.
 */
const CODE_START_KEYWORDS =
  /^(package|import|public|private|protected|class|interface|enum|try|catch|finally|if|else|for|while|do|switch|case|return|new|this|super|void|int|long|double|float|boolean|char|String|static|final|abstract|extends|implements|throw|throws|SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|FROM|WHERE|JOIN|ON|GROUP|ORDER|BY|HAVING|GO|BEGIN|END|DECLARE|SET|EXEC|USE|WITH)\b/i;
const SQL_KEYWORDS =
  /^(SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|FROM|WHERE|JOIN|PRIMARY|FOREIGN|REFERENCES|VALUES|GO|BEGIN|END|DECLARE|SET|EXEC|ORDER|GROUP)\b/i;
const SQL_LINE_TOKENS =
  /\b(VARCHAR|NVARCHAR|CHAR|INT|BIGINT|DECIMAL|NUMERIC|DATE|DATETIME|BIT|FLOAT|PRIMARY\s+KEY|FOREIGN\s+KEY|REFERENCES|NOT\s+NULL|UNIQUE|CHECK|DEFAULT|VALUES|INTO|FROM|JOIN|WHERE|GROUP\s+BY|ORDER\s+BY|ON|AS|GO|BEGIN|END|PROCEDURE|VIEW|INDEX|NONCLUSTERED|CLUSTERED)\b/i;
const VN_DIACRITICS =
  /[àáâãèéêìíòóôõùúýăđĩũơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/;
const CODE_LANGUAGE_LABELS = /^(Java|SQL|Python|JavaScript|TypeScript|C\+\+|C#|C|Go|Rust|Kotlin)$/;

function stripQuotedStrings(s: string): string {
  return s.replace(/N?'[^']*'/g, "''").replace(/"[^"]*"/g, '""');
}

function isCodeLine(text: string, allCodeRuns = false): boolean {
  const t = text.trim();
  if (!t) return false;
  if (/^[{}();,]+$/.test(t)) return true; // bare brace/paren/semicolon line like ");"
  if (CODE_START_KEYWORDS.test(t)) return true;
  if (/^(\/\/|\/\*|--\s)/.test(t)) return true; // comment line including SQL "-- "
  if (/^@\w+/.test(t)) return true; // SQL parameter like @MaBenhNhan VARCHAR(10)
  const unquoted = stripQuotedStrings(t);
  if (SQL_LINE_TOKENS.test(unquoted) && !VN_DIACRITICS.test(unquoted)) {
    return true;
  }
  if (allCodeRuns && !VN_DIACRITICS.test(unquoted)) {
    return true;
  }
  // Ends with ; , ( ) or { and carries a code token, and is not Vietnamese prose.
  if (/[;{,()]$/.test(t) && /[.=()<>[\]"]/.test(unquoted) && !VN_DIACRITICS.test(unquoted)) {
    return true;
  }
  // An indented line ending with ; or { (inside a method body).
  if (/^\s+\S/.test(text) && /[;{]$/.test(t)) return true;
  return false;
}

function codeRunLanguage(lines: string[], labelBefore?: string): string {
  // A bare language label ("Java") directly above the run names it — the
  // Word file puts one there, and Pandoc leaves it as a stray paragraph.
  if (labelBefore) {
    const label = labelBefore.trim();
    if (label === "Java") return "Java";
    if (label === "SQL") return "SQL";
    if (label === "Python") return "Python";
  }
  const sql = lines.filter((l) => SQL_KEYWORDS.test(l.trim())).length;
  return sql > lines.length / 3 ? "SQL" : "Java";
}

/**
 * Collect a run of consecutive code-like paragraphs starting at `start`.
 * The run stops at the first paragraph that is not code-like, or at any
 * non-paragraph block. Returns the raw lines (leading spaces kept — the
 * listing is verbatim, so indentation survives) and the index after the run.
 */
function collectCodeRun(
  blocks: Array<DocxBlock & { caption?: string }>,
  start: number,
  labelBefore?: string
): { lines: string[]; language: string; nextIndex: number } {
  const lines: string[] = [];
  let j = start;
  while (j < blocks.length && blocks[j].type === "paragraph") {
    const pb = blocks[j] as Extract<DocxBlock, { type: "paragraph" }>;
    const text = docBlockText(pb);
    const allCode =
      pb.runs.length > 0 &&
      pb.runs.every((r) => r.type === "text" && r.code);
    if (!isCodeLine(text, allCode)) break;
    lines.push(text);
    j++;
  }
  return { lines, language: codeRunLanguage(lines, labelBefore), nextIndex: j };
}

/**
 * Emit a code run as one lstlisting. The content is raw text — it is NOT
 * LaTeX-escaped, because lstlisting is verbatim (escaping would print the
 * backslashes). A trailing blank line inside the listing is harmless.
 */
function emitCodeListing(lines: string[], language: string): string {
  return [
    `\\begin{lstlisting}[language=${language}]`,
    ...lines.map((l) => l.replace(/\s+$/, "")),
    "\\end{lstlisting}",
  ].join("\n");
}
function plainCellLength(cell: DocxTableCell): number {
  return cell.runs
    .filter((r) => r.type === "text")
    .map((r) => r.text ?? "")
    .join("").length;
}

/**
 * Column widths for a longtable, in cm, totalling ~14.5cm (the template's
 * \textwidth is ~15.5cm; the rest is rules and \tabcolsep). Each column gets
 * a share proportional to sqrt(longest cell) so a label column stays
 * readable instead of collapsing to the width of its shortest word.
 */
function tableColWidthsCm(rows: DocxTableRow[], colCount: number): number[] {
  const colMax = Array.from({ length: colCount }, () => 0);
  for (const row of rows) {
    let ci = 0;
    for (const cell of row.cells) {
      if (ci < colCount) colMax[ci] = Math.max(colMax[ci], plainCellLength(cell));
      ci += cell.colSpan;
    }
  }
  const weights = colMax.map((n) => 15 + Math.sqrt(Math.max(n, 1)));
  const total = weights.reduce((a, b) => a + b, 0);
  let widths = weights.map((w) => (14.5 * w) / total);
  // Keep every column usable, then rescale once to the 14.5cm budget.
  widths = widths.map((w) => Math.max(1.5, w));
  const sum = widths.reduce((a, b) => a + b, 0);
  return widths.map((w) => (14.5 * w) / sum);
}

function longtableColWidths(rows: DocxTableRow[], colCount: number): string[] {
  // Pandoc's Word-to-LaTeX output puts \raggedright\arraybackslash in
  // every p-column, and it is the right call here too: in a narrow column
  // justified text stretches into wide "rivers" between words, while
  // ragged-right stays readable. \arraybackslash restores \\ as the row
  // separator (plain \raggedright would redefine it). The builtin template
  // loads tabularx, which loads array, so >{...} and \arraybackslash work.
  return tableColWidthsCm(rows, colCount).map(
    (w) => `>{\\raggedright\\arraybackslash}p{${w.toFixed(1)}cm}`
  );
}

/**
 * Estimate a table's rendered height in px, on the preview's model
 * (11pt body, 6.1px/char, 17.6px/line, 13px/row padding, 40px margins,
 * ~55px caption). Used to decide longtable vs [H] float: a table taller
 * than one page must break, however few rows it has.
 */
function estimateTableHeightPx(rows: DocxTableRow[], colCount: number, hasCaption: boolean): number {
  const widthsCm = tableColWidthsCm(rows, colCount);
  const total = widthsCm.reduce((a, b) => a + b, 0) || 14.5;
  const colPx = widthsCm.map((w) => (w / total) * 552);
  const charPx = 6.1;
  const linePx = 17.6;
  let totalPx = 40; // my-5 margins
  if (hasCaption) totalPx += 55;
  for (const row of rows) {
    let lines = 1;
    let ci = 0;
    for (const cell of row.cells) {
      const cpl = Math.max(10, (colPx[Math.min(ci, colPx.length - 1)] - 26) / charPx);
      lines = Math.max(lines, Math.ceil(plainCellLength(cell) / cpl));
      ci += cell.colSpan;
    }
    totalPx += 12 + lines * linePx + 1;
  }
  return totalPx;
}

function emitTable(rows: DocxTableRow[], caption?: string, dims?: Map<string, { width: number; height: number }>): string {
  if (rows.length === 0) return "";
  const colCount = Math.max(
    1,
    ...rows.map((r) => r.cells.reduce((sum, c) => sum + c.colSpan, 0))
  );

  const cellStrs = (row: DocxTableRow) =>
    row.cells.map((cell) => {
      let content = emitRuns(cell.runs, dims).trim();
      if (cell.vMerge === "continue") {
        content = "";
      } else if (cell.rowSpan && cell.rowSpan > 1) {
        content = `\\multirow{${cell.rowSpan}}{*}{${content}}`;
      }
      if (cell.colSpan > 1) {
        content = `\\multicolumn{${cell.colSpan}}{l}{${content}}`;
      }
      return content;
    });
  const rowLines = rows.map((row) => `${cellStrs(row).join(" & ")} \\\\`);

  // A table taller than one page cannot live in a [H] float: LaTeX leaves
  // an overfull \vbox and the content runs off the page bottom. Long tables
  // (many rows, or one very tall cell) become a breakable longtable instead.
  // Calibrated on the hand-finished report: its 6 longtables are exactly the
  // ones with >12 rows or a cell over 600 chars (planning table, WBS, two
  // method-spec tables, 12-table schema, test plan); the 12-row NFR table
  // and the short CRC cards stayed floats.
  //
  // The row-count rule misses tall-but-few-rows tables: the 12-row NFR
  // table (Bảng 2.1) is ~1000px tall — over a page — so as a [H] float it
  // was pushed whole to the next page and left the previous page nearly
  // empty. The height rule below catches it: same wrap model as the
  // preview's estimateTableRows (11pt, 6.1px/char, 17.6px/line, 13px/row
  // padding, 40px margins, ~55px caption). Threshold 800px leaves room
  // for the estimator's ~7% underestimate against the 870px page budget.
  const maxCell = Math.max(0, ...rows.flatMap((r) => r.cells.map(plainCellLength)));
  if (rows.length > 12 || maxCell > 600 || estimateTableHeightPx(rows, colCount, !!caption) > 800) {
    const colSpec = longtableColWidths(rows, colCount).join("|");
    const header = rowLines[0];
    const lines: string[] = [
      "\\begin{small}",
      `\\begin{longtable}{|${colSpec}|}`,
    ];
    if (caption) lines.push(`\\caption{${escapeLatex(caption)}} \\\\`);
    lines.push("\\hline", header, "\\hline", "\\endfirsthead");
    lines.push(
      `\\multicolumn{${colCount}}{c}{\\tablename\\ \\thetable\\ -- \\textit{Tiếp theo từ trang trước}} \\\\`,
      "\\hline",
      header,
      "\\hline",
      "\\endhead"
    );
    for (let i = 1; i < rowLines.length; i++) {
      lines.push(`${rowLines[i]} \\hline`);
    }
    lines.push("\\end{longtable}", "\\end{small}");
    return lines.join("\n");
  }

  // Wide matrices (CRUDE 10 cols, Alternative Matrix 8 cols) do not fit at
  // full size: the hand-finished report sets them \scriptsize with a tight
  // \tabcolsep, so the many narrow columns stay readable.
  const wide = colCount >= 6;
  const lines: string[] = [
    "\\begin{table}[H]",
    "\\centering",
  ];
  if (wide) lines.push("  \\scriptsize", "  \\setlength{\\tabcolsep}{1.5pt}");
  if (caption) lines.push(`\\caption{${escapeLatex(caption)}}`);
  const widthsCm = tableColWidthsCm(rows, colCount);
  const avgCm = 14.5 / colCount;
  const xSpec = widthsCm
    .map(
      (w) =>
        `>{\\hsize=${(w / avgCm).toFixed(2)}\\hsize\\raggedright\\arraybackslash}X`
    )
    .join(" ");
  lines.push(`\\begin{tabularx}{\\textwidth}{${xSpec}}`, "\\toprule");

  rows.forEach((row, rIdx) => {
    lines.push(rowLines[rIdx]);
    if (rIdx === 0 && rows.length > 1) {
      lines.push("\\midrule");
    }
  });

  lines.push("\\bottomrule", "\\end{tabularx}", "\\end{table}");
  return lines.join("\n");
}

/** "Hình 4.1: Biểu đồ ..." / "Bảng 3.1: Bảng ..." — Word keeps the caption as a
 *  plain paragraph next to the figure/table; LaTeX wants it as \caption{...}
 *  inside the float (and numbers it itself, so the "Hình 4.1:" prefix is dropped). */
function parseCaption(text: string, kind: "Hình" | "Bảng"): string | null {
  const m = text
    .trim()
    .match(new RegExp(`^${kind}\\s+[\\d.]+\\s*[:.]\\s*([\\s\\S]+)$`));
  return m ? m[1].trim() : null;
}

/**
 * Attach caption paragraphs to their float and drop them as standalone text:
 * a figure takes the caption paragraph right AFTER it, a table takes the one
 * right BEFORE it. Without this, captions print as stray bold paragraphs and
 * \listoffigures / \listoftables come out empty.
 */
function attachCaptions(blocks: DocxBlock[]): Array<DocxBlock & { caption?: string }> {
  const out: Array<DocxBlock & { caption?: string }> = [];
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    if (block.type === "paragraph") {
      const text = docBlockText(block);
      // Table caption: this paragraph is a caption only when a table follows.
      if (parseCaption(text, "Bảng") && blocks[i + 1]?.type === "table") {
        continue; // consumed by the table below
      }
      out.push(block);
      continue;
    }
    if (block.type === "image") {
      const next = blocks[i + 1];
      if (next?.type === "paragraph") {
        const caption = parseCaption(docBlockText(next), "Hình");
        if (caption) {
          out.push({ ...block, caption });
          i++; // consume the caption paragraph
          continue;
        }
      } else if (next?.type === "caption") {
        const caption = docBlockText(next).trim();
        if (caption) {
          out.push({ ...block, caption });
          i++;
          continue;
        }
      }
      out.push(block);
      continue;
    }
    if (block.type === "table") {
      // The caption paragraph (if any) was skipped above; recover it from the
      // previous original block.
      const prev = blocks[i - 1];
      const caption =
        prev?.type === "paragraph"
          ? parseCaption(docBlockText(prev), "Bảng")
          : prev?.type === "caption"
            ? docBlockText(prev).trim()
            : null;
      if (prev?.type === "caption" && caption && out[out.length - 1]?.type === "caption") {
        out.pop();
      }
      out.push(caption ? { ...block, caption } : block);
      continue;
    }
    out.push(block);
  }
  return out;
}

export interface EmitSectionOptions {
  /** Top-level sectioning command (default "\\chapter"). Article templates
   *  use "\\section", so every level shifts one deeper. */
  topLevelCmd?: "\\chapter" | "\\section" | "\\part";
  /** Skip the level-1 heading at the start of the section (used for the
   *  single-file article mode, where the section title is not a heading). */
  stripTopHeading?: boolean;
  /** Native pixel size per image path (keyed by targetPath, e.g.
   *  "Figures/fig-01.png"). Used to cap figure widths so small images
   *  print narrow instead of upscaling (which looks pixelated / "vỡ"). */
  imageDimensions?: Map<string, { width: number; height: number }>;
}

/**
 * Native pixel size of a PNG/JPEG, read from the file bytes without
 * decoding the image. Returns null for anything else (GIF, BMP, …).
 */
export function imageDimensions(data: Uint8Array): { width: number; height: number } | null {
  // PNG: 8-byte signature, then the IHDR chunk — width/height are
  // uint32BE at byte offsets 16/20.
  if (
    data.length >= 24 &&
    data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47
  ) {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    return { width: view.getUint32(16, false), height: view.getUint32(20, false) };
  }
  // JPEG: scan segment markers for SOF0/SOF2 (0xFFC0/0xFFC2); the
  // dimensions sit 5/7 bytes after the marker.
  if (data.length >= 4 && data[0] === 0xff && data[1] === 0xd8) {
    let off = 2;
    while (off + 9 < data.length) {
      if (data[off] !== 0xff) {
        off++;
        continue;
      }
      const marker = data[off + 1];
      if (marker === 0xc0 || marker === 0xc2) {
        return {
          height: (data[off + 5] << 8) | data[off + 6],
          width: (data[off + 7] << 8) | data[off + 8],
        };
      }
      if (marker === 0xd9 || marker === 0xda) break;
      const len = (data[off + 2] << 8) | data[off + 3];
      if (len < 2) break;
      off += 2 + len;
    }
  }
  return null;
}

/**
 * Figure width as a fraction of \textwidth, capped so the printed image
 * stays at or above 150 DPI. The template's \textwidth is 14.6cm
 * (A4 210mm − left 3.2cm − right 3.2cm = 5.75in), so at 150 DPI the
 * full-width pixel count is 862; ratio = min(0.9, pxWidth / 862).
 * Unknown size (or a missing entry) keeps the old 0.9 default.
 */
export function figureWidthRatio(pxWidth?: number): number {
  if (!pxWidth || pxWidth <= 0) return 0.9;
  return Math.min(0.9, Math.max(0.2, pxWidth / 862));
}

/** The width=… argument for \includegraphics, "0.9" when uncapped. */
export function figureWidthArg(pxWidth?: number): string {
  const ratio = figureWidthRatio(pxWidth);
  return ratio >= 0.9 ? "0.9" : ratio.toFixed(2);
}

/** Width argument honouring BOTH caps: the display width Word shows
 *  (wp:extent, cm) and the 150-DPI native cap. A small image Word shrank
 *  is not stretched back up to 0.9\textwidth, and a low-resolution
 *  image is not upscaled past 150 DPI either. Without a display width
 *  (a VML image), only the native cap applies. */
export function figureWidthArgFor(
  pxWidth?: number,
  displayWidthCm?: number
): string {
  const nativeRatio = figureWidthRatio(pxWidth);
  if (displayWidthCm === undefined) {
    return nativeRatio >= 0.9 ? "0.9" : nativeRatio.toFixed(2);
  }
  const displayRatio = Math.min(0.9, Math.max(0.2, displayWidthCm / 14.6));
  const ratio = Math.min(displayRatio, nativeRatio);
  return ratio >= 0.9 ? "0.9" : ratio.toFixed(2);
}

export function emitSectionLatex(
  section: DocxSection,
  options?: EmitSectionOptions
): string {
  const out: string[] = [];
  const blocks = attachCaptions(section.blocks);
  const topCmd = options?.topLevelCmd ?? "\\chapter";
  const cmdForLevel = (level: number): string => {
    const cmds =
      topCmd === "\\section"
        ? ["\\section", "\\subsection", "\\subsubsection", "\\paragraph"]
        : topCmd === "\\part"
          ? ["\\part", "\\chapter", "\\section", "\\subsection"]
          : ["\\chapter", "\\section", "\\subsection", "\\subsubsection"];
    return cmds[Math.min(Math.max(level, 1), 4) - 1];
  };

  let i = 0;
  while (i < blocks.length) {
    const block = blocks[i];

    if (block.type === "heading") {
      if (options?.stripTopHeading && block.level === 1 && out.length === 0) {
        // The section title itself is not emitted (article flat mode).
        i++;
        continue;
      }
      out.push(`${cmdForLevel(block.level)}{${escapeLatex(block.text)}}`);
      out.push("");
      i++;
      continue;
    }

    if (block.type === "listItem") {
      // Nested lists (P1 audit): the parser already records each item's
      // level (ilvl), but the emit used to flatten every run into one
      // \begin{itemize}/\begin{enumerate}. baocao.docx really has 3 levels
      // (ilvl 0: 152, 1: 101, 2: 25 items), so the nesting was lost. Now
      // a stack of open envs tracks the depth: a deeper item opens a
      // nested env inside its parent \item, a shallower one closes envs,
      // and a type change at the same level (ordered vs unordered) closes
      // and reopens. A level jump of more than +1 is clamped to +1 — a
      // skipped level would leave an env with no \item in it.
      const stack: string[] = [];
      const indent = (depth: number) => "  ".repeat(depth + 1);
      while (i < blocks.length && blocks[i].type === "listItem") {
        const li = blocks[i] as Extract<DocxBlock, { type: "listItem" }>;
        const env = li.ordered ? "enumerate" : "itemize";
        // Clamp: never open more than one new level per item.
        const depth = Math.min(li.level, stack.length);
        while (stack.length > depth + 1) {
          out.push(`${indent(stack.length - 1)}\\end{${stack.pop()}}`);
        }
        if (stack.length === depth + 1 && stack[depth] !== env) {
          out.push(`${indent(depth)}\\end{${stack.pop()}}`);
        }
        while (stack.length < depth + 1) {
          out.push(`${indent(stack.length)}\\begin{${env}}`);
          stack.push(env);
        }
        out.push(
          `${indent(depth)}\\item ${emitRuns(li.runs, options?.imageDimensions).trim()}`
        );
        i++;
      }
      while (stack.length > 0) {
        out.push(`${indent(stack.length - 1)}\\end{${stack.pop()}}`);
      }
      out.push("");
      continue;
    }

    if (block.type === "mathBlock") {
      out.push(`\\[\n  ${block.latex}\n\\]`);
      out.push("");
      i++;
      continue;
    }

    if (block.type === "image") {
      const w = options?.imageDimensions?.get(block.path)?.width;
      out.push("\\begin{figure}[H]");
      out.push("  \\centering");
      out.push(
        `  \\includegraphics[width=${figureWidthArgFor(w, block.displayWidthCm)}\\textwidth]{${block.path}}`
      );
      if (block.caption) {
        out.push(`  \\caption{${escapeLatex(block.caption)}}`);
      }
      out.push("\\end{figure}");
      out.push("");
      i++;
      continue;
    }

    if (block.type === "table") {
      out.push(emitTable(block.rows, block.caption, options?.imageDimensions));
      out.push("");
      i++;
      continue;
    }

    if (block.type === "quote") {
      const text = emitRuns(block.runs, options?.imageDimensions).trim();
      if (text) {
        out.push("\\begin{quote}");
        out.push(`  ${text}`);
        out.push("\\end{quote}");
        out.push("");
      }
      i++;
      continue;
    }

    if (block.type === "caption") {
      const text = emitRuns(block.runs, options?.imageDimensions).trim();
      if (text) {
        out.push("\\begin{center}");
        out.push(`  \\textit{${text}}`);
        out.push("\\end{center}");
        out.push("");
      }
      i++;
      continue;
    }

    if (block.type === "codeBlock") {
      const lang = codeRunLanguage(block.lines);
      out.push(emitCodeListing(block.lines, block.language ?? lang));
      out.push("");
      i++;
      continue;
    }

    if (block.type === "paragraph") {
      const rawText = docBlockText(block);
      // A bare language label ("Java") directly above a code run is the
      // run's language, not content — Pandoc leaves it as a stray
      // paragraph. Peek at the run first; only consume the label when the
      // run is long enough to be a listing.
      const label = rawText.trim();
      const nextBlock = blocks[i + 1];
      const nextIsCodeStart =
        nextBlock?.type === "paragraph" &&
        CODE_START_KEYWORDS.test(docBlockText(nextBlock).trim());
      if (CODE_LANGUAGE_LABELS.test(label) && nextIsCodeStart) {
        const run = collectCodeRun(blocks, i + 1, label);
        if (run.lines.length >= 3) {
          out.push(emitCodeListing(run.lines, run.language));
          out.push("");
          i = run.nextIndex;
          continue;
        }
        // Too short: fall through and emit the label as normal text.
      }
      // A code run starts with a line that begins with a code keyword.
      if (
        isCodeLine(rawText) &&
        CODE_START_KEYWORDS.test(rawText.trim())
      ) {
        const run = collectCodeRun(blocks, i);
        const minLines = /^(CREATE|SELECT|INSERT|UPDATE|DELETE)\b/i.test(rawText.trim()) ? 2 : 3;
        if (run.lines.length >= minLines) {
          out.push(emitCodeListing(run.lines, run.language));
          out.push("");
          i = run.nextIndex;
          continue;
        }
      }
      const line = emitRuns(block.runs, options?.imageDimensions).trim();
      if (line) {
        out.push(line);
        out.push("");
      }
      i++;
    }
  }

  return out.join("\n").trim() + "\n";
}

function bibKey(author: string, year: string, used: Set<string>, fallback: string): string {
  const firstAuthor = author.split(/,| and | & /)[0].trim();
  const words = firstAuthor
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
  // An organisation author ("Bộ môn Hệ thống Thông tin – Học viện ...")
  // has no usable surname — fall back to the reference number (ref2).
  if (words.length > 3) {
    let key = fallback;
    let n = 2;
    while (used.has(key)) key = `${fallback}${n++}`;
    used.add(key);
    return key;
  }
  const generic = new Set(["corporation", "university", "institute", "bo", "mon"]);
  let surname = words.length > 0 ? words[words.length - 1].toLowerCase() : "ref";
  if (generic.has(surname) && words.length > 1) surname = words[0].toLowerCase();
  let key = `${surname}${year}`;
  let n = 2;
  while (used.has(key)) key = `${surname}${year}${n++}`;
  used.add(key);
  return key;
}

/**
 * Turn a Word "TÀI LIỆU THAM KHẢO" section into real BibTeX entries.
 * Dumping the section's prose into Bibliography.bib (the old behaviour) is
 * not BibTeX at all — biber fails on the \chapter* / numbered list, so
 * \printbibliography comes out empty. Lines look like:
 * "[1] Alan Dennis, ... (2015), Title, 5th Edition, Publisher."
 */
export function emitBibliographyBib(section: DocxSection): string {
  const lines: string[] = ["% Tài liệu tham khảo (tự động sinh từ Word)"];
  const usedKeys = new Set<string>();
  let count = 0;

  for (const block of section.blocks) {
    if (block.type === "heading") continue;
    const text = docBlockText(block).trim();
    const refMatch = text.match(/^\[(\d+)\]\s*([\s\S]+)$/);
    if (!refMatch) continue;
    const refNum = refMatch[1];
    const body = refMatch[2].trim();

    const parsed = body.match(/^([\s\S]+?)\s*\((\d{4})\)\s*,\s*([\s\S]+)$/);
    if (!parsed) {
      const key = `ref${++count}`;
      usedKeys.add(key);
      lines.push("", `@misc{${key},`, `  note = {${escapeLatex(body)}}`, "}");
      continue;
    }
    const [, author, year, rest] = parsed;
    const parts = rest.split(/\s*,\s*/).map((p) => p.trim()).filter(Boolean);
    const title = parts[0] ?? rest;
    const editionPart = parts.find((p) => /^\d+(st|nd|rd|th)\s+Edition$/i.test(p));
    // Publisher is everything after the title except the edition
    // ("Giáo trình ..., Nhà xuất bản ..., Hà Nội." -> "Nhà xuất bản ..., Hà Nội").
    const publisher = parts
      .filter((p) => p !== title && p !== editionPart)
      .join(", ")
      .replace(/\.$/, "");
    const key = bibKey(author, year, usedKeys, `ref${refNum}`);
    const type = editionPart ? "book" : "misc";
    lines.push("", `@${type}{${key},`);
    lines.push(`  author = {${escapeLatex(author.trim())}},`);
    lines.push(`  title = {${escapeLatex(title.replace(/\.$/, ""))}},`);
    lines.push(`  year = {${year}},`);
    if (editionPart) lines.push(`  edition = {${escapeLatex(editionPart)}},`);
    if (publisher && publisher !== title) {
      lines.push(`  publisher = {${escapeLatex(publisher)}},`);
    }
    lines.push("}");
    count++;
  }

  return lines.join("\n") + "\n";
}

/**
 * Turn a "DANH MỤC TỪ VIẾT TẮT" section ("- PTTK HTTT : Phân tích ...") into
 * \newacronym entries for Matter/05-Acronyms.tex, which \loadglsentries
 * reads. The old behaviour excluded the whole section, so the template's
 * stale glossary for another subject stayed in the output.
 */
export function emitAcronymsTex(section: DocxSection): string {
  const lines: string[] = ["% Danh mục từ viết tắt (tự động sinh từ Word)"];
  const usedKeys = new Set<string>();

  for (const block of section.blocks) {
    if (block.type === "heading") continue;
    const text = docBlockText(block).trim();
    const m = text.match(/^[-–•]?\s*([A-Z0-9][A-Z0-9 /]*?)\s*:\s*(.+)$/);
    if (!m) continue;
    const abbr = m[1].trim();
    const def = m[2].trim();
    const firstToken = abbr
      .split(/[^A-Za-z0-9]+/)
      .filter(Boolean)[0]
      ?.toLowerCase();
    if (!firstToken) continue;
    let key = `acr_${firstToken}`;
    let n = 2;
    while (usedKeys.has(key)) key = `acr_${firstToken}${n++}`;
    usedKeys.add(key);
    lines.push(`\\newacronym{${key}}{${escapeLatex(abbr)}}{${escapeLatex(def)}}`);
  }

  return lines.join("\n") + "\n";
}
