"use client";

import React from "react";
import {
  FileUp,
  FolderArchive,
  Download,
  Plus,
  CheckCircle2,
  Loader2,
  Trash2,
} from "lucide-react";
import type { ProjectRecord, TemplateRecord } from "@/lib/types";

interface TopBarProps {
  projects: ProjectRecord[];
  activeProjectId: string | null;
  activeTemplate?: TemplateRecord;
  saveStatus: "saved" | "saving";
  onSelectProject: (id: string) => void;
  onNewProject: () => void;
  onDeleteProject: (id: string) => void;
  onOpenImportDocx: () => void;
  onOpenTemplates: () => void;
  onExportZip: () => void;
}

export function TopBar({
  projects,
  activeProjectId,
  activeTemplate,
  saveStatus,
  onSelectProject,
  onNewProject,
  onDeleteProject,
  onOpenImportDocx,
  onOpenTemplates,
  onExportZip,
}: TopBarProps) {
  return (
    <header className="print:hidden h-12 bg-[#0b0d12] border-b border-white/8 px-3.5 flex items-center justify-between gap-3 text-zinc-100 shrink-0">
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex items-center gap-2 font-semibold text-sm tracking-tight text-white shrink-0">
          <span className="inline-flex h-6 px-1.5 items-center justify-center rounded-md bg-indigo-500/20 border border-indigo-400/30 text-indigo-300 text-[11px] font-mono font-bold">
            TeX
          </span>
          <span className="hidden sm:inline text-zinc-100">LatexEdit</span>
        </div>

        <div className="h-4 w-px bg-white/10" />

        <div className="flex items-center gap-1.5 min-w-0">
          <select
            aria-label="Chọn dự án"
            value={activeProjectId ?? ""}
            onChange={(e) => onSelectProject(e.target.value)}
            className="bg-[#131620] border border-white/10 hover:border-white/20 rounded-lg px-2.5 py-1 text-xs text-zinc-100 max-w-[210px] truncate focus:outline-none focus:border-indigo-500 transition"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={onNewProject}
            title="Tạo dự án mới"
            className="p-1.5 rounded-lg bg-[#131620] hover:bg-white/10 border border-white/10 text-zinc-300 transition"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>

          {activeProjectId && projects.length > 1 && (
            <button
              type="button"
              onClick={() => onDeleteProject(activeProjectId)}
              title="Xóa dự án hiện tại"
              className="p-1.5 rounded-lg bg-[#131620] hover:bg-red-500/15 border border-white/10 hover:border-red-500/30 text-zinc-400 hover:text-red-300 transition"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <span className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.03] border border-white/8 text-[11px] text-zinc-400">
          {saveStatus === "saving" ? (
            <>
              <Loader2 className="w-3 h-3 animate-spin text-amber-400" />
              Đang lưu...
            </>
          ) : (
            <>
              <CheckCircle2 className="w-3 h-3 text-emerald-400" />
              Đã lưu tại trình duyệt
            </>
          )}
        </span>

        <button
          type="button"
          onClick={onOpenTemplates}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-[#131620] hover:bg-white/10 border border-white/10 text-zinc-200 transition"
          title="Quản lý mẫu LaTeX (.zip)"
        >
          <FolderArchive className="w-3.5 h-3.5 text-amber-400" />
          <span className="hidden sm:inline max-w-[150px] truncate">
            {activeTemplate ? activeTemplate.name : "Tự tách theo Word"}
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenImportDocx}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white shadow-sm shadow-indigo-950/40 transition"
        >
          <FileUp className="w-3.5 h-3.5" />
          <span>Nhập Word (.docx)</span>
        </button>

        <button
          type="button"
          onClick={onExportZip}
          disabled={!activeProjectId}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white transition"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Xuất .zip</span>
        </button>
      </div>
    </header>
  );
}
