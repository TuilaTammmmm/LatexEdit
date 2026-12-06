"use client";

import React, { useState } from "react";
import { FolderArchive, Trash2, Upload } from "lucide-react";
import { ModalShell } from "./ui/ModalShell";
import type { TemplateRecord } from "@/lib/types";

interface TemplateModalProps {
  open: boolean;
  templates: TemplateRecord[];
  activeTemplateId?: string;
  onClose: () => void;
  onSelectTemplate: (templateId?: string) => void;
  onImportZip: (name: string, buffer: ArrayBuffer) => Promise<void>;
  onDeleteTemplate: (templateId: string) => Promise<void>;
}

export function TemplateModal({
  open,
  templates,
  activeTemplateId,
  onClose,
  onSelectTemplate,
  onImportZip,
  onDeleteTemplate,
}: TemplateModalProps) {
  const [tplName, setTplName] = useState("");
  const [uploading, setUploading] = useState(false);

  const handleFileUpload = async (file: File) => {
    setUploading(true);
    try {
      const name = tplName.trim() || file.name.replace(/\.zip$/i, "");
      const buf = await file.arrayBuffer();
      await onImportZip(name, buf);
      setTplName("");
    } finally {
      setUploading(false);
    }
  };

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title="Quản lý Mẫu LaTeX"
      icon={<FolderArchive className="w-4 h-4 text-amber-400 shrink-0" />}
      maxWidthClass="max-w-xl"
    >
      <div className="p-5 space-y-4 overflow-y-auto">
          <div className="space-y-2 max-h-60 overflow-y-auto">
            <div
              onClick={() => {
                onSelectTemplate(undefined);
                onClose();
              }}
              className={`p-3 rounded-lg border cursor-pointer text-xs ${
                !activeTemplateId
                  ? "border-indigo-500 bg-indigo-950/30"
                  : "border-zinc-800 bg-zinc-950 hover:border-zinc-700"
              }`}
            >
              <div className="font-medium text-zinc-100">
                Không dùng mẫu (Tự tách theo mục Word)
              </div>
              <div className="text-zinc-400 mt-0.5">
                Tự động sinh main.tex + Chapters/ + Figures/ sạch sẽ từ file Word.
              </div>
            </div>

            {templates.length === 0 && (
              <div className="p-3 rounded-lg border border-dashed border-zinc-800 text-xs text-zinc-500 text-center">
                Chưa có mẫu riêng nào được nạp. Bạn có thể upload file .zip mẫu LaTeX bên dưới nếu muốn.
              </div>
            )}

            {templates.map((tpl) => (
              <div
                key={tpl.id}
                onClick={() => {
                  onSelectTemplate(tpl.id);
                  onClose();
                }}
                className={`p-3 rounded-lg border cursor-pointer text-xs flex items-center justify-between gap-3 ${
                  activeTemplateId === tpl.id
                    ? "border-indigo-500 bg-indigo-950/30"
                    : "border-zinc-800 bg-zinc-950 hover:border-zinc-700"
                }`}
              >
                <div className="min-w-0">
                  <div className="font-medium text-zinc-100 flex items-center gap-2">
                    <span className="truncate">{tpl.name}</span>
                    {tpl.isBuiltin && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-950 text-amber-300 border border-amber-800">
                        Mặc định
                      </span>
                    )}
                  </div>
                  <div className="text-zinc-400 mt-0.5 truncate">
                    {tpl.description} • File gốc: {tpl.mainFile}
                  </div>
                </div>

                {!tpl.isBuiltin && (
                    <button
                      type="button"
                      aria-label="Xóa mẫu"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteTemplate(tpl.id);
                      }}
                      className="p-1.5 rounded hover:bg-red-950 text-zinc-400 hover:text-red-300"
                    >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className="border-t border-zinc-800 pt-4 space-y-2">
            <label className="block text-xs font-medium text-zinc-300">
              Import mẫu LaTeX của riêng bạn (.zip)
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                placeholder="Tên mẫu (tùy chọn)"
                value={tplName}
                onChange={(e) => setTplName(e.target.value)}
                className="flex-1 bg-zinc-950 border border-zinc-700 rounded px-3 py-1.5 text-xs"
              />
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium bg-amber-600 hover:bg-amber-500 text-white cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>{uploading ? "Đang nạp..." : "Chọn .zip"}</span>
                <input
                  type="file"
                  accept=".zip"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) handleFileUpload(file);
                  }}
                />
              </label>
            </div>
          </div>
        </div>
    </ModalShell>
  );
}
