"use client";

import React, { useMemo, useState } from "react";
import type { PreviewBlock } from "@/lib/preview/latex-to-html";
import {
  parseTableLatex,
  replaceTableCell,
  replaceTableColWidth,
} from "@/lib/preview/table-editor";
import { InlineBlockEditor } from "./InlineBlockEditor";

interface TableBlockEditorProps {
  block: PreviewBlock;
  /** Patch the table block's rawLaTeX (goes through commitBlockPatch). */
  onPatch: (nextRaw: string) => void;
  onJumpToCode: () => void;
}

/**
 * Table editing in the preview (edit mode only).
 *
 * - Click a cell to edit its text inline (rich-text editor, same as a
 *   paragraph). Only for tables that were NOT split across pages: a
 *   split chunk shows only some rows, so its DOM row index does not
 *   map to the full table. Split tables fall back to double-click
 *   (jump to the source line).
 * - A width row under the table: one number input per column (cm).
 *   Changing a width rescales the other columns so the total stays
 *   14.6cm, then patches the column spec in the source.
 */
export function TableBlockEditor({ block, onPatch, onJumpToCode }: TableBlockEditorProps) {
  const parsed = useMemo(() => parseTableLatex(block.rawLatex), [block.rawLatex]);
  const isSplitChunk = /-part\d+$/.test(block.id);
  const [editingCell, setEditingCell] = useState<{ row: number; col: number } | null>(null);
  const [showWidths, setShowWidths] = useState(false);
  const [widthDrafts, setWidthDrafts] = useState<Record<number, string>>({});

  const colCount = parsed && parsed.rows.length > 0
    ? Math.max(...parsed.rows.map((r) => r.length))
    : 0;
  const widths = parsed?.colWidthsCm ?? null;

  const handleTableClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const cell = target.closest("td, th");
    if (!cell) {
      // Clicked the table but not a cell: toggle the width row.
      setShowWidths((v) => !v);
      setEditingCell(null);
      return;
    }
    if (isSplitChunk) {
      // Cannot map a chunk row to the full table: leave the notice to
      // the caller (double-click jumps to the source instead).
      return;
    }
    const tr = cell.closest("tr");
    const table = cell.closest("table");
    if (!tr || !table) return;
    const rows = [...table.querySelectorAll("tr")];
    const row = rows.indexOf(tr);
    const col = (cell as HTMLTableCellElement).cellIndex;
    if (row < 0 || col < 0) return;
    if (!parsed || row >= parsed.rows.length || col >= parsed.rows[row].length) return;
    setEditingCell({ row, col });
    setShowWidths(false);
  };

  const cellBlock: PreviewBlock | null =
    editingCell && parsed
      ? {
          ...block,
          id: `${block.id}-cell-${editingCell.row}-${editingCell.col}`,
          kind: "paragraph",
          rawLatex: parsed.rows[editingCell.row][editingCell.col],
          html: "",
          editable: true,
        }
      : null;

  const commitWidth = (col: number, valueCm: number) => {
    const next = replaceTableColWidth(block.rawLatex, col, valueCm);
    if (next !== null && next !== block.rawLatex) onPatch(next);
  };

  return (
    <div
      data-block-id={block.id}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onJumpToCode();
      }}
      className="group relative rounded-sm px-1 -mx-1 cursor-pointer hover:bg-sky-50/70 hover:outline hover:outline-1 hover:outline-sky-300"
      title="Bấm vào một ô để sửa nội dung • Bấm vào bảng để chỉnh độ rộng cột • Double-click để xem mã LaTeX"
    >
      <div onClick={handleTableClick} dangerouslySetInnerHTML={{ __html: block.html }} />
      {isSplitChunk && (
        <div className="print:hidden mt-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-1 font-sans text-[11px] leading-5 text-amber-800">
          Bảng này đã tách thành nhiều trang — sửa ô trực tiếp chỉ dùng được khi bảng còn
          nguyên một trang. Double-click để sửa trong editor.
        </div>
      )}
      {editingCell && cellBlock && (
        <div className="print:hidden mt-2 rounded-lg border border-sky-300 bg-sky-50/60 p-2">
          <div className="mb-1 font-sans text-[11px] font-medium text-sky-900">
            Sửa ô — hàng {editingCell.row + 1}, cột {editingCell.col + 1}
          </div>
          <InlineBlockEditor
            key={cellBlock.id}
            block={cellBlock}
            onSave={(nextCellLatex) => {
              const next = replaceTableCell(
                block.rawLatex,
                editingCell.row,
                editingCell.col,
                nextCellLatex
              );
              setEditingCell(null);
              if (next !== null) onPatch(next);
            }}
            onCancel={() => setEditingCell(null)}
            onJumpToCode={onJumpToCode}
          />
        </div>
      )}
      {showWidths && parsed && colCount > 0 && (
        <div className="print:hidden mt-2 rounded-lg border border-zinc-300 bg-zinc-50 p-2 font-sans">
          <div className="mb-1 text-[11px] font-medium text-zinc-700">
            Độ rộng cột (cm) — tổng luôn 14,6cm, các cột còn lại tự co giãn theo
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {Array.from({ length: colCount }, (_, c) => {
              const current = widths ? widths[c] : 14.6 / colCount;
              const draft = widthDrafts[c] ?? current.toFixed(1);
              return (
                <label key={c} className="flex items-center gap-1 text-[11px] text-zinc-600">
                  Cột {c + 1}
                  <input
                    type="number"
                    min={1}
                    max={14}
                    step={0.1}
                    value={draft}
                    onChange={(e) => setWidthDrafts((d) => ({ ...d, [c]: e.target.value }))}
                    onBlur={(e) => {
                      const v = parseFloat(e.target.value);
                      if (!Number.isNaN(v)) commitWidth(c, v);
                      setWidthDrafts((d) => {
                        const next = { ...d };
                        delete next[c];
                        return next;
                      });
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                    }}
                    className="w-16 rounded border border-zinc-300 bg-white px-1.5 py-0.5 text-[11px] text-zinc-900 outline-none focus:border-indigo-400"
                  />
                  cm
                </label>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
