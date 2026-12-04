import Dexie, { type Table } from "dexie";
import type { ProjectRecord, TemplateRecord, VirtualFileRecord } from "./types";

export class LatexEditDatabase extends Dexie {
  projects!: Table<ProjectRecord, string>;
  files!: Table<VirtualFileRecord, number>;
  templates!: Table<TemplateRecord, string>;

  constructor() {
    super("latex-edit-console-db");
    this.version(1).stores({
      projects: "id, updatedAt",
      files: "++id, projectId, path, [projectId+path]",
      templates: "id, isBuiltin, createdAt",
    });
  }
}

export const db = new LatexEditDatabase();
