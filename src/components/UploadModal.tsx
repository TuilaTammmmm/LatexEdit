"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FilePlus2,
  FolderUp,
  Upload,
  X,
} from "lucide-react";
import { isTextFile, normalizePath } from "@/lib/fs";

interface StagedUploadItem {
  id: string;
  file: File;
  relativeName: string;
  targetPath: string;
  exists: boolean;
  overwrite: boolean;
}

interface UploadModalProps {
  open: boolean;
  existingPaths: string[];
  initialMode?: "upload" | "folder" | "create";
  onClose: () => void;
  onCreateEmptyFile: (path: string) => Promise<void>;
  onUploadFiles: (
    items: Array<{ path: string; file: File; type: "text" | "binary" }>
  ) => Promise<void>;
}

export function UploadModal({
  open,
  existingPaths,
  initialMode = "upload",
  onClose,
  onCreateEmptyFile,
  onUploadFiles,
}: UploadModalProps) {
  const [mode, setMode] = useState<"upload" | "create">(
    initialMode === "create" ? "create" : "upload"
  );
  const [targetFolder, setTargetFolder] = useState<string>("Figures");
  const [customFolder, setCustomFolder] = useState<string>("");
  const [newFilePath, setNewFilePath] = useState<string>("Chapters/02-NoiDung.tex");
  const [staged, setStaged] = useState<StagedUploadItem[]>([]);
  const [uploading, setUploading] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const existingSet = useMemo(() => new Set(existingPaths), [existingPaths]);

  const availableFolders = useMemo(() => {
    const set = new Set<string>(["", "Chapters", "Figures", "Matter", "Variables"]);
    for (const p of existingPaths) {
      const idx = p.lastIndexOf("/");
      if (idx > 0) set.add(p.slice(0, idx));
    }
    return Array.from(set).sort();
  }, [existingPaths]);

  if (!open) return null;

  const effectiveFolder =
    targetFolder === "__custom__"
      ? normalizePath(customFolder).replace(/\/$/, "")
      : targetFolder;

  const buildTargetPath = (folder: string, relName: string) => {
    const cleanRel = normalizePath(relName);
    return folder ? `${folder}/${cleanRel}` : cleanRel;
  };

  const handleFolderChange = (nextVal: string) => {
    setTargetFolder(nextVal);
    const nextFolder =
      nextVal === "__custom__"
        ? normalizePath(customFolder).replace(/\/$/, "")
        : nextVal;
    setStaged((prev) =>
      prev.map((item) => {
        const tp = buildTargetPath(nextFolder, item.relativeName);
        const exists = existingSet.has(tp);
        return { ...item, targetPath: tp, exists, overwrite: exists ? item.overwrite : true };
      })
    );
  };

  const handleFilesPicked = (fileList: FileList | null, isFolder: boolean) => {
    if (!fileList || fileList.length === 0) return;
    const rawFiles = Array.from(fileList);

    // Strip common top folder name when uploading a folder via webkitdirectory
    let commonPrefix = "";
    if (isFolder && rawFiles.length > 0) {
      const firstRel = rawFiles[0].webkitRelativePath || rawFiles[0].name;
      const firstSeg = firstRel.split("/")[0];
      if (
        firstSeg &&
        rawFiles.every((f) =>
          (f.webkitRelativePath || f.name).startsWith(`${firstSeg}/`)
        )
      ) {
        commonPrefix = `${firstSeg}/`;
      }
    }

    const nextItems: StagedUploadItem[] = rawFiles
      .filter((f) => !f.name.startsWith("."))
      .map((file, idx) => {
        const rawRel = isFolder ? file.webkitRelativePath || file.name : file.name;
        const relativeName = commonPrefix ? rawRel.slice(commonPrefix.length) : rawRel;
        const tp = buildTargetPath(effectiveFolder, relativeName);
        const exists = existingSet.has(tp);
        return {
          id: `${tp}-${idx}`,
          file,
          relativeName,
          targetPath: tp,
          exists,
          overwrite: !exists,
        };
      });

    setStaged(nextItems);
  };

  const conflictCount = staged.filter((s) => s.exists).length;
  const readyItems = staged.filter((s) => !s.exists || s.overwrite);

  const handleSubmitUpload = async () => {
    if (readyItems.length === 0) return;
    setUploading(true);
    try {
      await onUploadFiles(
        readyItems.map((item) => ({
          path: item.targetPath,
          file: item.file,
          type: isTextFile(item.targetPath) ? "text" : "binary",
        }))
      );
      setStaged([]);
      onClose();
    } finally {
      setUploading(false);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFilePath.trim()) return;
    setUploading(true);
    try {
      await onCreateEmptyFile(normalizePath(newFilePath.trim()));
      onClose();
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-2xl bg-[#12141b] border border-white/10 rounded-xl shadow-2xl overflow-hidden text-zinc-100 flex flex-col max-h-[88vh]">
        <div className="px-5 py-3.5 border-b border-white/8 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Upload className="w-4 h-4 text-indigo-400" />
            <h2 className="text-sm font-semibold text-white">
              Tải tệp / Thư mục hoặc Tạo tệp mới
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md text-zinc-400 hover:text-white hover:bg-white/8"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 pt-3 border-b border-white/8 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setMode("upload")}
            className={`px-3 py-1.5 text-xs font-medium border-b-2 transition ${
              mode === "upload"
                ? "border-indigo-500 text-indigo-300"
                : "border-transparent text-zinc-400 hover:text-zinc-200"
            }`}
          >
            Tải tệp / Thư mục lên
          </button>
          <button
            type="button"
            onClick={() => setMode("create")}
            className={`px-3 py-1.5 text-xs font-medium border-b-2 transition ${
              mode === "create"
                ? "border-indigo-500 text-indigo-300"
                : "border-transparent text-zinc-400 hover:text-zinc-200"
            }`}
          >
            Tạo tệp trống mới
          </button>
        </div>

        {mode === "create" ? (
          <form onSubmit={handleCreateSubmit} className="p-5 space-y-4">
            <div>
              <label className="block text-xs text-zinc-400 mb-1.5">
                Đường dẫn tệp LaTeX mới
              </label>
              <input
                autoFocus
                type="text"
                value={newFilePath}
                onChange={(e) => setNewFilePath(e.target.value)}
                placeholder="Chapters/02-NoiDung.tex"
                className="w-full bg-[#0a0c10] border border-white/15 focus:border-indigo-500 rounded-lg px-3 py-2 text-xs font-mono text-white outline-none"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 rounded-lg text-xs bg-white/5 hover:bg-white/10 text-zinc-300"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={uploading || !newFilePath.trim()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white"
              >
                <FilePlus2 className="w-3.5 h-3.5" />
                <span>Tạo tệp</span>
              </button>
            </div>
          </form>
        ) : (
          <>
            <div className="p-5 space-y-4 overflow-y-auto flex-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-zinc-400 mb-1">
                    1. Chọn thư mục đích trước khi tải lên
                  </label>
                  <select
                    value={targetFolder}
                    onChange={(e) => handleFolderChange(e.target.value)}
                    className="w-full bg-[#0a0c10] border border-white/15 rounded-lg px-3 py-2 text-xs text-white"
                  >
                    {availableFolders.map((f) => (
                      <option key={f || "__root__"} value={f}>
                        {f === "" ? "/ (Thư mục gốc)" : `${f}/`}
                      </option>
                    ))}
                    <option value="__custom__">+ Nhập tên thư mục khác...</option>
                  </select>
                </div>

                {targetFolder === "__custom__" && (
                  <div>
                    <label className="block text-xs text-zinc-400 mb-1">
                      Tên thư mục mới
                    </label>
                    <input
                      type="text"
                      value={customFolder}
                      onChange={(e) => {
                        setCustomFolder(e.target.value);
                        const clean = normalizePath(e.target.value).replace(/\/$/, "");
                        setStaged((prev) =>
                          prev.map((item) => {
                            const tp = buildTargetPath(clean, item.relativeName);
                            const exists = existingSet.has(tp);
                            return { ...item, targetPath: tp, exists };
                          })
                        );
                      }}
                      placeholder="vd: Chapters/Part1"
                      className="w-full bg-[#0a0c10] border border-white/15 rounded-lg px-3 py-2 text-xs font-mono text-white"
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex flex-col items-center justify-center border border-dashed border-white/20 hover:border-indigo-400 rounded-lg p-4 bg-[#0a0c10] transition"
                >
                  <Upload className="w-5 h-5 text-indigo-400 mb-1.5" />
                  <span className="text-xs font-medium text-zinc-200">
                    Chọn tệp (.tex, ảnh, .bib...)
                  </span>
                  <span className="text-[11px] text-zinc-500 mt-0.5">
                    Chọn 1 hoặc nhiều tệp
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => folderInputRef.current?.click()}
                  className="flex flex-col items-center justify-center border border-dashed border-white/20 hover:border-amber-400 rounded-lg p-4 bg-[#0a0c10] transition"
                >
                  <FolderUp className="w-5 h-5 text-amber-400 mb-1.5" />
                  <span className="text-xs font-medium text-zinc-200">
                    Up cả thư mục (Folder)
                  </span>
                  <span className="text-[11px] text-zinc-500 mt-0.5">
                    Giữ nguyên cấu trúc con bên trong
                  </span>
                </button>

                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    handleFilesPicked(e.target.files, false);
                    e.target.value = "";
                  }}
                />
                <input
                  ref={folderInputRef}
                  type="file"
                  webkitdirectory=""
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    handleFilesPicked(e.target.files, true);
                    e.target.value = "";
                  }}
                />
              </div>

              {staged.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-zinc-300 font-medium">
                      Danh sách tệp chuẩn bị tải ({staged.length})
                    </span>
                    {conflictCount > 0 && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setStaged((prev) =>
                              prev.map((s) => ({ ...s, overwrite: true }))
                            )
                          }
                          className="text-[11px] px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/30"
                        >
                          Ghi đè tất cả ({conflictCount})
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setStaged((prev) =>
                              prev.map((s) =>
                                s.exists ? { ...s, overwrite: false } : s
                              )
                            )
                          }
                          className="text-[11px] px-2 py-0.5 rounded bg-white/5 hover:bg-white/10 text-zinc-300"
                        >
                          Bỏ qua file trùng
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
                    {staged.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-2 bg-[#0a0c10] border border-white/8 rounded-md px-3 py-1.5 text-xs"
                      >
                        <span className="font-mono text-[11px] text-zinc-200 truncate">
                          {item.targetPath}
                        </span>

                        {item.exists ? (
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/25">
                              <AlertTriangle className="w-3 h-3" />
                              Đã có
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setStaged((prev) =>
                                  prev.map((s) =>
                                    s.id === item.id
                                      ? { ...s, overwrite: !s.overwrite }
                                      : s
                                  )
                                )
                              }
                              className={`px-2 py-0.5 rounded text-[11px] font-medium transition ${
                                item.overwrite
                                  ? "bg-amber-600 text-white"
                                  : "bg-white/8 text-zinc-400 hover:text-white"
                              }`}
                            >
                              {item.overwrite ? "Sẽ ghi đè" : "Ghi đè (Overwrite)"}
                            </button>
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/25 shrink-0">
                            <CheckCircle2 className="w-3 h-3" />
                            Mới
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="px-5 py-3 bg-[#0d0f15] border-t border-white/8 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 rounded-lg text-xs bg-white/5 hover:bg-white/10 text-zinc-300"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={readyItems.length === 0 || uploading}
                onClick={handleSubmitUpload}
                className="px-4 py-1.5 rounded-lg text-xs font-medium bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white"
              >
                {uploading
                  ? "Đang tải lên..."
                  : `Tải lên (${readyItems.length} tệp)`}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
