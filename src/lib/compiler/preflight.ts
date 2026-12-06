/**
 * Pre-flight checks for a real TeX compile (Phase 1, Hướng A).
 *
 * Before handing the project to the WASM engine, scan the preamble and the
 * file list for the things that most often break a pdfLaTeX compile of a
 * Vietnamese thesis, and decide which engine and which multi-pass tools
 * the compile needs. The checks run on the .tex text alone (no engine
 * needed), so they are cheap and can run before the ~125 MB engine even
 * loads. They return plain diagnostics in the same shape as
 * src/lib/preview/diagnostics.ts so the UI renders them the same way.
 */
import type { LatexDiagnostic } from "../preview/diagnostics";

export type TexEngine = "pdflatex" | "xelatex" | "lualatex";

export interface PreflightResult {
  /** The engine the preamble asks for. pdfLaTeX is the default; a
   *  \usepackage{fontspec} (or polyglossia) forces XeLaTeX, because
   *  fontspec only works there. */
  engine: TexEngine;
  /** Run bibtex (for \bibliography / natbib) or biber (for biblatex). */
  needsBibtex: boolean;
  needsBiber: boolean;
  /** Run makeindex (for \makeglossaries / \makeindex). */
  needsMakeindex: boolean;
  /** \includegraphics paths that are not in the project file list. */
  missingImages: string[];
  /** Pre-flight problems (missing engine package, missing image, ...).
   *  severity "error" blocks the compile; "warning" does not. */
  diagnostics: LatexDiagnostic[];
  /** True when the preamble loads the vietnam package (T5). The WASM
   *  data packs do NOT ship vntex, so the compiler must inject it via
   *  additionalFiles (see compiler.ts). */
  needsVietnam: boolean;
  /** True when the preamble uses fontspec/polyglossia (XeLaTeX-only). */
  usesFontspec: boolean;
}

let diagSeq = 0;
function diag(
  severity: "error" | "warning",
  file: string,
  line: number,
  message: string
): LatexDiagnostic {
  return {
    id: `preflight-${++diagSeq}`,
    severity,
    file,
    line,
    message,
  };
}

/** The preamble is everything up to \begin{document}. */
export function extractPreamble(mainTex: string): string {
  const idx = mainTex.search(/\\begin\{document\}/);
  return idx === -1 ? mainTex : mainTex.slice(0, idx);
}

/** 1-based line number of the first match of `re` in `text`, or 1. */
function lineOf(text: string, re: RegExp): number {
  const m = text.match(re);
  if (!m || m.index === undefined) return 1;
  return text.slice(0, m.index).split("\n").length;
}

/**
 * Scan the main .tex + the project file list.
 *
 * `filePaths` is the set of project file paths (as the compiler sees
 * them, e.g. "Figures/fig-01.png", "Chapters/01-....tex"), used to
 * verify \includegraphics targets. `mainFile` is the main .tex path
 * (for diagnostic attribution). `classContent` is the content of the
 * document class file (e.g. IPLeiriaThesis.cls) when the project has
 * one — the class can force an engine (fontspec lives in the .cls for
 * this template, not in the main .tex), so it must be scanned too.
 */
export function preflight(
  mainTex: string,
  filePaths: Set<string>,
  mainFile = "TopicDetail.tex",
  classContent = ""
): PreflightResult {
  const preamble = extractPreamble(mainTex);
  // The class file is part of the preamble for engine detection: a
  // \documentclass{IPLeiriaThesis} that loads fontspec forces XeLaTeX
  // even though the main .tex never mentions fontspec.
  const engineText = preamble + "\n" + classContent;
  const diagnostics: LatexDiagnostic[] = [];

  const usesFontspec =
    /\\usepackage(\[[^\]]*\])?\{(fontspec|polyglossia)\}/.test(engineText) ||
    /\\RequirePackage(\[[^\]]*\])?\{(fontspec|polyglossia)\}/.test(engineText);
  const needsVietnam =
    /\\(?:usepackage|RequirePackage)(\[[^\]]*\])?\{vietnam\}/.test(engineText);
  const needsBiber =
    /\\(?:usepackage|RequirePackage)(\[[^\]]*\])?\{biblatex\}/.test(preamble) ||
    /\\printbibliography\b/.test(mainTex);
  const needsBibtex =
    !needsBiber && /\\bibliography\{/.test(mainTex);
  const needsMakeindex =
    /\\makeglossaries\b/.test(preamble) || /\\makeindex\b/.test(preamble);

  // Engine: fontspec/polyglossia only work under XeLaTeX (or LuaLaTeX).
  // pdfLaTeX + vietnam (T5) is the thesis template's path.
  const engine: TexEngine = usesFontspec ? "xelatex" : "pdflatex";

  if (usesFontspec && needsVietnam) {
    diagnostics.push(
      diag(
        "warning",
        mainFile,
        lineOf(preamble, /fontspec|polyglossia/),
        "Preamble dùng cả fontspec và gói vietnam. fontspec chỉ chạy trên XeLaTeX, còn vietnam (T5) chỉ chạy trên pdfLaTeX — hai lựa chọn này mâu thuẫn nhau; nên bỏ một trong hai."
      )
    );
  }
  if (!/\\documentclass/.test(preamble)) {
    diagnostics.push(
      diag(
        "error",
        mainFile,
        1,
        "Không tìm thấy \\documentclass trong file chính. File .tex chính phải bắt đầu bằng \\documentclass."
      )
    );
  }
  if (needsVietnam && engine === "xelatex") {
    diagnostics.push(
      diag(
        "warning",
        mainFile,
        lineOf(preamble, /\{vietnam\}/),
        "Gói vietnam (T5) là gói pdfLaTeX. Trên XeLaTeX nên dùng fontspec với một font Unicode có tiếng Việt thay vì vietnam."
      )
    );
  }

  // \includegraphics targets must exist in the project.
  const missingImages: string[] = [];
  const gfxRe = /\\includegraphics(\[[^\]]*\])?\{([^}]+)\}/g;
  let m: RegExpExecArray | null;
  while ((m = gfxRe.exec(mainTex)) !== null) {
    const target = m[2].trim();
    if (!target) continue;
    // The path as written may omit the extension; LaTeX tries .png/.pdf/.jpg.
    const candidates = [target];
    if (!/\.(png|jpe?g|pdf|eps)$/i.test(target)) {
      candidates.push(`${target}.png`, `${target}.pdf`, `${target}.jpg`, `${target}.jpeg`);
    }
    const found = candidates.some((c) => filePaths.has(c));
    if (!found) {
      missingImages.push(target);
      diagnostics.push(
        diag(
          "error",
          mainFile,
          lineOf(mainTex, new RegExp(`\\\\includegraphics[^}]*\\{${escapeRegExp(target)}\\}`)),
          `Không tìm thấy ảnh "${target}" trong project. pdfLaTeX sẽ dừng ở lỗi này; hãy kiểm tra lại đường dẫn hoặc thêm file ảnh.`
        )
      );
    }
  }

  return {
    engine,
    needsBibtex,
    needsBiber,
    needsMakeindex,
    missingImages,
    diagnostics,
    needsVietnam,
    usesFontspec,
  };
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
