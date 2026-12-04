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

function renderInline(raw: string, assetUrlMap: Record<string, string>): string {
  // Extract math tokens first so inner commands aren't mangled
  const mathTokens: string[] = [];
  let text = raw.replace(/\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g, (_, disp, inl) => {
    const idx = mathTokens.length;
    mathTokens.push(renderMath(disp ?? inl, Boolean(disp)));
    return `\u0000MATH${idx}\u0000`;
  });

  text = escapeHtml(text);

  // Unescape common LaTeX escaped symbols for readable preview
  text = text
    .replace(/\\%/g, "%")
    .replace(/\\&amp;/g, "&amp;")
    .replace(/\\\$/g, "$")
    .replace(/\\#/g, "#")
    .replace(/\\_/g, "_")
    .replace(/\\\{/g, "{")
    .replace(/\\\}/g, "}");

  // Inline images if any
  text = text.replace(
    /\\includegraphics(?:\[[^\]]*\])?\{([^}]+)\}/g,
    (_, path) => {
      const url = assetUrlMap[path] ?? "";
      return url
        ? `<img src="${escapeHtml(url)}" alt="${escapeHtml(path)}" class="max-w-full rounded border border-zinc-200 my-2" />`
        : `<span class="inline-block px-2 py-1 text-xs bg-zinc-100 border rounded text-zinc-600">[Image: ${escapeHtml(path)}]</span>`;
    }
  );

  // Nested-safe inline formatting (up to 2 passes)
  for (let pass = 0; pass < 2; pass++) {
    text = text
      .replace(/\\textbf\{([^{}]*)\}/g, "<strong>$1</strong>")
      .replace(/\\textit\{([^{}]*)\}/g, "<em>$1</em>")
      .replace(/\\emph\{([^{}]*)\}/g, "<em>$1</em>")
      .replace(/\\underline\{([^{}]*)\}/g, "<u>$1</u>")
      .replace(/\\texttt\{([^{}]*)\}/g, "<code>$1</code>");
  }

  // Restore math tokens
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
      return `<${tag}${spanAttr} class="border border-zinc-300 px-3 py-1.5 text-left">${renderInline(cellText, assetUrlMap)}</${tag}>`;
    });
    return `<tr>${cells.join("")}</tr>`;
  });

  return `<div class="overflow-x-auto my-4"><table class="w-full border-collapse text-sm">${htmlRows.join("")}</table></div>`;
}

export function renderLatexPreview(
  latex: string,
  assetUrlMap: Record<string, string>
): string {
  // Strip LaTeX line comments
  const withoutComments = latex
    .split("\n")
    .filter((line) => !line.trim().startsWith("%"))
    .join("\n");

  const blocks: string[] = [];
  let src = withoutComments;

  // Replace display math \[ ... \] and \begin{align*}...\end{align*}
  const placeholders: string[] = [];
  const stash = (html: string) => {
    const idx = placeholders.length;
    placeholders.push(html);
    return `\n\n\u0000BLOCK${idx}\u0000\n\n`;
  };

  src = src.replace(/\\\[([\s\S]*?)\\\]/g, (_, math) =>
    stash(`<div class="my-3 overflow-x-auto">${renderMath(math, true)}</div>`)
  );

  src = src.replace(
    /\\begin\{(align\*?|equation\*?)\}([\s\S]*?)\\end\{\1\}/g,
    (_, _env, math) =>
      stash(`<div class="my-3 overflow-x-auto">${renderMath(math, true)}</div>`)
  );

  // Replace figure blocks
  src = src.replace(
    /\\begin\{figure\}(?:\[[^\]]*\])?([\s\S]*?)\\end\{figure\}/g,
    (_, inner: string) => {
      const imgMatch = inner.match(/\\includegraphics(?:\[[^\]]*\])?\{([^}]+)\}/);
      const capMatch = inner.match(/\\caption\{([^}]*)\}/);
      const path = imgMatch?.[1] ?? "";
      const url = assetUrlMap[path] ?? "";
      const imgHtml = url
        ? `<img src="${escapeHtml(url)}" alt="${escapeHtml(path)}" class="mx-auto max-h-80 rounded border border-zinc-200" />`
        : `<div class="py-6 px-4 bg-zinc-100 rounded border border-dashed border-zinc-300 text-zinc-500 text-xs">[Hình ảnh: ${escapeHtml(path)}]</div>`;
      const capHtml = capMatch
        ? `<figcaption class="mt-2 text-xs text-zinc-600 italic">${renderInline(capMatch[1], assetUrlMap)}</figcaption>`
        : "";
      return stash(`<figure class="my-4 text-center">${imgHtml}${capHtml}</figure>`);
    }
  );

  // Replace table / tabularx / tabular / longtable
  src = src.replace(
    /\\begin\{table\}(?:\[[^\]]*\])?([\s\S]*?)\\end\{table\}/g,
    (_, inner: string) => {
      const tabMatch = inner.match(
        /\\begin\{(?:tabularx|tabular|longtable)\}(?:\{[^}]*\})*\{[^}]*\}([\s\S]*?)\\end\{(?:tabularx|tabular|longtable)\}/
      );
      if (tabMatch) {
        return stash(renderTableBlock(tabMatch[1], assetUrlMap));
      }
      return "";
    }
  );

  src = src.replace(
    /\\begin\{(?:tabularx|tabular|longtable)\}(?:\{[^}]*\})*\{[^}]*\}([\s\S]*?)\\end\{(?:tabularx|tabular|longtable)\}/g,
    (_, inner: string) => stash(renderTableBlock(inner, assetUrlMap))
  );

  // Replace itemize / enumerate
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
      return stash(`<${tag} class="${listClass} pl-6 my-2 space-y-1">${items}</${tag}>`);
    }
  );

  // Replace chapter / section / subsection / subsubsection even on single newlines
  src = src.replace(/^\\chapter\*?\{([^\n{}]+)\}$/gm, (_, title) =>
    stash(`<h1 class="text-2xl font-bold text-zinc-900 border-b border-zinc-200 pb-2 mt-4 mb-3">${renderInline(title, assetUrlMap)}</h1>`)
  );
  src = src.replace(/^\\section\*?\{([^\n{}]+)\}$/gm, (_, title) =>
    stash(`<h2 class="text-xl font-semibold text-zinc-800 mt-5 mb-2">${renderInline(title, assetUrlMap)}</h2>`)
  );
  src = src.replace(/^\\subsection\*?\{([^\n{}]+)\}$/gm, (_, title) =>
    stash(`<h3 class="text-lg font-medium text-zinc-800 mt-4 mb-1.5">${renderInline(title, assetUrlMap)}</h3>`)
  );
  src = src.replace(/^\\subsubsection\*?\{([^\n{}]+)\}$/gm, (_, title) =>
    stash(`<h4 class="text-base font-medium text-zinc-700 mt-3 mb-1">${renderInline(title, assetUrlMap)}</h4>`)
  );

  // Process remaining paragraphs & headings
  const chunks = src
    .split(/\n{2,}/)
    .map((c) => c.trim())
    .filter(Boolean);

  for (const chunk of chunks) {
    const blockMatch = chunk.match(/^\u0000BLOCK(\d+)\u0000$/);
    if (blockMatch) {
      blocks.push(placeholders[Number(blockMatch[1])] ?? "");
      continue;
    }

    const chapMatch = chunk.match(/^\\chapter\*?\{([\s\S]*?)\}$/);
    if (chapMatch) {
      blocks.push(
        `<h1 class="text-2xl font-bold text-zinc-900 border-b border-zinc-200 pb-2 mt-4 mb-3">${renderInline(chapMatch[1], assetUrlMap)}</h1>`
      );
      continue;
    }

    const secMatch = chunk.match(/^\\section\*?\{([\s\S]*?)\}$/);
    if (secMatch) {
      blocks.push(
        `<h2 class="text-xl font-semibold text-zinc-800 mt-5 mb-2">${renderInline(secMatch[1], assetUrlMap)}</h2>`
      );
      continue;
    }

    const subMatch = chunk.match(/^\\subsection\*?\{([\s\S]*?)\}$/);
    if (subMatch) {
      blocks.push(
        `<h3 class="text-lg font-medium text-zinc-800 mt-4 mb-1.5">${renderInline(subMatch[1], assetUrlMap)}</h3>`
      );
      continue;
    }

    const subSubMatch = chunk.match(/^\\subsubsection\*?\{([\s\S]*?)\}$/);
    if (subSubMatch) {
      blocks.push(
        `<h4 class="text-base font-medium text-zinc-700 mt-3 mb-1">${renderInline(subSubMatch[1], assetUrlMap)}</h4>`
      );
      continue;
    }

    // Ignore preamble directives in preview
    if (
      /^\\(documentclass|usepackage|input|include|pagenumbering|renewcommand|makeglossaries|loadglsentries|printglossary|printbibliography|thispagestyle|tableofcontents|listoffigures|listoftables|begin\{document\}|end\{document\})/.test(
        chunk
      )
    ) {
      blocks.push(
        `<div class="text-xs font-mono text-zinc-500 bg-zinc-100 px-2 py-1 rounded my-1">${escapeHtml(chunk)}</div>`
      );
      continue;
    }

    const expanded = chunk.replace(/\u0000BLOCK(\d+)\u0000/g, (_, idx) => placeholders[Number(idx)] ?? "");
    blocks.push(`<p class="my-2 leading-relaxed text-zinc-800">${renderInline(expanded, assetUrlMap)}</p>`);
  }

  return blocks.join("\n");
}
