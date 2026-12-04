# Design Spec: Word-to-LaTeX Personal Console (TexPage-style)

**Date:** 2026-12-04  
**Workspace:** `c:\Tam\Code\LatexEdit`  
**Target Deployment:** Vercel (100% Client-side / Static-friendly)

---

## 1. Intent & Why

Build a personal, zero-backend web application inspired by **TexPage Console** (`texpage.com/console`) that runs in the browser, persists projects locally (`IndexedDB`), and converts a Microsoft Word (`.docx`) document into a well-structured, multi-file LaTeX project ready for Overleaf or local TeX compilation.

Users can either:
1. **Import their own LaTeX template** (`.zip`, e.g. `c:\Tam\Office\Latex_Template` with `TopicDetail.tex`, `IPLeiriaThesis.cls`, `Variables/Variables.tex`, `Matter/`, `Chapters/`, `Figures/`), or select a built-in preset, so the Word document is automatically mapped and split into the template's exact folder/file structure.
2. **Convert without a template**, where the app automatically splits the Word document by its headings/sections into a clean, standalone multi-file LaTeX project (`main.tex`, `Chapters/`, `Figures/`, `Bibliography.bib`).

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **100% Browser-based & Offline-first:** Zero server storage, zero login, zero AI API costs. All projects, templates, and edits live in `IndexedDB`.
- **Smart `.docx` → Multi-file LaTeX Converter:** Pure rule-based JS parser converting headings, paragraphs, formatting, lists, tables (`booktabs`/`tabularx`, `multicolumn`/`multirow`), OMML math equations, code blocks, and extracting embedded images into `Figures/`.
- **Interactive Split Preview:** Before generating the project files, users see the detected section tree and can merge, rename, reorder, or reassign sections (e.g., map a section to `Matter/03-Acknowledgements.tex`, `Chapters/00-Abstract.tex`, `Chapters/01-...tex`, or `Variables/Variables.tex`).
- **TexPage-style 3-Pane Console:** File tree (left) + CodeMirror 6 LaTeX editor (center) + Live HTML/KaTeX & Image preview (right), plus one-click `.zip` export ready for Overleaf.

### Non-Goals
- **Full Server-side TeX Live PDF Compilation on Vercel:** Vercel Serverless Functions cannot host a multi-GB TeX Live installation. Live preview uses fast client-side HTML + KaTeX rendering; final PDF compilation happens via the exported `.zip` on Overleaf or the user's local machine.
- **AI-based Rewriting / Cleanup:** No LLM/API integration in v1.

### Anti-Goals
- Losing user edits on page refresh (must auto-save to `IndexedDB`).
- Generating broken `\include{...}` paths or missing image filenames in `\includegraphics{...}` when exporting `.zip`.

---

## 3. Architecture & Approaches Considered

| Approach | Summary | Tradeoff | Decision |
| :--- | :--- | :--- | :--- |
| **A. Pure Client-side on Vercel** | Browser parses `.docx`, stores in `IndexedDB`, previews via HTML+KaTeX, exports `.zip`. | No real PDF output inside browser for heavy templates, but 100% free, fast, private, and zero infra. | **Selected** |
| **B. Vercel + External Compile API** | Same UI, plus external Tectonic/TeXLive container for PDF compilation. | Requires maintaining or relying on an external compile server. | Rejected for v1 |
| **C. Localhost Desktop/Docker App** | Runs locally calling Windows `pdflatex`. | Cannot be accessed online via Vercel from other devices. | Rejected |

---

## 4. Tech Stack

- **Framework:** Next.js (App Router, TypeScript) — deployed to Vercel.
- **Styling:** Tailwind CSS (clean dark/light IDE aesthetic inspired by TexPage Console).
- **Editor:** CodeMirror 6 (`@uiw/react-codemirror` + LaTeX syntax highlighting + search/replace).
- **Storage:** Dexie.js (`IndexedDB`) for multi-project persistence, virtual file system (text + binary blobs for images/PDFs/logos), and saved custom templates.
- **`.docx` & `.zip` Processing:** `jszip` + browser `DOMParser` for direct XML parsing (`word/document.xml`, `word/_rels/document.xml.rels`, `word/media/*`).
- **Preview:** Custom lightweight LaTeX-to-HTML mapper + `katex` for math rendering + direct image/PDF blob preview.

---

## 5. Core Modules & Data Flow

### 5.1 Virtual File System (`IndexedDB` via Dexie)
- **`projects` table:** `id`, `name`, `createdAt`, `updatedAt`, `templateId` (optional), `mainFile` (e.g. `TopicDetail.tex` or `main.tex`).
- **`files` table:** `id`, `projectId`, `path` (e.g. `Chapters/01-KhaoSatVaER.tex`, `Figures/fig-01.png`), `type` (`text` | `binary`), `content` (`string` | `Blob`), `updatedAt`.
- **`templates` table:** `id`, `name`, `description`, `isBuiltin`, `mainFile`, `files` (snapshot of template files), `splitRules` (keyword/heading mapping config).

### 5.2 `.docx` Parser & Smart Splitter Pipeline
1. **Unzip `.docx`:** Read `word/document.xml`, `word/styles.xml`, `word/numbering.xml`, and `word/_rels/document.xml.rels`.
2. **Extract Media:** Copy `word/media/*` into virtual `Figures/` with clean filenames (`fig-01.png`, etc.) and map relationship IDs (`rId`) to filenames.
3. **AST / Block Parsing:**
   - Headings (`Heading1`, `Heading2`, `Heading3`, or numbered/uppercase patterns like `CHƯƠNG 1`, `1.1`, `Tóm tắt`, `Lời cảm ơn`, `Tài liệu tham khảo`).
   - Paragraphs & inline styles (`\textbf{}`, `\textit{}`, `\underline{}`, `\texttt{}`).
   - Lists (`itemize`, `enumerate`, nested levels).
   - Tables (`\begin{table}`, `\begin{tabularx}` or `\begin{longtable}` with `booktabs` `\toprule`/`\midrule`/`\bottomrule`, `\multicolumn`, `\multirow`).
   - Math (`m:oMath` / `m:oMathPara` OMML XML → LaTeX `$ ... $` / `\[ ... \]`).
   - Figures (`\begin{figure}[H]\centering\includegraphics[width=0.8\textwidth]{Figures/...}\caption{...}\end{figure}`).
4. **Interactive Split Review Modal:**
   - Displays detected top-level sections in a tree.
   - Auto-suggests target paths based on active template (e.g. `Lời cảm ơn` → `Matter/03-Acknowledgements.tex`, `Tóm tắt` → `Chapters/00-Abstract.tex`, `Chương 1...` → `Chapters/01-...tex`) or generic `Chapters/01-...tex` when no template is used.
   - User can rename target files, merge adjacent sections, toggle include/exclude, and edit `Variables.tex` fields (Title, Authors, Supervisor, University) via a quick form.
5. **Project Generation:**
   - Writes all split `.tex` files + extracted `Figures/*` into the project in `IndexedDB`.
   - Automatically updates `\include{...}` / `\input{...}` entries in the main entry file (`TopicDetail.tex` or `main.tex`).

### 5.3 TexPage-style 3-Pane Console UI
- **Top Bar:** Project switcher, Import Word (`.docx`), Import/Switch Template (`.zip`), Export `.zip`, Save status indicator.
- **Left Pane (File Tree):** Collapsible folders (`Chapters/`, `Matter/`, `Figures/`, `Variables/`, `Bibliography/`), create file/folder, rename, delete, upload extra images.
- **Center Pane (CodeMirror 6):** LaTeX syntax highlighting, line numbers, search (`Ctrl+F`), auto-save debounced to `IndexedDB`.
- **Right Pane (Live Preview):**
  - Renders the currently open `.tex` file into clean academic HTML + KaTeX math + resolved `Figures/` images from `IndexedDB` blobs.
  - When a binary image file (`Figures/*.png`) is selected in the tree, displays the image preview directly.

---

## 6. Verification Plan
- Unit tests for `.docx` XML → LaTeX conversion (headings, formatting, tables, OMML math, image extraction) and smart section splitting.
- Integration test: Import a sample `.docx` + `Latex_Template` `.zip` → verify generated file tree, `TopicDetail.tex` `\include` lines, and exported `.zip` structure.
- Browser E2E / manual check on Next.js dev server (`npm run build` + Playwright/DevTools) for 3-pane layout, IndexedDB persistence across reload, and `.zip` download.
