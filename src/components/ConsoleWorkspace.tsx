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
import { HelpCircle, ArrowLeft, ArrowRight, X } from "lucide-react";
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
  // Bumps only when files are (re)loaded for a project — never on a
  // keystroke — so the preview re-compiles after a project switch, once
  // the new files have actually arrived (the project id alone changes
  // before the async file load finishes, which would compile the old
  // project's content).
  const [filesVersion, setFilesVersion] = useState(0);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [editorText, setEditorText] = useState<string>("");
  const [templates, setTemplates] = useState<TemplateRecord[]>([]);
  const [activeTemplateId, setActiveTemplateId] = useState<string | undefined>(
    undefined
  );
  const [saveStatus, setSaveStatus] = useState<"saved" | "saving">("saved");
  const [importOpen, setImportOpen] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  /** Real-PDF compile (Phase 1, Hướng A): idle → compiling → done/error. */
  const [pdfCompileStatus, setPdfCompileStatus] = useState<{
    state: "idle" | "compiling" | "done" | "error";
    message: string;
    log?: string;
    diagnostics?: import("@/lib/preview/diagnostics").LatexDiagnostic[];
  }>({ state: "idle", message: "" });
  const [compiledPdfUrl, setCompiledPdfUrl] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (compiledPdfUrl) URL.revokeObjectURL(compiledPdfUrl);
    };
  }, [compiledPdfUrl]);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [uploadState, setUploadState] = useState<{
    open: boolean;
    mode: "upload" | "folder" | "create";
  }>({ open: false, mode: "upload" });
  const [dialog, setDialog] = useState<DialogState>({ kind: "none" });
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mainTourOpen, setMainTourOpen] = useState(false);
  const [mainTourStep, setMainTourStep] = useState(0);

  const MAIN_TOUR_KEY = "latexedit_main_tour_seen_v1";
  const MAIN_TOUR_STEPS: Array<{
    title: string;
    body: string;
    target: "newProject" | "templates" | "importDocx" | "previewMode" | "exportZip";
  }> = [
    {
      title: "1. Tạo dự án mới hoặc Thêm file .zip",
      body: "Bấm nút (+) ở góc trên trái để tạo dự án trống, mở thư mục, hoặc tải lên một dự án LaTeX (.zip) có sẵn.",
      target: "newProject",
    },
    {
      title: "2. Quản lý & Chọn Mẫu LaTeX",
      body: "Bấm nút Mẫu LaTeX để chọn template báo cáo chuẩn hoặc tải thêm mẫu (.zip) của trường/khoa vào hệ thống.",
      target: "templates",
    },
    {
      title: "3. Nhập Word (.docx) sang LaTeX",
      body: "Bấm 'Nhập Word' để mở Studio chuyển đổi file .docx: xem trước Word bên phải và chọn Header, Bìa, Code, Hình/Bảng ở bên trái.",
      target: "importDocx",
    },
    {
      title: "4. Nút Chỉ xem (👁) & Sửa trực tiếp (✏️)",
      body: "Ở khung Preview bên phải: bật 👁 để chỉ xem (bấm khối bất kỳ để nhảy tới dòng code) hoặc bật ✏️ để sửa văn bản, bảng và ảnh trực tiếp trên trang A4.",
      target: "previewMode",
    },
    {
      title: "5. Xuất .zip → TeXPage",
      body: "Khi soạn xong, bấm 'Xuất .zip → TeXPage' để tải toàn bộ dự án về máy và mở TeXPage biên dịch ra file PDF hoàn chỉnh.",
      target: "exportZip",
    },
  ];

  useEffect(() => {
    try {
      if (!localStorage.getItem(MAIN_TOUR_KEY)) {
        setMainTourOpen(true);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const dismissMainTour = () => {
    setMainTourOpen(false);
    try {
      localStorage.setItem(MAIN_TOUR_KEY, "1");
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setSidebarOpen((o) => !o);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Task 3 (editable-preview plan v2): which file the pending 350ms save
  // belongs to, so handlePatchFile can flush a different file's save instead
  // of blindly clearTimeout-ing it away.
  const pendingSaveRef = useRef<{ file: string; content: string } | null>(null);
  const [jumpTarget, setJumpTarget] = useState<{
    file: string;
    line: number;
    nonce: number;
  } | null>(null);
  // Draggable divider between the code editor and the preview: preview width
  // in % of the main row (default 45, clamped 25–70 while dragging).
  const [previewWidthPct, setPreviewWidthPct] = useState<number>(45);
  const mainRowRef = useRef<HTMLDivElement>(null);
  const dividerDragRef = useRef(false);

  const handleDividerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    dividerDragRef.current = true;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };
  const handleDividerPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dividerDragRef.current || !mainRowRef.current) return;
    const rect = mainRowRef.current.getBoundingClientRect();
    if (rect.width === 0) return;
    const pct = ((rect.right - e.clientX) / rect.width) * 100;
    setPreviewWidthPct(Math.min(70, Math.max(25, Math.round(pct))));
  };
  const handleDividerPointerUp = () => {
    dividerDragRef.current = false;
  };

  const loadFilesForProject = useCallback(
    async (projectId: string, preferredPath?: string) => {
      const list = await listProjectFiles(projectId);
      setFiles(list);
      setFilesVersion((v) => v + 1);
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
    pendingSaveRef.current = { file: filePath, content: nextValue };
    saveTimerRef.current = setTimeout(async () => {
      await upsertFile(projId, filePath, nextValue, "text");
      pendingSaveRef.current = null;
      setSaveStatus("saved");
    }, 350);
  };

  // Task 3 (editable-preview plan v2): jump from the preview to a source
  // line, and apply a preview patch to a file. Order in handlePatchFile is
  // load-bearing — do not reorder the steps.
  const handleJumpToSource = (file: string, line: number) => {
    if (file !== activePath) handleSelectFile(file);
    setJumpTarget({ file, line, nonce: Date.now() });
  };

  const handlePatchFile = async (file: string, nextContent: string) => {
    if (!activeProjectId) return;
    // 1. Never clearTimeout blindly: a pending save for a DIFFERENT file is
    // flushed first, so typing in fileA is not lost when the preview patches
    // fileB. Only a same-file timer is discarded (the patch supersedes it).
    const pending = pendingSaveRef.current;
    if (pending && pending.file !== file) {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      pendingSaveRef.current = null;
      await upsertFile(activeProjectId, pending.file, pending.content, "text");
    } else if (pending && pending.file === file) {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      pendingSaveRef.current = null;
    }
    setFiles((prev) =>
      prev.map((f) => (f.path === file ? { ...f, content: nextContent } : f))
    );
    if (file === activePath) setEditorText(nextContent);
    setSaveStatus("saving");
    await upsertFile(activeProjectId, file, nextContent, "text");
    setSaveStatus("saved");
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

  /** Phase 1 (Hướng A): compile the whole project to a real PDF with the
   *  WASM TeX engine, then download it. The engine runs in a Web Worker;
   *  the first compile downloads the ~125 MB data packs (cached in
   *  IndexedDB afterwards), so it takes a while — the status line says so. */
  const handleCompilePdf = async () => {
    if (!activeProjectId || pdfCompileStatus.state === "compiling") return;
    setPdfCompileStatus({
      state: "compiling",
      message: "Đang chuẩn bị tệp gửi lên trình biên dịch…",
    });
    try {
      const { compileProjectRemote } = await import("@/lib/compiler/remote-compiler");
      const inputs: Array<{ path: string; content: string | Uint8Array }> = [];
      for (const f of files) {
        if (f.type === "text" && typeof f.content === "string") {
          inputs.push({ path: f.path, content: f.content });
        } else if (f.type === "binary" && f.content instanceof Blob) {
          inputs.push({
            path: f.path,
            content: new Uint8Array(await f.content.arrayBuffer()),
          });
        }
      }
      setPdfCompileStatus({ state: "compiling", message: "Đang biên dịch PDF trên máy chủ…" });
      const outcome = await compileProjectRemote(inputs, activeMainFile);
      if (outcome.success && outcome.pdf) {
        const blob = new Blob([outcome.pdf as unknown as BlobPart], {
          type: "application/pdf",
        });
        const url = URL.createObjectURL(blob);
        setCompiledPdfUrl(url);
        const warns = outcome.diagnostics.filter((d) => d.severity === "warning").length;
        setPdfCompileStatus({
          state: "done",
          message: `Đã biên dịch xong PDF thật${warns ? ` (${warns} cảnh báo)` : ""}.`,
          log: outcome.log,
          diagnostics: outcome.diagnostics,
        });
      } else {
        const first = outcome.diagnostics.find((d) => d.severity === "error");
        setPdfCompileStatus({
          state: "error",
          message: first
            ? `${first.file}:${first.line || "?"} — ${first.message}`
            : "Biên dịch thất bại (xem log).",
          log: outcome.log,
          diagnostics: outcome.diagnostics,
        });
      }
    } catch (err) {
      setPdfCompileStatus({
        state: "error",
        message: err instanceof Error ? err.message : "Lỗi không xác định khi biên dịch.",
      });
    }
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
    window.open("https://www.texpage.com/", "_blank", "noopener,noreferrer");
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
    <div className="h-screen w-screen flex flex-col bg-[#0b0d12] overflow-hidden print:h-auto print:overflow-visible print:bg-white">
      <div className="contents print:hidden">
        <TopBar
          projects={projects}
          activeProjectId={activeProjectId}
          activeTemplate={activeTemplate}
          saveStatus={saveStatus}
          sidebarOpen={sidebarOpen}
          onToggleSidebar={() => setSidebarOpen((o) => !o)}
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
          onOpenGuide={() => {
            setMainTourStep(0);
            setMainTourOpen(true);
          }}
          highlightTarget={
            mainTourOpen && MAIN_TOUR_STEPS[mainTourStep].target !== "previewMode"
              ? MAIN_TOUR_STEPS[mainTourStep].target
              : null
          }
        />
      </div>

      <main
        ref={mainRowRef}
        className="flex-1 flex min-h-0 overflow-hidden print:block print:overflow-visible print:h-auto"
      >
        {sidebarOpen && (
          <div className="contents print:hidden">
            <FileTree
              files={files}
              activePath={activePath}
              onSelectFile={handleSelectFile}
              onOpenUploadModal={(mode) => setUploadState({ open: true, mode })}
              onRename={handleRename}
              onRequestDelete={(path) => setDialog({ kind: "deleteFile", path })}
            />
          </div>
        )}

        <div className="contents print:hidden">
          <CodeEditor
            path={activePath}
            value={editorText}
            isBinary={activeFile?.type === "binary"}
            onChange={handleEditorChange}
            jumpTarget={jumpTarget}
          />
        </div>

        {/* Draggable divider: kéo để chia lại phần code / preview. */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Kéo để đổi cỡ khung xem trước"
          onPointerDown={handleDividerPointerDown}
          onPointerMove={handleDividerPointerMove}
          onPointerUp={handleDividerPointerUp}
          onPointerCancel={handleDividerPointerUp}
          className="print:hidden w-1.5 shrink-0 cursor-col-resize touch-none bg-transparent hover:bg-indigo-400/60 active:bg-indigo-400 transition-colors"
        />

        <PreviewPane
          projectId={activeProjectId ?? undefined}
          filesVersion={filesVersion}
          mainFile={activeMainFile}
          activePath={activePath}
          isActiveBinary={activeFile?.type === "binary"}
          assetUrlMap={assetUrlMap}
          textFilesMap={textFilesMap}
          widthPct={previewWidthPct}
          onJumpToFile={handleSelectFile}
          onJumpToSource={handleJumpToSource}
          onPatchFile={handlePatchFile}
          highlightModeToggle={
            mainTourOpen && MAIN_TOUR_STEPS[mainTourStep].target === "previewMode"
          }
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

      {mainTourOpen && (
        <div className="fixed bottom-5 right-5 z-50 w-80 sm:w-96 bg-[#141720] border border-indigo-500/80 rounded-xl shadow-2xl p-4 space-y-3 text-zinc-100 print:hidden">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-1.5 text-indigo-300 text-xs font-semibold">
              <HelpCircle className="w-4 h-4 shrink-0" />
              <span>{MAIN_TOUR_STEPS[mainTourStep].title}</span>
            </div>
            <button
              type="button"
              onClick={dismissMainTour}
              title="Bỏ qua hướng dẫn"
              className="text-zinc-400 hover:text-zinc-200 p-0.5 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <p className="text-xs text-zinc-300 leading-relaxed">
            {MAIN_TOUR_STEPS[mainTourStep].body}
          </p>
          <div className="flex items-center justify-between pt-1.5 border-t border-white/10">
            <button
              type="button"
              onClick={dismissMainTour}
              className="text-[11px] text-zinc-400 hover:text-zinc-200 cursor-pointer"
            >
              Bỏ qua (Skip)
            </button>
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] text-zinc-500 mr-1">
                {mainTourStep + 1}/{MAIN_TOUR_STEPS.length}
              </span>
              {mainTourStep > 0 && (
                <button
                  type="button"
                  onClick={() => setMainTourStep((s) => s - 1)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] bg-white/5 hover:bg-white/10 text-zinc-200 cursor-pointer"
                >
                  <ArrowLeft className="w-3 h-3" />
                  Lùi
                </button>
              )}
              {mainTourStep < MAIN_TOUR_STEPS.length - 1 ? (
                <button
                  type="button"
                  onClick={() => setMainTourStep((s) => s + 1)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-indigo-600 hover:bg-indigo-500 text-white cursor-pointer"
                >
                  Tiếp theo
                  <ArrowRight className="w-3 h-3" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={dismissMainTour}
                  className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                >
                  Hoàn tất
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
