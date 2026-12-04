"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  createProject,
  deleteFileOrFolder,
  deleteProject,
  deleteTemplate,
  exportProjectZip,
  importTemplateZip,
  listProjectFiles,
  listProjects,
  listTemplates,
  renameFileOrFolder,
  upsertFile,
} from "@/lib/fs";
import { getBuiltinLatexTemplate } from "@/lib/presets/latex-template";
import type {
  ProjectRecord,
  TemplateRecord,
  VirtualFileInput,
  VirtualFileRecord,
} from "@/lib/types";
import { TopBar } from "./TopBar";
import { FileTree } from "./FileTree";
import { CodeEditor } from "./CodeEditor";
import { PreviewPane } from "./PreviewPane";
import { ImportDocxModal } from "./ImportDocxModal";
import { TemplateModal } from "./TemplateModal";

export function ConsoleWorkspace() {
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [files, setFiles] = useState<VirtualFileRecord[]>([]);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [editorText, setEditorText] = useState<string>("");
  const [templates, setTemplates] = useState<TemplateRecord[]>([]);
  const [activeTemplateId, setActiveTemplateId] = useState<string | undefined>(
    "builtin-latex-template"
  );
  const [saveStatus, setSaveStatus] = useState<"saved" | "saving">("saved");
  const [importOpen, setImportOpen] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);

  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadFilesForProject = useCallback(async (projectId: string, preferredPath?: string) => {
    const list = await listProjectFiles(projectId);
    setFiles(list);
    const target =
      (preferredPath && list.find((f) => f.path === preferredPath)) ||
      list.find((f) => f.path.endsWith(".tex")) ||
      list[0];
    if (target) {
      setActivePath(target.path);
      setEditorText(
        target.type === "text" && typeof target.content === "string"
          ? target.content
          : ""
      );
    } else {
      setActivePath(null);
      setEditorText("");
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const builtin = getBuiltinLatexTemplate();
      const customTpls = await listTemplates();
      if (!cancelled) {
        setTemplates([builtin, ...customTpls]);
      }

      let projs = await listProjects();
      if (projs.length === 0) {
        const initialFiles: VirtualFileInput[] = builtin.files.map((f) => ({
          path: f.path,
          type: f.type,
          content:
            f.type === "text"
              ? (f.content as string)
              : new Blob([new Uint8Array(f.content as Uint8Array).buffer]),
        }));
        initialFiles.push({
          path: "Chapters/01-Chuong1.tex",
          type: "text",
          content:
            "\\chapter{Giới thiệu}\n\nNhấn nút \\textbf{Nhập Word (.docx)} ở thanh trên để tự động tách tài liệu Word vào bộ file LaTeX này.\n",
        });
        await createProject(
          "Dự án mẫu (Latex_Template)",
          initialFiles,
          builtin.mainFile,
          builtin.id
        );
        projs = await listProjects();
      }

      if (!cancelled && projs.length > 0) {
        setProjects(projs);
        setActiveProjectId(projs[0].id);
        setActiveTemplateId(projs[0].templateId ?? builtin.id);
        await loadFilesForProject(projs[0].id, projs[0].mainFile);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [loadFilesForProject]);

  // Build Object URLs for binary assets (Figures/*)
  const assetUrlMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const f of files) {
      if (f.type === "binary" && f.content instanceof Blob) {
        map[f.path] = URL.createObjectURL(f.content);
      }
    }
    return map;
  }, [files]);

  useEffect(() => {
    return () => {
      Object.values(assetUrlMap).forEach((url) => URL.revokeObjectURL(url));
    };
  }, [assetUrlMap]);

  const activeFile = useMemo(
    () => files.find((f) => f.path === activePath),
    [files, activePath]
  );

  const activeTemplate = useMemo(
    () => templates.find((t) => t.id === activeTemplateId),
    [templates, activeTemplateId]
  );

  const handleSelectProject = async (id: string) => {
    setActiveProjectId(id);
    const proj = projects.find((p) => p.id === id);
    if (proj) {
      setActiveTemplateId(proj.templateId);
      await loadFilesForProject(id, proj.mainFile);
    }
  };

  const handleNewProject = async () => {
    const name = window.prompt("Tên dự án mới:", "Báo cáo mới");
    if (!name || !name.trim()) return;
    const id = await createProject(
      name.trim(),
      [
        {
          path: "main.tex",
          type: "text",
          content:
            "\\documentclass[12pt,a4paper]{report}\n\\usepackage[utf8]{vietnam}\n\\begin{document}\n\\chapter{Mở đầu}\nNội dung mới.\n\\end{document}\n",
        },
      ],
      "main.tex"
    );
    const projs = await listProjects();
    setProjects(projs);
    setActiveProjectId(id);
    await loadFilesForProject(id, "main.tex");
  };

  const handleDeleteProject = async (id: string) => {
    if (!window.confirm("Xóa dự án này khỏi trình duyệt?")) return;
    await deleteProject(id);
    const projs = await listProjects();
    setProjects(projs);
    if (projs.length > 0) {
      setActiveProjectId(projs[0].id);
      await loadFilesForProject(projs[0].id, projs[0].mainFile);
    } else {
      setActiveProjectId(null);
      setFiles([]);
      setActivePath(null);
    }
  };

  const handleSelectFile = (path: string) => {
    setActivePath(path);
    const f = files.find((item) => item.path === path);
    if (f && f.type === "text" && typeof f.content === "string") {
      setEditorText(f.content);
    } else {
      setEditorText("");
    }
  };

  const handleEditorChange = (nextValue: string) => {
    setEditorText(nextValue);
    if (!activeProjectId || !activePath) return;

    setSaveStatus("saving");
    setFiles((prev) =>
      prev.map((f) => (f.path === activePath ? { ...f, content: nextValue } : f))
    );

    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    const projId = activeProjectId;
    const filePath = activePath;
    saveTimerRef.current = setTimeout(async () => {
      await upsertFile(projId, filePath, nextValue, "text");
      setSaveStatus("saved");
    }, 350);
  };

  const handleCreateFile = async (path: string) => {
    if (!activeProjectId) return;
    await upsertFile(activeProjectId, path, "% Tệp mới\n", "text");
    await loadFilesForProject(activeProjectId, path);
  };

  const handleUploadImages = async (fileList: FileList) => {
    if (!activeProjectId) return;
    for (const file of Array.from(fileList)) {
      await upsertFile(activeProjectId, `Figures/${file.name}`, file, "binary");
    }
    await loadFilesForProject(activeProjectId, activePath ?? undefined);
  };

  const handleRename = async (oldPath: string, newPath: string) => {
    if (!activeProjectId) return;
    await renameFileOrFolder(activeProjectId, oldPath, newPath);
    await loadFilesForProject(
      activeProjectId,
      activePath === oldPath ? newPath : activePath ?? undefined
    );
  };

  const handleDelete = async (path: string) => {
    if (!activeProjectId) return;
    await deleteFileOrFolder(activeProjectId, path);
    await loadFilesForProject(activeProjectId);
  };

  const handleExportZip = async () => {
    if (!activeProjectId) return;
    const proj = projects.find((p) => p.id === activeProjectId);
    const blob = await exportProjectZip(activeProjectId);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(proj?.name ?? "latex-project").replace(/\s+/g, "_")}.zip`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleConfirmImportDocx = async (payload: {
    projectName: string;
    files: VirtualFileInput[];
    mainFile: string;
    templateId?: string;
  }) => {
    const id = await createProject(
      payload.projectName,
      payload.files,
      payload.mainFile,
      payload.templateId
    );
    const projs = await listProjects();
    setProjects(projs);
    setActiveProjectId(id);
    setActiveTemplateId(payload.templateId);
    await loadFilesForProject(id, payload.mainFile);
  };

  const handleImportTemplateZip = async (name: string, buffer: ArrayBuffer) => {
    const tpl = await importTemplateZip(name, buffer);
    const customTpls = await listTemplates();
    setTemplates([getBuiltinLatexTemplate(), ...customTpls]);
    setActiveTemplateId(tpl.id);
  };

  const handleDeleteTemplate = async (id: string) => {
    await deleteTemplate(id);
    const customTpls = await listTemplates();
    setTemplates([getBuiltinLatexTemplate(), ...customTpls]);
    if (activeTemplateId === id) {
      setActiveTemplateId("builtin-latex-template");
    }
  };

  return (
    <div className="h-screen w-screen flex flex-col bg-zinc-950 overflow-hidden">
      <TopBar
        projects={projects}
        activeProjectId={activeProjectId}
        activeTemplate={activeTemplate}
        saveStatus={saveStatus}
        onSelectProject={handleSelectProject}
        onNewProject={handleNewProject}
        onDeleteProject={handleDeleteProject}
        onOpenImportDocx={() => setImportOpen(true)}
        onOpenTemplates={() => setTemplateOpen(true)}
        onExportZip={handleExportZip}
      />

      <main className="flex-1 flex min-h-0 overflow-hidden">
        <FileTree
          files={files}
          activePath={activePath}
          onSelectFile={handleSelectFile}
          onCreateFile={handleCreateFile}
          onUploadImages={handleUploadImages}
          onRename={handleRename}
          onDelete={handleDelete}
        />

        <CodeEditor
          path={activePath}
          value={editorText}
          isBinary={activeFile?.type === "binary"}
          onChange={handleEditorChange}
        />

        <PreviewPane
          path={activePath}
          content={editorText}
          isBinary={activeFile?.type === "binary"}
          assetUrlMap={assetUrlMap}
        />
      </main>

      <ImportDocxModal
        open={importOpen}
        templates={templates}
        activeTemplate={activeTemplate}
        onClose={() => setImportOpen(false)}
        onConfirmImport={handleConfirmImportDocx}
      />

      <TemplateModal
        open={templateOpen}
        templates={templates}
        activeTemplateId={activeTemplateId}
        onClose={() => setTemplateOpen(false)}
        onSelectTemplate={(id) => setActiveTemplateId(id)}
        onImportZip={handleImportTemplateZip}
        onDeleteTemplate={handleDeleteTemplate}
      />
    </div>
  );
}
