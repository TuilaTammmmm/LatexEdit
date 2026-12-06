import JSZip from "jszip";
import { db } from "./db";
import type {
  ProjectRecord,
  TemplateFileEntry,
  TemplateRecord,
  VirtualFileInput,
  VirtualFileRecord,
} from "./types";

const TEXT_EXTENSIONS = new Set([
  "tex",
  "cls",
  "sty",
  "bib",
  "bst",
  "txt",
  "md",
  "json",
  "m",
  "py",
  "sql",
  "csv",
  "gitignore",
]);

export function normalizePath(p: string): string {
  return p.replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+/g, "/");
}

export function isTextFile(path: string): boolean {
  const base = path.split("/").pop() ?? "";
  const ext = base.includes(".") ? base.split(".").pop()?.toLowerCase() ?? "" : "";
  return TEXT_EXTENSIONS.has(ext);
}

/**
 * Drop the unused "portuguese" babel option the IPLeiria template ships
 * ([main=english,portuguese]) that XeLaTeX warns about on every build
 * ("tracklang/datatool: no support for dialect 'portuguese'") and that the
 * class never uses (the document option is [en]). Applied on import AND on
 * export: a template imported before this cleanup existed stays in the saved
 * project untouched, so export is the backstop that cleans it.
 */
export function stripUnusedBabelPortuguese(content: string): string {
  return content
    .replace(/\[main=english,\s*portuguese\]\{babel\}/g, "[main=english]{babel}")
    .replace(
      /(\\(?:RequirePackage|usepackage)\[[^\]]*?),\s*portuguese\b([^\]]*\]\{babel\})/g,
      "$1$2"
    );
}

export async function importProjectZip(
  name: string,
  zipBuffer: ArrayBuffer
): Promise<string> {
  const zip = await JSZip.loadAsync(zipBuffer);
  const rawEntries: Array<{ path: string; entry: JSZip.JSZipObject }> = [];

  zip.forEach((relativePath, entry) => {
    if (entry.dir) return;
    const norm = normalizePath(relativePath);
    if (!norm || norm.startsWith("__MACOSX/") || norm.endsWith(".DS_Store")) return;
    rawEntries.push({ path: norm, entry });
  });

  const prefix = stripCommonRoot(rawEntries.map((r) => r.path));
  const files: VirtualFileInput[] = [];

  for (const item of rawEntries) {
    const cleanPath = prefix ? item.path.slice(prefix.length) : item.path;
    if (!cleanPath) continue;
    if (isTextFile(cleanPath)) {
      let content = await item.entry.async("string");
      if (cleanPath.toLowerCase().endsWith(".cls")) {
        content = stripUnusedBabelPortuguese(content);
      }
      files.push({ path: cleanPath, type: "text", content });
    } else {
      const buf = await item.entry.async("uint8array");
      const copy = new Uint8Array(buf);
      files.push({ path: cleanPath, type: "binary", content: new Blob([copy.buffer]) });
    }
  }

  const mainFile = detectMainFile(files.map((f) => f.path));
  return createProject(name, files, mainFile);
}

function generateId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export async function listProjects(): Promise<ProjectRecord[]> {
  return db.projects.orderBy("updatedAt").reverse().toArray();
}

export async function getProject(projectId: string): Promise<ProjectRecord | undefined> {
  return db.projects.get(projectId);
}

export async function createProject(
  name: string,
  files: VirtualFileInput[],
  mainFile: string,
  templateId?: string
): Promise<string> {
  const id = generateId("proj");
  const now = Date.now();
  await db.transaction("rw", db.projects, db.files, async () => {
    await db.projects.add({
      id,
      name,
      mainFile: normalizePath(mainFile),
      templateId,
      createdAt: now,
      updatedAt: now,
    });
    if (files.length > 0) {
      await db.files.bulkAdd(
        files.map((f) => ({
          projectId: id,
          path: normalizePath(f.path),
          type: f.type,
          content: f.content,
          updatedAt: now,
        }))
      );
    }
  });
  return id;
}

export async function replaceProjectFiles(
  projectId: string,
  files: VirtualFileInput[],
  mainFile?: string
): Promise<void> {
  const now = Date.now();
  await db.transaction("rw", db.projects, db.files, async () => {
    await db.files.where("projectId").equals(projectId).delete();
    if (files.length > 0) {
      await db.files.bulkAdd(
        files.map((f) => ({
          projectId,
          path: normalizePath(f.path),
          type: f.type,
          content: f.content,
          updatedAt: now,
        }))
      );
    }
    const updateData: Partial<ProjectRecord> = { updatedAt: now };
    if (mainFile) updateData.mainFile = normalizePath(mainFile);
    await db.projects.update(projectId, updateData);
  });
}

export async function deleteProject(projectId: string): Promise<void> {
  await db.transaction("rw", db.projects, db.files, async () => {
    await db.files.where("projectId").equals(projectId).delete();
    await db.projects.delete(projectId);
  });
}

export async function listProjectFiles(projectId: string): Promise<VirtualFileRecord[]> {
  return db.files.where("projectId").equals(projectId).sortBy("path");
}

export async function getFile(
  projectId: string,
  path: string
): Promise<VirtualFileRecord | undefined> {
  return db.files.where("[projectId+path]").equals([projectId, normalizePath(path)]).first();
}

export async function upsertFile(
  projectId: string,
  path: string,
  content: string | Blob,
  type: "text" | "binary"
): Promise<void> {
  const norm = normalizePath(path);
  const now = Date.now();
  const existing = await getFile(projectId, norm);
  if (existing && existing.id !== undefined) {
    await db.files.update(existing.id, { content, type, updatedAt: now });
  } else {
    await db.files.add({
      projectId,
      path: norm,
      type,
      content,
      updatedAt: now,
    });
  }
  await db.projects.update(projectId, { updatedAt: now });
}

export async function renameFileOrFolder(
  projectId: string,
  oldPath: string,
  newPath: string
): Promise<void> {
  const normOld = normalizePath(oldPath).replace(/\/$/, "");
  const normNew = normalizePath(newPath).replace(/\/$/, "");
  if (!normOld || !normNew || normOld === normNew) return;

  const now = Date.now();
  const all = await listProjectFiles(projectId);
  const targets = all.filter(
    (f) => f.path === normOld || f.path.startsWith(`${normOld}/`)
  );

  await db.transaction("rw", db.files, db.projects, async () => {
    for (const file of targets) {
      if (file.id === undefined) continue;
      const updatedPath =
        file.path === normOld ? normNew : `${normNew}${file.path.slice(normOld.length)}`;
      await db.files.update(file.id, { path: updatedPath, updatedAt: now });
    }
    await db.projects.update(projectId, { updatedAt: now });
  });
}

export async function deleteFileOrFolder(
  projectId: string,
  targetPath: string
): Promise<void> {
  const norm = normalizePath(targetPath).replace(/\/$/, "");
  const all = await listProjectFiles(projectId);
  const ids = all
    .filter((f) => f.path === norm || f.path.startsWith(`${norm}/`))
    .map((f) => f.id)
    .filter((id): id is number => id !== undefined);

  if (ids.length > 0) {
    await db.files.bulkDelete(ids);
    await db.projects.update(projectId, { updatedAt: Date.now() });
  }
}

export async function exportProjectZip(projectId: string): Promise<Blob> {
  const files = await listProjectFiles(projectId);
  const zip = new JSZip();

  for (const file of files) {
    if (file.type === "text" && typeof file.content === "string") {
      // Backstop for templates imported before the babel cleanup existed:
      // the saved .cls still carries ",portuguese", so strip it on export.
      const content = file.path.toLowerCase().endsWith(".cls")
        ? stripUnusedBabelPortuguese(file.content)
        : file.content;
      zip.file(file.path, content);
    } else if (file.content instanceof Blob) {
      const buf = await file.content.arrayBuffer();
      zip.file(file.path, new Uint8Array(buf));
    }
  }

  return zip.generateAsync({ type: "blob" });
}

function stripCommonRoot(paths: string[]): string {
  if (paths.length === 0) return "";
  const firstSegments = paths.map((p) => p.split("/")[0]);
  const candidate = firstSegments[0];
  if (
    candidate &&
    paths.every((p) => p.startsWith(`${candidate}/`)) &&
    firstSegments.every((s) => s === candidate)
  ) {
    return `${candidate}/`;
  }
  return "";
}

function detectMainFile(paths: string[]): string {
  const texFiles = paths.filter((p) => p.toLowerCase().endsWith(".tex"));
  const preferred = ["TopicDetail.tex", "main.tex", "Main.tex", "thesis.tex"];
  for (const name of preferred) {
    const exact = texFiles.find((p) => p === name);
    if (exact) return exact;
  }
  return texFiles[0] ?? "main.tex";
}

export async function importTemplateZip(
  name: string,
  zipBuffer: ArrayBuffer
): Promise<TemplateRecord> {
  const zip = await JSZip.loadAsync(zipBuffer);
  const rawEntries: Array<{ path: string; entry: JSZip.JSZipObject }> = [];

  zip.forEach((relativePath, entry) => {
    if (entry.dir) return;
    const norm = normalizePath(relativePath);
    if (!norm || norm.startsWith("__MACOSX/") || norm.endsWith(".DS_Store")) return;
    rawEntries.push({ path: norm, entry });
  });

  const prefix = stripCommonRoot(rawEntries.map((r) => r.path));
  const files: TemplateFileEntry[] = [];

  for (const item of rawEntries) {
    const cleanPath = prefix ? item.path.slice(prefix.length) : item.path;
    if (!cleanPath) continue;
    if (isTextFile(cleanPath)) {
      let content = await item.entry.async("string");
      // Same unused-"portuguese" babel cleanup as importProjectZip above.
      if (cleanPath.toLowerCase().endsWith(".cls")) {
        content = stripUnusedBabelPortuguese(content);
      }
      files.push({ path: cleanPath, type: "text", content });
    } else {
      const content = await item.entry.async("uint8array");
      files.push({ path: cleanPath, type: "binary", content });
    }
  }

  const mainFile = detectMainFile(files.map((f) => f.path));
  const record: TemplateRecord = {
    id: generateId("tpl"),
    name,
    description: `Imported template (${files.length} files)`,
    isBuiltin: false,
    mainFile,
    files,
    splitRules: [
      { keywords: ["lời cảm ơn", "acknowledgement"], targetPath: "Matter/03-Acknowledgements.tex", kind: "matter" },
      { keywords: ["tóm tắt", "abstract"], targetPath: "Chapters/00-Abstract.tex", kind: "abstract" },
      { keywords: ["tài liệu tham khảo", "bibliography", "references"], targetPath: "Bibliography/Bibliography.bib", kind: "bibliography" },
      { keywords: ["phụ lục", "appendix", "annex"], targetPath: "Matter/06-Appendices.tex", kind: "appendix" },
    ],
    createdAt: Date.now(),
  };

  await db.templates.put(record);
  return record;
}

export async function listTemplates(): Promise<TemplateRecord[]> {
  return db.templates.orderBy("createdAt").reverse().toArray();
}

export async function deleteTemplate(templateId: string): Promise<void> {
  await db.templates.delete(templateId);
}
