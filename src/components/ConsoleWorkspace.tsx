"use client";

import React, { useState } from "react";
import {
  createProject,
  deleteFileOrFolder,
  deleteProject,
  deleteTemplate,
  exportProjectZip,
  importProjectZip,
  importTemplateZip,
  listProjectFiles,
  listProjects,
  listTemplates,
  renameFileOrFolder,
  upsertFile,
} from "@/lib/fs";
import type {
  ProjectRecord,
  TemplateRecord,
  VirtualFileInput,
  VirtualFileRecord,
} from "@/lib/types";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { TopBar } from "./TopBar";
import { FileTree } from "./FileTree";
import { CodeEditor } from "./CodeEditor";
import { PreviewPane } from "./PreviewPane";
import { ImportDocxModal } from "./ImportDocxModal";
import { TemplateModal } from "./TemplateModal";
import { DialogModal } from "./DialogModal";
import { UploadModal } from "./UploadModal";
import { NewProjectModal } from "./NewProjectModal";

type DialogState =
  | { kind: "none" }
  | { kind: "deleteProject"; projectId: string; projectName: string }
  | { kind: "deleteFile"; path: string };

export function ConsoleWorkspace() {
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [files, setFiles] = useState<VirtualFileRecord[]>([]);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [editorText, setEditorText] = useState<string>("");
  const [templates, setTemplates] = useState<TemplateRecord[]>([]);
  const [activeTemplateId, setActiveTemplateId] = useState<string | undefined>(
    undefined
  );
  const [saveStatus, setSaveStatus] = useState<"saved" | "saving">("saved");
  const [importOpen, setImportOpen] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [uploadState, setUploadState] = useState<{
    open: boolean;
    mode: "upload" | "folder" | "create";
  }>({ open: false, mode: "upload" });
  const [dialog, setDialog] = useState<DialogState>({ kind: "none" });

  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadFilesForProject = useCallback(
    async (projectId: string, preferredPath?: string) => {
      const list = await listProjectFiles(projectId);
      setFiles(list);
      const target =
        (preferredPath && list.find((f) => f.path === preferredPath)) ||
        list.find((f) => f.path.startsWith("Chapters/") && f.path.endsWith(".tex")) ||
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
    },
    []
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const customTpls = await listTemplates();
      if (!cancelled) {
        setTemplates(customTpls);
      }

      let projs = await listProjects();
      if (projs.length === 0) {
        const initialFiles: VirtualFileInput[] = [
          {
            path: "main.tex",
            type: "text",
            content: [
              "\\documentclass[12pt,a4paper]{report}",
              "\\usepackage[utf8]{vietnam}",
              "\\usepackage{amsmath,amssymb,graphicx,booktabs,tabularx,float,hyperref}",
              "",
              "\\title{Báo cáo mới}",
              "\\author{Tác giả}",
              "",
              "\\begin{document}",
              "\\maketitle",
              "\\tableofcontents",
              "",
              "\\include{Chapters/01-GioiThieu}",
              "",
              "\\end{document}",
              "",
            ].join("\n"),
          },
          {
            path: "Chapters/01-GioiThieu.tex",
            type: "text",
            content: [
              "\\chapter{Giới thiệu}",
              "",
              "Nhấn nút \\textbf{Nhập Word (.docx)} ở thanh trên để tự động tách tài liệu Word thành từng chương và hình ảnh.",
              "",
            ].join("\n"),
          },
        ];
        await createProject("Tài liệu mới", initialFiles, "main.tex");
        projs = await listProjects();
      }

      if (!cancelled && projs.length > 0) {
        setProjects(projs);
        setActiveProjectId(projs[0].id);
        setActiveTemplateId(projs[0].templateId);
        await loadFilesForProject(projs[0].id);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [loadFilesForProject]);

  const assetUrlMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const f of files) {
      if (f.type === "binary" && f.content instanceof Blob) {
        map[f.path] = URL.createObjectURL(f.content);
      }
    }
    return map;
  }, [files]);

  const textFilesMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const f of files) {
      if (f.type === "text" && typeof f.content === "string") {
        map[f.path] = f.content;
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

  const activeMainFile = useMemo(() => {
    const proj = projects.find((p) => p.id === activeProjectId);
    return proj?.mainFile ?? "main.tex";
  }, [projects, activeProjectId]);

  const handleSelectProject = async (id: string) => {
    setActiveProjectId(id);
    const proj = projects.find((p) => p.id === id);
    if (proj) {
      setActiveTemplateId(proj.templateId);
      await loadFilesForProject(id);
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

  const handleUploadFiles = async (
    items: Array<{ path: string; file: File; type: "text" | "binary" }>
  ) => {
    if (!activeProjectId) return;
    for (const item of items) {
      const content = item.type === "text" ? await item.file.text() : item.file;
      await upsertFile(activeProjectId, item.path, content, item.type);
    }
    await loadFilesForProject(activeProjectId, items[0]?.path ?? activePath ?? undefined);
  };

  const handleRename = async (oldPath: string, newPath: string) => {
    if (!activeProjectId) return;
    await renameFileOrFolder(activeProjectId, oldPath, newPath);
    await loadFilesForProject(
      activeProjectId,
      activePath === oldPath ? newPath : activePath ?? undefined
    );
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
    // Open the first generated chapter so the user immediately sees the split sections
    const firstChapter = payload.files.find(
      (f) => f.path.startsWith("Chapters/") && f.path.endsWith(".tex")
    );
    await loadFilesForProject(id, firstChapter?.path ?? payload.mainFile);
  };

  const handleImportTemplateZip = async (name: string, buffer: ArrayBuffer) => {
    const tpl = await importTemplateZip(name, buffer);
    const customTpls = await listTemplates();
    setTemplates(customTpls);
    setActiveTemplateId(tpl.id);
  };

  const handleDeleteTemplate = async (id: string) => {
    await deleteTemplate(id);
    const customTpls = await listTemplates();
    setTemplates(customTpls);
    if (activeTemplateId === id) {
      setActiveTemplateId(undefined);
    }
  };

  const handleDialogConfirm = async () => {
    if (dialog.kind === "deleteProject") {
      await deleteProject(dialog.projectId);
      const projs = await listProjects();
      setProjects(projs);
      if (projs.length > 0) {
        setActiveProjectId(projs[0].id);
        await loadFilesForProject(projs[0].id);
      } else {
        setActiveProjectId(null);
        setFiles([]);
        setActivePath(null);
      }
    } else if (dialog.kind === "deleteFile" && activeProjectId) {
      await deleteFileOrFolder(activeProjectId, dialog.path);
      await loadFilesForProject(activeProjectId);
    }
    setDialog({ kind: "none" });
  };

  return (
    <div className="h-screen w-screen flex flex-col bg-[#0b0d12] overflow-hidden">
      <TopBar
        projects={projects}
        activeProjectId={activeProjectId}
        activeTemplate={activeTemplate}
        saveStatus={saveStatus}
        onSelectProject={handleSelectProject}
        onNewProject={() => setNewProjectOpen(true)}
        onDeleteProject={(id) => {
          const proj = projects.find((p) => p.id === id);
          setDialog({
            kind: "deleteProject",
            projectId: id,
            projectName: proj?.name ?? "dự án này",
          });
        }}
        onOpenImportDocx={() => setImportOpen(true)}
        onOpenTemplates={() => setTemplateOpen(true)}
        onExportZip={handleExportZip}
      />

      <main className="flex-1 flex min-h-0 overflow-hidden">
        <FileTree
          files={files}
          activePath={activePath}
          onSelectFile={handleSelectFile}
          onOpenUploadModal={(mode) => setUploadState({ open: true, mode })}
          onRename={handleRename}
          onRequestDelete={(path) => setDialog({ kind: "deleteFile", path })}
        />

        <CodeEditor
          path={activePath}
          value={editorText}
          isBinary={activeFile?.type === "binary"}
          onChange={handleEditorChange}
        />

        <PreviewPane
          mainFile={activeMainFile}
          activePath={activePath}
          isActiveBinary={activeFile?.type === "binary"}
          assetUrlMap={assetUrlMap}
          textFilesMap={textFilesMap}
          onJumpToFile={handleSelectFile}
        />
      </main>

      <ImportDocxModal
        key={importOpen ? `import-${activeTemplate?.id ?? "none"}` : "import-closed"}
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

      <UploadModal
        key={uploadState.open ? `up-${uploadState.mode}` : "up-closed"}
        open={uploadState.open}
        existingPaths={files.map((f) => f.path)}
        initialMode={uploadState.mode}
        onClose={() => setUploadState((s) => ({ ...s, open: false }))}
        onCreateEmptyFile={async (path) => {
          if (!activeProjectId) return;
          await upsertFile(activeProjectId, path, "% Tệp mới\n", "text");
          await loadFilesForProject(activeProjectId, path);
        }}
        onUploadFiles={handleUploadFiles}
      />

      <NewProjectModal
        key={newProjectOpen ? "new-proj-open" : "new-proj-closed"}
        open={newProjectOpen}
        onClose={() => setNewProjectOpen(false)}
        onCreateBlank={async (name) => {
          const id = await createProject(
            name,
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
        }}
        onCreateFromZip={async (name, buffer) => {
          const id = await importProjectZip(name, buffer);
          const projs = await listProjects();
          setProjects(projs);
          setActiveProjectId(id);
          await loadFilesForProject(id);
        }}
        onCreateFromFolder={async (name, projFiles, mainFile) => {
          const id = await createProject(name, projFiles, mainFile);
          const projs = await listProjects();
          setProjects(projs);
          setActiveProjectId(id);
          await loadFilesForProject(id);
        }}
      />

      <DialogModal
        key={dialog.kind}
        open={dialog.kind !== "none"}
        mode="confirm"
        title={dialog.kind === "deleteProject" ? "Xóa dự án" : "Xóa tệp / thư mục"}
        description={
          dialog.kind === "deleteProject"
            ? `Bạn có chắc muốn xóa "${dialog.projectName}" khỏi trình duyệt?`
            : dialog.kind === "deleteFile"
              ? `Bạn có chắc muốn xóa "${dialog.path}"?`
              : undefined
        }
        confirmLabel="Xóa"
        danger
        onCancel={() => setDialog({ kind: "none" })}
        onConfirm={handleDialogConfirm}
      />
    </div>
  );
}
