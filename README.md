# LatexEdit Console — Word to LaTeX

Browser-based Word (`.docx`) to multi-file LaTeX converter and IDE built with Next.js, CodeMirror 6, KaTeX, Dexie (IndexedDB), and `texlyre-busytex`.

## Features

- **Word (`.docx`) Import & Smart Splitting**: Parses `.docx` documents (headings, lists, tables, images, OMML equations) and emits structured multi-file LaTeX projects.
- **CodeMirror 6 Editor**: Multi-file project workspace persisted in IndexedDB via Dexie.
- **Live A4 Preview & Inline Editing**: Instant HTML/KaTeX preview paginated into A4 sheets with source mapping, diagnostics, and inline block/table/image editing.
- **In-Browser LaTeX Compilation**: Real pdfLaTeX / XeLaTeX / biber compilation in a Web Worker using `texlyre-busytex` (TeX Live 2026 WASM) with bundled `vntex` support for Vietnamese (`public/tex/vntex/`).

## Tech Stack

- **Framework**: Next.js 16 (App Router, Turbopack), React 19, TypeScript, Tailwind CSS 4
- **Editor & Math**: `@uiw/react-codemirror` (CodeMirror 6), `katex`
- **Storage & Parsing**: `dexie`, `jszip`, `@xmldom/xmldom`
- **TeX Engine**: `texlyre-busytex`
- **Testing**: Vitest (unit/regression), Playwright (E2E)

## Getting Started

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment & BusyTeX assets (for PDF compilation)

Copy `.env.example` to `.env.local`:

```bash
cp .env.example .env.local
```

Download the BusyTeX WASM binary and TeX Live data packs (~125 MB minimum) into `public/core/` (git-ignored):

```bash
npx texlyre-busytex download-assets ./public/core
```

See [docs/compiler-assets.md](docs/compiler-assets.md) for production hosting details (e.g., GitHub Releases CDN for Vercel).

### 3. Run the development server

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

## Available Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Start the Next.js development server |
| `npm run build` | Create a production build |
| `npm run start` | Start the production server |
| `npm run lint` | Run ESLint |
| `npm test` | Run Vitest unit & regression tests |
| `npm run test:e2e` | Run Playwright end-to-end tests (requires `npm run build` first) |

## Project Structure

- `src/app/` — Next.js App Router pages and global styles
- `src/components/` — Workspace, CodeMirror editor, A4 preview pane, inline editors, modals
- `src/lib/docx/` — `.docx` parser, OMML equation converter, LaTeX emitter
- `src/lib/preview/` — LaTeX-to-HTML previewer, diagnostics, source-map patcher, table editor
- `src/lib/compiler/` — BusyTeX Web Worker wrapper, preflight checks, log parser, `vntex` loader
- `public/tex/vntex/` — Bundled `vntex` package for Vietnamese LaTeX compilation
- `tests/` — Vitest unit/regression suites and `tests/e2e/` Playwright tests
- `docs/` — Architecture specs, plans, and compiler asset documentation
