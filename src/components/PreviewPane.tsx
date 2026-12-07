"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Code2,
  Eye,
  FileDown,
  FileText,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  DEFAULT_TYPOGRAPHY,
  STANDARD_TYPOGRAPHY,
  renderLatexPages,
  renderStructuredPreview,
  type PreviewBlock,
  type PreviewPage,
  type PreviewTypography,
} from "@/lib/preview/latex-to-html";
import {
  buildBlockLatex,
  insertAfterSourceSpan,
  moveBlockWithinFile,
  patchSourceSlice,
} from "@/lib/preview/latex-patcher";
import { analyzeLatexProject, type LatexDiagnostic } from "@/lib/preview/diagnostics";
import { ImageBlockOverlay } from "./ImageBlockOverlay";
import { InlineBlockEditor } from "./InlineBlockEditor";
import { TableBlockEditor } from "./TableBlockEditor";

const HEADING_KINDS: PreviewBlock["kind"][] = [
  "chapter",
  "section",
  "subsection",
  "subsubsection",
];

const NON_EDITABLE_KINDS: PreviewBlock["kind"][] = [
  "cover",
  "table",
  "toc",
  "lof",
  "lot",
  "blank",
];

/**
 * What a click on a non-editable block tells the user. These blocks are
 * jump-only by design (plan v2), but a click that does nothing looks like
 * a broken edit mode — the first thing a user tries is usually the cover
 * or a table. The hint names the reason and the working alternative
 * (double-click jumps to the code).
 */
function nonEditableHint(kind: PreviewBlock["kind"]): string {
  switch (kind) {
    case "table":
      return "Bảng chưa sửa trực tiếp được — double-click để mở trong editor.";
    case "cover":
      return "Bìa sửa trong Variables — double-click để mở file.";
    case "math":
      return "Công thức chỉ xem ở đây — double-click để mở trong editor.";
    case "toc":
      return "Mục lục tự tạo từ tiêu đề — bấm vào một mục để nhảy tới trang đó.";
    case "lof":
      return "Danh sách hình vẽ tự tạo từ chú thích hình — double-click để mở trong editor.";
    case "lot":
      return "Danh sách bảng biểu tự tạo từ chú thích bảng — double-click để mở trong editor.";
    case "blank":
      return "Trang trắng tự tạo sau bìa — double-click để mở trong editor.";
    default:
      return "Khối này chưa sửa trực tiếp được — double-click để mở trong editor.";
  }
}

interface PreviewPaneProps {
  mainFile: string;
  /** Active project id: a project switch re-compiles even when the new
      project has the same main-file name. */
  projectId?: string;
  /** Bumps when files are (re)loaded for a project (never on a keystroke):
      the compile trigger that fires after the new files have arrived. */
  filesVersion?: number;
  activePath: string | null;
  isActiveBinary: boolean;
  assetUrlMap: Record<string, string>;
  textFilesMap: Record<string, string>;
  /** Preview pane width in % of the main row (draggable divider; default 45). */
  widthPct?: number;
  onJumpToFile: (path: string) => void;
  /** Task 3/6 (editable-preview plan v2): wired by ConsoleWorkspace. */
  onJumpToSource?: (file: string, line: number) => void;
  onPatchFile?: (file: string, nextContent: string) => Promise<void>;
  /** Phase 1 (Hướng A): compile a real PDF with the WASM TeX engine. */
  onCompilePdf?: () => void;
  pdfCompileStatus?: {
    state: "idle" | "compiling" | "done" | "error";
    message: string;
    log?: string;
    diagnostics?: LatexDiagnostic[];
  };
  compiledPdfUrl?: string | null;
  compiledPdfFilename?: string;
  highlightModeToggle?: boolean;
}

/**
 * Task 0 (editable-preview plan v2): one A4 page rendered on its own, so
 * Task 6 can swap `pageHtml: string` for `blocks: PreviewBlock[]` without
 * touching the A4 frame, footer, zoom or print layout.
 * Pagination contract: page breaks come from `renderLatexPages` (weight
 * budget 2800, chapter/cover/toc start a new page); `renderStructuredPreview`
 * (Task 1) must reproduce the same page count and TOC page numbers.
 */
function PreviewPageView({
  pageHtml,
  pageNumber,
  pageCount,
  style,
}: {
  pageHtml: string;
  pageNumber: number;
  pageCount: number;
  /** Typography (font size / family / line spacing) from the toolbar. */
  style?: React.CSSProperties;
}) {
  return (
    <article
      style={style}
      className="bg-white text-zinc-900 rounded-sm shadow-2xl print:shadow-none px-[121px] pt-[94px] pb-[94px] w-[794px] min-w-[794px] min-h-[1123px] shrink-0 relative flex flex-col print:break-after-page overflow-hidden print:overflow-visible"
    >
      <div
        className="prose prose-sm max-w-none"
        dangerouslySetInnerHTML={{ __html: pageHtml }}
      />
      <footer className="absolute bottom-[34px] left-[121px] right-[121px] flex items-center justify-end text-[11px] text-zinc-400 font-sans print:text-zinc-500">
        <span>
          Trang {pageNumber} / {pageCount}
        </span>
      </footer>
    </article>
  );
}

interface BlockViewProps {
  block: PreviewBlock;
  isSelected: boolean;
  isEditing: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  floatPlacement: "H" | "htbp";
  /** View mode: plain rendering, double-click jumps, no editing chrome. */
  readOnly?: boolean;
  /** Hint text for this block (non-editable block clicked in edit mode). */
  notice: string | null;
  onSelect: (block: PreviewBlock) => void;
  onEdit: (block: PreviewBlock) => void;
  onJump: (block: PreviewBlock) => void;
  onPatch: (block: PreviewBlock, nextRaw: string) => void;
  onMove: (block: PreviewBlock, dir: "up" | "down") => void;
  onCancelEdit: () => void;
  onNotice: (block: PreviewBlock) => void;
}

/**
 * One source-mapped block in edit mode. Text blocks open the inline editor
 * on click; figure/image blocks open the image overlay; cover/table/math/toc
 * blocks are jump-only (double-click jumps to the source line).
 */
function RawBlockEditor({
  block,
  canMoveUp,
  canMoveDown,
  onSave,
  onDelete,
  onMove,
  onCancel,
  onJumpToCode,
}: {
  block: PreviewBlock;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onSave: (nextRaw: string) => void;
  onDelete: () => void;
  onMove: (dir: "up" | "down") => void;
  onCancel: () => void;
  onJumpToCode: () => void;
}) {
  const [text, setText] = useState(block.rawLatex);
  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="rounded-md ring-2 ring-sky-600 ring-offset-2 ring-offset-white bg-white"
    >
      <div className="flex flex-wrap items-center gap-1 rounded-t-md border-b border-zinc-200 bg-zinc-50 px-2 py-1.5 font-sans">
        <span className="text-[11px] font-medium text-zinc-600">
          {block.kind === "math" ? "Công thức LaTeX" : "Khối code"}
        </span>
        <span className="flex-1" />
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
        <button
          type="button"
          aria-label="Xóa khối"
          className="p-1 rounded text-zinc-500 hover:bg-red-100 hover:text-red-700"
          onClick={onDelete}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          className="rounded bg-[#642b33] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#4e2129]"
          onClick={() => onSave(text)}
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
          aria-label="Nhảy tới dòng code"
          className="flex items-center gap-1 rounded px-2 py-1 font-mono text-[11px] text-zinc-500 hover:bg-zinc-200"
          onClick={onJumpToCode}
        >
          <Code2 className="h-3 w-3" />
          {`Dòng ${block.source.startLine}`}
        </button>
      </div>
      <textarea
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            onSave(text);
          } else if (e.key === "Escape") {
            e.preventDefault();
            onCancel();
          }
        }}
        rows={Math.min(14, Math.max(3, text.split("\n").length + 1))}
        className="w-full p-3 font-mono text-xs text-zinc-800 bg-zinc-50/40 rounded-b-md outline-none resize-y"
      />
    </div>
  );
}

function BlockView({
  block,
  isSelected,
  isEditing,
  canMoveUp,
  canMoveDown,
  floatPlacement,
  readOnly,
  notice,
  onSelect,
  onEdit,
  onJump,
  onPatch,
  onMove,
  onCancelEdit,
  onNotice,
}: BlockViewProps) {
  const jumpToCode = () => onJump(block);

  if (readOnly) {
    return (
      <div
        data-block-id={block.id}
        onDoubleClick={(e) => {
          e.stopPropagation();
          jumpToCode();
        }}
        className="group relative rounded-sm px-1 -mx-1 cursor-default"
      >
        <div dangerouslySetInnerHTML={{ __html: block.html }} />
      </div>
    );
  }

  if (isEditing && block.editable) {
    if (block.kind === "math" || block.kind === "code") {
      return (
        <RawBlockEditor
          key={block.id}
          block={block}
          canMoveUp={canMoveUp}
          canMoveDown={canMoveDown}
          onSave={(nextRaw) => onPatch(block, nextRaw)}
          onDelete={() => onPatch(block, "")}
          onMove={(dir) => onMove(block, dir)}
          onCancel={onCancelEdit}
          onJumpToCode={jumpToCode}
        />
      );
    }
    return (
      <div key={block.id} className="relative z-30">
        <div
          aria-hidden="true"
          className="opacity-20 pointer-events-none select-none py-1 text-[13px] text-zinc-500 truncate"
        >
          {block.rawLatex.slice(0, 80)}
        </div>
        <div className="absolute inset-x-0 top-0 z-30 shadow-2xl rounded-lg bg-white">
          <InlineBlockEditor
            block={block}
            canMoveUp={canMoveUp}
            canMoveDown={canMoveDown}
            onSave={(nextRaw) => onPatch(block, nextRaw)}
            onDelete={() => onPatch(block, "")}
            onMove={(dir) => onMove(block, dir)}
            onCancel={onCancelEdit}
            onJumpToCode={jumpToCode}
          />
        </div>
      </div>
    );
  }

  if (!readOnly && block.kind === "table") {
    return (
      <TableBlockEditor
        key={block.id}
        block={block}
        onPatch={(nextRaw) => onPatch(block, nextRaw)}
        onJumpToCode={jumpToCode}
      />
    );
  }

  if (
    isSelected &&
    (block.kind === "figure" || block.kind === "image")
  ) {
    return (
      <ImageBlockOverlay
        key={block.id}
        block={block}
        canMoveUp={canMoveUp}
        canMoveDown={canMoveDown}
        floatPlacement={floatPlacement}
        onUpdateLatex={(nextRaw) => onPatch(block, nextRaw)}
        onMove={(dir) => onMove(block, dir)}
        onJumpToCode={jumpToCode}
      />
    );
  }

  const editable = block.editable && !NON_EDITABLE_KINDS.includes(block.kind);
  return (
    <div
      data-block-id={block.id}
      onClick={(e) => {
        e.stopPropagation();
        if (editable) {
          if (block.kind === "figure" || block.kind === "image") {
            onSelect(block);
          } else {
            onEdit(block);
          }
        } else {
          // A click on a jump-only block must say so: silence here reads
          // as a broken edit mode (the cover and the tables are the first
          // things anyone tries to click).
          onNotice(block);
        }
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        jumpToCode();
      }}
      className={`group relative rounded-sm px-1 -mx-1 ${
        editable ? "cursor-pointer hover:bg-sky-50/70 hover:outline hover:outline-1 hover:outline-sky-300" : "cursor-default"
      } ${isSelected ? "outline outline-1 outline-[#642b33] bg-rose-50/40" : ""} ${notice ? "outline outline-1 outline-amber-400 bg-amber-50/60" : ""}`}
    >
      <div dangerouslySetInnerHTML={{ __html: block.html }} />
      {notice && (
        <div className="print:hidden mt-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-1 font-sans text-[11px] leading-5 text-amber-800">
          {notice}
        </div>
      )}
    </div>
  );
}

function StructuredPageView({
  page,
  pageCount,
  selectedBlockId,
  editingBlockId,
  floatPlacement,
  readOnly,
  notice,
  canMove,
  onSelect,
  onEdit,
  onJump,
  onPatch,
  onMove,
  onCancelEdit,
  onNotice,
  onInsertAfter,
  style,
}: {
  page: PreviewPage;
  pageCount: number;
  selectedBlockId: string | null;
  editingBlockId: string | null;
  floatPlacement: "H" | "htbp";
  readOnly?: boolean;
  notice: { blockId: string; text: string } | null;
  canMove: (block: PreviewBlock) => { up: boolean; down: boolean };
  onSelect: (block: PreviewBlock) => void;
  onEdit: (block: PreviewBlock) => void;
  onJump: (block: PreviewBlock) => void;
  onPatch: (block: PreviewBlock, nextRaw: string) => void;
  onMove: (block: PreviewBlock, dir: "up" | "down") => void;
  onCancelEdit: () => void;
  onNotice: (block: PreviewBlock) => void;
  onInsertAfter: (block: PreviewBlock) => void;
  /** Typography (font size / family / line spacing) from the toolbar. */
  style?: React.CSSProperties;
}) {
  return (
    <article
      style={style}
      className="bg-white text-zinc-900 rounded-sm shadow-2xl print:shadow-none px-[121px] pt-[94px] pb-[94px] w-[794px] min-w-[794px] min-h-[1123px] shrink-0 relative flex flex-col print:break-after-page overflow-hidden print:overflow-visible"
    >
      <div className="prose prose-sm max-w-none">
        {page.blocks.map((block) => {
          const mv = canMove(block);
          return (
            <div key={block.id}>
              <BlockView
                block={block}
                isSelected={selectedBlockId === block.id}
                isEditing={editingBlockId === block.id}
                canMoveUp={mv.up}
                canMoveDown={mv.down}
                floatPlacement={floatPlacement}
                readOnly={readOnly}
                notice={notice?.blockId === block.id ? notice.text : null}
                onSelect={onSelect}
                onEdit={onEdit}
                onJump={onJump}
                onPatch={onPatch}
                onMove={onMove}
                onCancelEdit={onCancelEdit}
                onNotice={onNotice}
              />
              {/* Insert-after control between blocks (edit mode only). */}
              {!readOnly && (
                <div className="print:hidden group/insert relative flex justify-center py-0.5">
                  <button
                    type="button"
                    aria-label="Chèn đoạn văn mới"
                    onClick={(e) => {
                      e.stopPropagation();
                      onInsertAfter(block);
                    }}
                    className="flex h-4 w-4 items-center justify-center rounded-full bg-[#642b33] text-white opacity-0 shadow transition group-hover/insert:opacity-100"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      <footer className="absolute bottom-[34px] left-[121px] right-[121px] flex items-center justify-end text-[11px] text-zinc-400 font-sans print:text-zinc-500">
        <span>
          Trang {page.pageNumber} / {pageCount}
        </span>
      </footer>
    </article>
  );
}

export function PreviewPane({  mainFile,
  projectId,
  filesVersion,
  activePath,
  isActiveBinary,
  assetUrlMap,
  textFilesMap,
  widthPct,
  onJumpToFile,
  onJumpToSource,
  onPatchFile,
  onCompilePdf,
  pdfCompileStatus,
  compiledPdfUrl,
  compiledPdfFilename,
  highlightModeToggle,
}: PreviewPaneProps) {
  const [activeTab, setActiveTab] = useState<"pdf" | "realpdf" | "errors">("pdf");
  useEffect(() => {
    if (compiledPdfUrl) {
      setActiveTab("realpdf");
    }
  }, [compiledPdfUrl]);
  const [zoom, setZoom] = useState<number>(80);
  // Zoom so the A4 page (794px at 100%) fits the scroll container's
  // visible width, minus the p-6 padding (24px each side). Used by the
  // "Vừa trang" button and once when the preview first renders, so the
  // page fills the pane instead of overflowing it at a fixed 80%.
  const fitZoomToWidth = () => {
    const el = scrollRef.current;
    if (!el) return;
    const avail = el.clientWidth - 48;
    if (avail <= 0) return;
    setZoom(Math.max(40, Math.min(180, Math.floor((avail / 794) * 100))));
  };
  // Preview typography (font / size / line spacing). Default = the template
  // class's own setting (Pagella 11pt, \linespread 1.2) so the preview
  // matches the compiled PDF; "Chuẩn" switches to the Vietnamese standard
  // report format (Times New Roman 13pt, 1.5). Changing these re-parses
  // and re-paginates (the weights scale with the metrics), so the page
  // breaks follow the new sizes instead of staying stale.
  const [typography, setTypography] = useState<PreviewTypography>(DEFAULT_TYPOGRAPHY);
  const [fontFamily, setFontFamily] = useState<"palatino" | "times">("palatino");
  // "Biên dịch lại" forces a fresh parse + paginate from the current files
  // (the useMemo below depends on it), for when the preview ever looks
  // stale after an edit or a size change.
  const [compileNonce, setCompileNonce] = useState(0);
  // The preview only re-compiles on an explicit trigger (below) — never
  // on a keystroke — so typing LaTeX does not re-parse a 68-page
  // document on every key. This state remembers the file map the preview
  // was last compiled from; when the live map is a different object,
  // the preview is stale and the banner offers a re-compile.
  const [compiledMap, setCompiledMap] = useState(textFilesMap);
  const scrollRef = useRef<HTMLDivElement>(null);
  const zoomInnerRef = useRef<HTMLDivElement>(null);
  // Unscaled (layout) size of the zoomed content, measured so the outer
  // wrapper can reserve the scaled size for the scrollbar. offsetWidth /
  // offsetHeight ignore the transform, which is exactly the layout size.
  const [zoomContentSize, setZoomContentSize] = useState({ w: 0, h: 0 });
  const [mode, setMode] = useState<"view" | "edit">("edit");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);
  const [editingBlockId, setEditingBlockId] = useState<string | null>(null);
  const [staleNotice, setStaleNotice] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (settingsOpen) {
          setSettingsOpen(false);
        } else if (editingBlockId) {
          setEditingBlockId(null);
        } else if (selectedBlockId) {
          setSelectedBlockId(null);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [settingsOpen, editingBlockId, selectedBlockId]);
  // Hint shown under a jump-only block (table/cover/math/toc) clicked in
  // edit mode, so the click visibly does something instead of looking dead.
  const [notice, setNotice] = useState<{ blockId: string; text: string } | null>(null);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showNotice = (block: PreviewBlock) => {
    setNotice({ blockId: block.id, text: nonEditableHint(block.kind) });
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => setNotice(null), 2500);
  };

  useEffect(
    () => () => {
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    },
    []
  );

  // Ctrl + lăn chuột trên vùng preview chỉ zoom bản xem trước (40–180%),
  // không zoom cả trang web: trình duyệt chỉ chặn được zoom khi listener
  // là non-passive, nên phải gắn bằng addEventListener thay vì onWheel
  // (React gắn wheel ở root dạng passive, preventDefault sẽ không ăn).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || activeTab !== "pdf") return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      setZoom((z) =>
        Math.min(180, Math.max(40, z + (e.deltaY < 0 ? 10 : -10)))
      );
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [activeTab]);

  const handlePreviewClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const anchor = (e.target as HTMLElement).closest('a[href^="#toc-heading-"]');
    if (!anchor) return;
    e.preventDefault();
    const id = anchor.getAttribute("href")?.slice(1);
    if (!id || !scrollRef.current) return;
    const target = scrollRef.current.querySelector(`#${CSS.escape(id)}`);
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const mainContent = textFilesMap[mainFile] ?? "";
  const mainContentReady = mainContent ? "ready" : "empty";

  const pages = useMemo(() => {
    if (!mainContent) return [];
    return renderLatexPages(mainContent, assetUrlMap, textFilesMap);
    // Only re-compile on an explicit trigger (compileNonce), a file
    // switch (mainFile), a project switch (projectId), the new files
    // arriving (filesVersion), or the main content first arriving
    // (mainContentReady): typing in the editor must not re-parse the
    // whole document on every keystroke. The live values are read here
    // at compile time, so the nonce bump always sees the newest files.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mainFile, compileNonce, projectId, filesVersion, mainContentReady]);

  // Both modes render the source-mapped pages (Task 1): view mode is
  // read-only with double-click jump, edit mode adds the editors/overlays.
  // The legacy renderLatexPages output is kept as a fallback if the
  // structured parser ever produces nothing.
  const structuredPages = useMemo(() => {
    if (!mainContent) return [];
    return renderStructuredPreview(mainFile, mainContent, assetUrlMap, textFilesMap, typography);
    // Only re-compile on an explicit trigger (compileNonce), a file
    // switch (mainFile), a project switch (projectId), the new files
    // arriving (filesVersion), or the main content first arriving
    // (mainContentReady): typing in the editor must not re-parse the
    // whole document on every keystroke, and the "Biên dịch lại" button
    // is the trigger that makes the preview catch up. The live values
    // are read here at compile time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mainFile, compileNonce, projectId, filesVersion, mainContentReady]);

  const didAutoFitRef = useRef(false);
  useEffect(() => {
    if (didAutoFitRef.current || structuredPages.length === 0) return;
    didAutoFitRef.current = true;
    fitZoomToWidth();
  }, [structuredPages.length]);

  // After a compile (or a file switch), remember the file map that was
  // compiled, so the stale banner below can compare against the live map.
  // This is the documented "adjust state during render" pattern: when
  // the compile trigger changes, record the map that is being compiled
  // from, so the banner clears on the same render the preview updates.
  const [prevCompileKey, setPrevCompileKey] = useState("");
  const compileKey = `${projectId ?? ""}#${mainFile}#${compileNonce}#${filesVersion ?? 0}#${mainContentReady}`;
  if (prevCompileKey !== compileKey) {
    setPrevCompileKey(compileKey);
    setCompiledMap(textFilesMap);
  }
  const isPreviewStale = textFilesMap !== compiledMap;

  useEffect(() => {
    const el = zoomInnerRef.current;
    if (!el) return;
    const measure = () =>
      setZoomContentSize((prev) =>
        prev.w === el.offsetWidth && prev.h === el.offsetHeight
          ? prev
          : { w: el.offsetWidth, h: el.offsetHeight }
      );
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [structuredPages, pages, activeTab]);

  const allStructuredBlocks = useMemo(
    () => structuredPages.flatMap((p) => p.blocks),
    [structuredPages]
  );

  const typographyStyle = useMemo(
    () =>
      ({
        fontSize: `${typography.fontSizePt}pt`,
        fontFamily:
          fontFamily === "times"
            ? "'Times New Roman', Times, serif"
            : "'Palatino Linotype', 'Book Antiqua', Palatino, 'Times New Roman', Times, serif",
        "--preview-leading": String(typography.lineSpacing),
      }) as React.CSSProperties,
    [typography, fontFamily]
  );

  // \usepackage{float} lives in the main file's preamble: only then is [H]
  // a valid figure placement; otherwise the safe default is [htbp].
  const floatPlacement: "H" | "htbp" = useMemo(
    () =>
      /\\usepackage(\[[^\]]*\])?\{[^}]*\bfloat\b[^}]*\}/.test(mainContent)
        ? "H"
        : "htbp",
    [mainContent]
  );

  const canMove = (block: PreviewBlock): { up: boolean; down: boolean } => {
    const siblings = allStructuredBlocks.filter(
      (b) => b.source.file === block.source.file
    );
    const idx = siblings.indexOf(block);
    const prev = siblings[idx - 1];
    const next = siblings[idx + 1];
    const movable = (b: PreviewBlock | undefined) =>
      !!b && b.editable && !HEADING_KINDS.includes(b.kind);
    return {
      up: movable(block) && movable(prev),
      down: movable(block) && movable(next),
    };
  };

  const handleJump = (block: PreviewBlock) => {
    onJumpToSource?.(block.source.file, block.source.startLine);
  };

  const commitBlockPatch = async (block: PreviewBlock, nextRaw: string) => {
    const current = textFilesMap[block.source.file];
    if (current === undefined || !onPatchFile) return;
    // Every patch goes through patchSourceSlice with the expected raw slice:
    // if the file changed since this preview was rendered, refuse instead of
    // cutting the wrong code.
    const next = patchSourceSlice(current, block.source, block.rawLatex, nextRaw);
    if (next === null) {
      setStaleNotice(
        `Khối ở ${block.source.file}:${block.source.startLine} đã đổi trong editor sau khi preview render — không ghi đè. Hãy bấm lại vào khối để lấy bản mới rồi sửa tiếp.`
      );
      return;
    }
    setStaleNotice(null);
    setEditingBlockId(null);
    await onPatchFile(block.source.file, next);
    // The file changed: re-compile so the saved edit shows at once.
    setCompileNonce((n) => n + 1);
  };

  const handleMoveBlock = async (block: PreviewBlock, dir: "up" | "down") => {
    const current = textFilesMap[block.source.file];
    if (current === undefined || !onPatchFile) return;
    const fileBlocks = allStructuredBlocks.filter(
      (b) => b.source.file === block.source.file && !b.source.synthetic
    );
    const next = moveBlockWithinFile(current, fileBlocks, block.id, dir);
    if (next === null) return;
    await onPatchFile(block.source.file, next);
    setCompileNonce((n) => n + 1);
  };

  const handleInsertAfter = async (block: PreviewBlock) => {
    const current = textFilesMap[block.source.file];
    if (current === undefined || !onPatchFile) return;
    const next = insertAfterSourceSpan(
      current,
      block.source,
      buildBlockLatex("paragraph", "Đoạn văn mới.")
    );
    await onPatchFile(block.source.file, next);
    setCompileNonce((n) => n + 1);
  };

  const diagnostics = useMemo(() => {
    const assetPaths = new Set(Object.keys(assetUrlMap));
    return analyzeLatexProject(mainFile, textFilesMap, assetPaths);
  }, [mainFile, textFilesMap, assetUrlMap]);

  const errorCount = diagnostics.filter((d) => d.severity === "error").length;
  const warningCount = diagnostics.filter((d) => d.severity === "warning").length;

  const binaryUrl = activePath ? assetUrlMap[activePath] : undefined;
  const isImageFile = activePath
    ? /\.(png|jpg|jpeg|gif|svg|webp)$/i.test(activePath)
    : false;

  return (
    <section
      style={widthPct !== undefined ? { width: `${widthPct}%` } : undefined}
      className="w-[45%] min-w-[360px] print:w-full print:border-0 print:h-auto print:overflow-visible bg-[#181a22] border-l border-white/8 flex flex-col h-full shrink-0"
    >
      <div className="print:hidden bg-[#101218] border-b border-white/8 shrink-0 relative">
        <div className="min-h-9 px-2.5 py-1 flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex items-center gap-1 min-w-0">
          <button
            type="button"
            onClick={() => setActiveTab("pdf")}
            className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-xs font-medium transition min-w-0 ${
              activeTab === "pdf"
                ? "bg-indigo-500/15 text-indigo-200 border border-indigo-400/30"
                : "text-zinc-400 hover:text-zinc-200 hover:bg-white/5 border border-transparent"
            }`}
          >
            <FileText className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
            <span className="truncate max-w-[140px]">
              {mainFile} ({structuredPages.length > 0 ? structuredPages.length : pages.length})
            </span>
          </button>

          {compiledPdfUrl && (
            <button
              type="button"
              onClick={() => setActiveTab("realpdf")}
              className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-xs font-medium transition shrink-0 ${
                activeTab === "realpdf"
                  ? "bg-emerald-500/20 text-emerald-200 border border-emerald-400/40"
                  : "text-zinc-400 hover:text-zinc-200 hover:bg-white/5 border border-transparent"
              }`}
            >
              <FileText className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>PDF thật</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setActiveTab("errors")}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium transition shrink-0 ${
              activeTab === "errors"
                ? "bg-white/10 text-white border border-white/15"
                : "text-zinc-400 hover:text-zinc-200 hover:bg-white/5 border border-transparent"
            }`}
          >
            {errorCount > 0 ? (
              <AlertCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />
            ) : warningCount > 0 ? (
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            )}
            <span className="font-mono text-[11px]">{diagnostics.length}</span>
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {activeTab === "pdf" && (
            <>
              <div
                className={`inline-flex items-center bg-white/5 border rounded-md p-0.5 text-zinc-200 ${
                  highlightModeToggle
                    ? "border-amber-400 ring-2 ring-amber-400"
                    : "border-white/10"
                }`}
              >
                <button
                  type="button"
                  aria-label="Chế độ xem"
                  onClick={() => {
                    setNotice(null);
                    setMode("view");
                  }}
                  className={`p-1 rounded ${
                    mode === "view" ? "bg-white/15 text-white" : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <Eye className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Chế độ chỉnh sửa"
                  onClick={() => {
                    setNotice(null);
                    setMode("edit");
                  }}
                  className={`p-1 rounded ${
                    mode === "edit" ? "bg-[#642b33] text-white" : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="inline-flex items-center bg-white/5 border border-white/10 rounded-md px-0.5 py-0.5 text-[11px] text-zinc-200">
                <button
                  type="button"
                  aria-label="Thu nhỏ"
                  onClick={() => setZoom((z) => Math.max(40, z - 10))}
                  className="p-1 hover:text-white"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Đặt 100%"
                  onClick={() => setZoom(100)}
                  className="px-1 font-mono text-[11px] hover:text-white"
                >
                  {zoom}%
                </button>
                <button
                  type="button"
                  aria-label="Vừa trang"
                  onClick={fitZoomToWidth}
                  className="p-1 hover:text-white"
                >
                  <Maximize2 className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  aria-label="Phóng to"
                  onClick={() => setZoom((z) => Math.min(180, z + 10))}
                  className="p-1 hover:text-white"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
              </div>
              <button
                type="button"
                aria-label="Làm mới xem trước"
                onClick={() => setCompileNonce((n) => n + 1)}
                className="p-1.5 rounded-md bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-400/30 text-indigo-200 transition shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                aria-label="Cài đặt hiển thị"
                onClick={() => setSettingsOpen((o) => !o)}
                className={`p-1.5 rounded-md border transition shrink-0 ${
                  settingsOpen
                    ? "bg-white/15 border-white/25 text-white"
                    : "bg-white/5 hover:bg-white/10 border-white/10 text-zinc-300"
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
              </button>
            </>
          )}

          <button
            type="button"
            aria-label="In hoặc lưu PDF"
            onClick={() => window.print()}
            className="p-1.5 rounded-md bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-200 transition shrink-0"
          >
            <Printer className="w-3.5 h-3.5 text-indigo-300" />
          </button>

          {onCompilePdf && (
            <button
              type="button"
              aria-label="Biên dịch PDF thật"
              title="Biên dịch PDF thật"
              onClick={onCompilePdf}
              disabled={pdfCompileStatus?.state === "compiling"}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/30 text-emerald-200 text-[11px] font-medium transition shrink-0 disabled:opacity-50"
            >
              {pdfCompileStatus?.state === "compiling" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span className="hidden sm:inline">Biên dịch PDF</span>
            </button>
          )}

          {compiledPdfUrl && (
            <a
              href={compiledPdfUrl}
              download={compiledPdfFilename || "document.pdf"}
              aria-label="Tải PDF về máy"
              title="Tải PDF về máy"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/40 text-indigo-200 text-[11px] font-medium transition shrink-0"
            >
              <FileDown className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Tải PDF</span>
            </a>
          )}
        </div>
        </div>
        {pdfCompileStatus && pdfCompileStatus.state !== "idle" && (
          <div
            className={`px-3 py-1 text-[11px] border-t flex items-center justify-between gap-2 ${
              pdfCompileStatus.state === "error"
                ? "text-red-300 border-red-400/20 bg-red-500/10"
                : pdfCompileStatus.state === "done"
                  ? "text-emerald-300 border-emerald-400/20 bg-emerald-500/10"
                  : "text-zinc-300 border-white/10 bg-white/5"
            }`}
          >
            <span className="truncate">{pdfCompileStatus.message}</span>
            {(pdfCompileStatus.log || (pdfCompileStatus.diagnostics?.length ?? 0) > 0) && (
              <button
                type="button"
                onClick={() => setActiveTab("errors")}
                className="shrink-0 px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-white text-[10px] font-medium transition"
              >
                Xem log
              </button>
            )}
          </div>
        )}

        {activeTab === "pdf" && settingsOpen && (
          <div className="absolute right-2.5 top-10 z-30 w-64 rounded-xl bg-[#141720] border border-white/15 shadow-2xl p-3 space-y-3 text-xs text-zinc-200">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-zinc-100">Cài đặt hiển thị</span>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="p-1 rounded hover:bg-white/10 text-zinc-400 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="space-y-2">
              <label className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                <span>Phông chữ</span>
                <select
                  value={fontFamily}
                  onChange={(e) => { setFontFamily(e.target.value as "palatino" | "times"); setCompileNonce((n) => n + 1); }}
                  className="bg-[#0d1017] border border-white/10 rounded px-2 py-1 text-[11px] text-zinc-100 outline-none"
                >
                  <option value="palatino">Pagella</option>
                  <option value="times">Times New Roman</option>
                </select>
              </label>

              <label className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                <span>Cỡ chữ</span>
                <select
                  value={typography.fontSizePt}
                  onChange={(e) => {
                    setTypography((t) => ({ ...t, fontSizePt: Number(e.target.value) }));
                    setCompileNonce((n) => n + 1);
                  }}
                  className="bg-[#0d1017] border border-white/10 rounded px-2 py-1 text-[11px] text-zinc-100 outline-none"
                >
                  {[11, 12, 13, 14].map((pt) => (
                    <option key={pt} value={pt}>
                      {pt}pt
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                <span>Giãn dòng</span>
                <select
                  value={typography.lineSpacing}
                  onChange={(e) => {
                    setTypography((t) => ({ ...t, lineSpacing: Number(e.target.value) }));
                    setCompileNonce((n) => n + 1);
                  }}
                  className="bg-[#0d1017] border border-white/10 rounded px-2 py-1 text-[11px] text-zinc-100 outline-none"
                >
                  {[1.0, 1.2, 1.5, 2.0].map((sp) => (
                    <option key={sp} value={sp}>
                      {sp}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="flex items-center gap-1.5 pt-1 border-t border-white/10">
              <button
                type="button"
                onClick={() => {
                  setTypography(STANDARD_TYPOGRAPHY);
                  setFontFamily("times");
                  setCompileNonce((n) => n + 1);
                }}
                className="flex-1 py-1 rounded-md bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-400/30 text-[11px] text-indigo-200"
              >
                Chuẩn
              </button>
              <button
                type="button"
                onClick={() => {
                  setTypography(DEFAULT_TYPOGRAPHY);
                  setFontFamily("palatino");
                  setCompileNonce((n) => n + 1);
                }}
                className="flex-1 py-1 rounded-md bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-zinc-300"
              >
                Theo mẫu
              </button>
            </div>
          </div>
        )}
      </div>

      <div
        ref={scrollRef}
        onClick={handlePreviewClick}
        className={`flex-1 overflow-auto print:overflow-visible print:h-auto ${
          activeTab === "realpdf" ? "p-0" : "p-6"
        } print:p-0 bg-[#181a22] print:bg-white`}
      >
        {activeTab === "realpdf" && compiledPdfUrl ? (
          <iframe
            src={compiledPdfUrl}
            title="Compiled PDF Preview"
            className="w-full h-full border-0 bg-white"
          />
        ) : activeTab === "errors" ? (
          <div className="max-w-2xl mx-auto space-y-2">
            {pdfCompileStatus?.diagnostics && pdfCompileStatus.diagnostics.length > 0 && (
              <div className="space-y-2 mb-4">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  Lỗi / Cảnh báo từ trình biên dịch TeX ({pdfCompileStatus.diagnostics.length})
                </div>
                {pdfCompileStatus.diagnostics.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => onJumpToFile(d.file)}
                    className="w-full text-left bg-[#101218] hover:bg-[#151822] border border-white/10 rounded-lg p-3 flex items-start gap-2.5 transition"
                  >
                    {d.severity === "error" ? (
                      <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-mono text-sky-300 truncate">{d.file}</span>
                        {d.line > 0 && (
                          <span className="text-zinc-500 shrink-0">Dòng {d.line}</span>
                        )}
                      </div>
                      <p className="text-xs text-zinc-200 mt-1">{d.message}</p>
                    </div>
                  </button>
                ))}
              </div>
            )}
            {diagnostics.length === 0 ? (
              !pdfCompileStatus?.diagnostics?.length && (
                <div className="bg-[#101218] border border-emerald-500/20 rounded-xl p-6 text-center space-y-2">
                  <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto" />
                  <p className="text-sm font-medium text-emerald-200">
                    Không phát hiện lỗi biên dịch cấu trúc!
                  </p>
                  <p className="text-xs text-zinc-400">
                    Mọi đường dẫn \include, hình ảnh \includegraphics, môi trường và dấu ngoặc đều hợp lệ.
                  </p>
                </div>
              )
            ) : (
              diagnostics.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => onJumpToFile(d.file)}
                  className="w-full text-left bg-[#101218] hover:bg-[#151822] border border-white/10 rounded-lg p-3 flex items-start gap-2.5 transition"
                >
                  {d.severity === "error" ? (
                    <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-mono text-sky-300 truncate">
                        {d.file}
                      </span>
                      <span className="text-zinc-500 shrink-0">
                        Dòng {d.line}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-200 mt-1">{d.message}</p>
                  </div>
                </button>
              ))
            )}
            {pdfCompileStatus?.log && (
              <div className="mt-4 bg-[#0d0f14] border border-white/10 rounded-lg overflow-hidden">
                <div className="px-3 py-2 border-b border-white/8 flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                    TeX Compiler Log
                  </span>
                  <button
                    type="button"
                    onClick={() => navigator.clipboard?.writeText(pdfCompileStatus.log ?? "")}
                    className="px-2 py-0.5 rounded bg-white/8 hover:bg-white/15 text-[11px] text-zinc-200 transition"
                  >
                    Sao chép log
                  </button>
                </div>
                <pre className="p-3 text-[11px] font-mono text-zinc-300 max-h-[420px] overflow-auto whitespace-pre-wrap break-words leading-relaxed">
                  {pdfCompileStatus.log}
                </pre>
              </div>
            )}
          </div>
        ) : isActiveBinary && activePath ? (
          <div className="bg-white rounded-sm shadow-2xl p-8 max-w-[794px] mx-auto flex flex-col items-center justify-center min-h-[400px] gap-3">
            <div className="flex items-center gap-2 text-xs text-zinc-500">
              <ImageIcon className="w-3.5 h-3.5 text-emerald-600" />
              <span className="font-mono">{activePath}</span>
            </div>
            {isImageFile && binaryUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={binaryUrl}
                alt={activePath}
                className="max-w-full max-h-[70vh] rounded border border-zinc-200"
              />
            ) : (
              <p className="text-xs text-zinc-500">
                Tệp nhị phân ({activePath}) — được đóng gói nguyên vẹn khi xuất .zip.
              </p>
            )}
          </div>
        ) : structuredPages.length === 0 && pages.length === 0 ? (
          <div className="h-full flex items-center justify-center text-xs text-zinc-500">
            Chưa có nội dung trong {mainFile}.
          </div>
        ) : (
          <div
            className="preview-zoom-outer w-fit mx-auto print:w-auto print:h-auto"
            style={
              zoomContentSize.h > 0
                ? {
                    width: Math.ceil((zoomContentSize.w * zoom) / 100),
                    height: Math.ceil((zoomContentSize.h * zoom) / 100),
                  }
                : undefined
            }
          >
          <div
            ref={zoomInnerRef}
            style={{
              transform: `scale(${zoom / 100})`,
              transformOrigin: "top left",
            }}
            className="preview-zoom space-y-6 print:space-y-0 min-w-[794px] w-fit"
            onClick={() => {
              setSelectedBlockId(null);
            }}
          >
            {staleNotice && (
              <div className="print:hidden sticky top-0 z-20 flex items-start gap-2 rounded-lg border border-amber-400/40 bg-amber-500/15 px-3 py-2 text-xs text-amber-100">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-300" />
                <span className="flex-1">{staleNotice}</span>
                <button
                  type="button"
                  onClick={() => setStaleNotice(null)}
                  className="shrink-0 rounded px-1.5 py-0.5 hover:bg-white/10"
                >
                  Đóng
                </button>
              </div>
            )}
            {isPreviewStale && !staleNotice && (
              <div className="print:hidden sticky top-0 z-20 flex items-center gap-2 rounded-lg border border-sky-400/40 bg-sky-500/15 px-3 py-2 text-xs text-sky-100">
                <AlertTriangle className="h-4 w-4 shrink-0 text-sky-300" />
                <span className="flex-1">
                  File LaTeX đã đổi — preview đang hiển thị bản trước khi sửa.
                </span>
                <button
                  type="button"
                  onClick={() => setCompileNonce((n) => n + 1)}
                  className="shrink-0 rounded bg-sky-500 px-2 py-0.5 font-medium text-white hover:bg-sky-400"
                >
                  Biên dịch lại
                </button>
              </div>
            )}
            {structuredPages.length > 0 ? (
              structuredPages.map((page) => (
                <StructuredPageView
                  key={page.pageNumber}
                  page={page}
                  pageCount={structuredPages.length}
                  selectedBlockId={selectedBlockId}
                  editingBlockId={editingBlockId}
                  floatPlacement={floatPlacement}
                  readOnly={mode === "view"}
                  notice={notice}
                  canMove={canMove}
                  onSelect={(block) => {
                    setNotice(null);
                    setSelectedBlockId(block.id);
                    setEditingBlockId(null);
                  }}
                  onEdit={(block) => {
                    setNotice(null);
                    setEditingBlockId(block.id);
                    setSelectedBlockId(block.id);
                  }}
                  onJump={handleJump}
                  onPatch={commitBlockPatch}
                  onMove={handleMoveBlock}
                  onCancelEdit={() => setEditingBlockId(null)}
                  onNotice={showNotice}
                  onInsertAfter={handleInsertAfter}
                  style={typographyStyle}
                />
              ))
            ) : (
              // Fallback: structured parser produced nothing (should not
              // happen) — keep showing the legacy rendering.
              pages.map((pageHtml, idx) => (
                <PreviewPageView
                  key={idx}
                  pageHtml={pageHtml}
                  pageNumber={idx + 1}
                  pageCount={pages.length}
                  style={typographyStyle}
                />
              ))
            )}
          </div>
          </div>
        )}
      </div>
    </section>
  );
}
