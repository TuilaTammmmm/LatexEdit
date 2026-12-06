import { describe, it, expect } from "vitest";
import {
  renderLatexPages,
  renderStructuredPreview,
} from "@/lib/preview/latex-to-html";
import { getBuiltinLatexTemplate } from "@/lib/presets/latex-template";

/**
 * Pagination parity on the real built-in template (TopicDetail.tex +
 * Matter/ + Chapters/): the structured parser must produce the same page
 * count as renderLatexPages, and every structured block slice must
 * round-trip to its own file.
 */
describe("structured preview on the built-in template", () => {
  it("matches renderLatexPages page count and keeps every slice in its file", () => {
    const template = getBuiltinLatexTemplate();
    const textFilesMap: Record<string, string> = {};
    for (const f of template.files) {
      if (f.type === "text" && typeof f.content === "string") {
        textFilesMap[f.path] = f.content;
      }
    }
    const mainFile = template.mainFile;
    const mainContent = textFilesMap[mainFile];
    expect(mainContent).toBeTruthy();

    const oldPages = renderLatexPages(mainContent, {}, textFilesMap);
    const pages = renderStructuredPreview(mainFile, mainContent, {}, textFilesMap);
    // The structured preview renders the List of Figures and List of Tables
    // as their own pages (v8); the legacy path strips those commands, so it
    // has exactly 2 fewer pages. The rest of the pagination still matches.
    expect(pages.length).toBe(oldPages.length + 2);
    const listPages = pages.filter((p) =>
      p.blocks.some((b) => b.kind === "lof" || b.kind === "lot")
    );
    expect(listPages).toHaveLength(2);

    for (const page of pages) {
      for (const block of page.blocks) {
        if (block.source.synthetic) continue;
        const fileContent = textFilesMap[block.source.file];
        expect(fileContent).toBeDefined();
        expect(
          fileContent.slice(block.source.startOffset, block.source.endOffset)
        ).toBe(block.rawLatex);
      }
    }
  });
});
