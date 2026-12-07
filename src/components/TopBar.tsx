"use client";

import React from "react";
import {
  FileUp,
  FolderArchive,
  Download,
  PanelLeft,
  Plus,
  Loader2,
  Trash2,
  HelpCircle,
} from "lucide-react";
import type { ProjectRecord, TemplateRecord } from "@/lib/types";

interface TopBarProps {
  projects: ProjectRecord[];
  activeProjectId: string | null;
  activeTemplate?: TemplateRecord;
  saveStatus: "saved" | "saving";
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  onSelectProject: (id: string) => void;
  onNewProject: () => void;
  onDeleteProject: (id: string) => void;
  onOpenImportDocx: () => void;
  onOpenTemplates: () => void;
  onExportZip: () => void;
  onOpenGuide?: () => void;
  highlightTarget?: "newProject" | "templates" | "importDocx" | "exportZip" | null;
}

export function TopBar({
  projects,
  activeProjectId,
  activeTemplate,
  saveStatus,
  sidebarOpen,
  onToggleSidebar,
  onSelectProject,
  onNewProject,
  onDeleteProject,
  onOpenImportDocx,
  onOpenTemplates,
  onExportZip,
  onOpenGuide,
  highlightTarget,
}: TopBarProps) {
  return (
    <header className="print:hidden h-11 bg-[#0b0d12] border-b border-white/8 px-3 flex items-center justify-between gap-2 text-zinc-100 shrink-0">
      <div className="flex items-center gap-2 min-w-0">
        <button
          type="button"
          aria-label={sidebarOpen ? "Ẩn thanh tệp" : "Hiện thanh tệp"}
          onClick={onToggleSidebar}
          className={`p-1.5 rounded-md border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${
            sidebarOpen
              ? "bg-white/8 border-white/15 text-zinc-100"
              : "bg-transparent border-transparent text-zinc-400 hover:text-zinc-100 hover:bg-white/6"
          }`}
        >
          <PanelLeft className="w-4 h-4" />
        </button>

        <div className="flex items-center gap-1.5 font-semibold text-sm tracking-tight text-white shrink-0">
          <span className="inline-flex h-5 px-1.5 items-center justify-center rounded bg-indigo-500/20 border border-indigo-400/30 text-indigo-300 text-[10px] font-mono font-bold">
            TeX
          </span>
          <span className="hidden sm:inline text-zinc-100">LatexEdit</span>
        </div>

        <div className="h-4 w-px bg-white/10 mx-0.5" />

        <div className="flex items-center gap-1 min-w-0">
          <select
            aria-label="Chọn dự án"
            value={activeProjectId ?? ""}
            onChange={(e) => onSelectProject(e.target.value)}
            className="bg-[#131620] border border-white/10 hover:border-white/20 rounded-md px-2 py-1 text-xs text-zinc-100 max-w-[190px] truncate focus:outline-none focus:border-indigo-400 transition"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            aria-label="Tạo dự án mới"
            title="Tạo dự án mới hoặc tải lên file .zip LaTeX"
            onClick={onNewProject}
            className={`p-1.5 rounded-md bg-[#131620] hover:bg-white/10 border text-zinc-300 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${
              highlightTarget === "newProject"
                ? "border-indigo-400 ring-2 ring-indigo-400"
                : "border-white/10"
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
          </button>

          {activeProjectId && projects.length > 1 && (
            <button
              type="button"
              aria-label="Xóa dự án hiện tại"
              onClick={() => onDeleteProject(activeProjectId)}
              className="p-1.5 rounded-md bg-[#131620] hover:bg-red-500/15 border border-white/10 hover:border-red-500/30 text-zinc-400 hover:text-red-300 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <span
          aria-label={saveStatus === "saving" ? "Đang lưu" : "Đã lưu"}
          className="inline-flex items-center justify-center w-5 h-5"
        >
          {saveStatus === "saving" ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
          ) : (
            <span className="w-2 h-2 rounded-full bg-emerald-400/80" />
          )}
        </span>

        {onOpenGuide && (
          <button
            type="button"
            aria-label="Hướng dẫn sử dụng"
            onClick={onOpenGuide}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-[#131620] hover:bg-white/10 border border-white/10 text-indigo-300 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
          >
            <HelpCircle className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden lg:inline">Hướng dẫn</span>
          </button>
        )}

        <button
          type="button"
          aria-label="Quản lý mẫu LaTeX"
          onClick={onOpenTemplates}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-[#131620] hover:bg-white/10 border text-zinc-200 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${
            highlightTarget === "templates"
              ? "border-indigo-400 ring-2 ring-indigo-400"
              : "border-white/10"
          }`}
        >
          <FolderArchive className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span className="hidden sm:inline max-w-[130px] truncate">
            {activeTemplate ? activeTemplate.name : "Mẫu LaTeX"}
          </span>
        </button>

        <button
          type="button"
          aria-label="Nhập Word (.docx)"
          onClick={onOpenImportDocx}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300 ${
            highlightTarget === "importDocx" ? "ring-2 ring-amber-400" : ""
          }`}
        >
          <FileUp className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden md:inline">Nhập Word</span>
        </button>

        <button
          type="button"
          aria-label="Xuất .zip"
          title="Tải file .zip và mở TeXPage để biên dịch PDF"
          onClick={onExportZip}
          disabled={!activeProjectId}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 ${
            highlightTarget === "exportZip" ? "ring-2 ring-amber-400" : ""
          }`}
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden md:inline">Xuất .zip → TeXPage</span>
        </button>
      </div>
    </header>
  );
}
