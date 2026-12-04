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
  onRequestNewFile: () => void;
  onUploadImages: (files: FileList) => void;
  onRename: (oldPath: string, newPath: string) => void;
  onRequestDelete: (path: string) => void;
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
  onRequestNewFile,
  onUploadImages,
  onRename,
  onRequestDelete,
}: FileTreeProps) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [editingPath, setEditingPath] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState<string>("");
  const imageInputRef = useRef<HTMLInputElement>(null);

  const tree = useMemo(() => buildTree(files), [files]);

  const toggleDir = (path: string) => {
    setCollapsed((prev) => ({ ...prev, [path]: !prev[path] }));
  };

  const startInlineRename = (e: React.MouseEvent, oldPath: string) => {
    e.stopPropagation();
    setEditingPath(oldPath);
    setEditingValue(oldPath);
  };

  const commitInlineRename = () => {
    if (editingPath && editingValue.trim() && editingValue.trim() !== editingPath) {
      onRename(editingPath, editingValue.trim());
    }
    setEditingPath(null);
  };

  const renderNode = (node: TreeNode, depth: number): React.ReactNode => {
    const isCollapsed = collapsed[node.fullPath] ?? false;
    const isActive = !node.isDir && node.fullPath === activePath;
    const isEditing = editingPath === node.fullPath;
    const isImage =
      node.file?.type === "binary" ||
      /\.(png|jpg|jpeg|gif|svg|webp)$/i.test(node.name);

    return (
      <div key={node.fullPath}>
        <div
          onClick={() =>
            node.isDir ? toggleDir(node.fullPath) : onSelectFile(node.fullPath)
          }
          style={{ paddingLeft: `${depth * 12 + 10}px` }}
          className={`group flex items-center justify-between pr-2 py-1.5 text-xs cursor-pointer select-none border-l-2 transition ${
            isActive
              ? "border-indigo-400 bg-indigo-500/12 text-indigo-100 font-medium"
              : "border-transparent text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]"
          }`}
        >
          {isEditing ? (
            <input
              autoFocus
              type="text"
              value={editingValue}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setEditingValue(e.target.value)}
              onBlur={commitInlineRename}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitInlineRename();
                if (e.key === "Escape") setEditingPath(null);
              }}
              className="flex-1 bg-[#0a0c10] border border-indigo-500 rounded px-1.5 py-0.5 text-[11px] font-mono text-white outline-none"
            />
          ) : (
            <>
              <div className="flex items-center gap-1.5 min-w-0">
                {node.isDir ? (
                  <>
                    {isCollapsed ? (
                      <ChevronRight className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                    )}
                    {isCollapsed ? (
                      <Folder className="w-3.5 h-3.5 text-amber-400/90 shrink-0" />
                    ) : (
                      <FolderOpen className="w-3.5 h-3.5 text-amber-400/90 shrink-0" />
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
                  onClick={(e) => startInlineRename(e, node.fullPath)}
                  title="Đổi tên"
                  className="p-0.5 rounded hover:bg-white/10 text-zinc-400 hover:text-white"
                >
                  <Pencil className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRequestDelete(node.fullPath);
                  }}
                  title="Xóa"
                  className="p-0.5 rounded hover:bg-red-500/20 text-zinc-400 hover:text-red-300"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            </>
          )}
        </div>

        {node.isDir && !isCollapsed && (
          <div>{node.children.map((child) => renderNode(child, depth + 1))}</div>
        )}
      </div>
    );
  };

  return (
    <aside className="print:hidden w-64 bg-[#101218] border-r border-white/8 flex flex-col shrink-0 h-full">
      <div className="px-3 py-2.5 border-b border-white/8 flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
          Cấu trúc tệp
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onRequestNewFile}
            title="Thêm file mới"
            className="p-1 rounded-md hover:bg-white/8 text-zinc-400 hover:text-white transition"
          >
            <FilePlus2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => imageInputRef.current?.click()}
            title="Tải ảnh vào Figures/"
            className="p-1 rounded-md hover:bg-white/8 text-zinc-400 hover:text-white transition"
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

      <div className="flex-1 overflow-y-auto py-1.5">
        {tree.length === 0 ? (
          <div className="p-4 text-xs text-zinc-500 text-center leading-relaxed">
            Chưa có file nào. Hãy bấm &quot;Nhập Word (.docx)&quot; để bắt đầu.
          </div>
        ) : (
          tree.map((node) => renderNode(node, 0))
        )}
      </div>
    </aside>
  );
}
