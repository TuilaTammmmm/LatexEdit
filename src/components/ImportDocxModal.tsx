"use client";

import React, { useState } from "react";
import { FileUp, Merge, X, Sparkles, AlertTriangle } from "lucide-react";
import { parseDocx, type ParsedDocx } from "@/lib/docx/parser";
import {
  applySplitPlan,
  buildSplitPlan,
  DEFAULT_VARIABLES,
  type SplitSectionItem,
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
  const [variables, setVariables] = useState<VariablesData>(DEFAULT_VARIABLES);
  const [activeTab, setActiveTab] = useState<"sections" | "variables">("sections");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const chosenTemplate = templates.find((t) => t.id === selectedTemplateId);

  const handleFileSelected = async (file: File) => {
    setError(null);
    setLoading(true);
    try {
      const buffer = await file.arrayBuffer();
      const result = await parseDocx(buffer);
      setParsed(result);
      setProjectName(file.name.replace(/\.docx$/i, "") || "Báo cáo mới");
      setSplitItems(buildSplitPlan(result, chosenTemplate));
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
      setSplitItems(buildSplitPlan(parsed, tpl));
    }
  };

  const handleMergeWithPrevious = (index: number) => {
    if (index <= 0) return;
    setSplitItems((prev) => {
      const copy = [...prev];
      const target = copy[index - 1];
      const current = copy[index];
      copy[index - 1] = {
        ...target,
        latexContent: `${target.latexContent.trimEnd()}\n\n${current.latexContent}`,
      };
      copy.splice(index, 1);
      return copy;
    });
  };

  const handleConfirm = async () => {
    if (!parsed) return;
    setLoading(true);
    try {
      const { files, mainFile } = applySplitPlan(
        splitItems,
        parsed.media,
        variables,
        chosenTemplate
      );
      await onConfirmImport({
        projectName: projectName.trim() || "Báo cáo mới",
        files,
        mainFile,
        templateId: chosenTemplate?.id,
      });
      setParsed(null);
      setSplitItems([]);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Lỗi khi tạo dự án từ Word."
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-zinc-900 border border-zinc-700 rounded-xl w-full max-w-4xl max-h-[90vh] flex flex-col text-zinc-100 shadow-2xl">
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
                <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                  {splitItems.map((item, idx) => (
                    <div
                      key={item.id}
                      className="flex flex-wrap sm:flex-nowrap items-center gap-2 bg-zinc-950 border border-zinc-800 rounded-md px-3 py-2 text-xs"
                    >
                      <input
                        type="checkbox"
                        checked={item.included}
                        onChange={(e) =>
                          setSplitItems((prev) =>
                            prev.map((it, i) =>
                              i === idx ? { ...it, included: e.target.checked } : it
                            )
                          )
                        }
                        className="accent-indigo-500"
                      />
                      <span className="font-medium text-zinc-200 min-w-[140px] max-w-[200px] truncate">
                        {item.title}
                      </span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400 uppercase">
                        {item.kind}
                      </span>
                      <input
                        type="text"
                        value={item.targetPath}
                        onChange={(e) =>
                          setSplitItems((prev) =>
                            prev.map((it, i) =>
                              i === idx ? { ...it, targetPath: e.target.value } : it
                            )
                          )
                        }
                        className="flex-1 min-w-[180px] bg-zinc-900 border border-zinc-700 rounded px-2 py-1 font-mono text-[11px] text-sky-300"
                      />
                      {idx > 0 && (
                        <button
                          type="button"
                          onClick={() => handleMergeWithPrevious(idx)}
                          title="Gộp vào phần ngay phía trên"
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-[11px]"
                        >
                          <Merge className="w-3 h-3" />
                          Gộp lên
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="block text-zinc-400 mb-1">Tiêu đề chính</label>
                    <input
                      type="text"
                      value={variables.title}
                      onChange={(e) =>
                        setVariables((v) => ({ ...v, title: e.target.value }))
                      }
                      className="w-full bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="block text-zinc-400 mb-1">Tên đề tài (Subtitle)</label>
                    <input
                      type="text"
                      value={variables.subtitle}
                      onChange={(e) =>
                        setVariables((v) => ({ ...v, subtitle: e.target.value }))
                      }
                      className="w-full bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="block text-zinc-400 mb-1">Giảng viên hướng dẫn</label>
                    <input
                      type="text"
                      value={variables.supervisor}
                      onChange={(e) =>
                        setVariables((v) => ({ ...v, supervisor: e.target.value }))
                      }
                      className="w-full bg-zinc-950 border border-zinc-700 rounded px-2.5 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="block text-zinc-400 mb-1">Trường / Học viện</label>
                    <input
                      type="text"
                      value={variables.university}
                      onChange={(e) =>
                        setVariables((v) => ({ ...v, university: e.target.value }))
                      }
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
                      onChange={(e) =>
                        setVariables((v) => ({
                          ...v,
                          authors: e.target.value.split("\n"),
                        }))
                      }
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
