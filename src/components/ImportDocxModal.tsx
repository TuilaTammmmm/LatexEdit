"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  FileUp,
  Merge,
  X,
  Sparkles,
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  BookOpen,
  FileText,
  Layers,
  HelpCircle,
  ArrowRight,
  ArrowLeft,
  Image as ImageIcon,
  Table2,
} from "lucide-react";
import {
  parseDocx,
  buildSectionsFromBlocks,
  type BlockRoleOverride,
  type ParsedDocx,
  type DocxCoverMetadata,
  type RawDocxBlock,
} from "@/lib/docx/parser";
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
import {
  DocxPreviewPane,
  effectiveHeadingLevel,
  rawBlockPlainText,
  type HeadingOverrideLevel,
} from "./DocxPreviewPane";
import { detectAutoCodeIndices } from "@/lib/docx/code-detect";

const SECTION_KIND_LABELS: Record<SplitSectionItem["kind"], string> = {
  chapter: "Chương",
  matter: "Phần phụ",
  abstract: "Tóm tắt",
  appendix: "Phụ lục",
  bibliography: "Tài liệu TK",
  acronyms: "Từ viết tắt",
};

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

type LeftFilter = "headers" | "tagged" | "media_tables" | "short" | "all";
type LeftTab = "picker" | "variables" | "figures_tables" | "latex";
type RightPaneOverride = Partial<
  Pick<SplitSectionItem, "included" | "targetPath" | "kind">
>;

/** Stable key for a split item across re-splits (its first raw block). */
function rightPaneKey(item: SplitSectionItem): string {
  return item.startBlockIndex !== undefined
    ? `b${item.startBlockIndex}`
    : item.id;
}

const COVER_FIELD_BUTTONS: Array<{
  field: keyof VariablesData;
  label: string;
}> = [
  { field: "university", label: "Trường" },
  { field: "department", label: "Khoa" },
  { field: "title", label: "Tiêu đề" },
  { field: "subtitle", label: "Tên đề tài" },
  { field: "supervisor", label: "GVHD" },
  { field: "authors", label: "Tác giả" },
  { field: "degree", label: "Lớp/Nhóm" },
  { field: "course", label: "Học phần" },
  { field: "date", label: "Ngày/Năm" },
];

const TOUR_STORAGE_KEY = "latexedit_import_tour_seen_v1";

interface TourStep {
  title: string;
  body: string;
  target: "top" | "preview" | "picker" | "variables" | "latex";
}

const TOUR_STEPS: TourStep[] = [
  {
    title: "1. Chọn Mẫu LaTeX & Tên dự án",
    body: "Chọn template trường/báo cáo (hoặc để 'Không dùng template' nếu muốn tự chia chương). Hệ thống tự giữ lại phần bìa vào Variables.tex để không bị trùng.",
    target: "top",
  },
  {
    title: "2. Xem trước toàn bộ file Word bên phải",
    body: "Tất cả đoạn văn, bảng biểu, hình ảnh được hiển thị đúng thứ tự. Bạn có thể cuộn, tìm kiếm và nhấp trực tiếp vào bất kỳ khối nào để chọn hoặc gắn tag ngay tại chỗ.",
    target: "preview",
  },
  {
    title: "3. Gắn tag chi tiết ở Bảng chọn bên trái",
    body: "Ngoài Header 1–4, bạn có thể gắn khối thành: Thông tin bìa, Code (mã giả/SQL/Java), Trích dẫn, Chú thích, hoặc Bỏ qua. Dùng nút '+ Trường' để đẩy nhanh một dòng từ Word lên trang bìa.",
    target: "picker",
  },
  {
    title: "4. Kiểm tra Thông tin bìa (Variables.tex)",
    body: "Hệ thống đã tự trích xuất sẵn Tên đề tài, GVHD, Sinh viên, Lớp, Học phần... Bạn có thể mở tab 'Thông tin bìa' để kiểm tra và chỉnh sửa lại trước khi xuất.",
    target: "variables",
  },
  {
    title: "5. Xem File LaTeX & Xuất dự án",
    body: "Tab 'File LaTeX' cho phép bật/tắt từng chương, gộp mục hoặc xem trước mã .tex. Khi ưng ý, bấm 'Tạo bộ file LaTeX' ở góc dưới bên phải!",
    target: "latex",
  },
];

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
    Record<number, HeadingOverrideLevel>
  >({});
  const [blockRoleOverrides, setBlockRoleOverrides] = useState<
    Record<number, BlockRoleOverride>
  >({});
  const [rightPaneOverrides, setRightPaneOverrides] = useState<
    Record<string, RightPaneOverride>
  >({});
  const [variables, setVariables] = useState<VariablesData>(DEFAULT_VARIABLES);
  const [dirtyVarFields, setDirtyVarFields] = useState<Record<string, boolean>>(
    {}
  );
  const [leftTab, setLeftTab] = useState<LeftTab>("picker");
  const [leftFilter, setLeftFilter] = useState<LeftFilter>("headers");
  const [selectedBlockIndex, setSelectedBlockIndex] = useState<number | null>(
    null
  );
  const [scrollTrigger, setScrollTrigger] = useState(0);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [standaloneMode, setStandaloneMode] = useState<
    "auto" | "report" | "article"
  >("auto");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Non-blocking guided tour state
  const [tourOpen, setTourOpen] = useState(false);
  const [tourStep, setTourStep] = useState(0);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (tourOpen) setTourOpen(false);
        else onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, tourOpen, onClose]);

  const dismissTour = () => {
    setTourOpen(false);
    try {
      localStorage.setItem(TOUR_STORAGE_KEY, "1");
    } catch {
      // ignore storage quota errors
    }
  };

  const openTour = () => {
    setTourStep(0);
    setTourOpen(true);
  };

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

  const mediaUrls = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of parsed?.media ?? []) {
      const copy = new Uint8Array(m.data);
      const blob = new Blob([copy.buffer], { type: m.mimeType });
      map.set(m.targetPath, URL.createObjectURL(blob));
    }
    return map;
  }, [parsed?.media]);

  useEffect(() => {
    return () => {
      for (const url of mediaUrls.values()) {
        URL.revokeObjectURL(url);
      }
    };
  }, [mediaUrls]);

  const applyRightPaneOverrides = (
    items: SplitSectionItem[],
    overrides: Record<string, RightPaneOverride>
  ): SplitSectionItem[] =>
    items.map((item) => {
      const ov = overrides[rightPaneKey(item)];
      return ov ? { ...item, ...ov } : item;
    });

  const recomputeFromOverrides = (
    nextHeadingOverrides: Record<number, HeadingOverrideLevel>,
    nextRoleOverrides: Record<number, BlockRoleOverride>,
    nextTemplate: TemplateRecord | undefined,
    nextRightOverrides: Record<string, RightPaneOverride> = rightPaneOverrides
  ) => {
    if (!parsed) return;
    const { sections, metadata } = buildSectionsFromBlocks(
      parsed.rawBlocks,
      nextHeadingOverrides,
      nextRoleOverrides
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
      setBlockRoleOverrides({});
      setRightPaneOverrides({});
      setSelectedBlockIndex(result.rawBlocks[0]?.blockIndex ?? null);
      setSelectedItemId(null);
      setStandaloneMode("auto");
      const plan = buildSmartSplitPlan(result, chosenTemplate);
      setSplitItems(plan.items);
      setMissingSlots(plan.missingSlots);
      setInspection(plan.inspection);
      if (result.metadata) {
        setVariables((v) => applyMetadata(v, result.metadata!, {}));
      }
      setDirtyVarFields({});
      try {
        if (!localStorage.getItem(TOUR_STORAGE_KEY)) {
          setTourStep(0);
          setTourOpen(true);
        }
      } catch {
        // ignore
      }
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
      recomputeFromOverrides(headingOverrides, blockRoleOverrides, tpl);
    }
  };

  const handleHeadingLevel = (
    blockIndex: number,
    level: HeadingOverrideLevel
  ) => {
    const nextHeading = { ...headingOverrides, [blockIndex]: level };
    let nextRoles = blockRoleOverrides;
    if (blockRoleOverrides[blockIndex]) {
      nextRoles = { ...blockRoleOverrides };
      delete nextRoles[blockIndex];
      setBlockRoleOverrides(nextRoles);
    }
    setHeadingOverrides(nextHeading);
    recomputeFromOverrides(nextHeading, nextRoles, chosenTemplate);
  };

  const handleBlockRole = (
    blockIndex: number,
    role: BlockRoleOverride | undefined
  ) => {
    const nextRoles = { ...blockRoleOverrides };
    if (role) {
      nextRoles[blockIndex] = role;
    } else {
      delete nextRoles[blockIndex];
    }
    setBlockRoleOverrides(nextRoles);
    recomputeFromOverrides(headingOverrides, nextRoles, chosenTemplate);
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

  const handleMergeWithPrevious = (item: SplitSectionItem) => {
    if (item.startBlockIndex === undefined) return;
    handleHeadingLevel(item.startBlockIndex, 0);
  };

  const markVarDirty = (field: keyof VariablesData) => {
    setDirtyVarFields((d) => ({ ...d, [field]: true }));
  };

  const handleAssignBlockToCoverField = (
    block: RawDocxBlock,
    field: keyof VariablesData
  ) => {
    const text = rawBlockPlainText(block).trim();
    if (!text) return;
    markVarDirty(field);
    if (field === "authors") {
      const lines = text
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      setVariables((v) => ({ ...v, authors: lines.length ? lines : [text] }));
    } else {
      setVariables((v) => ({ ...v, [field]: text }));
    }
    if (blockRoleOverrides[block.blockIndex] !== "cover") {
      handleBlockRole(block.blockIndex, "cover");
    }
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
      setBlockRoleOverrides({});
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

  const rawBlocks = parsed?.rawBlocks ?? [];
  const selectedBlock =
    selectedBlockIndex !== null
      ? rawBlocks.find((b) => b.blockIndex === selectedBlockIndex) ?? null
      : null;

  const autoCodeIndices = useMemo(
    () => detectAutoCodeIndices(rawBlocks),
    [rawBlocks]
  );

  const autoCoverEndBlockIndex = useMemo(() => {
    if (!parsed || splitItems.length === 0) return undefined;
    const first = splitItems[0];
    if (first.title === "Phần mở đầu" && !first.included) {
      const secondStart = splitItems[1]?.startBlockIndex;
      if (secondStart !== undefined) return secondStart - 1;
      return rawBlocks[rawBlocks.length - 1]?.blockIndex;
    }
    return undefined;
  }, [parsed, splitItems, rawBlocks]);

  const imageBlocks = useMemo(
    () =>
      rawBlocks.filter(
        (b): b is Extract<RawDocxBlock, { type: "image" }> => b.type === "image"
      ),
    [rawBlocks]
  );
  const tableBlocks = useMemo(
    () =>
      rawBlocks.filter(
        (b): b is Extract<RawDocxBlock, { type: "table" }> => b.type === "table"
      ),
    [rawBlocks]
  );

  const leftRows = useMemo(() => {
    return rawBlocks.filter((b) => {
      const role = blockRoleOverrides[b.blockIndex];
      if (leftFilter === "media_tables") {
        return b.type === "image" || b.type === "table";
      }
      if (leftFilter === "tagged") {
        return (
          role !== undefined || headingOverrides[b.blockIndex] !== undefined
        );
      }
      if (leftFilter === "headers") {
        if (b.type === "paragraph") {
          return (
            b.confidence !== "none" ||
            headingOverrides[b.blockIndex] !== undefined
          );
        }
        if (b.type === "listItem") {
          return headingOverrides[b.blockIndex] !== undefined;
        }
        return false;
      }
      if (leftFilter === "short") {
        const t = rawBlockPlainText(b).trim();
        return t.length > 0 && t.length <= 100;
      }
      return true;
    });
  }, [rawBlocks, leftFilter, blockRoleOverrides, headingOverrides]);

  if (!open) return null;

  const isFlatStandalone =
    !chosenTemplate &&
    splitItems.length === 1 &&
    splitItems[0].title === "Phần mở đầu";

  const selectAndScroll = (blockIndex: number) => {
    setSelectedBlockIndex(blockIndex);
    setScrollTrigger((n) => n + 1);
  };

  const activeTourStep = tourOpen ? TOUR_STEPS[tourStep] : null;

  return (
    <div className="fixed inset-0 z-50 bg-[#0b0d12] flex flex-col text-zinc-100">
      {/* Full-screen Studio Header + Compact Config Bar */}
      <div
        className={`px-4 py-2.5 border-b border-white/10 bg-[#101218] flex flex-wrap items-center gap-3 shrink-0 ${
          activeTourStep?.target === "top" ? "ring-2 ring-indigo-500" : ""
        }`}
      >
        <div className="flex items-center gap-2 mr-1">
          <span className="p-1.5 rounded-lg bg-indigo-500/15 border border-indigo-400/30">
            <Sparkles className="w-3.5 h-3.5 text-indigo-400" />
          </span>
          <h2 className="font-semibold text-sm tracking-tight whitespace-nowrap">
            Word → LaTeX Studio
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
          <select
            value={selectedTemplateId}
            onChange={(e) => handleTemplateChange(e.target.value)}
            title="Mẫu cấu trúc (Template)"
            className="bg-zinc-950/90 border border-white/10 focus:border-indigo-500/60 focus:ring-2 focus:ring-indigo-500/20 rounded-lg px-2.5 py-1.5 text-xs text-zinc-100 max-w-[260px] outline-none transition"
          >
            <option value="">
              Không dùng template (main.tex + Chapters/)
            </option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                Mẫu: {t.name}
              </option>
            ))}
          </select>

          <input
            type="text"
            value={projectName}
            onChange={(e) => setProjectName(e.target.value)}
            placeholder="Tên dự án..."
            className="bg-zinc-950/90 border border-white/10 focus:border-indigo-500/60 focus:ring-2 focus:ring-indigo-500/20 rounded-lg px-2.5 py-1.5 text-xs text-zinc-100 w-44 sm:w-56 outline-none transition"
          />

          {parsed && (
            <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/10 hover:border-indigo-400/50 bg-white/5 hover:bg-white/10 cursor-pointer text-xs font-medium text-zinc-200 transition">
              <FileUp className="w-3.5 h-3.5 text-indigo-400" />
              <span>Đổi file .docx</span>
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
          )}
        </div>

        <div className="flex items-center gap-2 ml-auto">
          <button
            type="button"
            onClick={openTour}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-200 border border-indigo-400/30 transition cursor-pointer"
          >
            <HelpCircle className="w-3.5 h-3.5" />
            Hướng dẫn
          </button>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/5 hover:bg-white/10 text-zinc-300 border border-white/10 transition cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
            Đóng
          </button>
        </div>
      </div>

      {/* Empty State Dropzone */}
      {!parsed && (
        <div className="flex-1 flex items-center justify-center p-6">
          <div className="w-full max-w-xl space-y-4">
            <label className="flex flex-col items-center justify-center border-2 border-dashed border-zinc-700 hover:border-indigo-500 rounded-xl p-12 cursor-pointer bg-zinc-900/60 transition">
              <FileUp className="w-10 h-10 text-indigo-400 mb-3" />
              <span className="text-sm font-medium text-zinc-100">
                Chọn hoặc kéo thả file Word (.docx) vào đây
              </span>
              <span className="text-xs text-zinc-400 mt-1.5 text-center">
                Xử lý 100% tại trình duyệt — tự nhận diện Header, Bìa, Bảng, Công thức và cho phép sửa trực tiếp trên Word Preview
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
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-left">
              <div className="rounded-lg bg-zinc-900/60 border border-white/8 px-3 py-2.5">
                <div className="text-[11px] font-semibold text-indigo-300">
                  1. Nạp file Word
                </div>
                <p className="text-[11px] text-zinc-400 mt-0.5 leading-relaxed">
                  Tự đọc chương mục, bảng biểu, hình ảnh và công thức OMML.
                </p>
              </div>
              <div className="rounded-lg bg-zinc-900/60 border border-white/8 px-3 py-2.5">
                <div className="text-[11px] font-semibold text-amber-300">
                  2. Gắn nhãn &amp; Bìa
                </div>
                <p className="text-[11px] text-zinc-400 mt-0.5 leading-relaxed">
                  Chạm trực tiếp vào khối trên Word Preview để chỉnh H1–H4, Code, Bìa.
                </p>
              </div>
              <div className="rounded-lg bg-zinc-900/60 border border-white/8 px-3 py-2.5">
                <div className="text-[11px] font-semibold text-emerald-300">
                  3. Tạo bộ LaTeX
                </div>
                <p className="text-[11px] text-zinc-400 mt-0.5 leading-relaxed">
                  Tách file theo mẫu đã chọn, sẵn sàng chỉnh sửa và xuất .zip.
                </p>
              </div>
            </div>
            {error && (
              <div className="flex items-center gap-2 text-xs text-red-300 bg-red-950/50 border border-red-800 rounded px-3 py-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Main Full-Screen 2-Pane Workspace */}
      {parsed && (
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-3 p-3 overflow-hidden relative">
          {/* LEFT PANE: Bảng chọn & Cấu hình */}
          <div
            className={`lg:col-span-5 xl:col-span-4 flex flex-col min-h-0 bg-[#12141c] border border-white/10 rounded-xl overflow-hidden shadow-xl ${
              activeTourStep &&
              (activeTourStep.target === "picker" ||
                activeTourStep.target === "variables" ||
                activeTourStep.target === "latex")
                ? "ring-2 ring-indigo-500"
                : ""
            }`}
          >
            {/* Left Tabs */}
            <div className="flex flex-wrap items-center border-b border-white/10 bg-[#101218] p-1.5 gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setLeftTab("picker")}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium transition cursor-pointer ${
                  leftTab === "picker"
                    ? "bg-indigo-500/20 text-indigo-200 border border-indigo-400/30 shadow-xs"
                    : "text-zinc-400 hover:text-zinc-200 hover:bg-white/5 border border-transparent"
                }`}
              >
                <BookOpen className="w-3.5 h-3.5" />
                Bảng chọn
              </button>
              <button
                type="button"
                onClick={() => setLeftTab("variables")}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium transition cursor-pointer ${
                  leftTab === "variables"
                    ? "bg-indigo-500/20 text-indigo-200 border border-indigo-400/30 shadow-xs"
                    : "text-zinc-400 hover:text-zinc-200 hover:bg-white/5 border border-transparent"
                }`}
              >
                <FileText className="w-3.5 h-3.5" />
                Thông tin bìa
              </button>
              <button
                type="button"
                onClick={() => setLeftTab("figures_tables")}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium transition cursor-pointer ${
                  leftTab === "figures_tables"
                    ? "bg-indigo-500/20 text-indigo-200 border border-indigo-400/30 shadow-xs"
                    : "text-zinc-400 hover:text-zinc-200 hover:bg-white/5 border border-transparent"
                }`}
              >
                <ImageIcon className="w-3.5 h-3.5" />
                Hình ({imageBlocks.length}) · Bảng ({tableBlocks.length})
              </button>
              <button
                type="button"
                onClick={() => setLeftTab("latex")}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium transition cursor-pointer ${
                  leftTab === "latex"
                    ? "bg-indigo-500/20 text-indigo-200 border border-indigo-400/30 shadow-xs"
                    : "text-zinc-400 hover:text-zinc-200 hover:bg-white/5 border border-transparent"
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                LaTeX ({splitItems.length})
              </button>
            </div>

            {/* Left Tab Content */}
            <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
              {error && (
                <div className="flex items-center gap-2 text-xs text-red-300 bg-red-950/50 border border-red-800 rounded px-3 py-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              {leftTab === "picker" && (
                <>
                  {/* Active Selected Block Inspector */}
                  <div className="bg-zinc-950 border border-zinc-700/80 rounded-lg p-2.5 space-y-2">
                    {selectedBlock ? (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-indigo-300">
                            Đang chọn khối #{selectedBlock.blockIndex} (
                            {selectedBlock.type === "table"
                              ? "Bảng"
                              : selectedBlock.type === "image"
                                ? "Hình ảnh"
                                : selectedBlock.type === "listItem"
                                  ? "Danh sách"
                                  : selectedBlock.type === "mathBlock"
                                    ? "Công thức"
                                    : "Đoạn văn"}
                            )
                          </span>
                          {selectedBlock.type === "paragraph" &&
                            selectedBlock.reasons.length > 0 && (
                              <span className="text-[10px] text-zinc-400 truncate max-w-[160px]">
                                {selectedBlock.reasons.join(" · ")}
                              </span>
                            )}
                        </div>
                        <div className="text-xs text-zinc-200 bg-zinc-900 border border-zinc-800 rounded px-2 py-1.5 max-h-16 overflow-y-auto break-words">
                          {rawBlockPlainText(selectedBlock).trim() ||
                            "(khối trống)"}
                        </div>

                        {/* Heading level buttons */}
                        {(selectedBlock.type === "paragraph" ||
                          selectedBlock.type === "listItem") && (
                          <div className="flex flex-wrap items-center gap-1">
                            {([1, 2, 3, 4, 0] as const).map((lv) => {
                              const role =
                                blockRoleOverrides[selectedBlock.blockIndex];
                              const curLevel = effectiveHeadingLevel(
                                selectedBlock,
                                headingOverrides
                              );
                              const isAutoCode =
                                role === undefined &&
                                curLevel === 0 &&
                                autoCodeIndices.has(selectedBlock.blockIndex);
                              const active = !role && !isAutoCode && curLevel === lv;
                              return (
                                <button
                                  key={lv}
                                  type="button"
                                  onClick={() =>
                                    handleHeadingLevel(
                                      selectedBlock.blockIndex,
                                      lv
                                    )
                                  }
                                  className={`px-2 py-1 rounded text-[11px] font-medium ${
                                    active
                                      ? "bg-indigo-600 text-white"
                                      : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700"
                                  }`}
                                >
                                  {lv === 0 ? "Đoạn thường" : `H${lv}`}
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {/* Semantic role tags */}
                        <div className="flex flex-wrap items-center gap-1">
                          {selectedBlock.type !== "paragraph" &&
                            selectedBlock.type !== "listItem" && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleBlockRole(
                                    selectedBlock.blockIndex,
                                    undefined
                                  )
                                }
                                className={`px-2 py-1 rounded text-[11px] font-medium ${
                                  !blockRoleOverrides[selectedBlock.blockIndex]
                                    ? "bg-indigo-600 text-white"
                                    : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700"
                                }`}
                              >
                                Giữ nội dung
                              </button>
                            )}

                          {(
                            [
                              ["cover", "Thông tin bìa", "bg-amber-600", "text-amber-300"],
                              ["code", "Code / Mã giả", "bg-emerald-600", "text-emerald-300"],
                              ...(selectedBlock.type === "paragraph" ||
                              selectedBlock.type === "listItem"
                                ? [
                                    ["quote", "Trích dẫn", "bg-purple-600", "text-purple-300"],
                                    ["caption", "Chú thích", "bg-cyan-600", "text-cyan-300"],
                                  ]
                                : []),
                              ["skip", "Bỏ qua", "bg-red-600", "text-red-300"],
                            ] as Array<[BlockRoleOverride, string, string, string]>
                          ).map(([rKey, rLabel, activeBg, textCls]) => {
                            const explicitRole =
                              blockRoleOverrides[selectedBlock.blockIndex];
                            const isAutoCode =
                              rKey === "code" &&
                              explicitRole === undefined &&
                              effectiveHeadingLevel(selectedBlock, headingOverrides) === 0 &&
                              autoCodeIndices.has(selectedBlock.blockIndex);
                            const isActive = explicitRole === rKey || isAutoCode;
                            return (
                              <button
                                key={rKey}
                                type="button"
                                onClick={() =>
                                  handleBlockRole(
                                    selectedBlock.blockIndex,
                                    isActive ? undefined : rKey
                                  )
                                }
                                className={`px-2 py-1 rounded text-[11px] font-medium ${
                                  isActive
                                    ? `${activeBg} text-white`
                                    : `bg-zinc-800 ${textCls} hover:bg-zinc-700`
                                }`}
                              >
                                {rLabel}
                              </button>
                            );
                          })}
                        </div>

                        {/* Quick assign to cover variable */}
                        {(selectedBlock.type === "paragraph" ||
                          selectedBlock.type === "listItem" ||
                          selectedBlock.type === "table") && (
                          <div className="pt-1 border-t border-zinc-800 space-y-1">
                            <div className="text-[10px] text-zinc-400">
                              Gán nhanh nội dung này vào trường bìa (tự đánh dấu Bìa):
                            </div>
                            <div className="flex flex-wrap gap-1">
                              {COVER_FIELD_BUTTONS.map(({ field, label }) => (
                                <button
                                  key={field}
                                  type="button"
                                  onClick={() =>
                                    handleAssignBlockToCoverField(
                                      selectedBlock,
                                      field
                                    )
                                  }
                                  className="px-1.5 py-0.5 rounded bg-zinc-800 hover:bg-amber-700/60 text-[10px] text-zinc-300 hover:text-amber-100 border border-zinc-700"
                                >
                                  + {label}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </>
                    ) : (
                      <p className="text-[11px] text-zinc-400">
                        Nhấp vào bất kỳ đoạn, bảng hay hình nào ở Word Preview bên phải để gắn Header 1–4, Thông tin bìa, Code, Trích dẫn, Chú thích hoặc Bỏ qua.
                      </p>
                    )}
                  </div>

                  {/* Filter bar */}
                  <div className="flex flex-wrap gap-1">
                    {(
                      [
                        ["headers", "Headers & Nghi ngờ"],
                        ["media_tables", "Hình & Bảng"],
                        ["tagged", "Đã gắn tag"],
                        ["short", "Dòng ngắn"],
                        ["all", "Tất cả"],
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
                      {leftRows.length} mục
                    </span>
                  </div>

                  {/* Outline / Filtered Blocks List */}
                  <div className="space-y-1.5">
                    {leftRows.length === 0 && (
                      <p className="text-[11px] text-zinc-500 px-1 py-2">
                        Không có mục nào khớp bộ lọc này.
                      </p>
                    )}
                    {leftRows.map((b) => {
                      const role = blockRoleOverrides[b.blockIndex];
                      const level =
                        role !== undefined
                          ? 0
                          : effectiveHeadingLevel(b, headingOverrides);
                      const rawText = rawBlockPlainText(b).trim();
                      const snippet =
                        rawText.length > 90
                          ? `${rawText.slice(0, 90)}…`
                          : rawText;
                      const section = splitItems.find(
                        (it) => it.startBlockIndex === b.blockIndex
                      );
                      const isSelected = selectedBlockIndex === b.blockIndex;
                      return (
                        <div
                          key={b.blockIndex}
                          onClick={() => selectAndScroll(b.blockIndex)}
                          className={`cursor-pointer rounded-md px-2.5 py-2 text-xs border transition ${
                            isSelected
                              ? "bg-indigo-950/50 border-indigo-500"
                              : "bg-zinc-900/90 border-zinc-800 hover:border-zinc-700"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="text-zinc-200 leading-snug break-words">
                              {snippet || (
                                <span className="text-zinc-600">
                                  (đoạn trống)
                                </span>
                              )}
                            </span>
                            <span className="shrink-0">
                              {role === "cover" ? (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-900/60 text-amber-300">
                                  Bìa
                                </span>
                              ) : role === "skip" ? (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-900/60 text-red-300">
                                  Bỏ qua
                                </span>
                              ) : role === "code" ||
                                (role === undefined &&
                                  level === 0 &&
                                  autoCodeIndices.has(b.blockIndex)) ? (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-900/60 text-emerald-300">
                                  {role === "code" ? "Code" : "Code*"}
                                </span>
                              ) : b.type === "image" ? (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-900/60 text-sky-300">
                                  Hình
                                </span>
                              ) : b.type === "table" ? (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-violet-900/60 text-violet-300">
                                  Bảng
                                </span>
                              ) : role === "quote" ? (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-900/60 text-purple-300">
                                  Trích dẫn
                                </span>
                              ) : role === "caption" ? (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-900/60 text-cyan-300">
                                  Chú thích
                                </span>
                              ) : level > 0 ? (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-900/70 text-indigo-200 font-semibold">
                                  H{level}
                                </span>
                              ) : b.type === "paragraph" &&
                                b.confidence === "suspect" ? (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-900/50 text-amber-300">
                                  Nghi ngờ
                                </span>
                              ) : null}
                            </span>
                          </div>
                          {section && (
                            <div className="mt-1 font-mono text-[10px] text-sky-300 truncate">
                              → {section.targetPath}
                              {!section.included ? " · bỏ chọn" : ""}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </>
              )}

              {leftTab === "figures_tables" && (
                <div className="space-y-4">
                  {/* List 1: Hình vẽ */}
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-sky-300">
                      <ImageIcon className="w-3.5 h-3.5" />
                      <span>Danh sách Hình vẽ ({imageBlocks.length})</span>
                    </div>
                    {imageBlocks.length === 0 ? (
                      <p className="text-[11px] text-zinc-500 px-1">
                        Không có hình ảnh nào trong file Word.
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {imageBlocks.map((img, i) => {
                          const pos = rawBlocks.findIndex(
                            (x) => x.blockIndex === img.blockIndex
                          );
                          const next = pos >= 0 ? rawBlocks[pos + 1] : undefined;
                          const nextText =
                            next && next.type === "paragraph"
                              ? next.plainText.trim()
                              : "";
                          const hasCap =
                            next &&
                            next.type === "paragraph" &&
                            (blockRoleOverrides[next.blockIndex] === "caption" ||
                              /^Hình\s+[\d.]+\s*[:.]/i.test(nextText));
                          const role = blockRoleOverrides[img.blockIndex];
                          const thumbUrl = mediaUrls.get(img.path);
                          return (
                            <div
                              key={img.blockIndex}
                              onClick={() => selectAndScroll(img.blockIndex)}
                              className={`cursor-pointer rounded-md px-2.5 py-2 text-xs border transition flex items-start gap-2.5 ${
                                selectedBlockIndex === img.blockIndex
                                  ? "bg-sky-950/40 border-sky-500"
                                  : "bg-zinc-950 border-zinc-800 hover:border-zinc-700"
                              } ${role === "skip" ? "opacity-50" : ""}`}
                            >
                              {thumbUrl ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={thumbUrl}
                                  alt={img.path}
                                  className="w-12 h-12 rounded object-contain bg-white border border-zinc-700 shrink-0"
                                />
                              ) : (
                                <div className="w-12 h-12 rounded bg-zinc-900 border border-zinc-800 flex items-center justify-center shrink-0">
                                  <ImageIcon className="w-4 h-4 text-zinc-600" />
                                </div>
                              )}
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-medium text-sky-200 truncate">
                                    Hình {i + 1} · {img.path}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleBlockRole(
                                        img.blockIndex,
                                        role === "skip" ? undefined : "skip"
                                      );
                                    }}
                                    className={`px-1.5 py-0.5 rounded text-[10px] shrink-0 ${
                                      role === "skip"
                                        ? "bg-red-600 text-white"
                                        : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700"
                                    }`}
                                  >
                                    {role === "skip" ? "Đã bỏ" : "Bỏ qua"}
                                  </button>
                                </div>
                                <div className="mt-1 text-[11px] text-zinc-400 line-clamp-2">
                                  {hasCap
                                    ? nextText
                                    : "Chưa có chú thích (gắn tag 'Chú thích' cho dòng dưới hình)"}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* List 2: Bảng biểu */}
                  <div className="space-y-1.5 pt-2 border-t border-zinc-800">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-violet-300">
                      <Table2 className="w-3.5 h-3.5" />
                      <span>Danh sách Bảng biểu ({tableBlocks.length})</span>
                    </div>
                    {tableBlocks.length === 0 ? (
                      <p className="text-[11px] text-zinc-500 px-1">
                        Không có bảng biểu nào trong file Word.
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {tableBlocks.map((tbl, i) => {
                          const pos = rawBlocks.findIndex(
                            (x) => x.blockIndex === tbl.blockIndex
                          );
                          const prev = pos > 0 ? rawBlocks[pos - 1] : undefined;
                          const prevText =
                            prev && prev.type === "paragraph"
                              ? prev.plainText.trim()
                              : "";
                          const hasCap =
                            prev &&
                            prev.type === "paragraph" &&
                            (blockRoleOverrides[prev.blockIndex] === "caption" ||
                              /^Bảng\s+[\d.]+\s*[:.]/i.test(prevText));
                          const firstRow = tbl.rows[0]?.cells
                            .map((c) =>
                              c.runs
                                .filter((r) => r.type === "text")
                                .map((r) => r.text ?? "")
                                .join("")
                            )
                            .join(" | ")
                            .trim();
                          const role = blockRoleOverrides[tbl.blockIndex];
                          return (
                            <div
                              key={tbl.blockIndex}
                              onClick={() => selectAndScroll(tbl.blockIndex)}
                              className={`cursor-pointer rounded-md px-2.5 py-2 text-xs border transition ${
                                selectedBlockIndex === tbl.blockIndex
                                  ? "bg-violet-950/40 border-violet-500"
                                  : "bg-zinc-950 border-zinc-800 hover:border-zinc-700"
                              } ${role === "skip" ? "opacity-50" : ""}`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-medium text-violet-200 truncate">
                                  Bảng {i + 1} ({tbl.rows.length} dòng)
                                </span>
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleBlockRole(
                                        tbl.blockIndex,
                                        role === "cover" ? undefined : "cover"
                                      );
                                    }}
                                    className={`px-1.5 py-0.5 rounded text-[10px] ${
                                      role === "cover"
                                        ? "bg-amber-600 text-white"
                                        : "bg-zinc-800 text-amber-300 hover:bg-zinc-700"
                                    }`}
                                  >
                                    Bìa
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleBlockRole(
                                        tbl.blockIndex,
                                        role === "skip" ? undefined : "skip"
                                      );
                                    }}
                                    className={`px-1.5 py-0.5 rounded text-[10px] ${
                                      role === "skip"
                                        ? "bg-red-600 text-white"
                                        : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700"
                                    }`}
                                  >
                                    {role === "skip" ? "Đã bỏ" : "Bỏ qua"}
                                  </button>
                                </div>
                              </div>
                              <div className="mt-1 text-[11px] text-zinc-300 truncate">
                                {hasCap ? prevText : firstRow || "(bảng trống)"}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {leftTab === "variables" && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <div className="sm:col-span-2 text-[11px] text-zinc-400 bg-zinc-950 border border-zinc-800 rounded px-2.5 py-2">
                    Hệ thống tự trích xuất từ trang bìa Word (nếu có). Bạn có thể sửa trực tiếp hoặc chọn khối bên Word Preview rồi bấm &ldquo;+ Trường bìa&rdquo;.
                  </div>
                  <div>
                    <label className="block text-zinc-400 mb-1">
                      Trường / Học viện
                    </label>
                    <input
                      type="text"
                      value={variables.university}
                      onChange={(e) => {
                        markVarDirty("university");
                        setVariables((v) => ({
                          ...v,
                          university: e.target.value,
                        }));
                      }}
                      className="w-full bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="block text-zinc-400 mb-1">
                      Khoa / Bộ môn
                    </label>
                    <input
                      type="text"
                      value={variables.department}
                      onChange={(e) => {
                        markVarDirty("department");
                        setVariables((v) => ({
                          ...v,
                          department: e.target.value,
                        }));
                      }}
                      className="w-full bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="block text-zinc-400 mb-1">
                      Tiêu đề chính
                    </label>
                    <textarea
                      rows={2}
                      value={variables.title}
                      onChange={(e) => {
                        markVarDirty("title");
                        setVariables((v) => ({ ...v, title: e.target.value }));
                      }}
                      className="w-full bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5 resize-y"
                    />
                  </div>
                  <div>
                    <label className="block text-zinc-400 mb-1">
                      Tên đề tài (Subtitle)
                    </label>
                    <textarea
                      rows={2}
                      value={variables.subtitle}
                      onChange={(e) => {
                        markVarDirty("subtitle");
                        setVariables((v) => ({
                          ...v,
                          subtitle: e.target.value,
                        }));
                      }}
                      className="w-full bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5 resize-y"
                    />
                  </div>
                  <div>
                    <label className="block text-zinc-400 mb-1">
                      Giảng viên hướng dẫn
                    </label>
                    <input
                      type="text"
                      value={variables.supervisor}
                      onChange={(e) => {
                        markVarDirty("supervisor");
                        setVariables((v) => ({
                          ...v,
                          supervisor: e.target.value,
                        }));
                      }}
                      className="w-full bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="block text-zinc-400 mb-1">
                      Lớp / Nhóm
                    </label>
                    <input
                      type="text"
                      value={variables.degree}
                      onChange={(e) => {
                        markVarDirty("degree");
                        setVariables((v) => ({ ...v, degree: e.target.value }));
                      }}
                      className="w-full bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="block text-zinc-400 mb-1">Học phần</label>
                    <input
                      type="text"
                      value={variables.course}
                      onChange={(e) => {
                        markVarDirty("course");
                        setVariables((v) => ({ ...v, course: e.target.value }));
                      }}
                      className="w-full bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="block text-zinc-400 mb-1">
                      Địa điểm &amp; Năm
                    </label>
                    <input
                      type="text"
                      value={variables.date}
                      onChange={(e) => {
                        markVarDirty("date");
                        setVariables((v) => ({ ...v, date: e.target.value }));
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

              {leftTab === "latex" && (
                <div className="space-y-2">
                  <div className="space-y-1.5">
                    {splitItems.map((item, idx) => {
                      const expanded = selectedItemId === item.id;
                      return (
                        <div
                          key={item.id}
                          className="bg-zinc-950 border border-zinc-800 rounded-md px-2.5 py-2 text-xs"
                        >
                          <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5">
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
                              onClick={() => {
                                setSelectedItemId(expanded ? null : item.id);
                                if (item.startBlockIndex !== undefined) {
                                  selectAndScroll(item.startBlockIndex);
                                }
                              }}
                              className="flex items-center gap-1 font-medium text-zinc-200 min-w-0 text-left flex-1"
                            >
                              {expanded ? (
                                <ChevronDown className="w-3 h-3 shrink-0" />
                              ) : (
                                <ChevronRight className="w-3 h-3 shrink-0" />
                              )}
                              <span className="truncate">{item.title}</span>
                            </button>
                            <select
                              value={item.kind}
                              onChange={(e) =>
                                handleRightPaneChange(item, {
                                  kind: e.target
                                    .value as SplitSectionItem["kind"],
                                })
                              }
                              className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-200"
                            >
                              {(
                                [
                                  "chapter",
                                  "matter",
                                  "abstract",
                                  "appendix",
                                  "bibliography",
                                  "acronyms",
                                ] as const
                              ).map((k) => (
                                <option key={k} value={k}>
                                  {SECTION_KIND_LABELS[k]}
                                </option>
                              ))}
                            </select>
                            {idx > 0 && (
                              <button
                                type="button"
                                onClick={() => handleMergeWithPrevious(item)}
                                title="Gộp vào phần ngay phía trên"
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-[10px]"
                              >
                                <Merge className="w-3 h-3" />
                                Gộp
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

                  {isFlatStandalone && (
                    <label className="flex items-center gap-2 bg-zinc-950 border border-zinc-800 rounded-md px-3 py-2 text-xs text-zinc-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={standaloneMode === "auto"}
                        onChange={(e) =>
                          setStandaloneMode(
                            e.target.checked ? "auto" : "report"
                          )
                        }
                        className="accent-indigo-500"
                      />
                      Xuất gọn 1 file (article) thay vì chia chương
                    </label>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* RIGHT PANE: Full Word Preview */}
          <div
            className={`lg:col-span-7 xl:col-span-8 flex flex-col min-h-0 ${
              activeTourStep?.target === "preview" ? "ring-2 ring-indigo-500 rounded-lg" : ""
            }`}
          >
            <DocxPreviewPane
              rawBlocks={rawBlocks}
              media={parsed.media}
              headingOverrides={headingOverrides}
              blockRoleOverrides={blockRoleOverrides}
              selectedBlockIndex={selectedBlockIndex}
              scrollTrigger={scrollTrigger}
              autoCoverEndBlockIndex={autoCoverEndBlockIndex}
              onSelectBlock={(idx) => {
                setSelectedBlockIndex(idx);
                if (leftTab !== "picker") setLeftTab("picker");
              }}
              onSetHeadingLevel={handleHeadingLevel}
              onSetBlockRole={handleBlockRole}
            />
          </div>

          {/* Non-blocking Guided Tour Floating Card */}
          {activeTourStep && (
            <div className="fixed bottom-16 right-5 z-[60] w-80 sm:w-96 bg-zinc-900 border border-indigo-500/80 rounded-xl shadow-2xl p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-1.5 text-indigo-300 text-xs font-semibold">
                  <HelpCircle className="w-4 h-4 shrink-0" />
                  <span>{activeTourStep.title}</span>
                </div>
                <button
                  type="button"
                  onClick={dismissTour}
                  title="Bỏ qua hướng dẫn"
                  className="text-zinc-400 hover:text-zinc-200 p-0.5"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <p className="text-xs text-zinc-300 leading-relaxed">
                {activeTourStep.body}
              </p>
              <div className="flex items-center justify-between pt-1 border-t border-zinc-800">
                <button
                  type="button"
                  onClick={dismissTour}
                  className="text-[11px] text-zinc-400 hover:text-zinc-200"
                >
                  Bỏ qua (Skip)
                </button>
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] text-zinc-500 mr-1">
                    {tourStep + 1}/{TOUR_STEPS.length}
                  </span>
                  {tourStep > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const prev = tourStep - 1;
                        setTourStep(prev);
                        const t = TOUR_STEPS[prev].target;
                        if (t === "picker" || t === "variables" || t === "latex") {
                          setLeftTab(t);
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
                    >
                      <ArrowLeft className="w-3 h-3" />
                      Lùi
                    </button>
                  )}
                  {tourStep < TOUR_STEPS.length - 1 ? (
                    <button
                      type="button"
                      onClick={() => {
                        const next = tourStep + 1;
                        setTourStep(next);
                        const t = TOUR_STEPS[next].target;
                        if (t === "picker" || t === "variables" || t === "latex") {
                          setLeftTab(t);
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium bg-indigo-600 hover:bg-indigo-500 text-white"
                    >
                      Tiếp theo
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={dismissTour}
                      className="px-2.5 py-1 rounded text-[11px] font-medium bg-emerald-600 hover:bg-emerald-500 text-white"
                    >
                      Hoàn tất
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Footer */}
      <div className="px-4 py-2.5 border-t border-white/10 flex items-center justify-between gap-2 shrink-0 bg-[#101218]">
        <div className="text-[11px] text-zinc-300">
          {parsed
            ? `${splitItems.filter((i) => i.included).length}/${splitItems.length} phần sẽ được xuất · ${parsed.media.length} hình ảnh`
            : "Chọn file .docx để bắt đầu"}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg text-xs font-medium bg-white/5 hover:bg-white/10 text-zinc-300 border border-white/10 transition cursor-pointer"
          >
            Hủy
          </button>
          <button
            type="button"
            disabled={!parsed || loading}
            onClick={handleConfirm}
            className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed text-white shadow-lg shadow-indigo-600/25 transition cursor-pointer"
          >
            {loading ? "Đang xử lý..." : "Tạo bộ file LaTeX"}
          </button>
        </div>
      </div>
    </div>
  );
}
