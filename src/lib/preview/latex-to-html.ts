import katex from "katex";

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderMath(tex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(tex.trim(), {
      displayMode,
      throwOnError: false,
      strict: false,
    });
  } catch {
    return `<code class="latex-math-fallback">${escapeHtml(tex)}</code>`;
  }
}

function replaceBalancedCmd(
  input: string,
  cmd: string,
  wrap: (inner: string) => string
): string {
  const needle = `\\${cmd}{`;
  let out = "";
  let i = 0;
  while (i < input.length) {
    const idx = input.indexOf(needle, i);
    if (idx === -1) {
      out += input.slice(i);
      break;
    }
    out += input.slice(i, idx);
    let depth = 1;
    let j = idx + needle.length;
    while (j < input.length && depth > 0) {
      if (input[j] === "{" && input[j - 1] !== "\\") depth++;
      else if (input[j] === "}" && input[j - 1] !== "\\") depth--;
      j++;
    }
    if (depth === 0) {
      const inner = input.slice(idx + needle.length, j - 1);
      out += wrap(replaceBalancedCmd(inner, cmd, wrap));
      i = j;
    } else {
      out += needle;
      i = idx + needle.length;
    }
  }
  return out;
}

function renderInline(raw: string, assetUrlMap: Record<string, string>): string {
  const mathTokens: string[] = [];
  let text = raw.replace(/\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g, (_, disp, inl) => {
    const idx = mathTokens.length;
    mathTokens.push(renderMath(disp ?? inl, Boolean(disp)));
    return `\u0000MATH${idx}\u0000`;
  });

  text = escapeHtml(text);

  text = text
    .replace(/\\%/g, "%")
    .replace(/\\&amp;/g, "&amp;")
    .replace(/\\\$/g, "$")
    .replace(/\\#/g, "#")
    .replace(/\\_/g, "_")
    .replace(/\\\{/g, "{")
    .replace(/\\\}/g, "}")
    // The docx converter escapes these three as \text...{} (see
    // src/lib/docx/escape.ts); without this they print literally, e.g.
    // "Tác nhân\textbackslash{}Thực thể" in the CRUDE matrix header.
    .replace(/\\textbackslash\{\}/g, "\\")
    .replace(/\\textbackslash(?![a-zA-Z])/g, "\\")
    .replace(/\\textasciitilde\{\}/g, "~")
    .replace(/\\textasciitilde(?![a-zA-Z])/g, "~")
    .replace(/\\textasciicircum\{\}/g, "^")
    .replace(/\\textasciicircum(?![a-zA-Z])/g, "^")
    // \newline is a line break inside a cell (or a paragraph), not
    // literal text: without this it prints as "\newline" and the table
    // height estimate counts it as one long word.
    .replace(/\\newline\b/g, "<br>");

  text = text.replace(
    /\\includegraphics(?:\[[^\]]*\])?\{([^}]+)\}/g,
    (_, path: string) => {
      if (/\.pdf$/i.test(path.trim())) {
        return `<span class="inline-block px-2 py-1 text-xs bg-zinc-100 border border-zinc-200 rounded text-zinc-500">[PDF Asset: ${escapeHtml(path)}]</span>`;
      }
      const url = assetUrlMap[path] ?? "";
      return url
        ? `<img src="${escapeHtml(url)}" alt="${escapeHtml(path)}" class="max-w-full rounded border border-zinc-200 my-2" />`
        : `<span class="inline-block px-2 py-1 text-xs bg-zinc-100 border rounded text-zinc-500">[Hình: ${escapeHtml(path)}]</span>`;
    }
  );

  for (let pass = 0; pass < 2; pass++) {
    text = replaceBalancedCmd(text, "textbf", (s) => `<strong>${s}</strong>`);
    text = replaceBalancedCmd(text, "textit", (s) => `<em>${s}</em>`);
    text = replaceBalancedCmd(text, "emph", (s) => `<em>${s}</em>`);
    text = replaceBalancedCmd(text, "underline", (s) => `<u>${s}</u>`);
    text = replaceBalancedCmd(
      text,
      "texttt",
      (s) => `<code class="px-1 py-0.5 bg-zinc-100 rounded text-[0.9em] font-mono">${s}</code>`
    );
  }

  text = text.replace(/\u0000MATH(\d+)\u0000/g, (_, idx) => mathTokens[Number(idx)] ?? "");

  return text;
}

/** \caption{...} text, or null. Handles one level of nested braces. */
function extractCaptionText(raw: string): string | null {
  const m = raw.match(/\\caption\{((?:[^{}]|\{[^{}]*\})*)\}/);
  return m ? m[1].trim() : null;
}

/** Font size (pt) of a table from the size command wrapping it (e.g.
 *  the converter's \scriptsize for ≥6-column tables). Sizes are the
 *  report class's at an 11pt base: \scriptsize 8pt, \footnotesize 9pt,
 *  \small 10pt. Returns null when there is no size command, so the
 *  caller falls back to the ≥6-column rule. */
function tableFontSizePt(inner: string): number | null {
  if (/\\scriptsize\b/.test(inner)) return 8;
  if (/\\footnotesize\b/.test(inner)) return 9;
  if (/\\small\b/.test(inner)) return 10;
  return null;
}

/** The same, as the Tailwind text class renderTableBlock applies. */
function tableFontSizeClass(inner: string): string | null {
  const pt = tableFontSizePt(inner);
  return pt === null ? null : ` text-[${pt}pt]`;
}

function renderTableBlock(
  body: string,
  assetUrlMap: Record<string, string>,
  colWidths?: Array<number | null> | null,
  fontSizeClass?: string | null
): string {
  // \caption and the longtable head/foot markers are not rows: the caption
  // is rendered under the table by the caller, the markers are dropped.
  // The whole continuation header (\endfirsthead … \endhead: the
  // "\tablename \thetable -- Tiếp theo từ trang trước" multicolumn line
  // plus the repeated header row) and the continuation footer
  // (\endfoot … \endlastfoot) are dropped too — LaTeX repeats them on
  // every page of a longtable, the preview shows the header once.
  const cleaned = body
    .replace(/\\caption\{(?:[^{}]|\{[^{}]*\})*\}/g, "")
    .replace(/\\label\{[^}]*\}/g, "")
    .replace(/\\endfirsthead[\s\S]*?\\endhead/g, "")
    .replace(/\\endfoot[\s\S]*?\\endlastfoot/g, "")
    .replace(/\\end(firsthead|head|foot|lastfoot)\b/g, "")
    .replace(/\\toprule|\\midrule|\\bottomrule|\\hline/g, "")
    .trim();
  const rows = cleaned
    .split(/\\\\/)
    .map((r) => r.trim())
    .filter(Boolean)
    // Belt and braces: a lone continuation-caption row that survived the
    // region strip above (e.g. a \tablename multicolumn outside a
    // head/foot block) is not a data row.
    .filter((r) => !/\\tablename\b/.test(r));

  if (rows.length === 0) return "";

  const firstRowCells = rows[0].split(/(?<!\\)&/).length;
  // LaTeX p-columns wrap text so a table never exceeds \textwidth; the
  // preview must do the same instead of showing a horizontal scrollbar.
  // table-fixed + break-words makes the table exactly the page width and
  // wraps cell text (only when the header row has no colspan, which
  // table-fixed cannot lay out). Wide tables (≥6 columns) drop to 10pt,
  // like the converter's \scriptsize for them. leading-[1.2] matches the
  // template's \linespread{1.2} (the cells used to inherit 1.5, so real
  // table rows were ~25% taller than the weight estimate).
  const hasColspan = /\\multicolumn\{/.test(rows[0]);
  // table-fixed + break-words makes the table exactly the page width and
  // wraps cell text. A header \multicolumn used to force auto layout
  // (table-fixed cannot lay out a colspan without known column widths),
  // but with a <colgroup> the widths ARE known, so table-fixed stays —
  // otherwise a wide table with a continuation header loses its
  // proportional columns. overflow-wrap: anywhere lets a long URL or
  // code token break mid-word instead of forcing its column wider.
  const tableClass =
    hasColspan && !colWidths
      ? "w-full border-collapse text-[11pt] leading-[var(--preview-leading,1.2)]"
      : "w-full border-collapse text-[11pt] leading-[var(--preview-leading,1.2)] table-fixed";
  const cellBase =
    "border border-zinc-300 px-3 py-1.5 text-left break-words [overflow-wrap:anywhere] align-top";
  // The converter wraps ≥6-column tables in \scriptsize (8pt at an 11pt
  // base) so the text fits the narrow columns; the preview used to render
  // them at 10pt, which wrapped every cell to 4–5 lines (the Alternative
  // Matrix the user sent). A font-size command in the env wins; otherwise
  // wide tables still drop to 10pt.
  const fontClass =
    fontSizeClass ?? (firstRowCells >= 6 ? " text-[10pt]" : "");

  const htmlRows = rows.map((row, idx) => {
    // Split only on unescaped '&' (not '\&') so escaped ampersands inside cells stay intact
    const cells = row.split(/(?<!\\)&/).map((c) => {
      let cellText = c.trim();
      let colSpan = 1;
      const mcMatch = cellText.match(/^\\multicolumn\{(\d+)\}\{[^}]*\}\{([\s\S]*)\}$/);
      if (mcMatch) {
        colSpan = Number(mcMatch[1]);
        cellText = mcMatch[2];
      }
      const mrMatch = cellText.match(/^\\multirow\{(\d+)\}\{[^}]*\}\{([\s\S]*)\}$/);
      if (mrMatch) {
        cellText = mrMatch[2];
      }
      const tag = idx === 0 ? "th" : "td";
      const spanAttr = colSpan > 1 ? ` colspan="${colSpan}"` : "";
      const cellClass =
        idx === 0
          ? `${cellBase} bg-zinc-50 font-semibold text-zinc-800${fontClass}`
          : `${cellBase} text-zinc-700${fontClass}`;
      return `<${tag}${spanAttr} class="${cellClass}">${renderInline(cellText, assetUrlMap)}</${tag}>`;
    });
    return `<tr>${cells.join("")}</tr>`;
  });

  // LaTeX p-columns are proportional (p{4.6cm} is wider than p{2.6cm});
  // the preview must keep those proportions instead of giving every
  // column an equal share — with table-fixed and no <colgroup>, an
  // 8-column table gets 69px columns and every cell wraps to 4-5 lines
  // (the "Bảng 3.1" the user sent). The colgroup carries the spec's
  // widths; when there is no usable spec, table-fixed still equalises.
  const colgroup =
    colWidths && colWidths.length > 0 ? colgroupHtml(colWidths) : "";
  return `<div class="my-5"><table class="${tableClass}">${colgroup}${htmlRows.join("")}</table></div>`;
}

/** Parse a tabular column spec (`{|p{2.6cm}|p{3.5cm}|c|}`) into per-column
 *  widths in cm. `p{...}` columns give their width; anything else (c/l/r,
 *  `|`, `@{...}`) gives null (auto). Units handled: cm, mm, and a fraction
 *  of \textwidth (14.6cm in this template). Returns null when the spec has
 *  no usable `p{...}` width at all. */
function parseColumnWidths(spec: string): Array<number | null> | null {
  const widths: Array<number | null> = [];
  // Walk the spec; a `p{...}` starts a width column, any other letter is
  // a column of its own. `|` and `@{...}` are separators, not columns.
  // A `>{\hsize=N\hsize}X` (the converter's proportional tabularx)
  // is an X column whose share is N relative to the other X columns;
  // collect the ratios first, then convert to cm at the end.
  const hsizeRatios: Array<number | null> = [];
  let i = 0;
  while (i < spec.length) {
    const ch = spec[i];
    if (ch === ">") {
      // A `>{...}` prefix belongs to the NEXT column (usually an X).
      // Read its group; if it is an \hsize ratio, remember it for
      // that column instead of treating the column as auto.
      const grp = readBalancedBraces(spec, i + 1);
      if (!grp) return null;
      const hm = grp.inner.match(/\\hsize\s*=\s*([\d.]+)\s*(?:\\hsize)?/);
      hsizeRatios.push(hm ? parseFloat(hm[1]) : null);
      i = grp.end;
      continue;
    }
    if (ch === "p") {
      const grp = readBalancedBraces(spec, i + 1);
      if (!grp) return null;
      const inner = grp.inner.trim();
      const cm = inner.match(/^([\d.]+)\s*cm$/);
      const mm = inner.match(/^([\d.]+)\s*mm$/);
      const frac = inner.match(/^([\d.]+)\s*\\textwidth$/);
      if (cm) widths.push(parseFloat(cm[1]));
      else if (mm) widths.push(parseFloat(mm[1]) / 10);
      else if (frac) widths.push(parseFloat(frac[1]) * 14.6);
      else widths.push(null);
      i = grp.end;
    } else if (ch === "c" || ch === "l" || ch === "r" || ch === "X") {
      if (ch === "X" && hsizeRatios.length > 0 && hsizeRatios[hsizeRatios.length - 1] !== null) {
        // A proportional X: mark it with a sentinel; the ratios are
        // converted to cm once the whole spec is walked.
        widths.push(-(hsizeRatios[hsizeRatios.length - 1] as number));
      } else {
        widths.push(null);
      }
      hsizeRatios.length = 0;
      i++;
    } else if (ch === "@") {
      const grp = readBalancedBraces(spec, i + 1);
      if (!grp) return null;
      i = grp.end;
    } else {
      // `|`, `||`, whitespace, `*{n}{...}` — skip (a `*{n}{spec}` repeat
      // is rare in this converter's output; treat its columns as auto).
      i++;
    }
  }
  // Convert the \hsize sentinels (negative = the ratio) to cm: an X
  // column's share is its ratio over the sum of all X ratios, times
  // the 14.6cm \textwidth. Plain X columns (no ratio) keep null.
  const ratioTotal = widths.reduce<number>(
    (a, w) => a + (w !== null && w < 0 ? -w : 0),
    0
  );
  if (ratioTotal > 0) {
    for (let k = 0; k < widths.length; k++) {
      if (widths[k] !== null && (widths[k] as number) < 0) {
        widths[k] = (-(widths[k] as number) / ratioTotal) * 14.6;
      }
    }
  }
  if (widths.length === 0 || widths.every((w) => w === null)) return null;
  return widths;
}

/** Turn per-column widths (cm, null = auto) into a <colgroup> whose
 *  percentages sum to 100. Auto columns share a 1.5cm default each, so
 *  the fixed columns keep their proportions instead of being squeezed
 *  to equal shares by `table-fixed`. */
/** Per-column widths in px for a table, from its LaTeX column spec
 *  (same normalisation as colgroupHtml: fixed p{...cm} widths keep their
 *  share, auto columns take a 1.5cm default each, everything rescales to
 *  the 552px \textwidth). Falls back to equal shares when there is no
 *  usable spec. `numCols` is the column count from the first row. */
function columnWidthsPx(
  widths: Array<number | null> | null | undefined,
  numCols: number
): number[] {
  if (!widths || widths.length === 0) {
    return Array.from({ length: numCols }, () => 552 / numCols);
  }
  const autoCm = 1.5;
  const total =
    widths.reduce<number>((a, w) => a + (w ?? autoCm), 0) ||
    widths.length * autoCm;
  const px = widths.map((w) => ((w ?? autoCm) / total) * 552);
  // The spec may list fewer/more columns than the first row has (e.g. a
  // \multicolumn header): pad or trim to the row's column count.
  while (px.length < numCols) px.push(552 / numCols);
  return px.slice(0, numCols);
}

function colgroupHtml(widths: Array<number | null>): string {
  const autoCm = 1.5;
  const total =
    widths.reduce<number>((a, w) => a + (w ?? autoCm), 0) || widths.length * autoCm;
  const cols = widths
    .map((w) => `<col style="width: ${(((w ?? autoCm) / total) * 100).toFixed(1)}%" />`)
    .join("");
  return `<colgroup>${cols}</colgroup>`;
}

/** Extract the column-spec group of a tabular env (the `{|p{2.6cm}|...|}`
 *  after \begin{tabular} / \begin{longtable}, or the second group for
 *  tabularx whose first group is the width). Returns the raw spec string
 *  (without the outer braces), or null when it cannot be parsed. */
function extractTabularSpec(afterBegin: string, env: string): string | null {
  const groups = env === "tabularx" ? 2 : 1;
  let j = 0;
  let spec: string | null = null;
  for (let g = 0; g < groups; g++) {
    while (j < afterBegin.length && /\s/.test(afterBegin[j])) j++;
    if (afterBegin[j] === "[") {
      const close = afterBegin.indexOf("]", j);
      if (close === -1) return null;
      j = close + 1;
      while (j < afterBegin.length && /\s/.test(afterBegin[j])) j++;
    }
    const grp = readBalancedBraces(afterBegin, j);
    if (!grp) return null;
    if (g === groups - 1) spec = grp.inner;
    j = grp.end;
  }
  return spec;
}

/** Skip the argument groups of a tabular env body: the column spec
 *  `{|p{2.6cm}|...|}` (and, for tabularx, the `{width}` before it).
 *  Balanced-brace parsing, because the spec nests braces (p{2.6cm}).
 *  Returns the body after the args, or the input unchanged when the
 *  leading groups cannot be parsed. */
function stripTabularArgs(body: string, env: string): string {
  const groups = env === "tabularx" ? 2 : 1;
  let j = 0;
  for (let g = 0; g < groups; g++) {
    while (j < body.length && /\s/.test(body[j])) j++;
    if (body[j] === "[") {
      const close = body.indexOf("]", j);
      if (close === -1) return body;
      j = close + 1;
      while (j < body.length && /\s/.test(body[j])) j++;
    }
    const grp = readBalancedBraces(body, j);
    if (!grp) return body;
    j = grp.end;
  }
  return body.slice(j);
}

/** Find the tabular env inside a \begin{table} body and return its env
 *  name, column spec, and body after the column-spec args.
 *  Balanced-brace parsing: the old regex `\{[^}]*\}` broke on nested
 *  braces in `p{2.6cm}` specs. */
function findTabularBody(inner: string): {
  env: string;
  spec: string | null;
  body: string;
} | null {
  const m = inner.match(/\\begin\{(tabularx|tabular|longtable)\}/);
  if (!m) return null;
  const env = m[1];
  const afterBegin = (m.index ?? 0) + m[0].length;
  const spec = extractTabularSpec(inner.slice(afterBegin), env);
  // stripTabularArgs returns the tail after the args; compute its offset:
  const tail = stripTabularArgs(inner.slice(afterBegin), env);
  const start = afterBegin + (inner.slice(afterBegin).length - tail.length);
  const endMarker = `\\end{${env}}`;
  const endIdx = inner.indexOf(endMarker, start);
  if (endIdx === -1) return null;
  return { env, spec, body: inner.slice(start, endIdx) };
}

function extractVariablesFromMap(textFilesMap?: Record<string, string>): Record<string, string> {
  const varsText = textFilesMap?.["Variables/Variables.tex"] ?? "";
  const result: Record<string, string> = {};
  const keys = [
    "title",
    "subtitle",
    "university",
    "department",
    "degree",
    "course",
    "date",
    "supervisor",
    "firstauthor",
    "secondauthor",
    "thirdauthor",
    "fourthauthor",
    "fifthauthor",
    "sixthauthor",
    "seventhauthor",
  ];
  for (const key of keys) {
    const m = varsText.match(new RegExp(`\\\\${key}\\{([^}]*)\\}`));
    if (m && m[1].trim()) result[key] = m[1].trim();
  }
  return result;
}

function buildCoverPreviewBlock(vars: Record<string, string>): string {
  const authors = [
    vars.firstauthor,
    vars.secondauthor,
    vars.thirdauthor,
    vars.fourthauthor,
    vars.fifthauthor,
    vars.sixthauthor,
    vars.seventhauthor,
  ].filter(Boolean);

  if (!vars.title && authors.length === 0) return "";

  return [
    `\n\n\\begin{covercard}`,
    vars.university ? `UNIV:${vars.university}` : "",
    vars.department ? `DEPT:${vars.department}` : "",
    vars.title ? `TITLE:${vars.title}` : "",
    vars.subtitle ? `SUB:${vars.subtitle}` : "",
    authors.length > 0 ? `AUTH:${authors.join(" • ")}` : "",
    vars.supervisor ? `SUP:${vars.supervisor}` : "",
    vars.course ? `COURSE:${vars.course}` : "",
    vars.date ? `DATE:${vars.date}` : "",
    `\\end{covercard}\n\n\u0000PAGEBREAK\u0000\n\n`,
    `\n\n\\begin{fpagecard}`,
    vars.university ? `UNIV:${vars.university}` : "",
    vars.department ? `DEPT:${vars.department}` : "",
    vars.title ? `TITLE:${vars.title}` : "",
    vars.subtitle ? `SUB:${vars.subtitle}` : "",
    authors.length > 0 ? `AUTH:${authors.join(" • ")}` : "",
    vars.supervisor ? `SUP:${vars.supervisor}` : "",
    vars.course ? `COURSE:${vars.course}` : "",
    vars.date ? `DATE:${vars.date}` : "",
    `\\end{fpagecard}\n\n\u0000PAGEBREAK\u0000\n\n`,
  ]
    .filter(Boolean)
    .join("\n");
}

function resolveIncludes(
  latex: string,
  textFilesMap?: Record<string, string>,
  visited: Set<string> = new Set(),
  depth = 0
): string {
  if (!textFilesMap || depth > 4) return latex;
  return latex.replace(/\\(include|input)\{([^}]+)\}/g, (_full, kind: string, rawPath: string) => {
    const clean = rawPath.trim();
    const candidates = [clean, `${clean}.tex`];
    const matchedKey = candidates.find((c) => c in textFilesMap);
    if (!matchedKey || visited.has(matchedKey)) return "";
    visited.add(matchedKey);

    if (/^Matter\/00-Cover(\.tex)?$/i.test(matchedKey)) {
      return buildCoverPreviewBlock(extractVariablesFromMap(textFilesMap));
    }
    if (/^Matter\/(01-FPage|02-Declaration|08-BPage)(\.tex)?$/i.test(matchedKey)) {
      return "";
    }

    const resolved = resolveIncludes(textFilesMap[matchedKey], textFilesMap, visited, depth + 1);
    return kind === "include"
      ? `\n\n\u0000PAGEBREAK\u0000\n\n${resolved}\n\n`
      : `\n\n${resolved}\n\n`;
  });
}

/**
 * Remove a preamble command plus its balanced {...} groups, wherever its
 * closing brace sits. The old regexes required the closing brace on its
 * own line ("\n}"), so a template that closes on the same line as the last
 * option ("breaklines=true }") survived stripping and leaked its whole
 * body into the preview as a paragraph on page 1 (the "{ basicstyle=..."
 * fragment the user reported). Balanced counting also survives nested
 * braces such as \color{gray!5} inside the options.
 */
function stripLatexCommandGroups(src: string, command: string, groups: number): string {
  const re = new RegExp(`\\\\${command}\\b`, "g");
  let out = "";
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    let j = m.index + m[0].length;
    let ok = true;
    for (let g = 0; g < groups; g++) {
      while (j < src.length && /\s/.test(src[j])) j++;
      if (src[j] === "[") {
        const close = src.indexOf("]", j);
        if (close === -1) {
          ok = false;
          break;
        }
        j = close + 1;
        while (j < src.length && /\s/.test(src[j])) j++;
      }
      const grp = readBalancedBraces(src, j);
      if (!grp) {
        ok = false;
        break;
      }
      j = grp.end;
    }
    // Unbalanced (e.g. truncated file): leave the command in place; the
    // noiseCmds line filter below drops at least its first line.
    if (!ok) continue;
    out += src.slice(last, m.index);
    last = j;
  }
  out += src.slice(last);
  return out;
}

function stripPreambleNoise(src: string): string {
  let out = src;
  out = out.replace(
    /\\ifthenelse\{\\equal\{\\getLanguage\}\{portuguese\}\}\{[\s\S]*?\}\{([\s\S]*?)\}/g,
    "$1"
  );
  out = stripLatexCommandGroups(out, "lstset", 1);
  out = stripLatexCommandGroups(out, "lstdefinestyle", 2);
  out = out.replace(/\\makeatletter[\s\S]*?\\makeatother/g, "");
  out = out.replace(/\\begin\{titlepage\}[\s\S]*?\\end\{titlepage\}/g, "");

  // Preserve \tableofcontents as a clickable TOC page marker
  out = out.replace(/\\tableofcontents\b/g, "\n\n\u0000PAGEBREAK\u0000\n\n\\begin{tocmarker}\\end{tocmarker}\n\n\u0000PAGEBREAK\u0000\n\n");

  // Convert explicit \newpage / \clearpage into pagebreak markers
  out = out.replace(/\\(?:newpage|clearpage|cleardoublepage)\b/g, "\n\n\u0000PAGEBREAK\u0000\n\n");

  const titleMatch = out.match(/\\title\{([^}]+)\}/);
  const authorMatch = out.match(/\\author\{([^}]+)\}/);
  const hasMaketitle = /\\maketitle/.test(out);

  const noiseCmds =
    /^\\(documentclass|usepackage|pagenumbering|renewcommand|makeglossaries|loadglsentries|printglossary|printbibliography|nocite|thispagestyle|tableofcontents|listoffigures|listoftables|begin\{document\}|end\{document\}|title|subtitle|author|date|firstauthor|secondauthor|thirdauthor|fourthauthor|fifthauthor|sixthauthor|seventhauthor|supervisor|supervisormail|university|department|degree|course|maketitle|null|newgeometry|restoregeometry|pdfbookmark|ClearShipoutPictureBG|AddToShipoutPictureBG\*?|lstset|lstdefinestyle)(\[[^\]]*\])?(\{[^}]*\})*.*$/;

  const lines = out
    .split("\n")
    .filter((line) => {
      const t = line.trim();
      if (t.startsWith("%")) return false;
      if (!t) return true;
      return !noiseCmds.test(t);
    });

  let body = lines.join("\n");
  if (hasMaketitle && titleMatch) {
    const header = [
      `\\chapter*{${titleMatch[1]}}`,
      authorMatch ? `\\textit{${authorMatch[1]}}` : "",
      "",
    ]
      .filter(Boolean)
      .join("\n");
    body = `${header}\n${body}`;
  }
  return body;
}

interface RenderedBlock {
  html: string;
  weight: number;
  startsNewPage?: boolean;
  tocEntry?: { id: string; level: number; title: string; chapterNum?: number; num?: string };
  isTocMarker?: boolean;
}

export function renderLatexPages(
  latex: string,
  assetUrlMap: Record<string, string>,
  textFilesMap?: Record<string, string>
): string[] {
  const expandedIncludes = resolveIncludes(latex.normalize("NFC"), textFilesMap);
  let src = stripPreambleNoise(expandedIncludes);

  const placeholders: RenderedBlock[] = [];
  const stash = (
    html: string,
    weight: number,
    startsNewPage = false,
    extra?: Partial<RenderedBlock>
  ) => {
    const idx = placeholders.length;
    placeholders.push({ html, weight, startsNewPage, ...extra });
    return `\n\n\u0000BLOCK${idx}\u0000\n\n`;
  };

  src = src.replace(/\\begin\{tocmarker\}\\end\{tocmarker\}/g, () =>
    stash("", 2600, true, { isTocMarker: true })
  );

  src = src.replace(/\\begin\{covercard\}([\s\S]*?)\\end\{covercard\}/g, (_, inner: string) => {
    const getVal = (prefix: string) => {
      const m = inner.match(new RegExp(`^${prefix}:(.*)$`, "m"));
      return m ? escapeHtml(m[1].trim()) : "";
    };
    const univ = getVal("UNIV");
    const dept = getVal("DEPT");
    const title = getVal("TITLE");
    const sub = getVal("SUB");
    const auth = getVal("AUTH");
    const course = getVal("COURSE");
    const date = getVal("DATE");
    const logoUrl =
      assetUrlMap["Figures/Theme/ptit_logo_red-removebg.png"] ??
      assetUrlMap["Figures/Theme/IPLeiria-Logo-W.pdf"] ??
      "";
    return stash(
      `<div class="-mx-[121px] -my-[94px] min-h-[1123px] bg-[#642b33] text-white px-14 py-14 flex flex-col justify-between relative overflow-hidden">` +
        `<div class="space-y-2">` +
          (logoUrl && !logoUrl.endsWith(".pdf")
            ? `<img src="${escapeHtml(logoUrl)}" alt="Logo" class="h-14 w-auto mb-4 brightness-110" />`
            : univ
              ? `<div class="text-xs font-bold tracking-widest uppercase text-rose-200">${univ}</div>`
              : "") +
        `</div>` +
        `<div class="my-auto py-12 space-y-4">` +
          (title ? `<div class="text-3xl font-bold leading-snug tracking-wide uppercase">${title}</div>` : "") +
          (sub ? `<div class="text-lg text-rose-100/95 leading-relaxed">${sub}</div>` : "") +
          (auth ? `<div class="text-sm font-medium text-white pt-4">${auth}</div>` : "") +
        `</div>` +
        `<div class="space-y-6 text-xs text-rose-100/85">` +
          `<div class="space-y-1">${dept ? `<div>${dept}</div>` : ""}${course ? `<div>${course}</div>` : ""}</div>` +
          (date ? `<div class="text-sm font-medium text-white pt-4">${date}</div>` : "") +
        `</div>` +
      `</div>`,
      2600,
      true
    );
  });

  src = src.replace(/\\begin\{fpagecard\}([\s\S]*?)\\end\{fpagecard\}/g, (_, inner: string) => {
    const getVal = (prefix: string) => {
      const m = inner.match(new RegExp(`^${prefix}:(.*)$`, "m"));
      return m ? escapeHtml(m[1].trim()) : "";
    };
    const dept = getVal("DEPT");
    const title = getVal("TITLE");
    const sub = getVal("SUB");
    const auth = getVal("AUTH");
    const sup = getVal("SUP");
    const course = getVal("COURSE");
    const date = getVal("DATE");
    const logoUrl = assetUrlMap["Figures/Theme/ptit_logo_red-removebg.png"] ?? "";
    return stash(
      `<div class="min-h-[920px] flex flex-col justify-between py-4">` +
        `<div>` +
          (logoUrl ? `<img src="${escapeHtml(logoUrl)}" alt="Logo" class="h-14 w-auto" />` : "") +
        `</div>` +
        `<div class="my-auto py-10 space-y-4">` +
          (title ? `<div class="text-2xl font-bold text-zinc-900 leading-snug uppercase">${title}</div>` : "") +
          (sub ? `<div class="text-base text-zinc-700 leading-relaxed">${sub}</div>` : "") +
          (auth ? `<div class="text-sm font-semibold text-zinc-800 pt-2">${auth}</div>` : "") +
          (sup ? `<div class="text-sm text-zinc-700 pt-6"><span class="font-semibold">Giảng viên hướng dẫn:</span> ${sup}</div>` : "") +
        `</div>` +
        `<div class="space-y-6 text-xs text-zinc-600">` +
          `<div class="space-y-1">${dept ? `<div>${dept}</div>` : ""}${course ? `<div>${course}</div>` : ""}</div>` +
          (date ? `<div class="text-sm text-zinc-800 pt-2">${date}</div>` : "") +
        `</div>` +
      `</div>`,
      2600,
      true
    );
  });

  src = src.replace(/\\\[([\s\S]*?)\\\]/g, (_, math) =>
    stash(`<div class="my-4 overflow-x-auto text-center">${renderMath(math, true)}</div>`, 220)
  );

  src = src.replace(
    /\\begin\{(align\*?|equation\*?)\}([\s\S]*?)\\end\{\1\}/g,
    (_, _env, math) =>
      stash(`<div class="my-4 overflow-x-auto text-center">${renderMath(math, true)}</div>`, 240)
  );

  src = src.replace(
    /\\begin\{figure\}(?:\[[^\]]*\])?([\s\S]*?)\\end\{figure\}/g,
    (_, inner: string) => {
      const imgMatch = inner.match(/\\includegraphics(?:\[[^\]]*\])?\{([^}]+)\}/);
      const capMatch = inner.match(/\\caption\{([^}]*)\}/);
      const path = imgMatch?.[1] ?? "";
      const url = /\.pdf$/i.test(path.trim()) ? "" : assetUrlMap[path] ?? "";
      const imgHtml = url
        ? `<img src="${escapeHtml(url)}" alt="${escapeHtml(path)}" class="mx-auto max-w-full h-auto rounded border border-zinc-200" />`
        : `<div class="py-6 px-4 bg-zinc-50 rounded border border-dashed border-zinc-300 text-zinc-500 text-xs">[Hình ảnh: ${escapeHtml(path)}]</div>`;
      const capHtml = capMatch
        ? `<figcaption class="mt-2 text-xs text-zinc-600 italic">${renderInline(capMatch[1], assetUrlMap)}</figcaption>`
        : "";
      return stash(`<figure class="my-5 text-center">${imgHtml}${capHtml}</figure>`, 750);
    }
  );

  src = src.replace(
    /\\begin\{table\}(?:\[[^\]]*\])?([\s\S]*?)\\end\{table\}/g,
    (_, inner: string) => {
      const tabMatch = inner.match(
        /\\begin\{(?:tabularx|tabular|longtable)\}(?:\{[^}]*\})*\{[^}]*\}([\s\S]*?)\\end\{(?:tabularx|tabular|longtable)\}/
      );
      if (tabMatch) {
        return stash(renderTableBlock(tabMatch[1], assetUrlMap), 900);
      }
      return "";
    }
  );

  src = src.replace(
    /\\begin\{(?:tabularx|tabular|longtable)\}(?:\{[^}]*\})*\{[^}]*\}([\s\S]*?)\\end\{(?:tabularx|tabular|longtable)\}/g,
    (_, inner: string) => stash(renderTableBlock(inner, assetUrlMap), 900)
  );

  src = src.replace(
    /\\begin\{(itemize|enumerate)\}([\s\S]*?)\\end\{\1\}/g,
    (_, env: string, inner: string) => {
      const tag = env === "enumerate" ? "ol" : "ul";
      const listClass = env === "enumerate" ? "list-decimal" : "list-disc";
      const items = inner
        .split(/\\item\s+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .map((item) => `<li>${renderInline(item, assetUrlMap)}</li>`)
        .join("");
      return stash(`<${tag} class="${listClass} pl-6 my-3 space-y-1.5 text-zinc-800">${items}</${tag}>`, 350 + inner.length);
    }
  );

  let chapIndex = 0;
  let headingCounter = 0;
  src = src.replace(/^\\chapter(\*?)\{([^\n{}]+)\}$/gm, (_, star: string, title: string) => {
    const hid = `toc-heading-${headingCounter++}`;
    if (star) {
      return stash(
        `<h1 id="${hid}" class="text-2xl font-normal tracking-wide uppercase text-zinc-900 text-right mt-6 mb-10">${renderInline(title, assetUrlMap)}</h1>`,
        320,
        true,
        { tocEntry: { id: hid, level: 0, title: title.trim() } }
      );
    }
    chapIndex++;
    const num = chapIndex;
    return stash(
      `<div id="${hid}" class="mt-4 mb-8 text-right space-y-3">` +
        `<div class="inline-flex items-center gap-3 text-3xl font-light text-zinc-800 border-l-2 border-zinc-800 pl-3">${num}</div>` +
        `<h1 class="text-2xl font-normal tracking-wide uppercase text-zinc-900">${renderInline(title, assetUrlMap)}</h1>` +
      `</div>`,
      360,
      true,
      { tocEntry: { id: hid, level: 1, title: title.trim(), chapterNum: num } }
    );
  });
  src = src.replace(/^\\section\*?\{([^\n{}]+)\}$/gm, (_, title: string) => {
    const hid = `toc-heading-${headingCounter++}`;
    return stash(
      `<h2 id="${hid}" class="text-lg font-bold text-zinc-900 mt-5 mb-2">${renderInline(title, assetUrlMap)}</h2>`,
      180,
      false,
      { tocEntry: { id: hid, level: 2, title: title.trim() } }
    );
  });
  src = src.replace(/^\\subsection\*?\{([^\n{}]+)\}$/gm, (_, title: string) => {
    const hid = `toc-heading-${headingCounter++}`;
    return stash(
      `<h3 id="${hid}" class="text-base font-semibold text-zinc-800 mt-4 mb-1.5">${renderInline(title, assetUrlMap)}</h3>`,
      140,
      false,
      { tocEntry: { id: hid, level: 3, title: title.trim() } }
    );
  });
  src = src.replace(/^\\subsubsection\*?\{([^\n{}]+)\}$/gm, (_, title) =>
    stash(
      `<h4 class="text-base font-bold text-zinc-700 mt-3 mb-1">${renderInline(title, assetUrlMap)}</h4>`,
      120
    )
  );

  const chunks = src
    .split(/\n{2,}/)
    .map((c) => c.trim())
    .filter(Boolean);

  const pages: string[][] = [];
  let currentPage: string[] = [];
  let currentWeight = 0;
  const PAGE_BUDGET = 2800;
  let tocPageIndex = -1;
  const collectedToc: Array<{ id: string; level: number; title: string; chapterNum?: number; num?: string; pageNum: number }> = [];

  const flushPage = () => {
    if (currentPage.length > 0) {
      pages.push(currentPage);
      currentPage = [];
      currentWeight = 0;
    }
  };

  for (const chunk of chunks) {
    if (chunk === "\u0000PAGEBREAK\u0000") {
      flushPage();
      continue;
    }

    const blockMatch = chunk.match(/^\u0000BLOCK(\d+)\u0000$/);
    if (blockMatch) {
      const b = placeholders[Number(blockMatch[1])];
      if (!b) continue;
      if (b.isTocMarker) {
        flushPage();
        tocPageIndex = pages.length;
        pages.push(["__TOC_PLACEHOLDER__"]);
        continue;
      }
      if (b.startsNewPage && currentPage.length > 0) {
        flushPage();
      } else if (currentWeight + b.weight > PAGE_BUDGET && currentPage.length > 0) {
        flushPage();
      }
      if (b.tocEntry) {
        collectedToc.push({ ...b.tocEntry, pageNum: pages.length + 1 });
      }
      currentPage.push(b.html);
      currentWeight += b.weight;
      continue;
    }

    const expanded = chunk.replace(
      /\u0000BLOCK(\d+)\u0000/g,
      (_, idx) => placeholders[Number(idx)]?.html ?? ""
    );
    const pHtml = `<p class="my-2.5 leading-7 text-justify text-zinc-800">${renderInline(expanded, assetUrlMap)}</p>`;
    const pWeight = Math.max(120, expanded.length + 60);
    if (currentWeight + pWeight > PAGE_BUDGET && currentPage.length > 0) {
      flushPage();
    }
    currentPage.push(pHtml);
    currentWeight += pWeight;
  }

  flushPage();

  if (tocPageIndex >= 0) {
    const tocItemsHtml = collectedToc
      .map((entry) => {
        const indent = entry.level === 2 ? "pl-5" : entry.level === 3 ? "pl-10 text-xs" : "font-bold text-[#642b33] pt-2";
        const label = entry.num
          ? `${entry.num} ${entry.title}`
          : entry.chapterNum
            ? `${entry.chapterNum}. ${entry.title}`
            : entry.title;
        return (
          `<a href="#${entry.id}" class="flex items-baseline justify-between gap-2 py-1 hover:underline text-zinc-800 ${indent}">` +
            `<span class="shrink-0">${escapeHtml(label)}</span>` +
            `<span class="flex-1 border-b border-dotted border-zinc-400 mx-1"></span>` +
            `<span class="shrink-0 text-xs text-zinc-600 font-mono">${entry.pageNum}</span>` +
          `</a>`
        );
      })
      .join("");

    pages[tocPageIndex] = [
      `<h1 class="text-2xl font-normal tracking-wide uppercase text-zinc-900 text-right mt-4 mb-8">Mục lục</h1>` +
        `<nav class="space-y-0.5 text-sm">${tocItemsHtml}</nav>`,
    ];
  }

  return pages.map((items) => items.join("\n"));
}

export function renderLatexPreview(
  latex: string,
  assetUrlMap: Record<string, string>,
  textFilesMap?: Record<string, string>
): string {
  return renderLatexPages(latex, assetUrlMap, textFilesMap).join("\n");
}

// ---------------------------------------------------------------------------
// Structured (source-mapped) preview — editable-preview plan v2, Task 1.
// renderLatexPages / renderLatexPreview above are NOT touched: this parser
// scans each file on its own string (no resolveIncludes flattening, no NFC
// normalize) so every block keeps its exact file + [startOffset, endOffset].
// ---------------------------------------------------------------------------

export interface SourceSpan {
  file: string;
  startOffset: number;
  endOffset: number;
  startLine: number;
  endLine: number;
  synthetic?: boolean;
}

export type BlockKind =
  | "chapter"
  | "section"
  | "subsection"
  | "subsubsection"
  | "paragraph"
  | "itemize"
  | "enumerate"
  | "figure"
  | "image"
  | "table"
  | "math"
  | "code"
  | "cover"
  | "toc"
  | "lof"
  | "lot"
  | "blank"
  | "raw";

export interface PreviewBlock {
  id: string;
  kind: BlockKind;
  editable: boolean;
  html: string;
  weight: number;
  source: SourceSpan;
  rawLatex: string;
  pageBreakBefore?: boolean;
  tocEntry?: { id: string; level: number; title: string; chapterNum?: number; num?: string };
  isTocMarker?: boolean;
  /** List-of-figures / list-of-tables marker page (own page, filled after pagination). */
  isListMarker?: boolean;
  /** \blankpage marker page (own page, the template's "intentionally left
   *  blank" page after the cover). */
  isBlankMarker?: boolean;
  /** Display caption for figures/tables, rendered HTML including the
   *  auto-number ("Hình 2.2: …" / "Bảng 1.1: …"). Used by the Lists. */
  caption?: string;
  /** A table that LaTeX may break across pages (a longtable). A
   *  table[H] float is NOT splittable — [H] means "exactly here", so
   *  it moves whole to the next page instead. The paginator only ever
   *  splits blocks with splittable set. */
  splittable?: boolean;
}

export interface PreviewPage {
  pageNumber: number;
  blocks: PreviewBlock[];
}

const STRUCTURED_PAGE_BUDGET = 4000;

/** Weight units per rendered px. Calibrated for the A4 geometry (11pt
 *  body, 552px \textwidth, \linespread{1.2}): measured on the real
 *  document, the overall ratio is ~4.3 weight/px once the table/heading/
 *  list weights are on the same scale. The budget is set ~10% below the
 *  content height (1123 - 94 - 94 = 935px) x 4.3, because block margins
 *  collapse out of their wrappers and add ~100px per page that the
 *  per-block weights do not see — without the headroom, half the pages
 *  run ~100px over the A4 frame and spill a blank page in print. */
const WEIGHT_PER_PX = 4.6;

/** Preview typography: the body font size and line spacing the user
 *  picks in the preview toolbar. The default (11pt / 1.2) is the
 *  template class's own setting, so the preview matches the compiled
 *  PDF; the "Chuẩn" preset is Times New Roman 13pt / 1.5, the
 *  Vietnamese standard report format. The font family is display-only
 *  (it does not change heights); size and spacing drive the weights. */
export interface PreviewTypography {
  fontSizePt: number;
  lineSpacing: number;
}

export const DEFAULT_TYPOGRAPHY: PreviewTypography = {
  fontSizePt: 11,
  lineSpacing: 1.2,
};

export const STANDARD_TYPOGRAPHY: PreviewTypography = {
  fontSizePt: 13,
  lineSpacing: 1.5,
};

/** Pixel metrics derived from a typography choice, for the weight
 *  formulas. linePx is the rendered line height (pt × spacing ×
 *  96/72); bodyCharsPerLine is how many body characters fit across
 *  the 552px \textwidth (calibrated 90 at 11pt, scaling inversely
 *  with font size); tableCharPx is the average character width in a
 *  table cell (calibrated 6.1px at 11pt). At the default these give
 *  exactly the old constants (17.6 / 90 / 6.1). */
export interface TypographyMetrics {
  linePx: number;
  bodyCharsPerLine: number;
  tableCharPx: number;
  /** Raw body font size / line spacing, so a table can derive its own
   *  line height from its own font size (\scriptsize 8pt) instead of
   *  the body size. */
  fontSizePt: number;
  lineSpacing: number;
}

export function typographyMetrics(t: PreviewTypography): TypographyMetrics {
  return {
    linePx: t.fontSizePt * t.lineSpacing * (96 / 72),
    bodyCharsPerLine: Math.max(20, 90 * (11 / t.fontSizePt)),
    tableCharPx: 6.1 * (t.fontSizePt / 11),
    fontSizePt: t.fontSizePt,
    lineSpacing: t.lineSpacing,
  };
}

const DEFAULT_METRICS = typographyMetrics(DEFAULT_TYPOGRAPHY);

/** Estimate a rendered table's weight from its HTML rows, on the
 *  WEIGHT_PER_PX scale. A row's height is driven by its longest cell:
 *  each cell wraps at its OWN column width (from colWidths, the
 *  <colgroup> proportions — not 552/numCols equally), at the table's
 *  own font size (fontPt: 8 for \scriptsize, else the body size), and
 *  a cell with <br> (from \newline) counts each segment separately
 *  instead of one long wrapped line. Used for the table block weight
 *  and for splitting long tables, so the cut point matches the HTML
 *  the browser actually renders. */
function estimateTableRows(
  html: string,
  metrics: TypographyMetrics = DEFAULT_METRICS,
  colWidths?: Array<number | null> | null,
  fontPt?: number
): Array<{ html: string; px: number }> {
  const rowHtmls = html.match(/<tr>[\s\S]*?<\/tr>/g) ?? [];
  if (rowHtmls.length === 0) return [];
  const firstRow = rowHtmls[0];
  if (!firstRow) return [];
  const firstCells = firstRow.split(/<\/(?:th|td)>/).length - 1;
  const numCols = Math.max(1, firstCells);
  // The table's own font size drives both char width and line height:
  // \scriptsize (8pt) fits ~38% more chars per line than 11pt body text.
  const tableFontPt = fontPt ?? metrics.fontSizePt;
  const charPx = 6.1 * (tableFontPt / 11);
  const linePx = tableFontPt * metrics.lineSpacing * (96 / 72);
  // Per-column text width: the column's share of the 552px \textwidth
  // minus cell padding (px-3 = 24px) and borders (~2px).
  const colPx = columnWidthsPx(colWidths, numCols);
  const charsPerLine = colPx.map((w) => Math.max(10, (w - 26) / charPx));
  return rowHtmls.map((row) => {
    const cells = row
      .split(/<\/(?:th|td)>/)
      .slice(0, -1)
      .map((c, ci) => {
        // A cell broken by \newline renders as <br> segments; each
        // segment wraps on its own, so count them separately instead
        // of treating the whole cell as one long line.
        const segments = c.split(/<br\s*\/?>/i);
        const cpl = charsPerLine[Math.min(ci, charsPerLine.length - 1)] ?? 10;
        return segments.reduce((lines, seg) => {
          const len = seg.replace(/<[^>]*>/g, "").replace(/&[^;]+;/g, " ").length;
          return lines + Math.max(1, Math.ceil(len / cpl));
        }, 0);
      });
    const lines = Math.max(1, ...cells);
    // Cell padding (py-1.5 = 12px) + text lines + border.
    const px = 12 + lines * linePx + 1;
    return { html: row, px };
  });
}

/** Estimate a list block's weight from its items, on the WEIGHT_PER_PX
 *  scale. The old `350 + inner.length` charged every character once,
 *  but a list's height is driven by its items (each item is at least
 *  one line plus the 6px item gap), so long lists with many
 *  short items were charged ~2x their real height and pages broke
 *  early. Roughly strips LaTeX commands before counting characters. */
/**
 * The index of the \end{env} that closes the \begin{env} at `from`,
 * counting nested \begin{env}/\end{env} pairs of the SAME env. A plain
 * indexOf finds the first \end, which for a nested list is the INNER
 * list's end — the outer list is then truncated and its trailing
 * \end{itemize} leaks into the next paragraph as literal text (v15).
 * A nested list of a DIFFERENT env (enumerate inside itemize) does not
 * change this env's depth.
 */
function findMatchingEnd(content: string, from: number, env: string): number {
  // Escape the env name for the regex (envs like align* and equation*
  // contain a *, which is a regex quantifier).
  const esc = env.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const beginRe = new RegExp(`\\\\begin\\{${esc}\\}`, "g");
  const endRe = new RegExp(`\\\\end\\{${esc}\\}`, "g");
  let depth = 1;
  let pos = from;
  for (;;) {
    beginRe.lastIndex = pos;
    endRe.lastIndex = pos;
    const b = beginRe.exec(content);
    const e = endRe.exec(content);
    if (!e) return -1;
    if (b && b.index < e.index) {
      depth++;
      pos = b.index + b[0].length;
    } else {
      depth--;
      if (depth === 0) return e.index;
      pos = e.index + e[0].length;
    }
  }
}

/**
 * Render a list body (the content between \begin{itemize|enumerate} and
 * its matching \end) as <li> items, recursing into nested lists. The
 * converter (v15) emits nested \begin{itemize}/\begin{enumerate} inside a
 * parent \item for Word's multi-level lists; the old flat split on \item
 * would have printed the literal \begin/\end commands as text. The body
 * is tokenized once (\item, \begin, \end, text) and walked with an index,
 * so nesting of any depth renders as nested <ul>/<ol>.
 */
type ListToken =
  | { type: "text"; text: string }
  | { type: "item" }
  | { type: "begin"; env: "itemize" | "enumerate" }
  | { type: "end"; env: "itemize" | "enumerate" };

function tokenizeListBody(body: string): ListToken[] {
  const cleaned = body.replace(/^\s*\[[^\]]*\]\s*/, "");
  const tokens: ListToken[] = [];
  const re = /\\item(?=[\s}]|$)|\\begin\{(itemize|enumerate)\}(?:\[[^\]]*\])?|\\end\{(itemize|enumerate)\}/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(cleaned)) !== null) {
    if (m.index > last) {
      tokens.push({ type: "text", text: cleaned.slice(last, m.index) });
    }
    if (m[0].startsWith("\\item")) tokens.push({ type: "item" });
    else if (m[0].startsWith("\\begin")) {
      tokens.push({ type: "begin", env: m[1] as "itemize" | "enumerate" });
    } else {
      tokens.push({ type: "end", env: m[2] as "itemize" | "enumerate" });
    }
    last = m.index + m[0].length;
  }
  if (last < cleaned.length) tokens.push({ type: "text", text: cleaned.slice(last) });
  return tokens;
}

function renderListItemsHtml(
  tokens: ListToken[],
  start: number,
  assetUrlMap: Record<string, string>
): { html: string; next: number } {
  let html = "";
  let currentText = "";
  let currentNested = "";
  let i = start;
  const flushItem = () => {
    if (currentText.trim() || currentNested) {
      html += `<li>${renderInline(currentText.trim(), assetUrlMap)}${currentNested}</li>`;
    }
    currentText = "";
    currentNested = "";
  };
  while (i < tokens.length) {
    const tok = tokens[i];
    if (tok.type === "item") {
      flushItem();
      i++;
    } else if (tok.type === "text") {
      currentText += tok.text;
      i++;
    } else if (tok.type === "begin") {
      const tag = tok.env === "enumerate" ? "ol" : "ul";
      const cls = tok.env === "enumerate" ? "list-decimal" : "list-disc";
      const nested = renderListItemsHtml(tokens, i + 1, assetUrlMap);
      currentNested += `<${tag} class="${cls} pl-6 my-1 space-y-1 leading-[var(--preview-leading,1.2)] text-justify text-zinc-800">${nested.html}</${tag}>`;
      i = nested.next;
    } else {
      // The matching \end for this level: stop and let the caller continue
      // after it.
      i++;
      break;
    }
  }
  flushItem();
  return { html, next: i };
}

function estimateListWeight(
  inner: string,
  metrics: TypographyMetrics = DEFAULT_METRICS
): number {
  const items = inner
    .split(/\\item\s+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) =>
      s
        .replace(/\\[a-zA-Z]+\{([^{}]*)\}/g, "$1")
        .replace(/\\[a-zA-Z]+/g, "")
        .replace(/[{}]/g, "").length
    );
  if (items.length === 0) return 110;
  let px = 24; // my-3 margins
  for (const len of items) {
    const lines = Math.max(1, Math.ceil(len / metrics.bodyCharsPerLine));
    px += lines * metrics.linePx + 6;
  }
  return Math.round(px * WEIGHT_PER_PX);
}

function estimateTableWeight(
  html: string,
  metrics: TypographyMetrics = DEFAULT_METRICS,
  colWidths?: Array<number | null> | null,
  fontPt?: number
): number {
  const rows = estimateTableRows(html, metrics, colWidths, fontPt);
  if (rows.length === 0) return 900;
  const totalPx = rows.reduce((a, r) => a + r.px, 0) + 40; // my-5 margins
  return Math.round(totalPx * WEIGHT_PER_PX);
}

function lineNumberAt(content: string, offset: number): number {
  let line = 1;
  const end = Math.min(offset, content.length);
  for (let i = 0; i < end; i++) {
    if (content[i] === "\n") line++;
  }
  return line;
}

function makeSpan(
  file: string,
  start: number,
  end: number,
  content: string,
  synthetic = false
): SourceSpan {
  return {
    file,
    startOffset: start,
    endOffset: end,
    startLine: lineNumberAt(content, start),
    endLine: lineNumberAt(content, end),
    synthetic: synthetic || undefined,
  };
}

/** Read a `{...}` group starting at s[openIdx] === "{" (balanced, \-aware). */
function readBalancedBraces(
  s: string,
  openIdx: number
): { inner: string; end: number } | null {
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

function readOptionalBracket(
  s: string,
  idx: number
): { inner: string; end: number } | null {
  let j = idx;
  while (j < s.length && /[ \t]/.test(s[j])) j++;
  if (s[j] !== "[") return null;
  const close = s.indexOf("]", j);
  if (close === -1) return null;
  return { inner: s.slice(j + 1, close), end: close + 1 };
}

/** Parse `\cmd*{...}` / `\cmd[short]{...}` at s[idx]; returns title + end index. */
function readHeadingArg(
  s: string,
  idx: number
): { title: string; end: number } | null {
  let j = idx;
  while (j < s.length && /[ \t\r\n]/.test(s[j])) j++;
  const bracket = readOptionalBracket(s, j);
  if (bracket) j = bracket.end;
  while (j < s.length && /[ \t\r\n]/.test(s[j])) j++;
  const braces = readBalancedBraces(s, j);
  if (!braces) return null;
  return { title: braces.inner, end: braces.end };
}

interface StructuredImageInfo {
  path: string;
  widthRatio?: number;
  align: "left" | "center" | "right";
  caption: string;
}

function parseStructuredImageInfo(raw: string): StructuredImageInfo {
  const widthMatch = raw.match(
    /width\s*=\s*([\d.]+)\s*\\(textwidth|linewidth|columnwidth)/
  );
  const align: StructuredImageInfo["align"] = /\\raggedleft/.test(raw)
    ? "right"
    : /\\raggedright/.test(raw)
      ? "left"
      : "center";
  const capMatch = raw.match(/\\caption\{([^}]*)\}/);
  const imgMatch = raw.match(/\\includegraphics(?:\[[^\]]*\])?\{([^}]+)\}/);
  return {
    path: imgMatch?.[1] ?? "",
    widthRatio: widthMatch ? Number(widthMatch[1]) : undefined,
    align,
    caption: capMatch?.[1] ?? "",
  };
}

function structuredFigureHtml(
  inner: string,
  assetUrlMap: Record<string, string>,
  /** Pre-rendered figcaption content (label + caption), if the caller
   *  computed the auto-number ("Hình 2.2: …"). */
  captionHtml?: string
): string {
  const info = parseStructuredImageInfo(inner);
  const url = /\.pdf$/i.test(info.path.trim())
    ? ""
    : assetUrlMap[info.path] ?? "";
  const widthStyle =
    info.widthRatio !== undefined
      ? ` style="width: ${Math.round(info.widthRatio * 100)}%"`
      : "";
  const imgHtml = url
    ? `<img src="${escapeHtml(url)}" alt="${escapeHtml(info.path)}"${widthStyle} class="${info.align === "center" ? "mx-auto " : ""}max-w-full h-auto rounded border border-zinc-200" />`
    : `<div class="py-6 px-4 bg-zinc-50 rounded border border-dashed border-zinc-300 text-zinc-500 text-xs">[Hình ảnh: ${escapeHtml(info.path)}]</div>`;
  const capHtml = captionHtml
    ? `<figcaption class="mt-2 text-[10pt] text-zinc-600 italic">${captionHtml}</figcaption>`
    : info.caption
      ? `<figcaption class="mt-2 text-[10pt] text-zinc-600 italic">${renderInline(info.caption, assetUrlMap)}</figcaption>`
      : "";
  const alignClass =
    info.align === "left"
      ? "text-left"
      : info.align === "right"
        ? "text-right"
        : "text-center";
  return `<figure class="my-5 ${alignClass}">${imgHtml}${capHtml}</figure>`;
}

function structuredStandaloneImageHtml(
  raw: string,
  assetUrlMap: Record<string, string>
): string {
  const info = parseStructuredImageInfo(raw);
  const url = /\.pdf$/i.test(info.path.trim())
    ? ""
    : assetUrlMap[info.path] ?? "";
  if (!url) {
    return `<div class="py-6 px-4 bg-zinc-50 rounded border border-dashed border-zinc-300 text-zinc-500 text-xs my-5 text-center">[Hình: ${escapeHtml(info.path)}]</div>`;
  }
  const widthStyle =
    info.widthRatio !== undefined
      ? ` style="width: ${Math.round(info.widthRatio * 100)}%"`
      : "";
  return `<div class="my-5 text-center"><img src="${escapeHtml(url)}" alt="${escapeHtml(info.path)}"${widthStyle} class="mx-auto max-w-full rounded border border-zinc-200" /></div>`;
}

function coverCardHtml(
  vars: Record<string, string>,
  assetUrlMap: Record<string, string>
): string {
  const authors = [
    vars.firstauthor,
    vars.secondauthor,
    vars.thirdauthor,
    vars.fourthauthor,
    vars.fifthauthor,
    vars.sixthauthor,
    vars.seventhauthor,
  ].filter(Boolean);
  const logoUrl =
    assetUrlMap["Figures/Theme/ptit_logo_red-removebg.png"] ??
    assetUrlMap["Figures/Theme/IPLeiria-Logo-W.pdf"] ??
    "";
  return (
    `<div class="-mx-[121px] -my-[94px] min-h-[1123px] bg-[#642b33] text-white px-14 py-14 flex flex-col justify-between relative overflow-hidden">` +
    `<div class="space-y-2">` +
    (logoUrl && !logoUrl.endsWith(".pdf")
      ? `<img src="${escapeHtml(logoUrl)}" alt="Logo" class="h-14 w-auto mb-4 brightness-110" />`
      : vars.university
        ? `<div class="text-xs font-bold tracking-widest uppercase text-rose-200">${escapeHtml(vars.university)}</div>`
        : "") +
    `</div>` +
    `<div class="my-auto py-12 space-y-4">` +
    (vars.title
      ? `<div class="text-3xl font-bold leading-snug tracking-wide uppercase">${escapeHtml(vars.title)}</div>`
      : "") +
    (vars.subtitle
      ? `<div class="text-lg text-rose-100/95 leading-relaxed">${escapeHtml(vars.subtitle)}</div>`
      : "") +
    (authors.length > 0
      ? `<div class="text-sm font-medium text-white pt-4">${escapeHtml(authors.join(" • "))}</div>`
      : "") +
    `</div>` +
    `<div class="space-y-6 text-xs text-rose-100/85">` +
    `<div class="space-y-1">${vars.department ? `<div>${escapeHtml(vars.department)}</div>` : ""}${vars.course ? `<div>${escapeHtml(vars.course)}</div>` : ""}</div>` +
    (vars.date
      ? `<div class="text-sm font-medium text-white pt-4">${escapeHtml(vars.date)}</div>`
      : "") +
    `</div>` +
    `</div>`
  );
}

function fpageCardHtml(
  vars: Record<string, string>,
  assetUrlMap: Record<string, string>
): string {
  const authors = [
    vars.firstauthor,
    vars.secondauthor,
    vars.thirdauthor,
    vars.fourthauthor,
    vars.fifthauthor,
    vars.sixthauthor,
    vars.seventhauthor,
  ].filter(Boolean);
  const logoUrl = assetUrlMap["Figures/Theme/ptit_logo_red-removebg.png"] ?? "";
  return (
    `<div class="min-h-[920px] flex flex-col justify-between py-4">` +
    `<div>` +
    (logoUrl ? `<img src="${escapeHtml(logoUrl)}" alt="Logo" class="h-14 w-auto" />` : "") +
    `</div>` +
    `<div class="my-auto py-10 space-y-4">` +
    (vars.title
      ? `<div class="text-2xl font-bold text-zinc-900 leading-snug uppercase">${escapeHtml(vars.title)}</div>`
      : "") +
    (vars.subtitle
      ? `<div class="text-base text-zinc-700 leading-relaxed">${escapeHtml(vars.subtitle)}</div>`
      : "") +
    (authors.length > 0
      ? `<div class="text-sm font-semibold text-zinc-800 pt-2">${escapeHtml(authors.join(" • "))}</div>`
      : "") +
    (vars.supervisor
      ? `<div class="text-sm text-zinc-700 pt-6"><span class="font-semibold">Giảng viên hướng dẫn:</span> ${escapeHtml(vars.supervisor)}</div>`
      : "") +
    `</div>` +
    `<div class="space-y-6 text-xs text-zinc-600">` +
    `<div class="space-y-1">${vars.department ? `<div>${escapeHtml(vars.department)}</div>` : ""}${vars.course ? `<div>${escapeHtml(vars.course)}</div>` : ""}</div>` +
    (vars.date ? `<div class="text-sm text-zinc-800 pt-2">${escapeHtml(vars.date)}</div>` : "") +
    `</div>` +
    `</div>`
  );
}

interface StructuredParserState {
  chapIndex: number;
  headingCounter: number;
  /** LaTeX-style section counters, mirroring the PDF numbering: a
   *  \section under chapter 4 renders "4.2", a \subsection "4.2.1".
   *  Starred headings neither number nor increment. */
  secIndex: number;
  subIndex: number;
  subsubIndex: number;
  /** After \appendix, chapters are lettered (A, B, …) instead of numbered. */
  appendixMode: boolean;
  /** Current chapter label: "4" or "A" ("" before the first chapter). */
  chapLabel: string;
  /** Figure/table counters, reset per numbered chapter like LaTeX
   *  ("Hình 2.2" = 2nd figure of chapter 2). */
  figIndex: number;
  tabIndex: number;
  /** Pixel metrics for the chosen preview typography (line height,
   *  chars per line). The weight formulas use these instead of the
   *  hardcoded 17.6px / 90 chars, so changing the font size or line
   *  spacing re-paginates correctly instead of overflowing. */
  metrics: TypographyMetrics;
}

/** Render a table body (tabular/longtable content) plus its numbered
 *  caption ("Bảng 1.1: …"), like LaTeX. `capText` is the raw \caption text
 *  (or null); it is extracted from the whole env body by the caller, since
 *  a longtable carries its caption inside while a table env carries it
 *  outside the tabular. Returns the block HTML and the display caption
 *  (rendered HTML) for the List of Tables. */
function tableBlockHtml(
  body: string,
  capText: string | null,
  assetUrlMap: Record<string, string>,
  state: StructuredParserState,
  colWidths?: Array<number | null> | null,
  fontSizeClass?: string | null
): { html: string; captionHtml?: string } {
  let html = renderTableBlock(body, assetUrlMap, colWidths, fontSizeClass);
  let captionHtml: string | undefined;
  if (capText) {
    state.tabIndex++;
    const num = state.chapLabel
      ? `${state.chapLabel}.${state.tabIndex}`
      : `${state.tabIndex}`;
    captionHtml = `${escapeHtml(`Bảng ${num}`)}: ${renderInline(capText, assetUrlMap)}`;
    html += `<div class="mt-2 text-[10pt] text-zinc-600 italic text-center">${captionHtml}</div>`;
  }
  return { html, captionHtml };
}

/** Single-line preamble commands that never render as content. */
const PREAMBLE_LINE_PREFIXES = [
  "\\documentclass",
  "\\usepackage",
  "\\pagenumbering",
  "\\renewcommand",
  "\\makeglossaries",
  "\\loadglsentries",
  "\\printglossary",
  "\\printbibliography",
  "\\nocite",
  "\\thispagestyle",
  "\\title",
  "\\subtitle",
  "\\author",
  "\\date",
  "\\firstauthor",
  "\\secondauthor",
  "\\thirdauthor",
  "\\fourthauthor",
  "\\fifthauthor",
  "\\sixthauthor",
  "\\seventhauthor",
  "\\supervisor",
  "\\supervisormail",
  "\\university",
  "\\department",
  "\\degree",
  "\\course",
  "\\newgeometry",
  "\\restoregeometry",
  "\\pdfbookmark",
  "\\ClearShipoutPictureBG",
  "\\AddToShipoutPictureBG",
  "\\setlength",
  "\\raggedbottom",
  "\\sloppy",
  "\\fussy",
  "\\pagestyle",
  "\\geometry",
  "\\hypersetup",
  "\\setcounter",
  "\\addtocounter",
  "\\vspace",
  "\\hspace",
  "\\null",
];

function parseFileToBlocks(
  filePath: string,
  rawContent: string,
  assetUrlMap: Record<string, string>,
  textFilesMap: Record<string, string>,
  includeStack: string[],
  depth: number,
  state: StructuredParserState
): PreviewBlock[] {
  const blocks: PreviewBlock[] = [];
  const n = rawContent.length;
  let i = 0;
  let pendingPageBreak = false;
  let blockSeq = 0;

  const push = (b: PreviewBlock) => {
    if (pendingPageBreak) {
      b.pageBreakBefore = true;
      pendingPageBreak = false;
    }
    blocks.push(b);
  };
  const makeBlock = (
    kind: BlockKind,
    start: number,
    end: number,
    html: string,
    weight: number,
    editable: boolean,
    extra?: Partial<PreviewBlock>
  ): PreviewBlock => ({
    id: `${filePath}#${start}-${blockSeq++}`,
    kind,
    editable,
    html,
    weight,
    source: makeSpan(filePath, start, end, rawContent),
    rawLatex: rawContent.slice(start, end),
    ...extra,
  });

  const skipToEndOfLine = (from: number): number => {
    const nl = rawContent.indexOf("\n", from);
    return nl === -1 ? n : nl + 1;
  };

  while (i < n) {
    // Skip inter-block whitespace and full-line comments.
    while (i < n && /[ \t\r\n]/.test(rawContent[i])) i++;
    if (i >= n) break;
    if (rawContent[i] === "%") {
      i = skipToEndOfLine(i);
      continue;
    }
    const rest = rawContent.slice(i);

    // --- \include / \input -------------------------------------------------
    const includeMatch = rest.match(/^\\(include|input)\{([^}]+)\}/);
    if (includeMatch) {
      const kind = includeMatch[1];
      const clean = includeMatch[2].trim();
      const end = i + includeMatch[0].length;
      const matchedKey = [clean, `${clean}.tex`].find((c) => c in textFilesMap);
      if (matchedKey) {
        if (/^Matter\/00-Cover(\.tex)?$/i.test(matchedKey)) {
          const vars = extractVariablesFromMap(textFilesMap);
          const coverFile =
            "Variables/Variables.tex" in textFilesMap
              ? "Variables/Variables.tex"
              : filePath;
          const span = makeSpan(coverFile, 0, 0, textFilesMap[coverFile] ?? "", true);
          push({
            id: `${filePath}#cover-${blockSeq++}`,
            kind: "cover",
            editable: false,
            html: coverCardHtml(vars, assetUrlMap),
            weight: 2600,
            source: span,
            rawLatex: "",
            pageBreakBefore: true,
          });
          push({
            id: `${filePath}#fpage-${blockSeq++}`,
            kind: "cover",
            editable: false,
            html: fpageCardHtml(vars, assetUrlMap),
            weight: 2600,
            source: span,
            rawLatex: "",
            pageBreakBefore: true,
          });
          // The real cover file usually ends with \restoregeometry\blankpage
          // (the class renders it as a page that only says "This page
          // intentionally left blank." — page 2 of the TexPage PDF). The
          // cover itself is synthesised above, so the \blankpage in the
          // file is never scanned; mirror it here, only when the cover
          // file actually has one, so templates without it get no blank.
          if (/\\(plainblankpage|blankpage)\b/.test(textFilesMap[matchedKey] ?? "")) {
            push({
              id: `${filePath}#blank-${blockSeq++}`,
              kind: "blank",
              editable: false,
              html: `<div class="flex-1 flex flex-col items-center justify-center min-h-[400px] gap-2"><p class="text-zinc-400 italic text-center">This page intentionally left blank.</p><p class="print:hidden text-[11px] text-zinc-400/90 text-center">Trang trắng tự động sau bìa theo quy chuẩn LaTeX — cuộn xuống để xem nội dung</p></div>`,
              weight: 0,
              source: span,
              rawLatex: "",
              pageBreakBefore: true,
              isBlankMarker: true,
            });
          }
        } else if (
          !/^Matter\/(01-FPage|02-Declaration|08-BPage)(\.tex)?$/i.test(matchedKey) &&
          !/^Variables\//i.test(matchedKey) &&
          !includeStack.includes(matchedKey) &&
          depth < 4
        ) {
          const child = parseFileToBlocks(
            matchedKey,
            textFilesMap[matchedKey],
            assetUrlMap,
            textFilesMap,
            [...includeStack, matchedKey],
            depth + 1,
            state
          );
          // \include forces a page break in LaTeX — but only when the
          // child actually starts a chapter. A child that does not start
          // with \chapter (a cover whose heading was stripped, or front
          // matter) flows continuously, so no page break is forced even
          // though the file was \include'd (an old project, or a
          // hand-edited main.tex). \input never forces one.
          if (kind === "include" && child.length > 0) {
            const childText = (textFilesMap[matchedKey] ?? "").trim();
            if (/^\\chapter\*?\{/.test(childText)) {
              child[0].pageBreakBefore = true;
            }
          }
          for (const b of child) push(b);
        }
        // Missing file, recursion, Variables/, FPage/Declaration/BPage: skip silently.
      }
      i = end;
      continue;
    }

    // --- \tableofcontents ---------------------------------------------------
    if (/^\\tableofcontents\b/.test(rest)) {
      const end = i + "\\tableofcontents".length;
      push(
        makeBlock("toc", i, end, "", 2600, false, {
          pageBreakBefore: true,
          isTocMarker: true,
        })
      );
      i = end;
      continue;
    }

    // --- \listoffigures / \listoftables --------------------------------------
    // Same own-page treatment as the TOC; the entries are filled in after
    // pagination (renderStructuredPreview), from the figure/table blocks'
    // captions and their page numbers.
    const listMatch = rest.match(/^\\(listoffigures|listoftables)\b/);
    if (listMatch) {
      const kind = listMatch[1] === "listoffigures" ? "lof" : "lot";
      const end = i + listMatch[0].length;
      push(
        makeBlock(kind, i, end, "", 200, false, {
          pageBreakBefore: true,
          isListMarker: true,
        })
      );
      i = end;
      continue;
    }

    // --- \blankpage / \plainblankpage ---------------------------------------
    // The template puts one after the cover (Matter/00-Cover ends with
    // \restoregeometry\blankpage); the class renders it as a page with
    // only the centered italic "This page intentionally left blank."
    // TexPage's PDF has it as page 2 — the preview used to drop it
    // entirely (a page with no blocks never existed), so the print lost
    // a page. It gets its own page, like the TOC.
    const blankMatch = rest.match(/^\\(plainblankpage|blankpage)\b/);
    if (blankMatch) {
      const end = i + blankMatch[0].length;
      push(
        makeBlock(
          "blank",
          i,
          end,
          `<div class="flex-1 flex flex-col items-center justify-center min-h-[400px] gap-2"><p class="text-zinc-400 italic text-center">This page intentionally left blank.</p><p class="print:hidden text-[11px] text-zinc-400/90 text-center">Trang trắng tự động sau bìa theo quy chuẩn LaTeX — cuộn xuống để xem nội dung</p></div>`,
          0,
          false,
          { pageBreakBefore: true, isBlankMarker: true }
        )
      );
      i = end;
      continue;
    }

    // --- page breaks ---------------------------------------------------------
    const pageBreakMatch = rest.match(
      /^\\(?:newpage|clearpage|cleardoublepage)\b/
    );
    if (pageBreakMatch) {
      pendingPageBreak = true;
      i += pageBreakMatch[0].length;
      continue;
    }

    // --- \appendix: following chapters are lettered (A, B, ...), like LaTeX
    if (/^\\appendix\b/.test(rest)) {
      state.appendixMode = true;
      state.chapIndex = 0;
      state.secIndex = 0;
      state.subIndex = 0;
      state.subsubIndex = 0;
      state.chapLabel = "";
      i += "\\appendix".length;
      continue;
    }

    // --- \maketitle: render the \title as an unnumbered chapter ------------
    if (/^\\maketitle\b/.test(rest)) {
      const titleMatch = rawContent.match(/\\title\{([^}]+)\}/);
      if (titleMatch) {
        const hid = `toc-heading-${state.headingCounter++}`;
        push(
          makeBlock(
            "chapter",
            i,
            i + "\\maketitle".length,
            `<h1 id="${hid}" class="text-2xl font-normal tracking-wide uppercase text-zinc-900 text-right mt-6 mb-10">${renderInline(titleMatch[1], assetUrlMap)}</h1>`,
            320,
            true,
            {
              pageBreakBefore: true,
              tocEntry: { id: hid, level: 0, title: titleMatch[1].trim() },
            }
          )
        );
      }
      i += "\\maketitle".length;
      continue;
    }

    // --- \begin{...} environments -------------------------------------------
    const beginMatch = rest.match(/^\\begin\{([a-zA-Z*]+)\}/);
    if (beginMatch) {
      const env = beginMatch[1];
      const envStart = i;
      const envBodyStart = i + beginMatch[0].length;
      if (env === "document") {
        // Do not skip the whole document: just step past \begin{document}.
        i = envBodyStart;
        continue;
      }
      if (
        env === "small" ||
        env === "footnotesize" ||
        env === "scriptsize" ||
        env === "tiny" ||
        env === "normalsize" ||
        env === "large" ||
        env === "Large" ||
        env === "LARGE" ||
        env === "huge" ||
        env === "Huge"
      ) {
        // Font-size wrapper (the emit wraps longtables in \begin{small}):
        // do not skip it — parse its inner content as normal blocks, so a
        // longtable inside still renders with its caption. The matching
        // \end{...} is dropped by the stray-\end branch below.
        i = envBodyStart;
        continue;
      }
      const envEndMarker = `\\end{${env}}`;
      // findMatchingEnd counts nested \begin{env} pairs, so a nested list
      // does not truncate the outer one (v15).
      const envEndIdx = findMatchingEnd(rawContent, envBodyStart, env);
      if (envEndIdx === -1) {
        // Unclosed environment: skip the line to avoid an infinite loop.
        i = skipToEndOfLine(i);
        continue;
      }
      const end = envEndIdx + envEndMarker.length;
      const inner = rawContent.slice(envBodyStart, envEndIdx);

      if (env === "figure") {
        // Auto-number like LaTeX: "Hình 2.2" = 2nd figure of chapter 2.
        const info = parseStructuredImageInfo(inner);
        let captionHtml: string | undefined;
        if (info.caption) {
          state.figIndex++;
          const num = state.chapLabel
            ? `${state.chapLabel}.${state.figIndex}`
            : `${state.figIndex}`;
          captionHtml = `${escapeHtml(`Hình ${num}`)}: ${renderInline(info.caption, assetUrlMap)}`;
        }
        push(
          makeBlock(
            "figure",
            envStart,
            end,
            structuredFigureHtml(inner, assetUrlMap, captionHtml),
            1600,
            true,
            captionHtml ? { caption: captionHtml } : undefined
          )
        );
      } else if (env === "table") {
        const tab = findTabularBody(inner);
        if (tab) {
          // Auto-number like LaTeX: "Bảng 1.1" = 1st table of chapter 1.
          // The \caption may sit outside the tabular (table env) or inside
          // it (longtable); either way it comes from the whole env body.
          // A [H] float is NOT splittable: [H] pins it to this spot, so
          // it moves whole to the next page instead of breaking.
          const colWidths = tab.spec ? parseColumnWidths(tab.spec) : null;
          const fontPt = tableFontSizePt(inner);
          const { html, captionHtml } = tableBlockHtml(
            tab.body,
            extractCaptionText(inner),
            assetUrlMap,
            state,
            colWidths,
            tableFontSizeClass(inner)
          );
          push(
            makeBlock(
              "table",
              envStart,
              end,
              html,
              estimateTableWeight(html, state.metrics, colWidths, fontPt ?? undefined),
              false,
              captionHtml ? { caption: captionHtml } : undefined
            )
          );
        }
      } else if (
        env === "tabularx" ||
        env === "tabular" ||
        env === "longtable"
      ) {
        // Bare tabular/longtable (no \begin{table} wrapper — the emit puts
        // longtables in \begin{small} instead). Its \caption, if any, is
        // inside the env body; it still counts for the List of Tables.
        // The body starts with the column-spec arg(s) ({|p{2.6cm}|...|}),
        // which are not rows — strip them first, but keep their widths
        // for the <colgroup> so the columns stay proportional.
        const bareSpec = extractTabularSpec(inner, env);
        const colWidths = bareSpec ? parseColumnWidths(bareSpec) : null;
        const fontPt = tableFontSizePt(inner);
        const { html, captionHtml } = tableBlockHtml(
          stripTabularArgs(inner, env),
          extractCaptionText(inner),
          assetUrlMap,
          state,
          colWidths,
          tableFontSizeClass(inner)
        );
        push(
          makeBlock(
            "table",
            envStart,
            end,
            html,
            estimateTableWeight(html, state.metrics, colWidths, fontPt ?? undefined),
            false,
            {
              ...(captionHtml ? { caption: captionHtml } : {}),
              // Only a longtable may break across pages; a bare tabular /
              // tabularx is one unbreakable table, like a [H] float.
              ...(env === "longtable" ? { splittable: true } : {}),
            }
          )
        );
      } else if (env === "itemize" || env === "enumerate") {
        const tag = env === "enumerate" ? "ol" : "ul";
        const listClass = env === "enumerate" ? "list-decimal" : "list-disc";
        // Nested lists render recursively (v15): a nested \begin inside a
        // parent \item becomes a nested <ul>/<ol> inside that <li>.
        const items = renderListItemsHtml(
          tokenizeListBody(inner),
          0,
          assetUrlMap
        ).html;
        push(
          makeBlock(
            env,
            envStart,
            end,
            `<${tag} class="${listClass} pl-6 my-3 space-y-1.5 leading-[var(--preview-leading,1.2)] text-justify text-zinc-800">${items}</${tag}>`,
            estimateListWeight(inner, state.metrics),
            true
          )
        );
      } else if (env === "align" || env === "align*" || env === "equation" || env === "equation*") {
        push(
          makeBlock(
            "math",
            envStart,
            end,
            `<div class="my-4 overflow-x-auto text-center">${renderMath(inner, true)}</div>`,
            240,
            false
          )
        );
      } else if (env === "lstlisting" || env === "verbatim") {
        // Code listing (v14): the converter groups code runs into
        // lstlisting; verbatim is the hand-written equivalent. Render as a
        // monospace <pre> — the raw inner text, HTML-escaped, whitespace
        // kept. The [language=...] options sit right after
        // \begin{lstlisting} and are not code, so strip them first. A
        // listing may break across pages (LaTeX does), so it is
        // splittable by lines (splitCodeBlock); without this a ~60-line
        // listing would push whole to the next page and strand the
        // previous page nearly empty.
        const codeText = inner.replace(/^\s*\[[^\]]*\]\s*/, "");
        const codeLines = codeText.replace(/\n$/, "").split("\n");
        const lineCount = codeLines.length;
        push(
          makeBlock(
            "code",
            envStart,
            end,
            `<pre class="my-3 overflow-x-auto rounded-md bg-[#f4f4f5] px-4 py-3 font-mono text-[10pt] leading-[1.5] text-zinc-800 whitespace-pre">${escapeHtml(codeText.replace(/\n$/, ""))}</pre>`,
            Math.round((lineCount * 20 + 32) * WEIGHT_PER_PX),
            true,
            { splittable: true }
          )
        );
      }
      // titlepage / document / covercard / fpagecard / anything else: skipped.
      i = end;
      continue;
    }

    // --- display math \[...\] -------------------------------------------------
    if (rest.startsWith("\\[")) {
      const closeIdx = rawContent.indexOf("\\]", i + 2);
      if (closeIdx !== -1) {
        const end = closeIdx + 2;
        push(
          makeBlock(
            "math",
            i,
            end,
            `<div class="my-4 overflow-x-auto text-center">${renderMath(rawContent.slice(i + 2, closeIdx), true)}</div>`,
            220,
            false
          )
        );
        i = end;
        continue;
      }
    }

    // --- headings -------------------------------------------------------------
    const headingMatch = rest.match(
      /^\\(chapter|section|subsection|subsubsection)(\*?)/
    );
    if (headingMatch) {
      const level = headingMatch[1];
      const star = headingMatch[2] === "*";
      const arg = readHeadingArg(rawContent, i + headingMatch[0].length);
      if (!arg) {
        i += headingMatch[0].length;
        continue;
      }
      const title = arg.title;
      const end = arg.end;
      const hid = `toc-heading-${state.headingCounter++}`;
      if (level === "chapter") {
        if (star) {
          push(
            makeBlock(
              "chapter",
              i,
              end,
              `<h1 id="${hid}" class="text-[25pt] font-normal tracking-wide uppercase text-zinc-900 text-right mt-6 mb-10">${renderInline(title, assetUrlMap)}</h1>`,
              565,
              true,
              {
                pageBreakBefore: true,
                tocEntry: { id: hid, level: 0, title: title.trim() },
              }
            )
          );
        } else {
          state.chapIndex++;
          state.secIndex = 0;
          state.subIndex = 0;
          state.subsubIndex = 0;
          state.figIndex = 0;
          state.tabIndex = 0;
          // After \appendix the label is a letter (A, B, …), like LaTeX.
          state.chapLabel = state.appendixMode
            ? String.fromCharCode(64 + state.chapIndex)
            : String(state.chapIndex);
          const num = state.chapLabel;
          push(
            makeBlock(
              "chapter",
              i,
              end,
              `<div id="${hid}" class="mt-4 mb-8 text-right space-y-3">` +
                `<div class="inline-flex items-center gap-3 text-[25pt] font-light text-zinc-800 border-l-2 border-zinc-800 pl-3">${num}</div>` +
                `<h1 class="text-[25pt] font-normal tracking-wide uppercase text-zinc-900">${renderInline(title, assetUrlMap)}</h1>` +
                `</div>`,
              565,
              true,
              {
                pageBreakBefore: true,
                tocEntry: { id: hid, level: 1, title: title.trim(), num },
              }
            )
          );
        }
      } else if (level === "section") {
        // Numbered like LaTeX: "4.2". Starred headings stay unnumbered.
        let numStr = "";
        if (!star) {
          state.secIndex++;
          state.subIndex = 0;
          state.subsubIndex = 0;
          numStr = state.chapLabel
            ? `${state.chapLabel}.${state.secIndex}`
            : `${state.secIndex}`;
        }
        push(
          makeBlock(
            "section",
            i,
            end,
            `<h2 id="${hid}" class="text-[14pt] font-bold text-zinc-900 mt-5 mb-2">${numStr ? `${numStr} ` : ""}${renderInline(title, assetUrlMap)}</h2>`,
            160,
            true,
            { tocEntry: { id: hid, level: 2, title: title.trim(), num: numStr || undefined } }
          )
        );
      } else if (level === "subsection") {
        let numStr = "";
        if (!star) {
          state.subIndex++;
          state.subsubIndex = 0;
          numStr = state.chapLabel
            ? `${state.chapLabel}.${state.secIndex}.${state.subIndex}`
            : `${state.secIndex}.${state.subIndex}`;
        }
        push(
          makeBlock(
            "subsection",
            i,
            end,
            `<h3 id="${hid}" class="text-[12pt] font-bold text-zinc-800 mt-4 mb-1.5">${numStr ? `${numStr} ` : ""}${renderInline(title, assetUrlMap)}</h3>`,
            150,
            true,
            { tocEntry: { id: hid, level: 3, title: title.trim(), num: numStr || undefined } }
          )
        );
      } else {
        let numStr = "";
        if (!star) {
          state.subsubIndex++;
          numStr = state.chapLabel
            ? `${state.chapLabel}.${state.secIndex}.${state.subIndex}.${state.subsubIndex}`
            : `${state.secIndex}.${state.subIndex}.${state.subsubIndex}`;
        }
        push(
          makeBlock(
            "subsubsection",
            i,
            end,
            `<h4 class="text-[11pt] font-bold text-zinc-700 mt-3 mb-1">${numStr ? `${numStr} ` : ""}${renderInline(title, assetUrlMap)}</h4>`,
            150,
            true
          )
        );
      }
      i = end;
      continue;
    }

    // --- standalone \includegraphics -----------------------------------------
    const imgMatch = rest.match(/^\\includegraphics(?:\[[^\]]*\])?\{[^}]+\}/);
    if (imgMatch) {
      push(
        makeBlock(
          "image",
          i,
          i + imgMatch[0].length,
          structuredStandaloneImageHtml(imgMatch[0], assetUrlMap),
          1600,
          true
        )
      );
      i += imgMatch[0].length;
      continue;
    }

    // --- \lstset / \lstdefinestyle / \makeatletter / \ifthenelse -------------
    if (/^\\(lstset|lstdefinestyle)\b/.test(rest)) {
      // \lstset takes 1 {...} group, \lstdefinestyle takes 2 ({name}{body}):
      // consuming only the first leaves the style body as a paragraph.
      const isStyle = rest.startsWith("\\lstdefinestyle");
      const groups = isStyle ? 2 : 1;
      let j = i + (isStyle ? "\\lstdefinestyle".length : "\\lstset".length);
      let ok = true;
      for (let g = 0; g < groups; g++) {
        while (j < n && /[ \t\r\n]/.test(rawContent[j])) j++;
        if (rawContent[j] === "[") {
          const close = rawContent.indexOf("]", j);
          if (close === -1) {
            ok = false;
            break;
          }
          j = close + 1;
          while (j < n && /[ \t\r\n]/.test(rawContent[j])) j++;
        }
        const group = readBalancedBraces(rawContent, j);
        if (!group) {
          ok = false;
          break;
        }
        j = group.end;
      }
      i = ok ? j : skipToEndOfLine(i);
      continue;
    }
    if (rest.startsWith("\\makeatletter")) {
      const closeIdx = rawContent.indexOf("\\makeatother", i);
      i = closeIdx === -1 ? n : closeIdx + "\\makeatother".length;
      continue;
    }
    if (rest.startsWith("\\ifthenelse")) {
      let j = i + "\\ifthenelse".length;
      for (let g = 0; g < 3; g++) {
        while (j < n && /[ \t\r\n]/.test(rawContent[j])) j++;
        const group = readBalancedBraces(rawContent, j);
        if (!group) break;
        j = group.end;
      }
      i = j > i ? j : skipToEndOfLine(i);
      continue;
    }

    // --- \end{document} (and any other stray \end{...}) -----------------------
    if (/^\\end\{[a-zA-Z*]+\}/.test(rest)) {
      i = skipToEndOfLine(i);
      continue;
    }

    // --- single-line preamble commands ----------------------------------------
    const lineEnd = rawContent.indexOf("\n", i);
    const line = rawContent.slice(i, lineEnd === -1 ? n : lineEnd).trim();
    if (PREAMBLE_LINE_PREFIXES.some((p) => line.startsWith(p))) {
      i = skipToEndOfLine(i);
      continue;
    }

    // --- paragraph: until a blank line or a block-starting line ---------------
    const blankIdx = rawContent.slice(i).search(/\n[ \t]*\n/);
    const blockStartIdx = rawContent.slice(i).search(
      /\n[ \t]*\\(chapter|section|subsection|subsubsection|begin\{|end\{document\}|include|input|tableofcontents|listoffigures|listoftables|blankpage|plainblankpage|nocite|printbibliography|printglossary|newpage|clearpage|cleardoublepage|maketitle)\b/
    );
    let end = n;
    if (blankIdx !== -1) end = Math.min(end, i + blankIdx);
    if (blockStartIdx !== -1) end = Math.min(end, i + blockStartIdx);
    // A paragraph slice must not include its trailing newline(s): the slice
    // has to round-trip exactly to the visible paragraph text.
    while (end > i && /[ \t\r\n]/.test(rawContent[end - 1])) end--;
    const text = rawContent.slice(i, end);
    if (text.trim()) {
      push(
        makeBlock(
          "paragraph",
          i,
          end,
          // Line spacing matches the template's \linespread{1.2} (11pt x
          // 1.2); the old leading-7 (28px) was ~60% looser than the PDF
          // and the my-2.5 gap does not exist in LaTeX (\parskip is 0).
          // Weight is on the WEIGHT_PER_PX scale: a paragraph of L chars
          // is ~(L/charsPerLine) lines x linePx, so weight = 4.6 x height.
          // At the default typography (90 chars/line, 17.6px) that is
          // 0.9L + 37; the metrics scale it when the user picks a bigger
          // font or looser spacing. Body text is justified, like the PDF.
          `<p class="my-1 leading-[var(--preview-leading,1.2)] text-justify text-zinc-800">${renderInline(text, assetUrlMap)}</p>`,
          Math.max(
            60,
            Math.round(
              (text.length / state.metrics.bodyCharsPerLine) *
                state.metrics.linePx *
                WEIGHT_PER_PX +
                37
            )
          ),
          true
        )
      );
    }
    i = end;
    if (i < n && rawContent[i] === "\n") {
      // Advance past the separator newline(s) so the next block starts clean.
      i++;
    }
  }

  return blocks;
}

/** Split a table that is taller than one A4 page into row chunks, like
 *  a LaTeX longtable: the header row repeats on every chunk, the caption
 *  stays on the last chunk. `firstMaxWeight` is how much the first chunk
 *  may use (the current page's remaining budget); later chunks get a
 *  full page each. Returns [block] unchanged when the table cannot be
 *  split (header only, or a single row taller than a page). */
/** Split a long list across pages like a table: each chunk is its own
 *  <ul>/<ol> with the same class, holding as many <li> items as fit.
 *  LaTeX flows a list across pages; the preview used to move a whole
 *  list to the next page, leaving the current one mostly empty (the
 *  "Use Case" lists are ~3900 weight, just under one page, so the
 *  heading + intro sat alone on a page). Returns [block] when the list
 *  cannot be split (fewer than 2 items). */
/**
 * Top-level <li>...</li> elements of a rendered list's HTML. The regex
 * /<li>[\s\S]*?<\/li>/g is not nest-aware: for a nested list it stops at
 * the first inner </li> and shreds the parent item. This scanner tracks
 * <ul>/<ol> depth and <li> depth, so only items directly under the outer
 * list are returned, each with its nested <ul>/<ol> intact.
 */
function topLevelListItems(html: string): string[] {
  const items: string[] = [];
  const openMatch = html.match(/<(ul|ol)\b[^>]*>/);
  if (!openMatch || openMatch.index === undefined) return items;
  const tagRe = /<\/?(ul|ol|li)\b[^>]*>/g;
  tagRe.lastIndex = openMatch.index + openMatch[0].length;
  let depth = 1; // inside the outer <ul>/<ol>
  let liDepth = 0;
  let itemStart = -1;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(html)) !== null) {
    const isClose = m[0].startsWith("</");
    const name = m[1];
    if (name === "ul" || name === "ol") {
      if (!isClose) depth++;
      else {
        depth--;
        if (depth === 0) break;
      }
    } else if (name === "li") {
      if (!isClose) {
        if (depth === 1 && liDepth === 0) itemStart = m.index;
        liDepth++;
      } else {
        liDepth--;
        if (depth === 1 && liDepth === 0 && itemStart !== -1) {
          items.push(html.slice(itemStart, m.index + m[0].length));
          itemStart = -1;
        }
      }
    }
  }
  return items;
}

function splitListBlock(
  block: PreviewBlock,
  firstMaxWeight: number,
  metrics: TypographyMetrics = DEFAULT_METRICS
): PreviewBlock[] {
  const openMatch = block.html.match(/<(ul|ol)\b[^>]*>/);
  const tag = openMatch?.[1];
  const openTag = openMatch?.[0];
  const items = topLevelListItems(block.html);
  if (!openTag || !tag || items.length < 2) return [block];
  // Per-item height, mirroring estimateListWeight: each item is at least
  // one 17.6px line plus the 6px space-y gap; text length is the visible
  // text (tags stripped), ~90 chars per line at 11pt in 552px.
  const itemPx = items.map((it) => {
    const text = it
      .replace(/<[^>]+>/g, "")
      .replace(/&[^;]+;/g, " ")
      .trim().length;
    const lines = Math.max(1, Math.ceil(text / metrics.bodyCharsPerLine));
    return lines * metrics.linePx + 6;
  });
  const chunks: PreviewBlock[] = [];
  let i = 0;
  let first = true;
  while (i < items.length) {
    const budgetPx = Math.max(0, (first ? firstMaxWeight : STRUCTURED_PAGE_BUDGET) / WEIGHT_PER_PX);
    // A chunk holds the my-3 margins (24px) + as many items as fit.
    let usedPx = 24;
    const chunkItems: string[] = [];
    while (i < items.length && usedPx + itemPx[i] <= budgetPx) {
      chunkItems.push(items[i]);
      usedPx += itemPx[i];
      i++;
    }
    if (chunkItems.length === 0) {
      // One item alone exceeds a page: take it anyway (an item cannot split).
      chunkItems.push(items[i]);
      usedPx += itemPx[i];
      i++;
    }
    chunks.push({
      ...block,
      id: `${block.id}-part${chunks.length + 1}`,
      html: `${openTag}${chunkItems.join("")}</${tag}>`,
      weight: Math.round(usedPx * WEIGHT_PER_PX),
    });
    first = false;
  }
  return chunks.length > 1 ? chunks : [block];
}

function splitTableBlock(
  block: PreviewBlock,
  firstMaxWeight: number,
  metrics: TypographyMetrics = DEFAULT_METRICS
): PreviewBlock[] {
  const tableOpen = block.html.match(/<table[^>]*>/)?.[0];
  const colgroup = block.html.match(/<colgroup>[\s\S]*?<\/colgroup>/)?.[0] ?? "";
  const rows = block.html.match(/<tr>[\s\S]*?<\/tr>/g) ?? [];
  if (!tableOpen || rows.length < 2) return [block];
  const capStart = block.html.indexOf('<div class="mt-2');
  const caption = capStart === -1 ? "" : block.html.slice(capStart);
  const header = rows[0];
  const bodyRows = rows.slice(1);
  // The block's own HTML carries the exact proportions and font size the
  // browser renders (the <colgroup> % and the text-[Npt] class), so the
  // row heights — and therefore the cut point — match the display. The
  // colgroup % convert back to cm the same way colgroupHtml built them.
  const colWidths = [...colgroup.matchAll(/width:\s*([\d.]+)%/g)].map(
    (m) => (Number(m[1]) / 100) * 14.6
  );
  // The table's font size lives on its CELLS (the header row's <th>
  // carries the same fontClass as every other cell). Do NOT search the
  // whole html: the caption div appended after </table> is text-[10pt],
  // and matching it makes an 11pt table split at 10pt — underestimating
  // its height by ~15%, so a table the block weight says is over a page
  // looks like it fits and is moved whole to the next page instead.
  const firstRowHtml = block.html.match(/<tr>[\s\S]*?<\/tr>/)?.[0] ?? "";
  const fontPt =
    Number(firstRowHtml.match(/text-\[(8|9|10)pt\]/)?.[1] ?? NaN) || undefined;
  const rowPx = estimateTableRows(
    block.html,
    metrics,
    colWidths.length > 0 ? colWidths : null,
    fontPt
  ).map((r) => r.px);
  const headerPx = rowPx[0] ?? 0;
  const bodyPx = rowPx.slice(1);
  const chunks: PreviewBlock[] = [];
  let i = 0;
  let first = true;
  while (i < bodyRows.length) {
    const budgetPx = Math.max(0, (first ? firstMaxWeight : STRUCTURED_PAGE_BUDGET) / WEIGHT_PER_PX);
    // A chunk holds the header + as many body rows as fit (header +
    // wrapper margins reserved up front).
    let usedPx = headerPx + 40;
    if (first && budgetPx < usedPx + (bodyPx[0] ?? 0)) {
      // The remaining space cannot hold even the header + 1 row: do not
      // split off a header-only sliver. Return the block whole so the
      // paginator moves it to a fresh page and splits it there instead.
      return [block];
    }
    const chunkRows: string[] = [];
    while (i < bodyRows.length && usedPx + bodyPx[i] <= budgetPx) {
      chunkRows.push(bodyRows[i]);
      usedPx += bodyPx[i];
      i++;
    }
    if (chunkRows.length === 0) {
      // One row alone exceeds a page: take it anyway (a row cannot split).
      chunkRows.push(bodyRows[i]);
      usedPx += bodyPx[i];
      i++;
    }
    const isLast = i >= bodyRows.length;
    if (isLast && caption) usedPx += 20;
    const chunkHtml =
      `<div class="my-5">${tableOpen}${colgroup}${header}${chunkRows.join("")}</table></div>` +
      (isLast ? caption : "");
    // Only the FIRST chunk keeps the caption field: the List of Tables
    // builds one entry per captioned block, and it must point to the
    // page where the table starts. (The caption HTML itself stays on
    // the last chunk, as rendered.) Without this, a table split into
    // N chunks listed itself N times in the List of Tables.
    const chunk: PreviewBlock = {
      ...block,
      id: `${block.id}-part${chunks.length + 1}`,
      html: chunkHtml,
      weight: Math.round(usedPx * WEIGHT_PER_PX),
    };
    if (chunks.length > 0) delete chunk.caption;
    chunks.push(chunk);
    first = false;
  }
  return chunks.length > 1 ? chunks : [block];
}

/**
 * Split a code listing (<pre>) across pages by lines. A listing is
 * monospace at 10pt/1.5 leading, so every line is ~20px; a chunk holds the
 * pre's padding (24px) plus as many lines as fit. Like a longtable, a
 * listing that does not fit in the remaining space is split to fill the
 * current page instead of moving whole and stranding it nearly empty.
 */
function splitCodeBlock(
  block: PreviewBlock,
  firstMaxWeight: number
): PreviewBlock[] {
  const openMatch = block.html.match(/<pre\b[^>]*>/);
  const openTag = openMatch?.[0];
  const innerMatch = block.html.match(/<pre\b[^>]*>([\s\S]*?)<\/pre>/);
  const inner = innerMatch?.[1] ?? "";
  // The inner text is HTML-escaped; split on the literal newlines, which
  // survive escaping (only < > & are escaped, and a code line's newline is
  // a real newline in the <pre>).
  const lines = inner.split("\n");
  if (!openTag || lines.length < 2) return [block];
  const linePx = 20;
  const chunks: PreviewBlock[] = [];
  let i = 0;
  let first = true;
  while (i < lines.length) {
    const budgetPx = Math.max(
      0,
      (first ? firstMaxWeight : STRUCTURED_PAGE_BUDGET) / WEIGHT_PER_PX
    );
    let usedPx = 32; // pre padding + margins
    const chunkLines: string[] = [];
    while (i < lines.length && usedPx + linePx <= budgetPx) {
      chunkLines.push(lines[i]);
      usedPx += linePx;
      i++;
    }
    if (chunkLines.length === 0) {
      chunkLines.push(lines[i]);
      usedPx += linePx;
      i++;
    }
    chunks.push({
      ...block,
      id: `${block.id}-part${chunks.length + 1}`,
      html: `${openTag}${chunkLines.join("\n")}</pre>`,
      weight: Math.round(usedPx * WEIGHT_PER_PX),
    });
    first = false;
  }
  return chunks.length > 1 ? chunks : [block];
}

function paginateStructuredBlocks(
  blocks: PreviewBlock[],
  metrics: TypographyMetrics = DEFAULT_METRICS
): {
  pages: PreviewBlock[][];
  tocPageIndex: number;
  collectedToc: Array<{
    id: string;
    level: number;
    title: string;
    chapterNum?: number;
    pageNum: number;
  }>;
} {
  const pages: PreviewBlock[][] = [];
  let current: PreviewBlock[] = [];
  let currentWeight = 0;
  let tocPageIndex = -1;
  const collectedToc: Array<{
    id: string;
    level: number;
    title: string;
    chapterNum?: number;
    num?: string;
    pageNum: number;
  }> = [];

  const flushPage = () => {
    if (current.length > 0) {
      pages.push(current);
      current = [];
      currentWeight = 0;
    }
  };

  // Work on a copy: splitting a table splices its row chunks in place.
  const list = [...blocks];
  for (let bi = 0; bi < list.length; bi++) {
    const b = list[bi];
    if (b.isTocMarker) {
      flushPage();
      tocPageIndex = pages.length;
      pages.push([b]);
      continue;
    }
    // List-of-figures / list-of-tables pages: same own-page treatment as
    // the TOC (their entries are filled in after pagination).
    if (b.isListMarker) {
      flushPage();
      pages.push([b]);
      continue;
    }
    // \blankpage pages: same own-page treatment (the template's
    // "intentionally left blank" page after the cover).
    if (b.isBlankMarker) {
      flushPage();
      pages.push([b]);
      continue;
    }
    // A splittable table (a longtable) that does not fit in the
    // remaining space is split right here — it does NOT wait until it
    // is taller than a whole page. The first chunk fills the current
    // page (header + as many rows as fit); later chunks get a full page
    // each. A table that fits on one page is never split — it moves
    // whole to the next page instead (below). A [H] float is not
    // splittable at all, so it always moves whole.
    if (b.kind === "table" && b.splittable && currentWeight + b.weight > STRUCTURED_PAGE_BUDGET) {
      let firstMax = STRUCTURED_PAGE_BUDGET - currentWeight;
      if (current.length > 0 && firstMax < 400) {
        flushPage();
        firstMax = STRUCTURED_PAGE_BUDGET;
      }
      let chunks = splitTableBlock(b, firstMax, metrics);
      if (chunks.length === 1 && firstMax < STRUCTURED_PAGE_BUDGET) {
        // The remaining space cannot hold even the header + 1 row:
        // start a fresh page and split from there, instead of placing
        // the whole table (which would overflow if it is taller than
        // a page). If it fits on one page, the retry also returns one
        // chunk and it moves whole to the fresh page — correct.
        flushPage();
        chunks = splitTableBlock(b, STRUCTURED_PAGE_BUDGET, metrics);
      }
      if (chunks.length > 1) {
        list.splice(bi, 1, ...chunks);
        // Re-process the first chunk at this index: `continue` still
        // runs the for-loop's bi++, so step back once to stay in place.
        bi--;
        continue;
      }
      // Cannot split (a single huge row, or it fits on one page):
      // fall through, place it whole.
    }
    // A long list that does not fit in the remaining space is split
    // across pages like LaTeX flows it (first chunk fills this page,
    // the rest continues on the next). Without this, a ~3900-weight
    // Use-Case list moves whole to the next page and leaves the current
    // page nearly empty. Only lists worth splitting (>600 weight, i.e.
    // ~130px) are split; a short list just moves whole to the next page.
    if (
      (b.kind === "itemize" || b.kind === "enumerate") &&
      b.weight > 600 &&
      current.length > 0 &&
      currentWeight + b.weight > STRUCTURED_PAGE_BUDGET
    ) {
      let firstMax = STRUCTURED_PAGE_BUDGET - currentWeight;
      if (firstMax < 400) {
        flushPage();
        firstMax = STRUCTURED_PAGE_BUDGET;
      }
      const chunks = splitListBlock(b, firstMax, metrics);
      if (chunks.length > 1) {
        list.splice(bi, 1, ...chunks);
        bi--;
        continue;
      }
      // Cannot split (fewer than 2 items): fall through, place it whole.
    }
    // A long code listing that does not fit in the remaining space is
    // split across pages by lines, like LaTeX breaks lstlisting. Without
    // this, a ~60-line listing moves whole to the next page and leaves the
    // current page nearly empty. Only listings worth splitting (>600
    // weight) are split; a short listing just moves whole.
    if (
      b.kind === "code" &&
      b.weight > 600 &&
      current.length > 0 &&
      currentWeight + b.weight > STRUCTURED_PAGE_BUDGET
    ) {
      let firstMax = STRUCTURED_PAGE_BUDGET - currentWeight;
      if (firstMax < 400) {
        flushPage();
        firstMax = STRUCTURED_PAGE_BUDGET;
      }
      const chunks = splitCodeBlock(b, firstMax);
      if (chunks.length > 1) {
        list.splice(bi, 1, ...chunks);
        bi--;
        continue;
      }
      // Cannot split (fewer than 2 lines): fall through, place it whole.
    }
    // Keep-with-next, over a whole heading group: a heading must travel
    // with the next content block, possibly through a chain of subheadings
    // (section -> subsection -> subsubsection -> paragraph). If the group
    // (headings + first content block) does not fit in the remaining
    // budget, start a new page before the FIRST heading — otherwise the
    // chain breaks and a heading is stranded at the bottom (the
    // "Use Case 4:" heading alone on page 26). The flush is unconditional
    // on the group size: when the content itself is oversized (a 3900
    // Use-Case list), the heading still moves with it, and the guard below
    // lets that oversized block join the heading's fresh page instead of
    // stranding the heading alone.
    const isHeadingKind = (k: BlockKind) =>
      k === "chapter" || k === "section" || k === "subsection" || k === "subsubsection";
    if (isHeadingKind(b.kind) && current.length > 0) {
      let groupWeight = b.weight;
      let j = bi + 1;
      while (j < list.length && isHeadingKind(list[j].kind)) {
        groupWeight += list[j].weight;
        j++;
      }
      // A splittable table (a longtable) is split to fill the remaining
      // space, so it always fits the group and must not count at full
      // weight here, or the heading is flushed alone to a page. The
      // same holds for a long list: it is split to fill the remaining
      // space, so it never pushes the heading away. A [H] float is NOT
      // splittable, so it still counts at full weight.
      if (j < list.length) {
        const next = list[j];
        const splittable =
          (next?.kind === "table" && next.splittable === true) ||
          ((next?.kind === "itemize" || next?.kind === "enumerate") &&
            next.weight > 600);
        if (!splittable && next) {
          groupWeight += next.weight;
        } else if (splittable && next) {
          // A splittable block only keeps the heading here if its first
          // chunk can actually start on this page: the remaining space
          // after the heading group must hold at least a minimal first
          // chunk (400 weight — the same cutoff the split branches use
          // to decide a chunk is too small to bother). Otherwise the
          // split flushes and the heading is stranded alone at the
          // bottom (e.g. "2.2.1.2" on page 22, "Use Case 4" on page
          // 29), so count the block at full weight and let the whole
          // group move to the next page together.
          const remainingAfterGroup =
            STRUCTURED_PAGE_BUDGET - currentWeight - groupWeight;
          if (remainingAfterGroup < 400 && next.weight > remainingAfterGroup) {
            groupWeight += next.weight;
          }
        }
      }
      if (currentWeight + groupWeight > STRUCTURED_PAGE_BUDGET) {
        flushPage();
      }
    }
    if (b.pageBreakBefore && current.length > 0) {
      flushPage();
    } else if (
      currentWeight + b.weight > STRUCTURED_PAGE_BUDGET &&
      current.length > 0
    ) {
      // Never strand a page that holds only headings: let the next block
      // join them instead (the heading stays with its content, as LaTeX
      // would break the list across the pages). Without this, a heading
      // followed by an oversized list ends up alone on its own page.
      const currentHasContent = current.some((x) => !isHeadingKind(x.kind));
      if (currentHasContent) flushPage();
    }
    if (b.tocEntry) {
      collectedToc.push({ ...b.tocEntry, pageNum: pages.length + 1 });
    }
    current.push(b);
    currentWeight += b.weight;
  }
  flushPage();

  if (tocPageIndex >= 0) {
    // The TOC is one long list (~100 entries, ~3100px in the real
    // document) — in LaTeX it spans 4 pages (iv–vii), but the preview
    // put it on a single page that overflowed the A4 frame by 3x. Split
    // it into page-sized chunks like a longtable. Splitting shifts every
    // later page by (chunks - 1), so the entry page numbers are adjusted
    // before the HTML is built (chunking only needs entry heights).
    const entryPx = (level: number) => (level === 1 ? 30 : 26);
    const TOC_CONTENT_PX = 935; // A4 content height (1123 - 94 - 94)
    const titlePx = 85; // "Mục lục" h1 (25pt + mt-4 mb-8), first chunk only
    const chunks: Array<typeof collectedToc> = [[]];
    let usedPx = titlePx;
    for (const entry of collectedToc) {
      const px = entryPx(entry.level);
      if (usedPx + px > TOC_CONTENT_PX && chunks[chunks.length - 1]!.length > 0) {
        chunks.push([]);
        usedPx = 0;
      }
      chunks[chunks.length - 1]!.push(entry);
      usedPx += px;
    }
    const shift = chunks.length - 1;
    if (shift > 0) {
      for (const entry of collectedToc) {
        if (entry.pageNum > tocPageIndex + 1) entry.pageNum += shift;
      }
    }
    const tocBlock = pages[tocPageIndex]![0]!;
    const tocPages: PreviewBlock[][] = chunks.map((chunk, ci) => {
      const itemsHtml = chunk
        .map((entry) => {
          const indent =
            entry.level === 2
              ? "pl-5"
              : entry.level === 3
                ? "pl-10 text-xs"
                : "font-bold text-[#642b33] pt-2";
          const label = entry.num
            ? `${entry.num} ${entry.title}`
            : entry.chapterNum
              ? `${entry.chapterNum}. ${entry.title}`
              : entry.title;
          const cleanLabel = label.replace(/\\([&%_#$])/g, "$1");
          return (
            `<a href="#${entry.id}" class="flex items-baseline justify-between gap-2 py-1 hover:underline text-zinc-800 ${indent}">` +
            `<span class="min-w-0 break-words">${escapeHtml(cleanLabel)}</span>` +
            `<span class="flex-1 min-w-[16px] border-b border-dotted border-zinc-400 mx-1"></span>` +
            `<span class="shrink-0 text-xs text-zinc-600 font-mono">${entry.pageNum}</span>` +
            `</a>`
          );
        })
        .join("");
      const html =
        (ci === 0
          ? `<h1 class="text-[25pt] font-normal tracking-wide uppercase text-zinc-900 text-right mt-4 mb-8">Mục lục</h1>`
          : "") +
        `<nav class="space-y-0.5 text-[11pt]">${itemsHtml}</nav>`;
      return [
        {
          ...tocBlock,
          id: ci === 0 ? tocBlock.id : `${tocBlock.id}-part${ci + 1}`,
          html,
        },
      ];
    });
    pages.splice(tocPageIndex, 1, ...tocPages);
  }

  return { pages, tocPageIndex, collectedToc };
}

export function renderStructuredPreview(
  mainFile: string,
  latex: string,
  assetUrlMap: Record<string, string>,
  textFilesMap?: Record<string, string>,
  typography: PreviewTypography = DEFAULT_TYPOGRAPHY
): PreviewPage[] {
  const map = textFilesMap ?? {};
  const metrics = typographyMetrics(typography);
  const state: StructuredParserState = {
    chapIndex: 0,
    headingCounter: 0,
    secIndex: 0,
    subIndex: 0,
    subsubIndex: 0,
    appendixMode: false,
    chapLabel: "",
    figIndex: 0,
    tabIndex: 0,
    metrics,
  };
  const blocks = parseFileToBlocks(
    mainFile,
    latex,
    assetUrlMap,
    map,
    [mainFile],
    0,
    state
  );
  const { pages } = paginateStructuredBlocks(blocks, metrics);
  const outPages = pages.map((bs, idx) => ({ pageNumber: idx + 1, blocks: bs }));

  // Fill the List of Figures / List of Tables pages: entries come from the
  // figure/table blocks' captions, with the page each one landed on.
  const pageOf = new Map<string, number>();
  for (const p of outPages) {
    for (const b of p.blocks) pageOf.set(b.id, p.pageNumber);
  }
  // Entries come from the PAGINATED pages, not the pre-pagination block
  // list: a table split across pages only exists as its -partN chunks in
  // the pages, so looking up the original (unsplit) id in pageOf missed
  // and the List showed page 0. The first chunk keeps the caption (set
  // in splitTableBlock), so it is the entry and its page is where the
  // table starts.
  const paginatedBlocks = outPages.flatMap((p) => p.blocks);
  const figureEntries = paginatedBlocks.filter((b) => b.kind === "figure" && b.caption);
  const tableEntries = paginatedBlocks.filter((b) => b.kind === "table" && b.caption);
  const listHtml = (title: string, entries: PreviewBlock[]): string => {
    const itemsHtml = entries
      .map((b) => {
        const pageNum = pageOf.get(b.id) ?? 0;
        return (
          `<div class="flex items-baseline justify-between gap-2 py-1 text-zinc-800">` +
          `<span class="min-w-0 break-words">${b.caption}</span>` +
          `<span class="flex-1 min-w-[16px] border-b border-dotted border-zinc-400 mx-1"></span>` +
          `<span class="shrink-0 text-xs text-zinc-600 font-mono">${pageNum}</span>` +
          `</div>`
        );
      })
      .join("");
    return (
      `<h1 class="text-2xl font-normal tracking-wide uppercase text-zinc-900 text-right mt-4 mb-8">${escapeHtml(title)}</h1>` +
      `<nav class="space-y-0.5 text-sm">${itemsHtml}</nav>`
    );
  };
  for (const p of outPages) {
    for (const b of p.blocks) {
      if (b.kind === "lof") b.html = listHtml("Danh sách hình vẽ", figureEntries);
      if (b.kind === "lot") b.html = listHtml("Danh sách bảng biểu", tableEntries);
    }
  }
  return outPages;
}
