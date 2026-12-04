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
    .replace(/\\\}/g, "}");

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

function renderTableBlock(body: string, assetUrlMap: Record<string, string>): string {
  const cleaned = body
    .replace(/\\toprule|\\midrule|\\bottomrule|\\hline/g, "")
    .trim();
  const rows = cleaned
    .split(/\\\\/)
    .map((r) => r.trim())
    .filter(Boolean);

  if (rows.length === 0) return "";

  const htmlRows = rows.map((row, idx) => {
    const cells = row.split("&").map((c) => {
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
          ? "border border-zinc-300 bg-zinc-50 px-3 py-2 text-left font-semibold text-zinc-800"
          : "border border-zinc-300 px-3 py-1.5 text-left text-zinc-700";
      return `<${tag}${spanAttr} class="${cellClass}">${renderInline(cellText, assetUrlMap)}</${tag}>`;
    });
    return `<tr>${cells.join("")}</tr>`;
  });

  return `<div class="overflow-x-auto my-5"><table class="w-full border-collapse text-sm">${htmlRows.join("")}</table></div>`;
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

function stripPreambleNoise(src: string): string {
  let out = src;
  out = out.replace(
    /\\ifthenelse\{\\equal\{\\getLanguage\}\{portuguese\}\}\{[\s\S]*?\}\{([\s\S]*?)\}/g,
    "$1"
  );
  out = out.replace(/\\lstset\s*\{[\s\S]*?\n\}/g, "");
  out = out.replace(/\\lstdefinestyle\{[^}]*\}\s*\{[\s\S]*?\n\}/g, "");
  out = out.replace(/\\makeatletter[\s\S]*?\\makeatother/g, "");
  out = out.replace(/\\begin\{titlepage\}[\s\S]*?\\end\{titlepage\}/g, "");

  // Convert explicit \newpage / \clearpage into pagebreak markers
  out = out.replace(/\\(?:newpage|clearpage|cleardoublepage)\b/g, "\n\n\u0000PAGEBREAK\u0000\n\n");

  const titleMatch = out.match(/\\title\{([^}]+)\}/);
  const authorMatch = out.match(/\\author\{([^}]+)\}/);
  const hasMaketitle = /\\maketitle/.test(out);

  const noiseCmds =
    /^\\(documentclass|usepackage|pagenumbering|renewcommand|makeglossaries|loadglsentries|printglossary|printbibliography|thispagestyle|tableofcontents|listoffigures|listoftables|begin\{document\}|end\{document\}|title|subtitle|author|date|firstauthor|secondauthor|thirdauthor|fourthauthor|fifthauthor|sixthauthor|seventhauthor|supervisor|supervisormail|university|department|degree|course|maketitle|null|newgeometry|restoregeometry|pdfbookmark|ClearShipoutPictureBG|AddToShipoutPictureBG\*?)(\[[^\]]*\])?(\{[^}]*\})*.*$/;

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
}

export function renderLatexPages(
  latex: string,
  assetUrlMap: Record<string, string>,
  textFilesMap?: Record<string, string>
): string[] {
  const expandedIncludes = resolveIncludes(latex.normalize("NFC"), textFilesMap);
  let src = stripPreambleNoise(expandedIncludes);

  const placeholders: RenderedBlock[] = [];
  const stash = (html: string, weight: number, startsNewPage = false) => {
    const idx = placeholders.length;
    placeholders.push({ html, weight, startsNewPage });
    return `\n\n\u0000BLOCK${idx}\u0000\n\n`;
  };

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
    const sup = getVal("SUP");
    const course = getVal("COURSE");
    const date = getVal("DATE");
    return stash(
      `<div class="my-8 p-10 rounded-lg border border-zinc-200 bg-gradient-to-br from-[#5b232a] to-[#3c151a] text-white text-center space-y-4 shadow-md">` +
        (univ ? `<div class="text-xs uppercase tracking-widest text-rose-200">${univ}${dept ? ` • ${dept}` : ""}</div>` : "") +
        (title ? `<div class="text-2xl font-bold tracking-wide pt-3">${title}</div>` : "") +
        (sub ? `<div class="text-base text-rose-100">${sub}</div>` : "") +
        (auth ? `<div class="text-sm text-rose-100/90 pt-4">${auth}</div>` : "") +
        (sup ? `<div class="text-xs text-rose-200/80">Giảng viên hướng dẫn: ${sup}</div>` : "") +
        (course || date ? `<div class="text-xs text-rose-200/70 pt-3">${[course, date].filter(Boolean).join(" • ")}</div>` : "") +
      `</div>`,
      2200,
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
        ? `<img src="${escapeHtml(url)}" alt="${escapeHtml(path)}" class="mx-auto max-h-80 rounded border border-zinc-200" />`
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

  src = src.replace(/^\\chapter\*?\{([^\n{}]+)\}$/gm, (_, title) =>
    stash(
      `<h1 class="text-2xl font-bold text-zinc-900 border-b border-zinc-300 pb-2 mt-2 mb-4">${renderInline(title, assetUrlMap)}</h1>`,
      260,
      true
    )
  );
  src = src.replace(/^\\section\*?\{([^\n{}]+)\}$/gm, (_, title) =>
    stash(
      `<h2 class="text-lg font-bold text-zinc-900 mt-5 mb-2">${renderInline(title, assetUrlMap)}</h2>`,
      180
    )
  );
  src = src.replace(/^\\subsection\*?\{([^\n{}]+)\}$/gm, (_, title) =>
    stash(
      `<h3 class="text-base font-semibold text-zinc-800 mt-4 mb-1.5">${renderInline(title, assetUrlMap)}</h3>`,
      140
    )
  );
  src = src.replace(/^\\subsubsection\*?\{([^\n{}]+)\}$/gm, (_, title) =>
    stash(
      `<h4 class="text-sm font-semibold text-zinc-700 mt-3 mb-1">${renderInline(title, assetUrlMap)}</h4>`,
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
      if (b.startsNewPage && currentPage.length > 0) {
        flushPage();
      } else if (currentWeight + b.weight > PAGE_BUDGET && currentPage.length > 0) {
        flushPage();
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
  return pages.map((items) => items.join("\n"));
}

export function renderLatexPreview(
  latex: string,
  assetUrlMap: Record<string, string>,
  textFilesMap?: Record<string, string>
): string {
  return renderLatexPages(latex, assetUrlMap, textFilesMap).join("\n");
}
