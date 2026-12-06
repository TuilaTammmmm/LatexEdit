"use client";

import React, { useEffect, useState } from "react";
import { FileUp, Merge, X, Sparkles, AlertTriangle, ChevronDown, ChevronRight } from "lucide-react";
import { parseDocx, buildSectionsFromBlocks, type ParsedDocx, type DocxCoverMetadata, type RawDocxBlock } from "@/lib/docx/parser";
import {
  applySplitPlan,
  buildSmartSplitPlan,
  DEFAULT_VARIABLES,
  type MissingTemplateSlot,
  type SplitSectionItem,
  type TemplateInspection,
  type VariablesData,
} from "@/lib/splitter";
import type { TemplateRecord, VirtualFileInput } from "@/lib/types";

interface ImportDocxModalProps {
  open: boolean;
  templates: TemplateRecord[];
  activeTemplate?: TemplateRecord;
  onClose: () => void;
  onConfirmImport: (payload: {
    projectName: string;
    files: VirtualFileInput[];
    mainFile: string;
    templateId?: string;
  }) => Promise<void>;
}

type LeftFilter = "headers" | "short" | "all";
type RightPaneOverride = Partial<
  Pick<SplitSectionItem, "included" | "targetPath" | "kind">
>;

/** Stable key for a split item across re-splits (its first raw block). */
function rightPaneKey(item: SplitSectionItem): string {
  return item.startBlockIndex !== undefined
    ? `b${item.startBlockIndex}`
    : item.id;
}

/** Effective heading level of a raw paragraph block (override wins). */
function effectiveLevel(
  block: Extract<RawDocxBlock, { type: "paragraph" }>,
  headingOverrides: Record<number, 0 | 1 | 2 | 3>
): 0 | 1 | 2 | 3 {
  const ov = headingOverrides[block.blockIndex];
  if (ov !== undefined) return ov;
  return block.confidence === "certain" ? block.suggestedLevel : 0;
}

export function ImportDocxModal({
  open,
  templates,
  activeTemplate,
  onClose,
  onConfirmImport,
}: ImportDocxModalProps) {
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(
    activeTemplate?.id ?? ""
  );
  const [projectName, setProjectName] = useState<string>("Báo cáo mới");
  const [parsed, setParsed] = useState<ParsedDocx | null>(null);
  const [splitItems, setSplitItems] = useState<SplitSectionItem[]>([]);
  const [missingSlots, setMissingSlots] = useState<MissingTemplateSlot[]>([]);
  const [inspection, setInspection] = useState<TemplateInspection | undefined>(
    undefined
  );
  const [headingOverrides, setHeadingOverrides] = useState<
    Record<number, 0 | 1 | 2 | 3>
  >({});
  const [rightPaneOverrides, setRightPaneOverrides] = useState<
    Record<string, RightPaneOverride>
  >({});
  const [variables, setVariables] = useState<VariablesData>(DEFAULT_VARIABLES);
  const [dirtyVarFields, setDirtyVarFields] = useState<Record<string, boolean>>(
    {}
  );
  const [activeTab, setActiveTab] = useState<"sections" | "variables">("sections");
  const [leftFilter, setLeftFilter] = useState<LeftFilter>("headers");
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [standaloneMode, setStandaloneMode] = useState<"auto" | "report" | "article">(
    "auto"
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const chosenTemplate = templates.find((t) => t.id === selectedTemplateId);

  /** Cover metadata -> Variables form, skipping fields the user edited. */
  const applyMetadata = (
    v: VariablesData,
    m: DocxCoverMetadata,
    dirty: Record<string, boolean>
  ): VariablesData => {
    const next = { ...v };
    if (m.title && !dirty.title) next.title = m.title;
    if (m.subtitle && !dirty.subtitle) next.subtitle = m.subtitle;
    if (m.authors?.length && !dirty.authors) next.authors = m.authors;
    if (m.supervisor && !dirty.supervisor) next.supervisor = m.supervisor;
    if (m.course && !dirty.course) next.course = m.course;
    if (m.degree && !dirty.degree) next.degree = m.degree;
    if (m.date && !dirty.date) next.date = m.date;
    if (m.departmentLine && !dirty.department) {
      const numMatch = m.departmentLine.match(/(\d+)\s*$/);
      if (numMatch && !next.department.endsWith(numMatch[1])) {
        next.department = `${next.department} ${numMatch[1]}`;
      }
    }
    return next;
  };

  const applyRightPaneOverrides = (
    items: SplitSectionItem[],
    overrides: Record<string, RightPaneOverride>
  ): SplitSectionItem[] =>
    items.map((item) => {
      const ov = overrides[rightPaneKey(item)];
      return ov ? { ...item, ...ov } : item;
    });

  /**
   * Re-partition from heading overrides and rebuild the split plan, keeping
   * right-pane customizations (keyed by startBlockIndex) and refreshing
   * cover variables the user has not edited. Pure in-memory work: the
   * .docx ZIP is never re-read.
   */
  const recomputeFromOverrides = (
    nextHeadingOverrides: Record<number, 0 | 1 | 2 | 3>,
    nextTemplate: TemplateRecord | undefined,
    nextRightOverrides: Record<string, RightPaneOverride> = rightPaneOverrides
  ) => {
    if (!parsed) return;
    const { sections, metadata } = buildSectionsFromBlocks(
      parsed.rawBlocks,
      nextHeadingOverrides
    );
    if (metadata) {
      setVariables((v) => applyMetadata(v, metadata, dirtyVarFields));
    }
    const plan = buildSmartSplitPlan({ ...parsed, sections }, nextTemplate);
    setSplitItems(applyRightPaneOverrides(plan.items, nextRightOverrides));
    setMissingSlots(plan.missingSlots);
    setInspection(plan.inspection);
  };

  const handleFileSelected = async (file: File) => {
    setError(null);
    setLoading(true);
    try {
      const buffer = await file.arrayBuffer();
      const result = await parseDocx(buffer);
      setParsed(result);
      setProjectName(file.name.replace(/\.docx$/i, "") || "Báo cáo mới");
      setHeadingOverrides({});
      setRightPaneOverrides({});
      setSelectedItemId(null);
      setStandaloneMode("auto");
      const plan = buildSmartSplitPlan(result, chosenTemplate);
      setSplitItems(plan.items);
      setMissingSlots(plan.missingSlots);
      setInspection(plan.inspection);
      // Pre-fill the cover form from the Word cover page when the document
      // has one (title, author + student ID, supervisor, course, class).
      // Everything stays editable — this only replaces the placeholders.
      if (result.metadata) {
        setVariables((v) => applyMetadata(v, result.metadata!, {}));
      }
      setDirtyVarFields({});
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Không thể đọc file .docx này."
      );
    } finally {
      setLoading(false);
    }
  };

  const handleTemplateChange = (nextTplId: string) => {
    setSelectedTemplateId(nextTplId);
    if (parsed) {
      const tpl = templates.find((t) => t.id === nextTplId);
      recomputeFromOverrides(headingOverrides, tpl);
    }
  };

  const handleHeadingLevel = (
    blockIndex: number,
    level: 0 | 1 | 2 | 3
  ) => {
    const next = { ...headingOverrides, [blockIndex]: level };
    setHeadingOverrides(next);
    recomputeFromOverrides(next, chosenTemplate);
  };

  const handleRightPaneChange = (
    item: SplitSectionItem,
    patch: RightPaneOverride
  ) => {
    const key = rightPaneKey(item);
    const next = {
      ...rightPaneOverrides,
      [key]: { ...(rightPaneOverrides[key] ?? {}), ...patch },
    };
    setRightPaneOverrides(next);
    setSplitItems((prev) =>
      prev.map((it) => (it.id === item.id ? { ...it, ...patch } : it))
    );
  };

  /** "Gộp lên": demote the section's heading paragraph back to body text. */
  const handleMergeWithPrevious = (item: SplitSectionItem) => {
    if (item.startBlockIndex === undefined) return;
    handleHeadingLevel(item.startBlockIndex, 0);
  };

  const markVarDirty = (field: keyof VariablesData) => {
    setDirtyVarFields((d) => ({ ...d, [field]: true }));
  };

  const handleConfirm = async () => {
    if (!parsed) return;
    setLoading(true);
    try {
      const { files, mainFile } = applySplitPlan(
        splitItems,
        parsed.media,
        variables,
        chosenTemplate,
        { missingSlots, standaloneMode, inspection }
      );
      await onConfirmImport({
        projectName: projectName.trim() || "Báo cáo mới",
        files,
        mainFile,
        templateId: chosenTemplate?.id,
      });
      setParsed(null);
      setSplitItems([]);
      setMissingSlots([]);
      setInspection(undefined);
      setHeadingOverrides({});
      setRightPaneOverrides({});
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Lỗi khi tạo dự án từ Word."
      );
    } finally {
      setLoading(false);
    }
  };

  const paragraphBlocks = (parsed?.rawBlocks ?? []).filter(
    (b): b is Extract<RawDocxBlock, { type: "paragraph" }> =>
      b.type === "paragraph"
  );
  const leftRows = paragraphBlocks.filter((b) => {
    if (leftFilter === "headers") {
      return (
        b.confidence !== "none" || headingOverrides[b.blockIndex] !== undefined
      );
    }
    if (leftFilter === "short") {
      return b.plainText.trim().length > 0 && b.plainText.trim().length <= 100;
    }
    return true;
  });
  const isFlatStandalone =
    !chosenTemplate &&
    splitItems.length === 1 &&
    splitItems[0].title === "Phần mở đầu";

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div
        className={`bg-zinc-900 border border-zinc-700 rounded-xl w-full ${
          parsed && activeTab === "sections" ? "max-w-6xl" : "max-w-4xl"
        } max-h-[90vh] flex flex-col text-zinc-100 shadow-2xl`}
      >
        <div className="px-5 py-3.5 border-b border-zinc-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-indigo-400" />
            <h2 className="font-semibold text-sm">
              Nhập Word (.docx) &amp; Xem trước cấu trúc tách LaTeX
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded hover:bg-zinc-800 text-zinc-400"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto flex-1 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">
                Mẫu cấu trúc (Template)
              </label>
              <select
                value={selectedTemplateId}
                onChange={(e) => handleTemplateChange(e.target.value)}
                className="w-full bg-zinc-950 border border-zinc-700 rounded px-3 py-2 text-xs text-zinc-100"
              >
                <option value="">
                  Không dùng template — Tự tách theo mục Word (main.tex + Chapters/)
                </option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs text-zinc-400 mb-1">
                Tên dự án
              </label>
              <input
                type="text"
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                className="w-full bg-zinc-950 border border-zinc-700 rounded px-3 py-2 text-xs text-zinc-100"
              />
            </div>
          </div>

          <label className="flex flex-col items-center justify-center border-2 border-dashed border-zinc-700 hover:border-indigo-500 rounded-lg p-6 cursor-pointer bg-zinc-950/60 transition">
            <FileUp className="w-6 h-6 text-indigo-400 mb-2" />
            <span className="text-xs font-medium text-zinc-200">
              {parsed
                ? `Đã nạp ${splitItems.length} phần & ${parsed.media.length} hình ảnh — Chọn file .docx khác để thay thế`
                : "Chọn hoặc kéo thả file Word (.docx) vào đây"}
            </span>
            <span className="text-[11px] text-zinc-500 mt-1">
              Xử lý 100% tại trình duyệt, không gửi dữ liệu lên server
            </span>
            <input
              type="file"
              accept=".docx"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleFileSelected(file);
              }}
            />
          </label>

          {error && (
            <div className="flex items-center gap-2 text-xs text-red-300 bg-red-950/50 border border-red-800 rounded px-3 py-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {parsed && (
            <div className="space-y-3">
              <div className="flex items-center gap-2 border-b border-zinc-800">
                <button
                  type="button"
                  onClick={() => setActiveTab("sections")}
                  className={`px-3 py-1.5 text-xs font-medium border-b-2 ${
                    activeTab === "sections"
                      ? "border-indigo-500 text-indigo-300"
                      : "border-transparent text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  Cây tách phần ({splitItems.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("variables")}
                  className={`px-3 py-1.5 text-xs font-medium border-b-2 ${
                    activeTab === "variables"
                      ? "border-indigo-500 text-indigo-300"
                      : "border-transparent text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  Thông tin bìa (Variables.tex)
                </button>
              </div>

              {activeTab === "sections" ? (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  {/* Left pane — Word paragraph outline & header picker */}
                  <div className="space-y-2">
                    <div className="flex flex-wrap gap-1">
                      {(
                        [
                          ["headers", "Headers & Nghi ngờ"],
                          ["short", "Dòng ngắn (≤100)"],
                          ["all", "Tất cả đoạn"],
                        ] as Array<[LeftFilter, string]>
                      ).map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setLeftFilter(key)}
                          className={`px-2 py-1 rounded text-[11px] font-medium ${
                            leftFilter === key
                              ? "bg-indigo-600 text-white"
                              : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700"
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                      <span className="ml-auto text-[11px] text-zinc-500 self-center">
                        {leftRows.length} đoạn
                      </span>
                    </div>
                    <div className="space-y-1.5 max-h-80 overflow-y-auto pr-1">
                      {leftRows.length === 0 && (
                        <p className="text-[11px] text-zinc-500 px-1 py-2">
                          Không có đoạn nào khớp bộ lọc này.
                        </p>
                      )}
                      {leftRows.map((b) => {
                        const level = effectiveLevel(b, headingOverrides);
                        const snippet =
                          b.plainText.trim().length > 120
                            ? `${b.plainText.trim().slice(0, 120)}…`
                            : b.plainText.trim();
                        // The split section this paragraph starts (if any):
                        // show where it goes so the tree and the LaTeX
                        // structure read as one thing instead of two
                        // disconnected panes.
                        const section = splitItems.find(
                          (it) => it.startBlockIndex === b.blockIndex
                        );
                        return (
                          <div
                            key={b.blockIndex}
                            className={`bg-zinc-950 border border-zinc-800 rounded-md px-2.5 py-2 text-xs ${
                              section && !section.included ? "opacity-60" : ""
                            }`}
                          >
                            <div className="text-zinc-200 leading-snug break-words">
                              {snippet || <span className="text-zinc-600">(đoạn trống)</span>}
                            </div>
                            {section && (
                              <div className="mt-1 font-mono text-[10px] text-sky-400/90 truncate">
                                → {section.targetPath}
                                {!section.included ? " · bỏ chọn" : ""}
                              </div>
                            )}
                            <div className="flex flex-wrap items-center gap-1 mt-1.5">
                              {b.confidence === "certain" && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-900/60 text-emerald-300">
                                  Heading {b.suggestedLevel}
                                </span>
                              )}
                              {b.confidence === "suspect" && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-900/60 text-amber-300">
                                  Nghi ngờ
                                </span>
                              )}
                              {b.reasons.map((r) => (
                                <span
                                  key={r}
                                  className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400"
                                >
                                  {r}
                                </span>
                              ))}
                              <span className="ml-auto inline-flex gap-0.5">
                                {([1, 2, 3, 0] as const).map((lv) => (
                                  <button
                                    key={lv}
                                    type="button"
                                    title={
                                      lv === 0
                                        ? "Để là đoạn thường"
                                        : `Đặt làm Heading ${lv}`
                                    }
                                    onClick={() => handleHeadingLevel(b.blockIndex, lv)}
                                    className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                                      level === lv
                                        ? "bg-indigo-600 text-white"
                                        : "bg-zinc-800 text-zinc-400 hover:bg-zinc-700"
                                    }`}
                                  >
                                    {lv === 0 ? "Thường" : `H${lv}`}
                                  </button>
                                ))}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Right pane — LaTeX output structure & template mapping */}
                  <div className="space-y-2">
                    <div className="text-[11px] text-zinc-500 px-1">
                      Cấu trúc LaTeX sẽ xuất ({splitItems.length} phần)
                    </div>
                    <div className="space-y-1.5 max-h-80 overflow-y-auto pr-1">
                      {splitItems.map((item, idx) => {
                        const expanded = selectedItemId === item.id;
                        return (
                          <div
                            key={item.id}
                            className="bg-zinc-950 border border-zinc-800 rounded-md px-3 py-2 text-xs"
                          >
                            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                              <input
                                type="checkbox"
                                checked={item.included}
                                onChange={(e) =>
                                  handleRightPaneChange(item, {
                                    included: e.target.checked,
                                  })
                                }
                                className="accent-indigo-500"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  setSelectedItemId(expanded ? null : item.id)
                                }
                                className="flex items-center gap-1 font-medium text-zinc-200 min-w-0 text-left"
                              >
                                {expanded ? (
                                  <ChevronDown className="w-3 h-3 shrink-0" />
                                ) : (
                                  <ChevronRight className="w-3 h-3 shrink-0" />
                                )}
                                <span className="truncate max-w-[180px]">
                                  {item.title}
                                </span>
                              </button>
                              <select
                                value={item.kind}
                                onChange={(e) =>
                                  handleRightPaneChange(item, {
                                    kind: e.target.value as SplitSectionItem["kind"],
                                  })
                                }
                                className="text-[10px] px-1 py-0.5 rounded bg-zinc-800 text-zinc-300 uppercase"
                              >
                                {["chapter", "matter", "abstract", "appendix", "bibliography", "acronyms"].map(
                                  (k) => (
                                    <option key={k} value={k}>
                                      {k}
                                    </option>
                                  )
                                )}
                              </select>
                              {idx > 0 && (
                                <button
                                  type="button"
                                  onClick={() => handleMergeWithPrevious(item)}
                                  title="Gộp vào phần ngay phía trên"
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-[11px]"
                                >
                                  <Merge className="w-3 h-3" />
                                  Gộp lên
                                </button>
                              )}
                            </div>
                            <input
                              type="text"
                              value={item.targetPath}
                              onChange={(e) =>
                                handleRightPaneChange(item, {
                                  targetPath: e.target.value,
                                })
                              }
                              className="mt-1.5 w-full bg-zinc-900 border border-zinc-700 rounded px-2 py-1 font-mono text-[11px] text-sky-300"
                            />
                            {item.note && (
                              <div className="mt-1 text-[11px] leading-snug text-amber-300/90">
                                {item.note}
                              </div>
                            )}
                            {expanded && (
                              <pre className="mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap break-words bg-zinc-900 border border-zinc-800 rounded px-2 py-1.5 font-mono text-[10px] text-zinc-400">
                                {item.latexContent.slice(0, 2000)}
                                {item.latexContent.length > 2000 ? "\n…" : ""}
                              </pre>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* The missing-template-slots box used to live here
                        ("Phần mẫu không có trong Word (N)" with a
                        "Đã ẩn khỏi main.tex" label per slot). Removed at
                        the user's request — the slots are still commented
                        out of main.tex by applySplitPlan (missingSlots is
                        still computed and passed on confirm), just no
                        longer reported in the modal. */}
                    {isFlatStandalone && (
                      <label className="flex items-center gap-2 bg-zinc-950 border border-zinc-800 rounded-md px-3 py-2 text-xs text-zinc-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={standaloneMode === "auto"}
                          onChange={(e) =>
                            setStandaloneMode(e.target.checked ? "auto" : "report")
                          }
                          className="accent-indigo-500"
                        />
                        Xuất gọn 1 file (article) thay vì chia chương
                      </label>
                    )}
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="block text-zinc-400 mb-1">Tiêu đề chính</label>
                    <input
                      type="text"
                      value={variables.title}
                      onChange={(e) => {
                        markVarDirty("title");
                        setVariables((v) => ({ ...v, title: e.target.value }));
                      }}
                      className="w-full bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="block text-zinc-400 mb-1">Tên đề tài (Subtitle)</label>
                    <input
                      type="text"
                      value={variables.subtitle}
                      onChange={(e) => {
                        markVarDirty("subtitle");
                        setVariables((v) => ({ ...v, subtitle: e.target.value }));
                      }}
                      className="w-full bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="block text-zinc-400 mb-1">Giảng viên hướng dẫn</label>
                    <input
                      type="text"
                      value={variables.supervisor}
                      onChange={(e) => {
                        markVarDirty("supervisor");
                        setVariables((v) => ({ ...v, supervisor: e.target.value }));
                      }}
                      className="w-full bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="block text-zinc-400 mb-1">Trường / Học viện</label>
                    <input
                      type="text"
                      value={variables.university}
                      onChange={(e) => {
                        markVarDirty("university");
                        setVariables((v) => ({ ...v, university: e.target.value }));
                      }}
                      className="w-full bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-zinc-400 mb-1">
                      Danh sách tác giả (mỗi người một dòng)
                    </label>
                    <textarea
                      rows={3}
                      value={variables.authors.join("\n")}
                      onChange={(e) => {
                        markVarDirty("authors");
                        setVariables((v) => ({
                          ...v,
                          authors: e.target.value.split("\n"),
                        }));
                      }}
                      className="w-full bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5"
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-zinc-800 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded text-xs bg-zinc-800 hover:bg-zinc-700 text-zinc-300"
          >
            Hủy
          </button>
          <button
            type="button"
            disabled={!parsed || loading}
            onClick={handleConfirm}
            className="px-4 py-1.5 rounded text-xs font-medium bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white"
          >
            {loading ? "Đang xử lý..." : "Tạo bộ file LaTeX"}
          </button>
        </div>
      </div>
    </div>
  );
}
