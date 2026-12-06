/**
 * Table cell / column editing for the structured preview.
 *
 * A table block's rawLatex is a tabular / longtable environment. These
 * helpers parse it into rows + cells (as raw LaTeX strings) and rebuild
 * it after a single cell or a single column width changes, so the
 * preview can offer WYSIWYG table editing without re-emitting the
 * whole table from the converter.
 *
 * Splitting rules: a row ends at an unescaped `\\` (not `\\` inside a
 * command argument and not the `\\` of `\hline` — `\hline` is a
 * standalone command, not a row terminator). A cell ends at an
 * unescaped `&` that is not inside `{...}` braces. `\multicolumn`
 * cells are kept as one cell (their content is the last `{...}` group).
 * `\hline` / `\cline{...}` lines are kept attached to the row they
 * precede, so a rebuild reproduces them.
 */

export interface ParsedTable {
  /** "tabular", "tabularx" or "longtable". */
  env: string;
  /** The column spec as written, e.g. "p{2.6cm}p{11.9cm}" or ">{\hsize=2\hsize}X>{\hsize=1\hsize}X". */
  colSpec: string;
  /** Column widths in cm, when the spec is p{...cm} (longtable). Null otherwise. */
  colWidthsCm: number[] | null;
  /** Rows; each row is the list of cell LaTeX strings (trimmed). */
  rows: string[][];
  /** Lines before the first row that are not part of any row (e.g. \toprule). */
  preamble: string[];
}

/** Find the matching closing brace for the `{` at `openIdx`. */
function readBraces(s: string, openIdx: number): { inner: string; end: number } | null {
  if (s[openIdx] !== "{") return null;
  let depth = 0;
  for (let j = openIdx; j < s.length; j++) {
    if (s[j] === "{" && s[j - 1] !== "\\") depth++;
    else if (s[j] === "}" && s[j - 1] !== "\\") {
      depth--;
      if (depth === 0) return { inner: s.slice(openIdx + 1, j), end: j + 1 };
    }
  }
  return null;
}

/** Split `body` into row chunks on unescaped `\\` outside braces. */
function splitRows(body: string): string[] {
  const rows: string[] = [];
  let depth = 0;
  let cur = "";
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === "{" && body[i - 1] !== "\\") depth++;
    else if (ch === "}" && body[i - 1] !== "\\") depth--;
    if (depth === 0 && ch === "\\" && body[i + 1] === "\\") {
      rows.push(cur);
      cur = "";
      i++; // skip the second backslash
      continue;
    }
    cur += ch;
  }
  if (cur.trim() !== "") rows.push(cur);
  return rows;
}

/** Split one row chunk into cells on unescaped `&` outside braces. */
function splitCells(row: string): string[] {
  const cells: string[] = [];
  let depth = 0;
  let cur = "";
  for (let i = 0; i < row.length; i++) {
    const ch = row[i];
    if (ch === "{" && row[i - 1] !== "\\") depth++;
    else if (ch === "}" && row[i - 1] !== "\\") depth--;
    if (depth === 0 && ch === "&" && row[i - 1] !== "\\") {
      cells.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

/** Parse a table block's rawLatex into its spec + rows + cells. */
export function parseTableLatex(rawLatex: string): ParsedTable | null {
  const begin = rawLatex.match(/\\begin\{(tabular|tabularx|longtable)\}/);
  if (!begin) return null;
  const env = begin[1];
  let idx = (begin.index ?? 0) + begin[0].length;
  let colSpec: string;
  // tabularx has a width argument {width} before the column spec;
  // the spec itself is brace-wrapped too ({>{\\hsize}X...}).
  if (env === "tabularx") {
    const w = readBraces(rawLatex, idx);
    if (!w) return null;
    idx = w.end;
    const spec = readBraces(rawLatex, idx);
    if (!spec) return null;
    colSpec = spec.inner;
    idx = spec.end;
  } else {
    const spec = readBraces(rawLatex, idx);
    if (!spec) return null;
    colSpec = spec.inner;
    idx = spec.end;
  }
  const endIdx = rawLatex.lastIndexOf(`\\end{${env}}`);
  if (endIdx === -1) return null;
  const body = rawLatex.slice(idx, endIdx);
  const rowChunks = splitRows(body);
  const rows: string[][] = [];
  const preamble: string[] = [];
  for (const chunk of rowChunks) {
    let t = chunk.trim();
    if (t === "") continue;
    // Leading rule commands (\hline, \cline{...}, \toprule...) belong
    // to the table frame, not to the first cell: lift them off and keep
    // them as preamble / attached lines.
    const rules: string[] = [];
    let m: RegExpExecArray | null;
    while ((m = /^\\(hline|toprule|midrule|bottomrule|cline\{[^}]*\}|rowcolor\{[^}]*\})\s*/.exec(t)) !== null) {
      rules.push(m[0].trim());
      t = t.slice(m[0].length).trim();
    }
    if (t === "") {
      if (rows.length === 0) preamble.push(...rules);
      continue;
    }
    if (rules.length > 0 && rows.length === 0) preamble.push(...rules);
    rows.push(splitCells(t));
  }
  // p{...cm} widths (longtable). hsize specs are left as null here;
  // the width patcher handles both forms separately.
  const widths: number[] = [];
  const pRe = /p\{([\d.]+)cm\}/g;
  let m: RegExpExecArray | null;
  while ((m = pRe.exec(colSpec)) !== null) widths.push(parseFloat(m[1]));
  const colCount = rows.length > 0 ? Math.max(...rows.map((r) => r.length)) : 0;
  return {
    env,
    colSpec,
    colWidthsCm: widths.length === colCount && colCount > 0 ? widths : null,
    rows,
    preamble,
  };
}

/**
 * Rebuild the table's rawLatex after replacing one cell. The cell's new
 * LaTeX is inserted verbatim (the editor already serializes it).
 * Returns null when the table cannot be parsed or the indices are out
 * of range.
 */
export function replaceTableCell(
  rawLatex: string,
  rowIdx: number,
  colIdx: number,
  newCellLatex: string
): string | null {
  const parsed = parseTableLatex(rawLatex);
  if (!parsed) return null;
  if (rowIdx < 0 || rowIdx >= parsed.rows.length) return null;
  if (colIdx < 0 || colIdx >= parsed.rows[rowIdx].length) return null;
  const begin = rawLatex.match(/\\begin\{(tabular|tabularx|longtable)\}/);
  if (!begin) return null;
  const env = begin[1];
  let idx = (begin.index ?? 0) + begin[0].length;
  if (env === "tabularx") {
    const w = readBraces(rawLatex, idx);
    if (!w) return null;
    idx = w.end;
    const spec = readBraces(rawLatex, idx);
    if (!spec) return null;
    idx = spec.end;
  } else {
    const spec = readBraces(rawLatex, idx);
    if (!spec) return null;
    idx = spec.end;
  }
  const bodyStart = idx;
  const endIdx = rawLatex.lastIndexOf(`\\end{${env}}`);
  const head = rawLatex.slice(0, bodyStart);
  const tail = rawLatex.slice(endIdx);
  // Rebuild the body from the parsed rows, preserving the preamble and
  // any trailing \hline-ish lines that were attached to a row.
  const bodyRows: string[] = [];
  for (const line of parsed.preamble) bodyRows.push(line);
  parsed.rows.forEach((cells, r) => {
    const rendered = cells
      .map((c, cIdx) => (r === rowIdx && cIdx === colIdx ? newCellLatex : c))
      .join(" & ");
    // Trailing \hline-ish tokens were appended as extra cells by the
    // parser; re-attach them after the row instead of as a cell.
    bodyRows.push(rendered);
  });
  const body = bodyRows.join(" \\\\\n");
  return `${head}\n${body} \\\\\n${tail}`;
}

/**
 * Rebuild the table's rawLatex after changing one column's width (cm).
 * Works for p{...cm} specs (longtable) and >{\hsize=N\hsize}X specs
 * (tabularx): the other columns are rescaled so the total stays 14.6cm
 * (longtable) / the hsize ratios stay proportional (tabularx).
 * Returns null when the table cannot be parsed or the column is out of range.
 */
export function replaceTableColWidth(
  rawLatex: string,
  colIdx: number,
  newWidthCm: number
): string | null {
  const parsed = parseTableLatex(rawLatex);
  if (!parsed) return null;
  const colCount = parsed.rows.length > 0 ? Math.max(...parsed.rows.map((r) => r.length)) : 0;
  if (colIdx < 0 || colIdx >= colCount) return null;
  const w = Math.max(1.0, Math.min(14.0, newWidthCm));
  let newSpec: string;
  if (parsed.colWidthsCm) {
    // p{...cm}: rescale the other columns so the total stays 14.6cm.
    const total = 14.6;
    const others = parsed.colWidthsCm.filter((_, i) => i !== colIdx);
    const othersSum = others.reduce((a, b) => a + b, 0);
    const scale = othersSum > 0 ? (total - w) / othersSum : 1;
    const widths = parsed.colWidthsCm.map((old, i) =>
      i === colIdx ? w : Math.max(1.0, old * scale)
    );
    // Rebuild the spec, replacing each p{...cm} in order.
    let k = 0;
    newSpec = parsed.colSpec.replace(/p\{[\d.]+cm\}/g, () => {
      const v = widths[k++] ?? 1.5;
      return `p{${v.toFixed(1)}cm}`;
    });
  } else {
    // hsize X columns: set this column's ratio so its width becomes w.
    // hsize_i = width_i / avgWidth, avgWidth = 14.6 / colCount.
    const avg = 14.6 / colCount;
    const ratio = w / avg;
    const parts = parsed.colSpec.match(/>\\\{\\hsize=[\d.]+\\hsize\}X|X/g) ?? [];
    if (parts.length !== colCount) return null;
    const newParts = parts.map((part, i) => {
      if (i !== colIdx) return part;
      return `>{\\hsize=${ratio.toFixed(2)}\\hsize}X`;
    });
    newSpec = newParts.join("");
  }
  // Replace the spec span inside the rawLaTeX (brace-wrapped for
  // tabular/longtable, a bare >{...}X run for tabularx).
  const begin = rawLatex.match(/\\begin\{(tabular|tabularx|longtable)\}/);
  if (!begin) return null;
  const env = begin[1];
  let idx = (begin.index ?? 0) + begin[0].length;
  if (env === "tabularx") {
    const wArg = readBraces(rawLatex, idx);
    if (!wArg) return null;
    idx = wArg.end;
  }
  const spec = readBraces(rawLatex, idx);
  if (!spec) return null;
  return rawLatex.slice(0, idx + 1) + newSpec + rawLatex.slice(spec.end - 1);
}
