"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Search, ChevronsUp, X } from "lucide-react";
import type {
  BlockRoleOverride,
  DocxRun,
  DocxTableRow,
  ExtractedMedia,
  RawDocxBlock,
} from "@/lib/docx/parser";
import { detectAutoCodeIndices } from "@/lib/docx/code-detect";

export type HeadingOverrideLevel = 0 | 1 | 2 | 3 | 4;

interface DocxPreviewPaneProps {
  rawBlocks: RawDocxBlock[];
  media: ExtractedMedia[];
  headingOverrides: Record<number, HeadingOverrideLevel>;
  blockRoleOverrides: Record<number, BlockRoleOverride>;
  selectedBlockIndex: number | null;
  scrollTrigger: number;
  /** Last blockIndex belonging to auto-detected cover ("Phần mở đầu") when template hides it. */
  autoCoverEndBlockIndex?: number;
  onSelectBlock: (blockIndex: number) => void;
  onSetHeadingLevel: (blockIndex: number, level: HeadingOverrideLevel) => void;
  onSetBlockRole: (
    blockIndex: number,
    role: BlockRoleOverride | undefined
  ) => void;
}

export function effectiveHeadingLevel(
  block: RawDocxBlock,
  headingOverrides: Record<number, HeadingOverrideLevel>
): HeadingOverrideLevel {
  const ov = headingOverrides[block.blockIndex];
  if (ov !== undefined) return ov;
  if (block.type === "paragraph") {
    return block.confidence === "certain" ? block.suggestedLevel : 0;
  }
  return 0;
}

export function rawBlockPlainText(block: RawDocxBlock): string {
  if (block.type === "paragraph") return block.plainText;
  if (block.type === "listItem") {
    return block.runs
      .filter((r) => r.type === "text")
      .map((r) => r.text ?? "")
      .join("");
  }
  if (block.type === "table") {
    return block.rows
      .map((row) =>
        row.cells
          .map((cell) =>
            cell.runs
              .filter((r) => r.type === "text")
              .map((r) => r.text ?? "")
              .join("")
          )
          .join(" | ")
      )
      .join("\n");
  }
  if (block.type === "mathBlock") return block.latex;
  return `[Ảnh: ${block.path}]`;
}

function renderRuns(
  runs: DocxRun[],
  mediaUrls: Map<string, string>
): React.ReactNode {
  return runs.map((run, idx) => {
    if (run.type === "math") {
      return (
        <span
          key={idx}
          className="font-mono text-[12px] bg-indigo-50 text-indigo-800 px-1 py-0.5 rounded mx-0.5"
        >
          ${run.mathLatex ?? ""}$
        </span>
      );
    }
    if (run.type === "image" && run.imagePath) {
      const url = mediaUrls.get(run.imagePath);
      return url ? (
        <img
          key={idx}
          src={url}
          alt={run.imagePath}
          loading="lazy"
          className="inline-block max-h-24 mx-1 align-middle rounded border border-zinc-200"
        />
      ) : (
        <span key={idx} className="text-xs text-zinc-400 italic">
          [{run.imagePath}]
        </span>
      );
    }
    const text = run.text ?? "";
    if (!text) return null;
    let node: React.ReactNode = text;
    if (run.code) {
      node = (
        <code className="font-mono text-[12px] bg-zinc-100 px-1 rounded">
          {node}
        </code>
      );
    } else {
      if (run.bold) node = <strong>{node}</strong>;
      if (run.italic) node = <em>{node}</em>;
      if (run.underline) node = <u>{node}</u>;
    }
    if (run.link) {
      node = (
        <span className="text-sky-700 underline decoration-sky-400">
          {node}
        </span>
      );
    }
    return <React.Fragment key={idx}>{node}</React.Fragment>;
  });
}

function renderTable(
  rows: DocxTableRow[],
  mediaUrls: Map<string, string>
): React.ReactNode {
  return (
    <div className="overflow-x-auto my-1">
      <table className="w-full border-collapse text-[12px] text-zinc-800 border border-zinc-300">
        <tbody>
          {rows.map((row, rIdx) => (
            <tr
              key={rIdx}
              className={rIdx === 0 ? "bg-zinc-100 font-medium" : "bg-white"}
            >
              {row.cells.map((cell, cIdx) => {
                if (cell.vMerge === "continue") return null;
                return (
                  <td
                    key={cIdx}
                    colSpan={cell.colSpan > 1 ? cell.colSpan : undefined}
                    rowSpan={
                      cell.rowSpan && cell.rowSpan > 1
                        ? cell.rowSpan
                        : undefined
                    }
                    className="border border-zinc-300 px-2 py-1 align-top"
                  >
                    {renderRuns(cell.runs, mediaUrls)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface PreviewBlockRowProps {
  block: RawDocxBlock;
  mediaUrls: Map<string, string>;
  level: HeadingOverrideLevel;
  role: BlockRoleOverride | undefined;
  isAutoCover: boolean;
  isAutoCode: boolean;
  isSelected: boolean;
  registerRef: (blockIndex: number, el: HTMLDivElement | null) => void;
  onSelectBlock: (blockIndex: number) => void;
  onSetHeadingLevel: (blockIndex: number, level: HeadingOverrideLevel) => void;
  onSetBlockRole: (
    blockIndex: number,
    role: BlockRoleOverride | undefined
  ) => void;
}

const PreviewBlockRow = React.memo(function PreviewBlockRow({
  block,
  mediaUrls,
  level,
  role,
  isAutoCover,
  isAutoCode,
  isSelected,
  registerRef,
  onSelectBlock,
  onSetHeadingLevel,
  onSetBlockRole,
}: PreviewBlockRowProps) {
  const isHeadingCapable =
    block.type === "paragraph" || block.type === "listItem";

  let badge: React.ReactNode = null;
  if (role === "cover") {
    badge = (
      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-100 text-amber-800 border border-amber-300">
        Bìa
      </span>
    );
  } else if (role === "skip") {
    badge = (
      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-red-100 text-red-700 border border-red-300">
        Bỏ qua
      </span>
    );
  } else if (role === "code") {
    badge = (
      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-zinc-800 text-emerald-300">
        Code
      </span>
    );
  } else if (role === "quote") {
    badge = (
      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-purple-100 text-purple-800 border border-purple-300">
        Trích dẫn
      </span>
    );
  } else if (role === "caption") {
    badge = (
      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-cyan-100 text-cyan-800 border border-cyan-300">
        Chú thích
      </span>
    );
  } else if (level === 1) {
    badge = (
      <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-indigo-600 text-white">
        H1
      </span>
    );
  } else if (level === 2) {
    badge = (
      <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-sky-600 text-white">
        H2
      </span>
    );
  } else if (level === 3) {
    badge = (
      <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-teal-600 text-white">
        H3
      </span>
    );
  } else if (level === 4) {
    badge = (
      <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-600 text-white">
        H4
      </span>
    );
  } else if (isAutoCode) {
    badge = (
      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-zinc-800 text-emerald-300 border border-emerald-500/40">
        Code*
      </span>
    );
  } else if (isAutoCover) {
    badge = (
      <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-50 text-amber-700 border border-amber-200">
        Bìa*
      </span>
    );
  } else if (block.type === "image") {
    badge = (
      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-sky-100 text-sky-800 border border-sky-300">
        Hình
      </span>
    );
  } else if (block.type === "table") {
    badge = (
      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-violet-100 text-violet-800 border border-violet-300">
        Bảng
      </span>
    );
  } else if (block.type === "paragraph" && block.confidence === "suspect") {
    badge = (
      <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-50 text-amber-700 border border-amber-200">
        Nghi ngờ
      </span>
    );
  }

  const effectiveCode = role === "code" || (role === undefined && level === 0 && isAutoCode);

  const rowBg = isSelected
    ? "z-40 ring-2 ring-indigo-500 bg-indigo-50/70"
    : role === "cover" || isAutoCover
      ? "bg-amber-50/60 border-l-4 border-amber-400"
      : role === "skip"
        ? "bg-red-50/40 opacity-50 line-through"
        : effectiveCode
          ? "bg-zinc-900 text-zinc-100 border-l-4 border-emerald-500 font-mono"
          : role === "quote"
            ? "bg-purple-50/50 border-l-4 border-purple-400 italic"
            : role === "caption"
              ? "bg-cyan-50/50 border-l-4 border-cyan-400 italic text-center"
              : level === 1
                ? "bg-indigo-50/40 border-l-4 border-indigo-500"
                : level === 2
                  ? "bg-sky-50/30 border-l-4 border-sky-400"
                  : level === 3
                    ? "bg-teal-50/30 border-l-4 border-teal-400"
                    : level === 4
                      ? "bg-emerald-50/30 border-l-4 border-emerald-400"
                      : "hover:bg-zinc-50";

  return (
    <div
      ref={(el) => registerRef(block.blockIndex, el)}
      onClick={() => onSelectBlock(block.blockIndex)}
      style={
        isSelected
          ? undefined
          : { contentVisibility: "auto", containIntrinsicSize: "auto 40px" }
      }
      className={`relative group rounded px-2 py-1.5 cursor-pointer transition ${rowBg}`}
    >
      <div className="flex items-start gap-2">
        <div className="w-16 shrink-0 pt-0.5 flex justify-end">
          {badge ?? (
            <span className="text-[10px] text-zinc-300 group-hover:text-zinc-400 select-none">
              #{block.blockIndex}
            </span>
          )}
        </div>

        <div className="flex-1 min-w-0 text-[13px] leading-relaxed break-words">
          {block.type === "paragraph" && (
            <p
              className={`${
                block.signals.alignment === "center" || role === "caption"
                  ? "text-center"
                  : ""
              } ${
                effectiveCode
                  ? "font-mono text-xs text-emerald-200 whitespace-pre-wrap"
                  : level === 1
                    ? "text-base font-bold text-indigo-950"
                    : level === 2
                      ? "text-[14.5px] font-bold text-sky-950"
                      : level === 3
                        ? "text-[13.5px] font-semibold text-teal-950"
                        : level === 4
                          ? "text-[13px] font-semibold text-emerald-950"
                          : "text-zinc-800"
              }`}
            >
              {effectiveCode
                ? block.plainText
                : renderRuns(block.runs, mediaUrls)}
            </p>
          )}

          {block.type === "listItem" && (
            <div
              className={`flex items-start gap-1.5 ${
                level === 1
                  ? "text-base font-bold text-indigo-950"
                  : level === 2
                    ? "text-[14.5px] font-bold text-sky-950"
                    : level === 3
                      ? "text-[13.5px] font-semibold text-teal-950"
                      : level === 4
                        ? "text-[13px] font-semibold text-emerald-950"
                        : role === "code"
                          ? "font-mono text-xs text-emerald-200"
                          : "text-zinc-800"
              }`}
              style={{ paddingLeft: `${block.level * 16}px` }}
            >
              {level === 0 && role !== "code" && (
                <span className="text-zinc-500 select-none">•</span>
              )}
              <span>{renderRuns(block.runs, mediaUrls)}</span>
            </div>
          )}

          {block.type === "table" && renderTable(block.rows, mediaUrls)}

          {block.type === "image" && (
            <div className="py-1 flex flex-col items-center">
              {mediaUrls.get(block.path) ? (
                <img
                  src={mediaUrls.get(block.path)}
                  alt={block.path}
                  loading="lazy"
                  className="max-h-56 rounded border border-zinc-200 object-contain"
                />
              ) : (
                <span className="text-xs text-zinc-400 italic">
                  [Hình ảnh: {block.path}]
                </span>
              )}
            </div>
          )}

          {block.type === "mathBlock" && (
            <div className="my-1 px-3 py-1.5 bg-indigo-50 border border-indigo-200 rounded font-mono text-xs text-indigo-900 text-center">
              \[ {block.latex} \]
            </div>
          )}
        </div>
      </div>

      {/* Floating quick-action popup when block is selected (never pushes content down) */}
      {isSelected && (
        <div
          className="absolute left-16 top-full mt-1.5 z-30 flex flex-wrap items-center gap-1 px-2 py-1.5 rounded-xl bg-white/95 backdrop-blur-md border border-indigo-200 shadow-2xl ring-1 ring-black/5 max-w-[calc(100%-4rem)]"
          onClick={(e) => e.stopPropagation()}
        >
          {isHeadingCapable && (
            <div className="flex items-center gap-0.5 pr-1.5 mr-0.5 border-r border-zinc-200">
              {([1, 2, 3, 4, 0] as const).map((lv) => (
                <button
                  key={lv}
                  type="button"
                  onClick={() => {
                    if (role) onSetBlockRole(block.blockIndex, undefined);
                    onSetHeadingLevel(block.blockIndex, lv);
                  }}
                  className={`px-2 py-1 rounded-md text-[10px] font-semibold transition cursor-pointer ${
                    !role && level === lv
                      ? "bg-indigo-600 text-white shadow-xs"
                      : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200"
                  }`}
                >
                  {lv === 0 ? "Thường" : `H${lv}`}
                </button>
              ))}
            </div>
          )}
          {!isHeadingCapable && (
            <button
              type="button"
              onClick={() => onSetBlockRole(block.blockIndex, undefined)}
              className={`px-2 py-1 rounded-md text-[10px] font-semibold transition cursor-pointer ${
                !role
                  ? "bg-indigo-600 text-white shadow-xs"
                  : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200"
              }`}
            >
              Giữ nội dung
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              onSetBlockRole(
                block.blockIndex,
                role === "cover" ? undefined : "cover"
              )
            }
            className={`px-2 py-1 rounded-md text-[10px] font-semibold transition cursor-pointer ${
              role === "cover"
                ? "bg-amber-500 text-white shadow-xs"
                : "bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100"
            }`}
          >
            Thông tin bìa
          </button>
          {isHeadingCapable && (
            <>
              <button
                type="button"
                onClick={() =>
                  onSetBlockRole(
                    block.blockIndex,
                    role === "quote" ? undefined : "quote"
                  )
                }
                className={`px-2 py-1 rounded-md text-[10px] font-semibold transition cursor-pointer ${
                  role === "quote"
                    ? "bg-purple-600 text-white shadow-xs"
                    : "bg-purple-50 text-purple-800 border border-purple-200 hover:bg-purple-100"
                }`}
              >
                Trích dẫn
              </button>
              <button
                type="button"
                onClick={() =>
                  onSetBlockRole(
                    block.blockIndex,
                    role === "caption" ? undefined : "caption"
                  )
                }
                className={`px-2 py-1 rounded-md text-[10px] font-semibold transition cursor-pointer ${
                  role === "caption"
                    ? "bg-cyan-600 text-white shadow-xs"
                    : "bg-cyan-50 text-cyan-800 border border-cyan-200 hover:bg-cyan-100"
                }`}
              >
                Chú thích
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() =>
              onSetBlockRole(
                block.blockIndex,
                role === "code" ? undefined : "code"
              )
            }
            className={`px-2 py-1 rounded-md text-[10px] font-semibold transition cursor-pointer ${
              role === "code"
                ? "bg-emerald-600 text-white shadow-xs"
                : "bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100"
            }`}
          >
            Code
          </button>
          <button
            type="button"
            onClick={() =>
              onSetBlockRole(
                block.blockIndex,
                role === "skip" ? undefined : "skip"
              )
            }
            className={`px-2 py-1 rounded-md text-[10px] font-semibold transition cursor-pointer ${
              role === "skip"
                ? "bg-red-600 text-white shadow-xs"
                : "bg-red-50 text-red-700 border border-red-200 hover:bg-red-100"
            }`}
          >
            Bỏ qua
          </button>
        </div>
      )}
    </div>
  );
});

export function DocxPreviewPane({
  rawBlocks,
  media,
  headingOverrides,
  blockRoleOverrides,
  selectedBlockIndex,
  scrollTrigger,
  autoCoverEndBlockIndex,
  onSelectBlock,
  onSetHeadingLevel,
  onSetBlockRole,
}: DocxPreviewPaneProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const blockRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  const registerRef = useMemo(
    () => (blockIndex: number, el: HTMLDivElement | null) => {
      if (el) blockRefs.current.set(blockIndex, el);
      else blockRefs.current.delete(blockIndex);
    },
    []
  );

  const mediaUrls = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of media) {
      const copy = new Uint8Array(m.data);
      const blob = new Blob([copy.buffer], { type: m.mimeType });
      map.set(m.targetPath, URL.createObjectURL(blob));
    }
    return map;
  }, [media]);

  useEffect(() => {
    return () => {
      for (const url of mediaUrls.values()) {
        URL.revokeObjectURL(url);
      }
    };
  }, [mediaUrls]);

  useEffect(() => {
    if (selectedBlockIndex === null) return;
    const el = blockRefs.current.get(selectedBlockIndex);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [selectedBlockIndex, scrollTrigger]);

  const autoCodeIndices = useMemo(
    () => detectAutoCodeIndices(rawBlocks),
    [rawBlocks]
  );

  const trimmedQuery = searchQuery.trim().toLowerCase();
  const visibleBlocks = useMemo(() => {
    if (!trimmedQuery) return rawBlocks;
    return rawBlocks.filter((b) =>
      rawBlockPlainText(b).toLowerCase().includes(trimmedQuery)
    );
  }, [rawBlocks, trimmedQuery]);

  return (
    <div className="flex flex-col h-full min-h-0 bg-[#14161e] border border-white/10 rounded-xl overflow-hidden shadow-xl">
      {/* Top toolbar */}
      <div className="px-3.5 py-2 border-b border-white/10 bg-[#101218] flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-zinc-200 tracking-tight">
          Word Preview{" "}
          <span className="text-zinc-500 font-normal">({rawBlocks.length} khối)</span>
        </span>
        <div className="relative flex-1 min-w-[160px] max-w-xs">
          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Tìm trong Word..."
            className="w-full bg-zinc-950/90 border border-white/10 focus:border-indigo-500/60 focus:ring-2 focus:ring-indigo-500/20 rounded-lg pl-8 pr-7 py-1 text-xs text-zinc-100 placeholder:text-zinc-500 outline-none transition"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label="Xóa tìm kiếm"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() =>
            containerRef.current?.scrollTo({ top: 0, behavior: "smooth" })
          }
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-medium text-zinc-300 transition cursor-pointer"
        >
          <ChevronsUp className="w-3 h-3" />
          Đầu trang
        </button>
        <div className="ml-auto hidden xl:flex items-center gap-1 text-[10px]">
          <span className="px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-500/25">
            H1–H4
          </span>
          <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/25">
            Bìa
          </span>
          <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/25">
            Code
          </span>
          <span className="px-2 py-0.5 rounded-full bg-purple-500/15 text-purple-300 border border-purple-500/25">
            Trích dẫn
          </span>
          <span className="px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-300 border border-sky-500/25">
            Hình
          </span>
          <span className="px-2 py-0.5 rounded-full bg-violet-500/15 text-violet-300 border border-violet-500/25">
            Bảng
          </span>
          <span className="px-2 py-0.5 rounded-full bg-red-500/15 text-red-300 border border-red-500/25">
            Bỏ qua
          </span>
        </div>
      </div>

      {/* Scrollable A4 paper-like document view */}
      <div
        ref={containerRef}
        className="flex-1 overflow-y-auto p-4 sm:p-6 bg-[#181a22]"
      >
        <div className="max-w-[794px] mx-auto bg-white text-zinc-900 rounded-sm shadow-2xl px-8 sm:px-12 py-8 sm:py-10 space-y-1 min-h-[1123px]">
          {visibleBlocks.length === 0 && (
            <div className="text-center py-12 text-xs text-zinc-500">
              Không tìm thấy nội dung khớp &ldquo;{searchQuery}&rdquo;.
            </div>
          )}

          {visibleBlocks.map((block) => {
            const role = blockRoleOverrides[block.blockIndex];
            const level =
              role !== undefined
                ? 0
                : effectiveHeadingLevel(block, headingOverrides);
            const isAutoCover =
              autoCoverEndBlockIndex !== undefined &&
              block.blockIndex <= autoCoverEndBlockIndex &&
              role === undefined &&
              level === 0;
            const isAutoCode = autoCodeIndices.has(block.blockIndex);
            return (
              <PreviewBlockRow
                key={block.blockIndex}
                block={block}
                mediaUrls={mediaUrls}
                level={level}
                role={role}
                isAutoCover={isAutoCover}
                isAutoCode={isAutoCode}
                isSelected={selectedBlockIndex === block.blockIndex}
                registerRef={registerRef}
                onSelectBlock={onSelectBlock}
                onSetHeadingLevel={onSetHeadingLevel}
                onSetBlockRole={onSetBlockRole}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}
