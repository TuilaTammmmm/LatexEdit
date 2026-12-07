/**
 * Real TeX compilation in the browser (Phase 1, Hướng A).
 *
 * Wraps texlyre-busytex (BusyTeX, TeX Live 2026) — a real pdfLaTeX /
 * XeLaTeX engine compiled to WebAssembly. The engine runs in a Web
 * Worker (non-blocking), the ~125 MB data packs are fetched once from
 * `busytexBasePath` and cached in IndexedDB by the library, and the
 * project files are written into the engine's virtual filesystem on every
 * compile.
 *
 * Asset hosting: the data packs are too large for Vercel Hobby's 100 MB
 * static-file cap, so `busytexBasePath` defaults to the GitHub Releases
 * URL that ships the texlyre-busytex assets. For local development it can
 * point at `/core/busytex` (after `npx texlyre-busytex download-assets`).
 * See docs/compiler-assets.md (in the repo) for the hosting setup.
 *
 * The vietnam (vntex) package is NOT in the preloaded TeX Live tiers, so
 * when preflight reports needsVietnam the compiler injects the vntex
 * files (vietnam.sty, t5enc.def, T5 font definitions + vnr fonts) via
 * additionalFiles. The file list comes from `getVntexFiles()` — bundled
 * under public/tex/vntex/ at build time.
 */
import { BusyTexRunner, PdfLatex, XeLatex } from "texlyre-busytex";
import { preflight, type PreflightResult } from "./preflight";
import { parseTexLog } from "./log-parser";
import { stripUnusedBabelPortuguese } from "../fs";
import type { LatexDiagnostic } from "../preview/diagnostics";

/** Where the BusyTeX engine + data packs are served from. Override with
 *  NEXT_PUBLIC_BUSYTEX_BASE_PATH (e.g. "/core/busytex" for local dev). */
export const BUSYTEX_BASE_PATH =
  process.env.NEXT_PUBLIC_BUSYTEX_BASE_PATH ?? "/core/busytex";

/** Hard timeout for one compile (90 s for multi-pass 80+ page theses). */
export const COMPILE_TIMEOUT_MS = 90_000;

export interface ProjectFileInput {
  path: string;
  content: string | Uint8Array;
}

export interface CompileOutcome {
  success: boolean;
  /** The PDF bytes (only when success). */
  pdf?: Uint8Array;
  /** SyncTeX data (only when success; used by Phase 2 click-to-jump). */
  synctex?: Uint8Array;
  /** The raw TeX log (always present after a compile attempt). */
  log: string;
  /** Pre-flight diagnostics (ran before the engine). */
  preflight: PreflightResult;
  /** Log diagnostics (parsed from the TeX log). */
  diagnostics: LatexDiagnostic[];
  /** "timeout" when the compile was killed by the hard timeout. */
  timedOut: boolean;
  /** True when the compile was cancelled by the user. */
  cancelled: boolean;
}

let runner: BusyTexRunner | null = null;
let initPromise: Promise<void> | null = null;
let cancelledFlag = false;

/** The engine is a singleton: init once, reuse across compiles. */
export function getRunner(): BusyTexRunner {
  if (!runner) {
    runner = new BusyTexRunner({
      busytexBasePath: BUSYTEX_BASE_PATH,
      // pdfLaTeX only for now (the thesis template is pdfLaTeX + T5);
      // XeLaTeX is selected per-compile by preflight when needed.
      engineMode: "combined",
      preloadDataPackages: [
        `${BUSYTEX_BASE_PATH}/texlive-basic.js`,
      ],
      catalogDataPackages: [
        `${BUSYTEX_BASE_PATH}/texlive-recommended.js`,
        `${BUSYTEX_BASE_PATH}/texlive-extra.js`,
      ],
    });
  }
  return runner;
}

export async function ensureEngine(
  onProgress?: (loaded: number, total: number) => void
): Promise<void> {
  const r = getRunner();
  if (r.isInitialized()) return;
  if (!initPromise) {
    initPromise = (async () => {
      if (onProgress) {
        // The runner reports download progress through its config; wire
        // it by re-creating the runner with the callback is not possible
        // after construction, so progress is best-effort here.
      }
      try {
        await r.initialize(true); // true = Web Worker
      } catch (workerErr) {
        // Check if the asset path is reachable (e.g. 404 on Vercel when
        // public/core/ is gitignored and NEXT_PUBLIC_BUSYTEX_BASE_PATH is unset).
        try {
          const probe = await fetch(`${BUSYTEX_BASE_PATH}/busytex_worker.js`, { method: "HEAD" });
          if (!probe.ok) {
            throw new Error(
              `Không tìm thấy engine BusyTeX tại "${BUSYTEX_BASE_PATH}" (HTTP ${probe.status}). Hãy chạy local với thư mục public/core/busytex hoặc cấu hình NEXT_PUBLIC_BUSYTEX_BASE_PATH.`
            );
          }
        } catch (probeErr) {
          if (probeErr instanceof Error && probeErr.message.includes("BusyTeX")) {
            throw probeErr;
          }
        }
        // Fall back to direct main-thread initialization when Worker fails
        // (e.g. cross-origin BUSYTEX_BASE_PATH or browser Worker restrictions).
        try {
          r.terminate();
        } catch {
          // ignore
        }
        try {
          await r.initialize(false);
        } catch (directErr) {
          const msg =
            directErr instanceof Error
              ? directErr.message
              : workerErr instanceof Error
                ? workerErr.message
                : "Không thể tải script BusyTeX (kiểm tra CORS hoặc đường dẫn asset).";
          throw new Error(msg);
        }
      }
    })().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  await initPromise;
}

/** Terminate the worker and drop the singleton, so the next compile
 *  re-initialises from the IndexedDB cache (fast after the first load). */
export function resetEngine(): void {
  try {
    runner?.terminate();
  } catch {
    // terminate() on a dead worker is harmless.
  }
  runner = null;
  initPromise = null;
}

/** Cancel the in-flight compile (the caller also aborts its wait). */
export function cancelCompile(): void {
  cancelledFlag = true;
  resetEngine();
}

function normalizeText(s: string): string {
  // NFC-normalise (the plan's VFS safeguard) so composed Vietnamese
  // characters match what TeX expects.
  return s.normalize("NFC");
}

/**
 * Shim packages that are absent from BusyTeX's preloaded TeX Live packs
 * (newpxmath/newpxtext -> mathpazo, minted -> listings + no-op \setminted,
 * and fontspec -> \sffamily when paired with T5 vietnam) without mutating
 * the user's saved files.
 */
function patchForWasmCompiler(content: string, hasVietnam: boolean): string {
  let out = stripUnusedBabelPortuguese(content)
    .replace(/\\(?:usepackage|RequirePackage)(?:\[[^\]]*\])?\{newpx(?:math|text)\}/g, "\\usepackage{mathpazo}")
    .replace(
      /\\(?:usepackage|RequirePackage)(?:\[[^\]]*\])?\{minted\}/g,
      "\\usepackage{newfloat}\n\\DeclareFloatingEnvironment[fileext=lol,placement={!htbp},name=Listing]{listing}\n\\usepackage{listings}\n\\providecommand{\\setminted}[2][]{}\n\\providecommand{\\usemintedstyle}[2][]{}\n\\providecommand{\\mintinline}[3][]{\\texttt{#3}}"
    )
    .replace(/\\begin\{minted\}(?:\[[^\]]*\])?\{[^}]*\}/g, "\\begin{lstlisting}")
    .replace(/\\end\{minted\}/g, "\\end{lstlisting}");
  if (hasVietnam) {
    out = out
      .replace(
        /\\(?:usepackage|RequirePackage)(?:\[[^\]]*\])?\{fontspec\}/g,
        "% fontspec shimmed for pdfLaTeX+vietnam"
      )
      .replace(
        /^[ \t]*\\(?:setmainfont|setsansfont|setmonofont|defaultfontfeatures)\b.*$/gm,
        "% $&"
      )
      .replace(/\\newcommand\{\\latofont\}\{\\fontspec\{[^}]*\}\}/g, "\\newcommand{\\latofont}{\\sffamily}");
  }
  return out;
}

/**
 * Compile a whole project to a real PDF.
 *
 * `files` is every project file (text as string, images as Uint8Array).
 * `mainTexPath` is the main .tex (its content is passed as `input`).
 * `extraFiles` lets the caller inject support files (vntex) into the VFS.
 */
export async function compileProject(
  files: ProjectFileInput[],
  mainTexPath: string,
  options?: {
    extraFiles?: ProjectFileInput[];
    onProgress?: (loaded: number, total: number) => void;
  }
): Promise<CompileOutcome> {
  cancelledFlag = false;
  const mainFile = files.find((f) => f.path === mainTexPath);
  const rawMainTex =
    typeof mainFile?.content === "string" ? mainFile.content : "";
  const filePaths = new Set(files.map((f) => f.path));
  // The document class can force the engine (fontspec lives in the .cls
  // for this template), so pass its content to preflight too.
  const classMatch = rawMainTex.match(/\\documentclass(\[[^\]]*\])?\{([^}]+)\}/);
  const classFile = classMatch
    ? files.find(
        (f) =>
          f.path === `${classMatch[2]}.cls` ||
          f.path.endsWith(`/${classMatch[2]}.cls`)
      )
    : undefined;
  const rawClassContent =
    typeof classFile?.content === "string" ? classFile.content : "";
  const hasVietnam = /\\(?:usepackage|RequirePackage)(?:\[[^\]]*\])?\{vietnam\}/.test(
    rawMainTex + "\n" + rawClassContent
  );
  const mainTex = patchForWasmCompiler(rawMainTex, hasVietnam);
  const classContent = patchForWasmCompiler(rawClassContent, hasVietnam);
  const pf = preflight(mainTex, filePaths, mainTexPath, classContent);

  // A pre-flight error (missing \documentclass, missing image) blocks
  // the compile — running the engine would only repeat the same failure.
  if (pf.diagnostics.some((d) => d.severity === "error")) {
    return {
      success: false,
      log: "",
      preflight: pf,
      diagnostics: pf.diagnostics,
      timedOut: false,
      cancelled: false,
    };
  }

  await ensureEngine(options?.onProgress);

  const engine = pf.engine === "xelatex" ? new XeLatex(getRunner()) : new PdfLatex(getRunner());
  const prepareText = (path: string, content: string): string => {
    const cleaned =
      path.toLowerCase().endsWith(".cls") || path.toLowerCase().endsWith(".tex")
        ? patchForWasmCompiler(content, hasVietnam)
        : content;
    return normalizeText(cleaned);
  };
  const additionalFiles: ProjectFileInput[] = files
    .filter((f) => f.path !== mainTexPath)
    .map((f) => ({
      path: f.path,
      content:
        typeof f.content === "string" ? prepareText(f.path, f.content) : f.content,
    }));
  // vntex is not in the BusyTeX data packs; inject it when the preamble
  // loads \usepackage{vietnam}, or the compile fails at that line.
  if (pf.needsVietnam) {
    const { getVntexFiles } = await import("./vntex");
    additionalFiles.push(...(await getVntexFiles()));
  }
  if (options?.extraFiles) additionalFiles.push(...options.extraFiles);

  const compilePromise = engine.compile({
    input: prepareText(mainTexPath, stripUnusedBabelPortuguese(mainTex)),
    mainTexPath,
    bibtex: pf.needsBibtex,
    biber: pf.needsBiber,
    makeindex: pf.needsMakeindex,
    rerun: true,
    verbose: "info",
    additionalFiles,
  });

  // Hard timeout: kill the worker so a looping macro cannot hang the tab.
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error("COMPILE_TIMEOUT")), COMPILE_TIMEOUT_MS);
  });

  try {
    let result = await Promise.race([compilePromise, timeoutPromise]);
    if (timeoutId) clearTimeout(timeoutId);
    const extractLog = (res: typeof result): string => {
      let out = res.log ?? "";
      if (Array.isArray(res.logs)) {
        const extra = res.logs
          .map((entry) => {
            const parts: string[] = [];
            if (entry.log && !out.includes(entry.log.slice(0, 120))) {
              parts.push(`--- ${entry.cmd} (.log) ---\n${entry.log}`);
            }
            if (entry.stderr && !out.includes(entry.stderr)) {
              parts.push(`--- ${entry.cmd} (stderr) ---\n${entry.stderr}`);
            }
            return parts.join("\n");
          })
          .filter(Boolean)
          .join("\n\n");
        if (extra) out = out ? `${out}\n\n${extra}` : extra;
      }
      return out;
    };
    let log = extractLog(result);
    // When biber/bibtex aborts after pass 1 fails in batchmode, busytex never
    // runs the final nonstopmode pass so LOG: is empty. Re-run one single
    // nonstopmode pass (biber/rerun off) to capture the real TeX error line.
    if ((!result.success || !result.pdf) && !/^!\s+/m.test(log) && (pf.needsBiber || pf.needsBibtex)) {
      try {
        const diagResult = await engine.compile({
          input: prepareText(mainTexPath, stripUnusedBabelPortuguese(mainTex)),
          mainTexPath,
          bibtex: false,
          biber: false,
          makeindex: false,
          rerun: false,
          verbose: "info",
          additionalFiles,
        });
        const diagLog = extractLog(diagResult);
        if (diagLog) log = diagLog;
      } catch {
        // keep original log if diagnostic pass throws
      }
    }
    const logDiags = parseTexLog(log, mainTexPath);
    return {
      success: result.success && !!result.pdf,
      pdf: result.pdf,
      synctex: result.synctex,
      log,
      preflight: pf,
      diagnostics: [...pf.diagnostics, ...logDiags],
      timedOut: false,
      cancelled: cancelledFlag,
    };
  } catch (err) {
    if (timeoutId) clearTimeout(timeoutId);
    const timedOut = err instanceof Error && err.message === "COMPILE_TIMEOUT";
    if (timedOut || cancelledFlag) resetEngine();
    return {
      success: false,
      log: "",
      preflight: pf,
      diagnostics: timedOut
        ? [
            {
              id: "compile-timeout",
              severity: "error",
              file: mainTexPath,
              line: 0,
              message: `Biên dịch quá ${COMPILE_TIMEOUT_MS / 1000}s — có thể một macro bị lặp vô hạn. Đã dừng engine; thử kiểm tra lại các macro tự định nghĩa.`,
            },
          ]
        : pf.diagnostics,
      timedOut,
      cancelled: cancelledFlag,
    };
  }
}
