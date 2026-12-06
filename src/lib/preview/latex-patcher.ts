// LaTeX patcher — editable-preview plan v2, Task 2.
// Pure functions only: every edit is a local patch on a SourceSpan slice,
// never a reverse translation from rendered HTML.
import type { PreviewBlock, SourceSpan } from "./latex-to-html";

export type InlineNode =
  | {
      type: "text";
      text: string;
      bold?: boolean;
      italic?: boolean;
      underline?: boolean;
      code?: boolean;
    }
  | { type: "protected"; raw: string; label: string };

const HEADING_KINDS: PreviewBlock["kind"][] = [
  "chapter",
  "section",
  "subsection",
  "subsubsection",
];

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

export function patchSourceSlice(
  content: string,
  span: SourceSpan,
  expectedRaw: string,
  replacement: string
): string | null {
  if (content.slice(span.startOffset, span.endOffset) !== expectedRaw) {
    return null;
  }
  return (
    content.slice(0, span.startOffset) +
    replacement +
    content.slice(span.endOffset)
  );
}

export function insertAfterSourceSpan(
  content: string,
  span: SourceSpan,
  latexBlock: string
): string {
  const block = latexBlock.trim();
  const headTrimmed = content
    .slice(0, span.endOffset)
    .replace(/[ \t\r\n]+$/, "");
  const docEnd = content.indexOf("\\end{document}", span.endOffset);
  // Only insert before \end{document} when the span is the last block
  // before it (nothing but whitespace in between); otherwise insert
  // right after the span and keep the following blocks.
  if (docEnd !== -1 && content.slice(span.endOffset, docEnd).trim() === "") {
    const after = content.slice(docEnd);
    return `${headTrimmed}\n\n${block}\n\n${after}`;
  }
  const tail = content.slice(span.endOffset).replace(/^[ \t\r\n]+/, "");
  return `${headTrimmed}\n\n${block}\n\n${tail}`;
}

export function moveBlockWithinFile(
  content: string,
  fileBlocks: PreviewBlock[],
  blockId: string,
  direction: "up" | "down"
): string | null {
  const idx = fileBlocks.findIndex((b) => b.id === blockId);
  if (idx === -1) return null;
  const targetIdx = direction === "up" ? idx - 1 : idx + 1;
  if (targetIdx < 0 || targetIdx >= fileBlocks.length) return null;
  const a = fileBlocks[idx];
  const b = fileBlocks[targetIdx];
  if (HEADING_KINDS.includes(a.kind) || HEADING_KINDS.includes(b.kind)) {
    return null;
  }
  if (a.source.file !== b.source.file) return null;
  // Swap the two raw slices; the separator between them stays in place.
  const upper = a.source.startOffset < b.source.startOffset ? a : b;
  const lower = upper === a ? b : a;
  const upperRaw = content.slice(upper.source.startOffset, upper.source.endOffset);
  const lowerRaw = content.slice(lower.source.startOffset, lower.source.endOffset);
  return (
    content.slice(0, upper.source.startOffset) +
    lowerRaw +
    content.slice(upper.source.endOffset, lower.source.startOffset) +
    upperRaw +
    content.slice(lower.source.endOffset)
  );
}

export interface ImageBlockOptions {
  path: string;
  widthRatio?: number;
  widthRaw?: string;
  align: "left" | "center" | "right";
  caption: string;
  isFigure: boolean;
}

export function parseImageBlockOptions(rawLatex: string): ImageBlockOptions {
  const isFigure = /\\begin\{figure\}/.test(rawLatex);
  const widthMatch = rawLatex.match(
    /width\s*=\s*([\d.]+)\s*\\(textwidth|linewidth|columnwidth)/
  );
  let widthRaw: string | undefined;
  if (!widthMatch) {
    const rawWidth = rawLatex.match(/width\s*=\s*([^\],]+)/);
    if (rawWidth) widthRaw = rawWidth[1].trim();
  }
  const align: ImageBlockOptions["align"] = /\\raggedleft/.test(rawLatex)
    ? "right"
    : /\\raggedright/.test(rawLatex)
      ? "left"
      : "center";
  const capStart = rawLatex.indexOf("\\caption{");
  let caption = "";
  if (capStart !== -1) {
    const group = readBalancedBraces(rawLatex, capStart + "\\caption".length);
    if (group) caption = group.inner;
  }
  const imgMatch = rawLatex.match(/\\includegraphics(?:\[[^\]]*\])?\{([^}]+)\}/);
  return {
    path: imgMatch?.[1] ?? "",
    widthRatio: widthMatch ? Number(widthMatch[1]) : undefined,
    widthRaw,
    align,
    caption,
    isFigure,
  };
}

function alignCommand(align: "left" | "center" | "right"): string {
  return align === "left"
    ? "\\raggedright"
    : align === "right"
      ? "\\raggedleft"
      : "\\centering";
}

function replaceCaption(raw: string, caption: string): string {
  const capStart = raw.indexOf("\\caption{");
  if (capStart === -1) return raw;
  const group = readBalancedBraces(raw, capStart + "\\caption".length);
  if (!group) return raw;
  return raw.slice(0, capStart) + `\\caption{${caption}}` + raw.slice(group.end);
}

function replaceOrInsertWidth(
  raw: string,
  widthRatio: number
): string {
  const widthValue = `width=${widthRatio}\\textwidth`;
  return raw.replace(
    /\\includegraphics(?:\[([^\]]*)\])?\{([^}]+)\}/,
    (_full, opts: string | undefined, path: string) => {
      if (!opts) return `\\includegraphics[${widthValue}]{${path}}`;
      if (/width\s*=/.test(opts)) {
        const nextOpts = opts.replace(/width\s*=\s*[^\],]+/, widthValue);
        return `\\includegraphics[${nextOpts}]{${path}}`;
      }
      return `\\includegraphics[${widthValue}, ${opts}]{${path}}`;
    }
  );
}

export function updateImageBlockLatex(
  rawLatex: string,
  patch: {
    widthRatio?: number;
    align?: "left" | "center" | "right";
    caption?: string;
  },
  options?: { floatPlacement?: "H" | "htbp" }
): string {
  const info = parseImageBlockOptions(rawLatex);
  const widthRatio = patch.widthRatio ?? info.widthRatio;
  const align = patch.align ?? info.align;

  // Adding a caption to a standalone image upgrades it to a figure.
  if (!info.isFigure && patch.caption !== undefined && patch.caption !== "") {
    const placement = options?.floatPlacement ?? "htbp";
    const width = widthRatio !== undefined ? widthRatio : 0.9;
    return (
      `\\begin{figure}[${placement}]\n` +
      `  ${alignCommand(align)}\n` +
      `  \\includegraphics[width=${width}\\textwidth]{${info.path}}\n` +
      `  \\caption{${patch.caption}}\n` +
      `\\end{figure}`
    );
  }

  let out = rawLatex;
  if (info.isFigure) {
    if (patch.widthRatio !== undefined) {
      out = replaceOrInsertWidth(out, patch.widthRatio);
    }
    if (patch.align !== undefined) {
      // Remove any existing alignment command, then insert the new one
      // as the first line inside the figure environment.
      out = out.replace(/^[ \t]*\\(centering|raggedright|raggedleft)[ \t]*\n?/gm, "");
      const beginMatch = out.match(/\\begin\{figure\}(?:\[[^\]]*\])?/);
      if (beginMatch) {
        const at = beginMatch.index! + beginMatch[0].length;
        out = out.slice(0, at) + `\n  ${alignCommand(align)}` + out.slice(at);
      }
    }
    if (patch.caption !== undefined) {
      if (out.includes("\\caption{")) {
        out = replaceCaption(out, patch.caption);
      } else if (patch.caption !== "") {
        out = out.replace(
          /\\end\{figure\}/,
          `  \\caption{${patch.caption}}\n\\end{figure}`
        );
      }
    }
    return out;
  }

  // Standalone \includegraphics (no caption change): width is edited in
  // place; alignment is applied by wrapping the line in a group, because
  // a bare \includegraphics has no environment to hold \centering.
  if (patch.widthRatio !== undefined) {
    out = replaceOrInsertWidth(out, patch.widthRatio);
  }
  if (patch.align !== undefined) {
    const wrapped = out.match(
      /^\{\s*\\(centering|raggedright|raggedleft)\s+([\s\S]*?)\s*\\par\s*\}$/
    );
    if (wrapped) {
      out = `{${alignCommand(align)} ${wrapped[2]}\\par}`;
    } else {
      out = `{${alignCommand(align)} ${out.trim()}\\par}`;
    }
  }
  return out;
}

const FORMAT_COMMANDS: Record<string, "bold" | "italic" | "underline" | "code"> = {
  textbf: "bold",
  textit: "italic",
  emph: "italic",
  underline: "underline",
  texttt: "code",
};

type TextFmt = { bold?: boolean; italic?: boolean; underline?: boolean; code?: boolean };

function pushTextNode(
  nodes: InlineNode[],
  text: string,
  fmt: TextFmt
): void {
  if (!text) return;
  const last = nodes[nodes.length - 1];
  if (
    last &&
    last.type === "text" &&
    last.bold === fmt.bold &&
    last.italic === fmt.italic &&
    last.underline === fmt.underline &&
    last.code === fmt.code
  ) {
    last.text += text;
    return;
  }
  nodes.push({ type: "text", text, ...fmt });
}

export function tokenizeInlineLatex(latex: string): InlineNode[] {
  const nodes: InlineNode[] = [];

  const tokenizeRange = (s: string, fmt: TextFmt, out: InlineNode[]): void => {
    let j = 0;
    while (j < s.length) {
      // Display math $$...$$
      if (s.startsWith("$$", j)) {
        const close = s.indexOf("$$", j + 2);
        if (close !== -1) {
          out.push({
            type: "protected",
            raw: s.slice(j, close + 2),
            label: s.slice(j, close + 2),
          });
          j = close + 2;
          continue;
        }
        // Unclosed $$: treat the first $ as plain text (e.g. "$100").
        pushTextNode(out, "$", fmt);
        j += 1;
        continue;
      }
      // Inline math $...$ (single line only). A bare "$100" in prose must not
      // swallow the rest of the sentence up to the next real math chip, so a
      // candidate only counts as math when it has no spaces, or contains a
      // math symbol (^ _ { } \ + - = < > * / | ( ) [ ]).
      if (s[j] === "$") {
        const close = s.indexOf("$", j + 1);
        const nl = s.indexOf("\n", j + 1);
        if (close !== -1 && (nl === -1 || close < nl)) {
          const inner = s.slice(j + 1, close);
          const looksLikeMath =
            inner.trim().length > 0 &&
            (!/\s/.test(inner) || /[\^_{}\\+\-=<>*/|()[\]]/.test(inner));
          if (looksLikeMath) {
            const raw = s.slice(j, close + 1);
            out.push({ type: "protected", raw, label: raw });
            j = close + 1;
            continue;
          }
        }
        // No closing $ on this line, or the candidate is prose: a literal $.
        pushTextNode(out, "$", fmt);
        j += 1;
        continue;
      }
      // Display math \[...\]
      if (s.startsWith("\\[", j)) {
        const close = s.indexOf("\\]", j + 2);
        if (close !== -1) {
          const raw = s.slice(j, close + 2);
          out.push({ type: "protected", raw, label: raw });
          j = close + 2;
          continue;
        }
        out.push({ type: "protected", raw: s.slice(j), label: s.slice(j) });
        j = s.length;
        continue;
      }
      if (s[j] === "\\") {
        // Already-escaped special character: \% \$ \& \# \_ \{ \}
        const next = s[j + 1];
        if (next && "%$&#_{}".includes(next)) {
          pushTextNode(out, next, fmt);
          j += 2;
          continue;
        }
        // Line break \\ -> protected so it is never eaten as text.
        if (next === "\\") {
          out.push({ type: "protected", raw: "\\\\", label: "\\\\" });
          j += 2;
          continue;
        }
        const cmdMatch = s.slice(j).match(/^\\([a-zA-Z]+)/);
        if (cmdMatch) {
          const cmd = cmdMatch[1];
          let k = j + 1 + cmd.length;
          // Formatting commands: recurse into the braced argument.
          if (cmd in FORMAT_COMMANDS) {
            while (k < s.length && /[ \t]/.test(s[k])) k++;
            const group = readBalancedBraces(s, k);
            if (group) {
              tokenizeRange(group.inner, { ...fmt, [FORMAT_COMMANDS[cmd]]: true }, out);
              j = group.end;
              continue;
            }
          }
          // \ref / \cite: protected with the whole command.
          if (cmd === "ref" || cmd === "cite") {
            while (k < s.length && /[ \t]/.test(s[k])) k++;
            const group = readBalancedBraces(s, k);
            if (group) {
              const raw = s.slice(j, group.end);
              out.push({ type: "protected", raw, label: raw });
              j = group.end;
              continue;
            }
          }
          // Any other command: protect the command plus one braced/bracketed
          // argument if present, so unknown macros are never corrupted.
          let end = k;
          while (end < s.length && /[ \t]/.test(s[end])) end++;
          if (s[end] === "{") {
            const group = readBalancedBraces(s, end);
            if (group) end = group.end;
          } else if (s[end] === "[") {
            const close = s.indexOf("]", end);
            if (close !== -1) end = close + 1;
          }
          const raw = s.slice(j, end);
          out.push({ type: "protected", raw, label: raw });
          j = end;
          continue;
        }
        // Lone backslash + other char: keep the char as text.
        if (next) {
          pushTextNode(out, next, fmt);
          j += 2;
          continue;
        }
        // Trailing lone backslash: protect it so the loop always advances.
        out.push({ type: "protected", raw: "\\", label: "\\" });
        j += 1;
        continue;
      }
      // Plain text run up to the next $ or \.
      let k = j;
      while (k < s.length && s[k] !== "$" && s[k] !== "\\") k++;
      pushTextNode(out, s.slice(j, k), fmt);
      j = k;
    }
  };

  tokenizeRange(latex, {}, nodes);
  return nodes;
}

export function escapeLatexText(text: string): string {
  return text.replace(/([\\$%&#_{}~^])/g, "\\$1");
}

export function serializeInlineNodesToLatex(nodes: InlineNode[]): string {
  return nodes
    .map((n) => {
      if (n.type === "protected") return n.raw;
      let out = escapeLatexText(n.text);
      if (n.code) out = `\\texttt{${out}}`;
      if (n.underline) out = `\\underline{${out}}`;
      if (n.italic) out = `\\textit{${out}}`;
      if (n.bold) out = `\\textbf{${out}}`;
      return out;
    })
    .join("");
}

export function buildBlockLatex(
  kind: "paragraph" | "section" | "subsection" | "itemize" | "enumerate" | "figure",
  content: string,
  extra?: { imagePath?: string; caption?: string }
): string {
  switch (kind) {
    case "paragraph":
      return content.trim();
    case "section":
      return `\\section{${content.trim()}}`;
    case "subsection":
      return `\\subsection{${content.trim()}}`;
    case "itemize":
    case "enumerate": {
      const items = content
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean)
        .map((item) => `\\item ${item}`)
        .join("\n");
      return `\\begin{${kind}}\n${items}\n\\end{${kind}}`;
    }
    case "figure": {
      const caption = extra?.caption ? `\n  \\caption{${extra.caption}}` : "";
      return (
        `\\begin{figure}[htbp]\n` +
        `  \\centering\n` +
        `  \\includegraphics[width=0.9\\textwidth]{${extra?.imagePath ?? ""}}${caption}\n` +
        `\\end{figure}`
      );
    }
  }
}
