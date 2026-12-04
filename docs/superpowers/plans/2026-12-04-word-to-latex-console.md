# Word-to-LaTeX Personal Console Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a 100% client-side, Vercel-deployable TexPage-style LaTeX web IDE that stores projects in `IndexedDB`, converts `.docx` files via rule-based JS into multi-file LaTeX projects (matching a custom/imported template or standalone chapters), previews via HTML+KaTeX, and exports Overleaf-ready `.zip` archives.

**Architecture:** Next.js (App Router, TypeScript) + Tailwind CSS running entirely in the browser. `JSZip` + XML DOM parsing extracts `.docx` content, OMML math, tables, and media into an AST, which a smart splitter maps to either an imported `.zip` template (with `Latex_Template` as a built-in preset) or a clean standalone structure, persisting everything in `IndexedDB` via Dexie.js.

**Tech Stack:** Next.js, TypeScript, Tailwind CSS, Dexie.js (`IndexedDB`), JSZip, CodeMirror 6 (`@uiw/react-codemirror`), KaTeX, Vitest, `fake-indexeddb`, `@xmldom/xmldom`.

**Spec:** [2026-12-04-word-to-latex-console-design.md](file:///c:/Tam/Code/LatexEdit/docs/superpowers/specs/2026-12-04-word-to-latex-console-design.md)

## Global Constraints

- **100% Client-side & Zero AI API:** No server-side storage, no login, no LLM/AI API calls; all parsing, splitting, previewing, and storage run in the browser.
- **Vercel-compatible:** Must pass `next build` with zero server-only dependencies in client bundles.
- **Offline-first Persistence:** Every edit and imported binary asset (`Figures/*`) must persist in `IndexedDB` across page reloads.
- **Template Flexibility:** Users can import any `.zip` LaTeX template, use the built-in `Latex_Template` preset, or convert without a template (`main.tex` + `Chapters/`).

## Review Focus

- **Corrupted or non-standard `.docx` XML:** Missing `styles.xml` or `numbering.xml`, or empty paragraphs should not crash `parseDocx`; fall back gracefully to plain paragraphs.
- **LaTeX special character escaping in Vietnamese text:** Characters like `%`, `$`, `&`, `#`, `_`, `{`, `}` in Word prose must be escaped without double-escaping inside `\textbf{...}` or `$ ... $` math blocks.
- **Merged table cells (`gridSpan` / `vMerge`):** Word tables with merged columns/rows must produce valid `\multicolumn` / `\multirow` without column count mismatches.
- **Duplicate image filenames or non-PNG media:** Word media (`image1.jpeg`, `image2.emf`) must get unique normalized paths in `Figures/` and matching `\includegraphics{Figures/...}` references.
- **Template `\include` synchronization:** When a user renames, merges, or removes chapters in the Split Review modal, `TopicDetail.tex` / `main.tex` must not retain dangling `\include{...}` lines to non-existent files.

---

### Task 1: Next.js & Vitest Project Scaffolding

**Files:**
- Create: `package.json`, `tsconfig.json`, `vitest.config.ts`, `next.config.ts`, `src/app/layout.tsx`, `src/app/page.tsx`, `src/app/globals.css`

**Interfaces:**
- Produces: Working Next.js App Router + Tailwind + Vitest workspace.

- [ ] **Step 1: Initialize Next.js app in `c:\Tam\Code\LatexEdit`**

Run:
```bash
npx create-next-app@latest . --typescript --tailwind --eslint --app --src-dir --import-alias "@/*" --yes
```
Expected: Project scaffolded with `package.json` and `src/app/`.

- [ ] **Step 2: Install runtime and test dependencies**

Run:
```bash
npm install dexie jszip katex lucide-react @uiw/react-codemirror @codemirror/view @codemirror/state @codemirror/language @codemirror/legacy-modes @codemirror/search
npm install -D vitest @vitest/ui fake-indexeddb @xmldom/xmldom @types/katex
```
Expected: Dependencies installed cleanly with exit code 0.

- [ ] **Step 3: Configure `vitest.config.ts` and add `"test": "vitest run"` to `package.json`**

Create `vitest.config.ts` with `@/*` path alias resolving to `./src/*` and `environment: "node"`.

- [ ] **Step 4: Verify Next.js build and Vitest runner**

Run: `npm run build && npm test`
Expected: `next build` succeeds; `vitest` reports 0 tests (or passes smoke test) without config errors.

- [ ] **Step 5: Initialize git and commit scaffold**

Run:
```bash
git init
git add .
git commit -m "chore: scaffold Next.js, Tailwind, CodeMirror, Dexie, JSZip, KaTeX, and Vitest"
```

---

### Task 2: Virtual File System, `IndexedDB` Store, `.zip` I/O & Built-in Preset

**Files:**
- Create: `src/lib/types.ts`
- Create: `src/lib/db.ts`
- Create: `src/lib/fs.ts`
- Create: `src/lib/presets/latex-template.ts`
- Test: `tests/fs.test.ts`

**Interfaces:**
- Produces:
  - Types: `ProjectRecord`, `VirtualFileRecord`, `TemplateRecord`, `VirtualFileInput`
  - `db`: Dexie instance (`projects`, `files`, `templates`)
  - `createProject(name: string, files: VirtualFileInput[], mainFile: string, templateId?: string): Promise<string>`
  - `upsertFile(projectId: string, path: string, content: string | Blob, type: "text" | "binary"): Promise<void>`
  - `renameFileOrFolder(projectId: string, oldPath: string, newPath: string): Promise<void>`
  - `deleteFileOrFolder(projectId: string, targetPath: string): Promise<void>`
  - `exportProjectZip(projectId: string): Promise<Blob>`
  - `importTemplateZip(name: string, zipBuffer: ArrayBuffer): Promise<TemplateRecord>`
  - `getBuiltinLatexTemplate(): TemplateRecord`

- [ ] **Step 1: Write failing tests in `tests/fs.test.ts`**

Test:
1. `createProject` + `upsertFile` + `renameFileOrFolder` (including folder prefix rename) + `deleteFileOrFolder`.
2. `exportProjectZip` round-trips both `text` (`Chapters/01.tex`) and `binary` (`Figures/fig-01.png`) files into a valid `JSZip` archive.
3. `importTemplateZip` strips a single common root folder if present, detects `TopicDetail.tex` or `main.tex` as `mainFile`, and stores binary vs text files accurately.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/fs.test.ts`
Expected: FAIL (`Cannot find module '@/lib/fs'`).

- [ ] **Step 3: Implement `src/lib/types.ts`, `src/lib/db.ts`, `src/lib/fs.ts`, and `src/lib/presets/latex-template.ts`**

- Use `fake-indexeddb/auto` in `tests/fs.test.ts` so Dexie runs in Node.
- `getBuiltinLatexTemplate()` provides the `IPLeiriaThesis` / PTIT structure (`TopicDetail.tex`, `IPLeiriaThesis.cls`, `Variables/Variables.tex`, `Matter/00-Cover.tex`..`08-BPage.tex`, `Chapters/00-Abstract.tex`, `Bibliography/Bibliography.bib`).

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -- tests/fs.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/ tests/fs.test.ts
git commit -m "feat: add IndexedDB virtual filesystem, zip import/export, and Latex_Template preset"
```

---

### Task 3: Rule-based `.docx` XML & OMML-to-LaTeX Converter

**Files:**
- Create: `src/lib/docx/escape.ts`
- Create: `src/lib/docx/omml.ts`
- Create: `src/lib/docx/parser.ts`
- Create: `src/lib/docx/latex-emit.ts`
- Test: `tests/docx-converter.test.ts`

**Interfaces:**
- Consumes: `JSZip`, `@xmldom/xmldom` (fallback when global `DOMParser` is absent in Node).
- Produces:
  - `escapeLatex(text: string): string`
  - `ommlToLatex(node: Element): string`
  - `parseDocx(buffer: ArrayBuffer): Promise<ParsedDocx>` where `ParsedDocx = { sections: DocxSection[]; media: ExtractedMedia[]; warnings: string[] }`
  - `emitSectionLatex(section: DocxSection): string`

- [ ] **Step 1: Write failing tests in `tests/docx-converter.test.ts`**

Include tests covering:
1. `escapeLatex` escapes `%`, `$`, `&`, `#`, `_`, `{`, `}`, `~`, `^`, `\` in Vietnamese prose.
2. `ommlToLatex` converts `<m:f>` (fraction `\frac{a}{b}`), `<m:sSup>` (`x^{2}`), `<m:sSub>` (`x_{i}`), `<m:rad>` (`\sqrt{x}`).
3. `parseDocx` on synthetic `.docx` ZIPs:
   - Splits on `Heading1` and `CHƯƠNG 1` patterns; converts `Heading2`/`Heading3` to `\section`/`\subsection`.
   - Converts bold/italic/underline runs and nested `itemize`/`enumerate` lists.
   - Extracts `word/media/image1.png` → `Figures/fig-01.png` and emits `\includegraphics[width=0.8\textwidth]{Figures/fig-01.png}`.
   - Converts tables including `gridSpan` (`\multicolumn`) and `vMerge` (`\multirow`) using `booktabs`.
   - Gracefully handles missing `styles.xml` / `numbering.xml` without throwing.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/docx-converter.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `escape.ts`, `omml.ts`, `parser.ts`, and `latex-emit.ts`**

- Keep XML helper `getXmlParser()` using `globalThis.DOMParser` in browser and `@xmldom/xmldom` in Node.
- Normalize extracted media filenames to `Figures/fig-01.<ext>` (deduplicated).

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -- tests/docx-converter.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/docx/ tests/docx-converter.test.ts
git commit -m "feat: implement rule-based docx XML, OMML math, table, and image-to-LaTeX converter"
```

---

### Task 4: Smart Section Splitter & Template Mapper

**Files:**
- Create: `src/lib/splitter.ts`
- Test: `tests/splitter.test.ts`

**Interfaces:**
- Consumes: `ParsedDocx`, `emitSectionLatex` (Task 3); `TemplateRecord`, `VirtualFileInput` (Task 2).
- Produces:
  - `SplitSectionItem`: `{ id: string; title: string; targetPath: string; kind: "chapter" | "matter" | "abstract" | "bibliography" | "appendix"; included: boolean; latexContent: string }`
  - `VariablesData`: `{ title: string; subtitle: string; authors: string[]; supervisor: string; supervisormail: string; university: string; department: string; degree: string; course: string; date: string }`
  - `buildSplitPlan(parsed: ParsedDocx, template?: TemplateRecord): SplitSectionItem[]`
  - `applySplitPlan(items: SplitSectionItem[], media: ExtractedMedia[], variables: VariablesData, template?: TemplateRecord): { files: VirtualFileInput[]; mainFile: string }`

- [ ] **Step 1: Write failing tests in `tests/splitter.test.ts`**

Test:
1. With `Latex_Template` preset: `"Lời cảm ơn"` maps to `Matter/03-Acknowledgements.tex`, `"Tóm tắt"` maps to `Chapters/00-Abstract.tex`, `"Chương 1: Khảo sát"` maps to `Chapters/01-KhaoSat.tex`.
2. Without template (`template === undefined`): generates `main.tex` (`\documentclass[12pt,a4paper]{report}` with `vietnam`, `amsmath`, `graphicx`, `booktabs`, `hyperref`) + `Chapters/01-...tex` + `Figures/*`.
3. Excluding or renaming a chapter in `SplitSectionItem[]` updates `\include{...}` in `TopicDetail.tex` / `main.tex` so no dangling `\include` remains.
4. `VariablesData` populates `Variables/Variables.tex` commands (`\title`, `\subtitle`, `\firstauthor`, `\supervisor`, etc.).

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/splitter.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `src/lib/splitter.ts`**

- Implement Vietnamese slugification (`normalizeVietnameseSlug`) for clean `.tex` filenames.
- Rewrite `\include{Chapters/...}` block in `TopicDetail.tex` cleanly between marker comments or `\pagenumbering{arabic}` and `\printbibliography`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -- tests/splitter.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/splitter.ts tests/splitter.test.ts
git commit -m "feat: add smart section splitter and template/standalone LaTeX generator"
```

---

### Task 5: Lightweight LaTeX-to-HTML + KaTeX Preview Renderer

**Files:**
- Create: `src/lib/preview/latex-to-html.ts`
- Test: `tests/preview.test.ts`

**Interfaces:**
- Consumes: `katex`
- Produces:
  - `renderLatexPreview(latex: string, assetUrlMap: Record<string, string>): string`

- [ ] **Step 1: Write failing tests in `tests/preview.test.ts`**

Test:
1. Converts `\chapter{...}`, `\section{...}`, `\subsection{...}` to semantic headings.
2. Converts `\textbf{...}`, `\textit{...}`, `itemize`, `enumerate`.
3. Renders inline `$x^2$` and display `\[ \frac{a}{b} \]` via KaTeX without throwing on invalid math (graceful fallback span).
4. Resolves `\includegraphics[...]{Figures/fig-01.png}` using `assetUrlMap["Figures/fig-01.png"]` (and escapes HTML in user text to prevent XSS).

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/preview.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `src/lib/preview/latex-to-html.ts`**

- Escape raw HTML before transforming LaTeX commands.
- Parse `tabular`/`tabularx`/`longtable` rows into clean HTML `<table>`s.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -- tests/preview.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/preview/latex-to-html.ts tests/preview.test.ts
git commit -m "feat: add LaTeX-to-HTML and KaTeX preview renderer"
```

---

### Task 6: TexPage-style 3-Pane Console UI, Import/Template Modals & Verification

**Files:**
- Create: `src/components/ConsoleWorkspace.tsx`
- Create: `src/components/TopBar.tsx`
- Create: `src/components/FileTree.tsx`
- Create: `src/components/CodeEditor.tsx`
- Create: `src/components/PreviewPane.tsx`
- Create: `src/components/ImportDocxModal.tsx`
- Create: `src/components/TemplateModal.tsx`
- Modify: `src/app/page.tsx`, `src/app/layout.tsx`, `src/app/globals.css`

**Interfaces:**
- Consumes: `db`, `fs.ts`, `parseDocx`, `buildSplitPlan`, `applySplitPlan`, `renderLatexPreview`.
- Produces: Complete interactive TexPage-style console at `/`.

- [ ] **Step 1: Build `TopBar`, `FileTree`, `CodeEditor` (CodeMirror 6 with `stex` legacy mode), and `PreviewPane` (KaTeX CSS + image blob viewer)**
- [ ] **Step 2: Build `ImportDocxModal` (drag-and-drop `.docx`, interactive split tree to rename/merge/toggle sections, optional `Variables.tex` form) and `TemplateModal` (select preset or upload `.zip` template)**
- [ ] **Step 3: Wire `ConsoleWorkspace` into `src/app/page.tsx` with `IndexedDB` auto-load, debounced auto-save, and `.zip` export**
- [ ] **Step 4: Run all tests and production build**

Run: `npm test && npm run build`
Expected: All unit tests PASS and `next build` exits with code 0.

- [ ] **Step 5: Verify in real browser**

Start `npm run dev`, open `http://localhost:3000`, verify:
- Default/empty state & project creation.
- Importing a `.docx` file → reviewing split tree → generating files.
- Editing `.tex` in CodeMirror → live HTML+KaTeX preview updates → F5 reload preserves project in `IndexedDB` → Export `.zip` downloads valid archive.

- [ ] **Step 6: Commit**

```bash
git add src/
git commit -m "feat: build TexPage-style 3-pane console UI, docx import modal, and template manager"
```
