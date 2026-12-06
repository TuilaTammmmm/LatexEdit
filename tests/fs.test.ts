import "fake-indexeddb/auto";
import { describe, it, expect, beforeEach } from "vitest";
import JSZip from "jszip";
import { db } from "@/lib/db";
import {
  createProject,
  listProjectFiles,
  upsertFile,
  renameFileOrFolder,
  deleteFileOrFolder,
  exportProjectZip,
  importTemplateZip,
  stripUnusedBabelPortuguese,
} from "@/lib/fs";
import { getBuiltinLatexTemplate } from "@/lib/presets/latex-template";

describe("Virtual File System & IndexedDB", () => {
  beforeEach(async () => {
    await db.files.clear();
    await db.projects.clear();
    await db.templates.clear();
  });

  it("creates a project, upserts, renames files/folders, and deletes cleanly", async () => {
    const projectId = await createProject(
      "Báo cáo CSDL",
      [
        { path: "TopicDetail.tex", type: "text", content: "\\documentclass{report}" },
        { path: "Chapters/01-Intro.tex", type: "text", content: "\\chapter{Intro}" },
        { path: "Chapters/02-Design.tex", type: "text", content: "\\chapter{Design}" },
      ],
      "TopicDetail.tex"
    );

    await upsertFile(projectId, "Chapters/03-Impl.tex", "\\chapter{Impl}", "text");
    let files = await listProjectFiles(projectId);
    expect(files.map((f) => f.path).sort()).toEqual([
      "Chapters/01-Intro.tex",
      "Chapters/02-Design.tex",
      "Chapters/03-Impl.tex",
      "TopicDetail.tex",
    ]);

    await renameFileOrFolder(projectId, "Chapters", "Sections");
    files = await listProjectFiles(projectId);
    expect(files.map((f) => f.path).sort()).toEqual([
      "Sections/01-Intro.tex",
      "Sections/02-Design.tex",
      "Sections/03-Impl.tex",
      "TopicDetail.tex",
    ]);

    await deleteFileOrFolder(projectId, "Sections/02-Design.tex");
    files = await listProjectFiles(projectId);
    expect(files.map((f) => f.path).sort()).toEqual([
      "Sections/01-Intro.tex",
      "Sections/03-Impl.tex",
      "TopicDetail.tex",
    ]);
  });

  it("exports both text and binary files into a valid zip archive", async () => {
    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const pngBlob = new Blob([pngBytes], { type: "image/png" });

    const projectId = await createProject(
      "Zip Test",
      [
        { path: "main.tex", type: "text", content: "\\begin{document}Hi\\end{document}" },
        { path: "Figures/fig-01.png", type: "binary", content: pngBlob },
      ],
      "main.tex"
    );

    const zipBlob = await exportProjectZip(projectId);
    const loaded = await JSZip.loadAsync(await zipBlob.arrayBuffer());

    expect(await loaded.file("main.tex")?.async("string")).toBe("\\begin{document}Hi\\end{document}");
    const extractedPng = await loaded.file("Figures/fig-01.png")?.async("uint8array");
    expect(Array.from(extractedPng ?? [])).toEqual(Array.from(pngBytes));
  });

  it("strips the unused portuguese babel option when exporting a stale .cls", async () => {
    // A template imported before the babel cleanup existed keeps
    // ",portuguese" in the saved project; export is the backstop.
    const projectId = await createProject(
      "Stale Cls",
      [
        { path: "main.tex", type: "text", content: "\\begin{document}Hi\\end{document}" },
        {
          path: "IPLeiriaThesis.cls",
          type: "text",
          content: "\\RequirePackage[main=english,portuguese]{babel}",
        },
      ],
      "main.tex"
    );

    const zipBlob = await exportProjectZip(projectId);
    const loaded = await JSZip.loadAsync(await zipBlob.arrayBuffer());

    expect(await loaded.file("IPLeiriaThesis.cls")?.async("string")).toBe(
      "\\RequirePackage[main=english]{babel}"
    );
    expect(stripUnusedBabelPortuguese("\\RequirePackage[main=english,portuguese]{babel}")).toBe(
      "\\RequirePackage[main=english]{babel}"
    );
  });

  it("imports a template zip, strips common root folder, and detects mainFile", async () => {
    const zip = new JSZip();
    zip.file("MyTemplate/TopicDetail.tex", "\\documentclass[en]{IPLeiriaThesis}");
    zip.file("MyTemplate/IPLeiriaThesis.cls", "% class");
    zip.file("MyTemplate/Variables/Variables.tex", "\\title{Test}");
    zip.file("MyTemplate/Figures/logo.png", new Uint8Array([1, 2, 3]));

    const buffer = await zip.generateAsync({ type: "arraybuffer" });
    const tpl = await importTemplateZip("Custom PTIT", buffer);

    expect(tpl.name).toBe("Custom PTIT");
    expect(tpl.mainFile).toBe("TopicDetail.tex");
    expect(tpl.files.map((f) => f.path).sort()).toEqual([
      "Figures/logo.png",
      "IPLeiriaThesis.cls",
      "TopicDetail.tex",
      "Variables/Variables.tex",
    ]);
    const logo = tpl.files.find((f) => f.path === "Figures/logo.png");
    expect(logo?.type).toBe("binary");
  });

  it("provides the built-in Latex_Template preset with TopicDetail.tex and Variables.tex", () => {
    const preset = getBuiltinLatexTemplate();
    expect(preset.isBuiltin).toBe(true);
    expect(preset.mainFile).toBe("TopicDetail.tex");
    expect(preset.files.some((f) => f.path === "Variables/Variables.tex")).toBe(true);
    expect(preset.files.some((f) => f.path === "IPLeiriaThesis.cls")).toBe(true);
  });
});
