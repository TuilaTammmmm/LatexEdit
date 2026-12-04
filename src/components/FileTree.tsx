"use client";

import React, { useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  FileCode2,
  FileImage,
  FilePlus2,
  Folder,
  FolderOpen,
  ImagePlus,
  Pencil,
  Trash2,
} from "lucide-react";
import type { VirtualFileRecord } from "@/lib/types";

interface FileTreeProps {
  files: VirtualFileRecord[];
  activePath: string | null;
  onSelectFile: (path: string) => void;
  onCreateFile: (path: string) => void;
  onUploadImages: (files: FileList) => void;
  onRename: (oldPath: string, newPath: string) => void;
  onDelete: (path: string) => void;
}

interface TreeNode {
  name: string;
  fullPath: string;
  isDir: boolean;
  file?: VirtualFileRecord;
  children: TreeNode[];
}

function buildTree(files: VirtualFileRecord[]): TreeNode[] {
  const root: TreeNode[] = [];

  for (const file of files) {
    const parts = file.path.split("/");
    let currentLevel = root;
    let accum = "";

    parts.forEach((part, idx) => {
      accum = accum ? `${accum}/${part}` : part;
      const isLast = idx === parts.length - 1;
      let node = currentLevel.find((n) => n.name === part && n.isDir === !isLast);
      if (!node) {
        node = {
          name: part,
          fullPath: accum,
          isDir: !isLast,
          file: isLast ? file : undefined,
          children: [],
        };
        currentLevel.push(node);
      }
      currentLevel = node.children;
    });
  }

  const sortNodes = (nodes: TreeNode[]): TreeNode[] =>
    nodes
      .sort((a, b) => {
        if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
        return a.name.localeCompare(b.name);
      })
      .map((n) => ({ ...n, children: sortNodes(n.children) }));

  return sortNodes(root);
}

export function FileTree({
  files,
  activePath,
  onSelectFile,
  onCreateFile,
  onUploadImages,
  onRename,
  onDelete,
}: FileTreeProps) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const imageInputRef = useRef<HTMLInputElement>(null);

  const tree = useMemo(() => buildTree(files), [files]);

  const toggleDir = (path: string) => {
    setCollapsed((prev) => ({ ...prev, [path]: !prev[path] }));
  };

  const handleNewFile = () => {
    const name = window.prompt("Nhập đường dẫn file mới (vd: Chapters/03-KetLuan.tex):");
    if (name && name.trim()) {
      onCreateFile(name.trim());
    }
  };

  const handleRenameClick = (e: React.MouseEvent, oldPath: string) => {
    e.stopPropagation();
    const next = window.prompt("Đổi tên / đường dẫn thành:", oldPath);
    if (next && next.trim() && next.trim() !== oldPath) {
      onRename(oldPath, next.trim());
    }
  };

  const handleDeleteClick = (e: React.MouseEvent, path: string) => {
    e.stopPropagation();
    if (window.confirm(`Xóa "${path}"?`)) {
      onDelete(path);
    }
  };

  const renderNode = (node: TreeNode, depth: number): React.ReactNode => {
    const isCollapsed = collapsed[node.fullPath] ?? false;
    const isActive = !node.isDir && node.fullPath === activePath;
    const isImage =
      node.file?.type === "binary" ||
      /\.(png|jpg|jpeg|gif|svg|webp)$/i.test(node.name);

    return (
      <div key={node.fullPath}>
        <div
          onClick={() =>
            node.isDir ? toggleDir(node.fullPath) : onSelectFile(node.fullPath)
          }
          style={{ paddingLeft: `${depth * 12 + 8}px` }}
          className={`group flex items-center justify-between pr-2 py-1 text-xs cursor-pointer select-none ${
            isActive
              ? "bg-indigo-600/25 text-indigo-200 font-medium"
              : "text-zinc-300 hover:bg-zinc-800/70"
          }`}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            {node.isDir ? (
              <>
                {isCollapsed ? (
                  <ChevronRight className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                )}
                {isCollapsed ? (
                  <Folder className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                ) : (
                  <FolderOpen className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                )}
              </>
            ) : isImage ? (
              <FileImage className="w-3.5 h-3.5 text-emerald-400 shrink-0 ml-4" />
            ) : (
              <FileCode2 className="w-3.5 h-3.5 text-sky-400 shrink-0 ml-4" />
            )}
            <span className="truncate">{node.name}</span>
          </div>

          <div className="hidden group-hover:flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={(e) => handleRenameClick(e, node.fullPath)}
              title="Đổi tên"
              className="p-0.5 rounded hover:bg-zinc-700 text-zinc-400 hover:text-zinc-100"
            >
              <Pencil className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={(e) => handleDeleteClick(e, node.fullPath)}
              title="Xóa"
              className="p-0.5 rounded hover:bg-red-900/60 text-zinc-400 hover:text-red-300"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        </div>

        {node.isDir && !isCollapsed && (
          <div>{node.children.map((child) => renderNode(child, depth + 1))}</div>
        )}
      </div>
    );
  };

  return (
    <aside className="w-60 bg-zinc-900 border-r border-zinc-800 flex flex-col shrink-0 h-full">
      <div className="px-3 py-2 border-b border-zinc-800 flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
          Cấu trúc tệp
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleNewFile}
            title="Thêm file mới"
            className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-100"
          >
            <FilePlus2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => imageInputRef.current?.click()}
            title="Tải ảnh vào Figures/"
            className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-100"
          >
            <ImagePlus className="w-3.5 h-3.5" />
          </button>
          <input
            ref={imageInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                onUploadImages(e.target.files);
                e.target.value = "";
              }
            }}
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto py-1">
        {tree.length === 0 ? (
          <div className="p-4 text-xs text-zinc-500 text-center">
            Chưa có file nào. Hãy bấm &quot;Nhập Word (.docx)&quot; để bắt đầu.
          </div>
        ) : (
          tree.map((node) => renderNode(node, 0))
        )}
      </div>
    </aside>
  );
}
