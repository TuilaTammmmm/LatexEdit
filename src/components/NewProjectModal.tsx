"use client";

import React, { useEffect, useRef, useState } from "react";
import { FileCode2, FolderUp, FolderArchive, X } from "lucide-react";
import { isTextFile, normalizePath } from "@/lib/fs";
import type { VirtualFileInput } from "@/lib/types";

interface NewProjectModalProps {
  open: boolean;
  onClose: () => void;
  onCreateBlank: (name: string) => Promise<void>;
  onCreateFromZip: (name: string, buffer: ArrayBuffer) => Promise<void>;
  onCreateFromFolder: (
    name: string,
    files: VirtualFileInput[],
    mainFile: string
  ) => Promise<void>;
}

export function NewProjectModal({
  open,
  onClose,
  onCreateBlank,
  onCreateFromZip,
  onCreateFromFolder,
}: NewProjectModalProps) {
  const [name, setName] = useState("Báo cáo mới");
  const [loading, setLoading] = useState(false);

  const folderInputRef = useRef<HTMLInputElement>(null);
  const zipInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleFolderPicked = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setLoading(true);
    try {
      const rawFiles = Array.from(fileList).filter((f) => !f.name.startsWith("."));
      const firstRel = rawFiles[0]?.webkitRelativePath || rawFiles[0]?.name || "";
      const rootSeg = firstRel.split("/")[0];
      const hasCommonRoot =
        rootSeg &&
        rawFiles.every((f) =>
          (f.webkitRelativePath || f.name).startsWith(`${rootSeg}/`)
        );

      const inputs: VirtualFileInput[] = [];
      for (const f of rawFiles) {
        const rawPath = f.webkitRelativePath || f.name;
        const cleanPath = normalizePath(
          hasCommonRoot ? rawPath.slice(rootSeg.length + 1) : rawPath
        );
        if (!cleanPath) continue;
        if (isTextFile(cleanPath)) {
          inputs.push({ path: cleanPath, type: "text", content: await f.text() });
        } else {
          inputs.push({ path: cleanPath, type: "binary", content: f });
        }
      }

      const texPaths = inputs
        .map((i) => i.path)
        .filter((p) => p.toLowerCase().endsWith(".tex"));
      const mainFile =
        texPaths.find((p) => p === "TopicDetail.tex" || p === "main.tex") ??
        texPaths[0] ??
        "main.tex";

      await onCreateFromFolder(name.trim() || rootSeg || "Báo cáo mới", inputs, mainFile);
      onClose();
    } finally {
      setLoading(false);
    }
  };

  const handleZipPicked = async (file: File | undefined) => {
    if (!file) return;
    setLoading(true);
    try {
      const buf = await file.arrayBuffer();
      const projName =
        name.trim() && name.trim() !== "Báo cáo mới"
          ? name.trim()
          : file.name.replace(/\.zip$/i, "");
      await onCreateFromZip(projName, buf);
      onClose();
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-[#12141b] border border-white/10 rounded-xl shadow-2xl overflow-hidden text-zinc-100">
        <div className="px-5 py-3.5 border-b border-white/8 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white">Tạo báo cáo / Dự án mới</h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md text-zinc-400 hover:text-white hover:bg-white/8"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div>
            <label className="block text-xs text-zinc-400 mb-1.5">Tên báo cáo</label>
            <input
              autoFocus
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full bg-[#0a0c10] border border-white/15 focus:border-indigo-500 rounded-lg px-3 py-2 text-xs text-white outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <button
              type="button"
              disabled={loading || !name.trim()}
              onClick={async () => {
                setLoading(true);
                try {
                  await onCreateBlank(name.trim());
                  onClose();
                } finally {
                  setLoading(false);
                }
              }}
              className="flex flex-col items-center justify-center p-3.5 rounded-lg border border-white/10 bg-[#0a0c10] hover:border-indigo-500/60 hover:bg-indigo-500/10 transition text-center"
            >
              <FileCode2 className="w-5 h-5 text-indigo-400 mb-1.5" />
              <span className="text-xs font-medium text-white">Dự án trống</span>
              <span className="text-[10px] text-zinc-500 mt-0.5">Tạo main.tex cơ bản</span>
            </button>

            <button
              type="button"
              disabled={loading}
              onClick={() => folderInputRef.current?.click()}
              className="flex flex-col items-center justify-center p-3.5 rounded-lg border border-white/10 bg-[#0a0c10] hover:border-amber-500/60 hover:bg-amber-500/10 transition text-center"
            >
              <FolderUp className="w-5 h-5 text-amber-400 mb-1.5" />
              <span className="text-xs font-medium text-white">Up cả thư mục</span>
              <span className="text-[10px] text-zinc-500 mt-0.5">Nạp folder LaTeX</span>
            </button>

            <button
              type="button"
              disabled={loading}
              onClick={() => zipInputRef.current?.click()}
              className="flex flex-col items-center justify-center p-3.5 rounded-lg border border-white/10 bg-[#0a0c10] hover:border-emerald-500/60 hover:bg-emerald-500/10 transition text-center"
            >
              <FolderArchive className="w-5 h-5 text-emerald-400 mb-1.5" />
              <span className="text-xs font-medium text-white">Up file .zip</span>
              <span className="text-[10px] text-zinc-500 mt-0.5">Nạp dự án nén .zip</span>
            </button>
          </div>

          <input
            ref={folderInputRef}
            type="file"
            webkitdirectory=""
            multiple
            className="hidden"
            onChange={(e) => {
              handleFolderPicked(e.target.files);
              e.target.value = "";
            }}
          />
          <input
            ref={zipInputRef}
            type="file"
            accept=".zip"
            className="hidden"
            onChange={(e) => {
              handleZipPicked(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </div>
      </div>
    </div>
  );
}
