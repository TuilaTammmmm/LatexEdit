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
    <header className="h-12 bg-zinc-950 border-b border-zinc-800 px-3 flex items-center justify-between gap-3 text-zinc-100 shrink-0">
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex items-center gap-2 font-semibold text-sm tracking-tight text-white shrink-0">
          <span className="inline-flex h-6 w-6 items-center justify-center rounded bg-indigo-600 text-xs font-bold">
            TeX
          </span>
          <span className="hidden sm:inline">LatexEdit Console</span>
        </div>

        <div className="h-4 w-px bg-zinc-800" />

        <div className="flex items-center gap-1.5 min-w-0">
          <select
            aria-label="Chọn dự án"
            value={activeProjectId ?? ""}
            onChange={(e) => onSelectProject(e.target.value)}
            className="bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-xs text-zinc-100 max-w-[200px] truncate focus:outline-none focus:border-indigo-500"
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
            className="p-1.5 rounded bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-300"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>

          {activeProjectId && projects.length > 1 && (
            <button
              type="button"
              onClick={() => onDeleteProject(activeProjectId)}
              title="Xóa dự án hiện tại"
              className="p-1.5 rounded bg-zinc-900 hover:bg-red-950/60 border border-zinc-700 hover:border-red-800 text-zinc-400 hover:text-red-300"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <span className="hidden md:inline-flex items-center gap-1 text-xs text-zinc-400 mr-1">
          {saveStatus === "saving" ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
              Đang lưu...
            </>
          ) : (
            <>
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
              Đã lưu ở browser
            </>
          )}
        </span>

        <button
          type="button"
          onClick={onOpenTemplates}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-medium bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200"
          title="Quản lý mẫu LaTeX"
        >
          <FolderArchive className="w-3.5 h-3.5 text-amber-400" />
          <span className="hidden sm:inline max-w-[140px] truncate">
            {activeTemplate ? activeTemplate.name : "Mẫu: Tự do"}
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenImportDocx}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white"
        >
          <FileUp className="w-3.5 h-3.5" />
          <span>Nhập Word (.docx)</span>
        </button>

        <button
          type="button"
          onClick={onExportZip}
          disabled={!activeProjectId}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Xuất .zip</span>
        </button>
      </div>
    </header>
  );
}
