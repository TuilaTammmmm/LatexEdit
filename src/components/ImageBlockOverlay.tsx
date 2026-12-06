"use client";

import React, { useRef, useState } from "react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowUp,
  Code2,
  Move,
} from "lucide-react";
import type { PreviewBlock } from "@/lib/preview/latex-to-html";
import {
  parseImageBlockOptions,
  updateImageBlockLatex,
} from "@/lib/preview/latex-patcher";

interface ImageBlockOverlayProps {
  block: PreviewBlock;
  canMoveUp: boolean;
  canMoveDown: boolean;
  /** "H" only when the preamble has \usepackage{float}; else "htbp". */
  floatPlacement?: "H" | "htbp";
  onUpdateLatex: (nextRaw: string) => void;
  onMove: (dir: "up" | "down") => void;
  onJumpToCode: () => void;
}

const MIN_RATIO = 0.15;
const MAX_RATIO = 1.0;

export function ImageBlockOverlay({
  block,
  canMoveUp,
  canMoveDown,
  floatPlacement,
  onUpdateLatex,
  onMove,
  onJumpToCode,
}: ImageBlockOverlayProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const dragRef = useRef<{
    startX: number;
    startRatio: number;
    imgWidth: number;
    contentWidth: number;
    side: "left" | "right";
    ratio: number;
  } | null>(null);
  const opts = parseImageBlockOptions(block.rawLatex);
  const [caption, setCaption] = useState(opts.caption);
  // The overlay stays mounted while the block's rawLaTeX changes (e.g. after
  // a width commit): sync the caption input with the new rawLaTeX by
  // adjusting state during render (the React-recommended pattern for this).
  const [prevRaw, setPrevRaw] = useState(block.rawLatex);
  if (block.rawLatex !== prevRaw) {
    setPrevRaw(block.rawLatex);
    setCaption(parseImageBlockOptions(block.rawLatex).caption);
  }

  const commit = (nextRaw: string) => {
    onUpdateLatex(nextRaw);
  };

  const startDrag = (
    e: React.PointerEvent<HTMLDivElement>,
    side: "left" | "right"
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const container = containerRef.current;
    const img = container?.querySelector("img");
    if (!container || !img) return;
    const imgRect = img.getBoundingClientRect();
    const contentRect = container.getBoundingClientRect();
    const startRatio =
      opts.widthRatio ?? imgRect.width / contentRect.width;
    dragRef.current = {
      startX: e.clientX,
      startRatio,
      imgWidth: imgRect.width,
      contentWidth: contentRect.width,
      side,
      ratio: startRatio,
    };
    setDragWidth(startRatio);
    (e.target as HTMLDivElement).setPointerCapture(e.pointerId);
  };

  const onDragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    // Width math uses live screen pixels from getBoundingClientRect, so the
    // page zoom (CSS `zoom` on the A4 wrapper) cancels out: both the image
    // width and the content width are measured in the same zoomed pixels.
    const dx =
      drag.side === "right" ? e.clientX - drag.startX : drag.startX - e.clientX;
    const nextWidth = drag.imgWidth + dx;
    const ratio = Math.min(
      MAX_RATIO,
      Math.max(MIN_RATIO, nextWidth / drag.contentWidth)
    );
    drag.ratio = ratio;
    setDragWidth(ratio);
  };

  const endDrag = () => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (drag) {
      const ratio = Math.round(drag.ratio * 100) / 100;
      if (Math.abs(ratio - drag.startRatio) >= 0.01) {
        commit(
          updateImageBlockLatex(
            block.rawLatex,
            { widthRatio: ratio },
            { floatPlacement }
          )
        );
      }
    }
    setDragWidth(null);
  };

  const widthLabel =
    dragWidth !== null
      ? `${Math.round(dragWidth * 100)}%`
      : opts.widthRatio !== undefined
        ? `${Math.round(opts.widthRatio * 100)}%`
        : "tự nhiên";

  const commitCaption = () => {
    if (caption !== opts.caption) {
      commit(
        updateImageBlockLatex(
          block.rawLatex,
          { caption },
          { floatPlacement }
        )
      );
    }
  };

  const alignBtn =
    "p-1 rounded hover:bg-zinc-200 text-zinc-600 data-[active=true]:bg-[#642b33] data-[active=true]:text-white";

  return (
    <div
      ref={containerRef}
      className="relative rounded-md ring-2 ring-[#642b33] ring-offset-2 ring-offset-white"
    >
      {/* Toolbar */}
      <div
        className="absolute -top-10 left-0 z-10 flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-1.5 py-1 shadow-lg font-sans"
        onClick={(e) => e.stopPropagation()}
      >
        <span className="px-1 text-[11px] font-medium text-zinc-500">
          Ảnh • {widthLabel} \textwidth
        </span>
        <span className="w-px h-4 bg-zinc-200" />
        <button
          type="button"
          className={alignBtn}
          data-active={opts.align === "left"}
          aria-label="Căn trái"
          onClick={() =>
            commit(
              updateImageBlockLatex(
                block.rawLatex,
                { align: "left" },
                { floatPlacement }
              )
            )
          }
        >
          <AlignLeft className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          className={alignBtn}
          data-active={opts.align === "center"}
          aria-label="Căn giữa"
          onClick={() =>
            commit(
              updateImageBlockLatex(
                block.rawLatex,
                { align: "center" },
                { floatPlacement }
              )
            )
          }
        >
          <AlignCenter className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          className={alignBtn}
          data-active={opts.align === "right"}
          aria-label="Căn phải"
          onClick={() =>
            commit(
              updateImageBlockLatex(
                block.rawLatex,
                { align: "right" },
                { floatPlacement }
              )
            )
          }
        >
          <AlignRight className="h-3.5 w-3.5" />
        </button>
        <span className="w-px h-4 bg-zinc-200" />
        <button
          type="button"
          className="p-1 rounded hover:bg-zinc-200 text-zinc-600 disabled:opacity-30"
          aria-label="Di chuyển lên"
          disabled={!canMoveUp}
          onClick={() => onMove("up")}
        >
          <ArrowUp className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          className="p-1 rounded hover:bg-zinc-200 text-zinc-600 disabled:opacity-30"
          aria-label="Di chuyển xuống"
          disabled={!canMoveDown}
          onClick={() => onMove("down")}
        >
          <ArrowDown className="h-3.5 w-3.5" />
        </button>
        <span className="w-px h-4 bg-zinc-200" />
        <button
          type="button"
          className="p-1 rounded hover:bg-zinc-200 text-zinc-600"
          aria-label="Nhảy tới dòng code"
          onClick={onJumpToCode}
        >
          <Code2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* The rendered block; during a drag the live width overrides it. */}
      <div
        dangerouslySetInnerHTML={{ __html: block.html }}
        style={
          dragWidth !== null
            ? { ["--drag-width" as string]: `${Math.round(dragWidth * 100)}%` }
            : undefined
        }
        className={
          dragWidth !== null
            ? "[&>figure>img]:!w-[var(--drag-width)] [&>div>img]:!w-[var(--drag-width)]"
            : undefined
        }
      />

      {/* Caption editor */}
      <div
        className="flex items-center gap-2 px-2 py-1.5 font-sans"
        onClick={(e) => e.stopPropagation()}
      >
        <span className="text-[11px] text-zinc-500 shrink-0">Caption</span>
        <input
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
          onBlur={commitCaption}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          }}
          placeholder="Thêm caption để biến ảnh lẻ thành figure…"
          className="min-w-0 flex-1 rounded border border-zinc-200 px-2 py-1 text-xs text-zinc-800 outline-none focus:border-[#642b33]"
        />
      </div>

      {/* Resize handles: commit happens only on pointer-up. */}
      <div
        role="slider"
        aria-label="Kéo để đổi kích cỡ ảnh"
        aria-valuenow={Math.round((dragWidth ?? opts.widthRatio ?? 0) * 100)}
        aria-valuemin={15}
        aria-valuemax={100}
        onPointerDown={(e) => startDrag(e, "left")}
        onPointerMove={onDragMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        className="absolute left-0 top-1/2 -translate-x-1/2 -translate-y-1/2 h-10 w-2.5 cursor-ew-resize rounded bg-[#642b33] shadow touch-none"
      />
      <div
        role="slider"
        aria-label="Kéo để đổi kích cỡ ảnh"
        aria-valuenow={Math.round((dragWidth ?? opts.widthRatio ?? 0) * 100)}
        aria-valuemin={15}
        aria-valuemax={100}
        onPointerDown={(e) => startDrag(e, "right")}
        onPointerMove={onDragMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        className="absolute right-0 top-1/2 translate-x-1/2 -translate-y-1/2 h-10 w-2.5 cursor-ew-resize rounded bg-[#642b33] shadow touch-none"
      />
      <div
        onPointerDown={(e) => startDrag(e, "right")}
        onPointerMove={onDragMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        className="absolute -bottom-1.5 -right-1.5 h-4 w-4 cursor-nwse-resize rounded-sm bg-[#642b33] shadow touch-none"
      >
        <Move className="h-3 w-3 text-white m-0.5" />
      </div>
    </div>
  );
}
