export type FileType = "text" | "binary";

export interface VirtualFileInput {
  path: string;
  type: FileType;
  content: string | Blob;
}

export interface ProjectRecord {
  id: string;
  name: string;
  mainFile: string;
  templateId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface VirtualFileRecord {
  id?: number;
  projectId: string;
  path: string;
  type: FileType;
  content: string | Blob;
  updatedAt: number;
}

export interface TemplateFileEntry {
  path: string;
  type: FileType;
  content: string | Uint8Array;
}

export interface SplitRule {
  keywords: string[];
  targetPath: string;
  kind: "chapter" | "matter" | "abstract" | "bibliography" | "appendix";
}

export interface TemplateRecord {
  id: string;
  name: string;
  description: string;
  isBuiltin: boolean;
  mainFile: string;
  files: TemplateFileEntry[];
  splitRules: SplitRule[];
  createdAt: number;
}
