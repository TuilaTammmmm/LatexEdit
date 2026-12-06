"use client";

import React, { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Bold, Code2, Italic, Trash2, Underline } from "lucide-react";
import type { PreviewBlock } from "@/lib/preview/latex-to-html";
import {
  buildBlockLatex,
  serializeInlineNodesToLatex,
  tokenizeInlineLatex,
  type InlineNode,
} from "@/lib/preview/latex-patcher";

interface InlineBlockEditorProps {
  block: PreviewBlock;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  onSave: (nextRawLatex: string) => void;
  onDelete?: () => void;
  onMove?: (dir: "up" | "down") => void;
  onCancel: () => void;
  onJumpToCode: () => void;
}

type HeadingLevel = "paragraph" | "chapter" | "section" | "subsection";

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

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

/** Split a block's rawLaTeX into the editable inner LaTeX + a rebuild fn. */
function splitBlock(block: PreviewBlock): {
  contentLatex: string;
  level: HeadingLevel;
  isList: boolean;
  rebuild: (serialized: string) => string;
} {
  const raw = block.rawLatex;
  if (block.kind === "chapter" || block.kind === "section" || block.kind === "subsection") {
    const cmdMatch = raw.match(/^\\(chapter|section|subsection)(\*?)\s*(?:\[[^\]]*\])?\s*/);
    const cmd = cmdMatch?.[1] as HeadingLevel | undefined;
    const star = cmdMatch?.[2] === "*";
    const braceIdx = cmdMatch ? raw.indexOf("{", cmdMatch[0].length - 1) : -1;
    const group = braceIdx === -1 ? null : readBalancedBraces(raw, braceIdx);
    const title = group?.inner ?? raw;
    const level: HeadingLevel = cmd ?? "paragraph";
    return {
      contentLatex: title,
      level,
      isList: false,
      rebuild: (serialized) => {
        if (level === "paragraph") return serialized;
        if (level === "chapter") return `\\chapter${star ? "*" : ""}{${serialized}}`;
        if (level === "section") return `\\section{${serialized}}`;
        return `\\subsection{${serialized}}`;
      },
    };
  }
  if (block.kind === "itemize" || block.kind === "enumerate") {
    const inner = raw
      .replace(/^\\begin\{(?:itemize|enumerate)\}/, "")
      .replace(/\\end\{(?:itemize|enumerate)\}\s*$/, "");
    const items = inner
      .split(/\\item\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    return {
      contentLatex: items.join("\n"),
      level: "paragraph",
      isList: true,
      rebuild: (serialized) => buildBlockLatex(block.kind as "itemize" | "enumerate", serialized),
    };
  }
  return {
    contentLatex: raw,
    level: "paragraph",
    isList: false,
    rebuild: (serialized) => serialized,
  };
}

function nodesToHtml(nodes: InlineNode[]): string {
  return nodes
    .map((n) => {
      if (n.type === "protected") {
        return (
          `<span contenteditable="false" data-latex-raw="${encodeURIComponent(n.raw)}" ` +
          `class="inline-block rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[12px] text-amber-900 ring-1 ring-amber-300 cursor-pointer">${escapeHtml(n.label)}</span>`
        );
      }
      let html = escapeHtml(n.text);
      if (n.code) html = `<code class="rounded bg-zinc-100 px-1 font-mono text-[12px]">${html}</code>`;
      if (n.underline) html = `<u>${html}</u>`;
      if (n.italic) html = `<em>${html}</em>`;
      if (n.bold) html = `<strong>${html}</strong>`;
      return html;
    })
    .join("");
}

type TextFmt = { bold?: boolean; italic?: boolean; underline?: boolean; code?: boolean };

export function InlineBlockEditor({
  block,
  canMoveUp,
  canMoveDown,
  onSave,
  onDelete,
  onMove,
  onCancel,
  onJumpToCode,
}: InlineBlockEditorProps) {
  const editorRef = useRef<HTMLDivElement>(null);
  const composingRef = useRef(false);
  const [split] = useState(() => splitBlock(block));
  const [level, setLevel] = useState<HeadingLevel>(split.level);
  const [initialHtml] = useState(() => {
    // Lists edit one item per line; everything else edits as flowing text.
    if (split.isList) {
      return split.contentLatex
        .split("\n")
        .map((line) => `<div>${nodesToHtml(tokenizeInlineLatex(line)) || "<br>"}</div>`)
        .join("");
    }
    return nodesToHtml(tokenizeInlineLatex(split.contentLatex));
  });

  // Uncontrolled contentEditable: set the initial HTML exactly once via ref.
  // React never re-renders the children, so typing (and IME composition)
  // is never clobbered by a re-render.
  useEffect(() => {
    if (editorRef.current) {
      editorRef.current.innerHTML = initialHtml;
      editorRef.current.focus();
      const range = document.createRange();
      range.selectNodeContents(editorRef.current);
      range.collapse(false);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const serialize = (): string => {
    const root = editorRef.current;
    if (!root) return split.contentLatex;
    const nodes: InlineNode[] = [];
    const walk = (node: Node, fmt: TextFmt, out: InlineNode[]) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = node.textContent ?? "";
        if (text) {
          const last = out[out.length - 1];
          if (
            last &&
            last.type === "text" &&
            last.bold === fmt.bold &&
            last.italic === fmt.italic &&
            last.underline === fmt.underline &&
            last.code === fmt.code
          ) {
            last.text += text;
          } else {
            out.push({ type: "text", text, ...fmt });
          }
        }
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const el = node as HTMLElement;
      if (el.dataset.latexRaw !== undefined) {
        out.push({
          type: "protected",
          raw: decodeURIComponent(el.dataset.latexRaw),
          label: el.textContent ?? "",
        });
        return;
      }
      const nextFmt: TextFmt = { ...fmt };
      const tag = el.tagName.toLowerCase();
      if (tag === "strong" || tag === "b") nextFmt.bold = true;
      if (tag === "em" || tag === "i") nextFmt.italic = true;
      if (tag === "u") nextFmt.underline = true;
      if (tag === "code") nextFmt.code = true;
      if (tag === "br") {
        out.push({ type: "text", text: "\n" });
        return;
      }
      if (tag === "div" || tag === "p") {
        const childNodes: InlineNode[] = [];
        el.childNodes.forEach((c) => walk(c, nextFmt, childNodes));
        if (childNodes.length > 0) out.push(...childNodes);
        // Block separator: a new paragraph for prose, a new item for lists.
        out.push({ type: "text", text: split.isList ? "\n" : "\n\n" });
        return;
      }
      el.childNodes.forEach((c) => walk(c, nextFmt, out));
    };
    root.childNodes.forEach((c) => walk(c, {}, nodes));
    let text = serializeInlineNodesToLatex(nodes);
    // Drop the trailing separator the last block element added.
    text = split.isList ? text.replace(/\n+$/, "") : text.replace(/\n+$/, "").trim();
    return text;
  };

  const save = () => {
    const serialized = serialize();
    const rebuilt = split.rebuild(serialized);
    // Heading-level switcher: rebuild with the chosen level instead.
    if (!split.isList && level !== split.level) {
      if (level === "paragraph") onSave(serialized);
      else if (level === "chapter") onSave(`\\chapter{${serialized}}`);
      else if (level === "section") onSave(`\\section{${serialized}}`);
      else onSave(`\\subsection{${serialized}}`);
      return;
    }
    onSave(rebuilt);
  };

  const toggleFormat = (tag: "strong" | "em" | "u" | "code") => {
    const root = editorRef.current;
    const sel = window.getSelection();
    if (!root || !sel || sel.rangeCount === 0 || sel.isCollapsed) return;
    if (!root.contains(sel.anchorNode) || !root.contains(sel.focusNode)) return;
    const range = sel.getRangeAt(0);
    // Already inside this tag? Unwrap it.
    let ancestor: Node | null = range.commonAncestorContainer;
    while (ancestor && ancestor !== root) {
      if (
        ancestor.nodeType === Node.ELEMENT_NODE &&
        (ancestor as HTMLElement).tagName.toLowerCase() === tag
      ) {
        const el = ancestor as HTMLElement;
        const parent = el.parentNode!;
        while (el.firstChild) parent.insertBefore(el.firstChild, el);
        parent.removeChild(el);
        return;
      }
      ancestor = ancestor.parentNode;
    }
    // Wrap the selection. No document.execCommand anywhere.
    const el = document.createElement(tag);
    try {
      range.surroundContents(el);
    } catch {
      const frag = range.extractContents();
      el.appendChild(frag);
      range.insertNode(el);
    }
    const newRange = document.createRange();
    newRange.selectNodeContents(el);
    sel.removeAllRanges();
    sel.addRange(newRange);
  };

  const toolbarBtn =
    "p-1.5 rounded hover:bg-zinc-200 text-zinc-600 disabled:opacity-40";
  const isHeading =
    block.kind === "chapter" || block.kind === "section" || block.kind === "subsection";

  return (
    <div className="rounded-md ring-2 ring-sky-600 ring-offset-2 ring-offset-white">
      <div
        className="flex flex-wrap items-center gap-1 rounded-t-md border-b border-zinc-200 bg-zinc-50 px-2 py-1.5 font-sans"
        onMouseDown={(e) => e.preventDefault()}
      >
        <button type="button" className={toolbarBtn} aria-label="Đậm" onClick={() => toggleFormat("strong")}>
          <Bold className="h-4 w-4" />
        </button>
        <button type="button" className={toolbarBtn} aria-label="Nghiêng" onClick={() => toggleFormat("em")}>
          <Italic className="h-4 w-4" />
        </button>
        <button type="button" className={toolbarBtn} aria-label="Gạch chân" onClick={() => toggleFormat("u")}>
          <Underline className="h-4 w-4" />
        </button>
        <button type="button" className={toolbarBtn} aria-label="Code" onClick={() => toggleFormat("code")}>
          <Code2 className="h-4 w-4" />
        </button>
        {isHeading && (
          <>
            <span className="w-px h-4 bg-zinc-300 mx-1" />
            <select
              value={level}
              onChange={(e) => setLevel(e.target.value as HeadingLevel)}
              onMouseDown={(e) => e.stopPropagation()}
              className="rounded border border-zinc-200 bg-white px-1.5 py-1 text-xs text-zinc-700 outline-none"
              aria-label="Đổi cấp tiêu đề"
            >
              <option value="paragraph">Đoạn văn</option>
              <option value="chapter">Chương (H1)</option>
              <option value="section">Mục (H2)</option>
              <option value="subsection">Mục con (H3)</option>
            </select>
          </>
        )}
        <span className="flex-1" />
        {onMove && (
          <>
            <button
              type="button"
              aria-label="Di chuyển lên"
              disabled={!canMoveUp}
              className="p-1 rounded text-zinc-600 hover:bg-zinc-200 disabled:opacity-30"
              onClick={() => onMove("up")}
            >
              <ArrowUp className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-label="Di chuyển xuống"
              disabled={!canMoveDown}
              className="p-1 rounded text-zinc-600 hover:bg-zinc-200 disabled:opacity-30"
              onClick={() => onMove("down")}
            >
              <ArrowDown className="h-3.5 w-3.5" />
            </button>
          </>
        )}
        {onDelete && (
          <button
            type="button"
            aria-label="Xóa khối"
            className="p-1 rounded text-zinc-500 hover:bg-red-100 hover:text-red-700"
            onClick={onDelete}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
        <button
          type="button"
          className="rounded bg-[#642b33] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#4e2129]"
          onClick={save}
        >
          Lưu (Ctrl+Enter)
        </button>
        <button
          type="button"
          className="rounded px-2 py-1 text-xs text-zinc-600 hover:bg-zinc-200"
          onClick={onCancel}
        >
          Hủy (Esc)
        </button>
        <button
          type="button"
          className="flex items-center gap-1 rounded px-2 py-1 font-mono text-[11px] text-zinc-500 hover:bg-zinc-200"
          aria-label="Nhảy tới dòng code"
          onClick={onJumpToCode}
        >
          <Code2 className="h-3 w-3" />
          {`Dòng ${block.source.startLine}`}
        </button>
      </div>
      <div
        ref={editorRef}
        contentEditable
        suppressContentEditableWarning
        spellCheck={false}
        onCompositionStart={() => {
          composingRef.current = true;
        }}
        onCompositionEnd={() => {
          composingRef.current = false;
        }}
        onKeyDown={(e) => {
          if (composingRef.current) return;
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            save();
          } else if (e.key === "Escape") {
            e.preventDefault();
            onCancel();
          } else if (e.key === "Enter" && isHeading && !e.shiftKey) {
            // Headings are single-line: Enter saves instead of splitting.
            e.preventDefault();
            save();
          }
        }}
        className="min-h-[3rem] px-3 py-2 text-[15px] leading-7 text-zinc-800 outline-none [&_span[data-latex-raw]]:select-none"
        aria-label="Sửa nội dung khối"
      />
      <p className="px-3 pb-2 font-sans text-[11px] text-zinc-400">
        Chip màu vàng là lệnh LaTeX được bảo vệ — bấm Backspace để xóa cả chip,
        không sửa được phần trong chip.
      </p>
    </div>
  );
}
