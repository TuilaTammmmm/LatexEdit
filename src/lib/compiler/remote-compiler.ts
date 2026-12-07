import { preflight } from "./preflight";
import { parseTexLog } from "./log-parser";
import { stripUnusedBabelPortuguese } from "../fs";
import type { CompileOutcome, ProjectFileInput } from "./compiler";

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

/**
 * Strip local-only fontspec/Lato calls when compiling with T5 vietnam so
 * standard pdfLaTeX on remote TeX Live servers compiles without requiring
 * desktop-installed Lato fonts.
 */
function prepareTextForRemote(content: string, hasVietnam: boolean): string {
  let out = stripUnusedBabelPortuguese(content).normalize("NFC");
  if (hasVietnam) {
    out = out
      .replace(
        /\\(?:usepackage|RequirePackage)\[T1\]\{fontenc\}/g,
        "% T1 fontenc skipped (vietnam uses T5)"
      )
      .replace(
        /\\(?:usepackage|RequirePackage)(?:\[[^\]]*\])?\{fontspec\}/g,
        "% fontspec skipped for pdfLaTeX+vietnam"
      )
      .replace(
        /^[ \t]*\\(?:setmainfont|setsansfont|setmonofont|defaultfontfeatures)\b.*$/gm,
        "% $&"
      )
      .replace(
        /\\newcommand\{\\latofont\}\{\\fontspec\{[^}]*\}\}/g,
        "\\newcommand{\\latofont}{\\sffamily}"
      );
  }
  return out;
}

export async function compileProjectRemote(
  files: ProjectFileInput[],
  mainTexPath: string
): Promise<CompileOutcome> {
  const mainFile = files.find((f) => f.path === mainTexPath);
  const rawMainTex =
    typeof mainFile?.content === "string" ? mainFile.content : "";
  const filePaths = new Set(files.map((f) => f.path));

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
  const hasVietnam =
    /\\(?:usepackage|RequirePackage)(?:\[[^\]]*\])?\{vietnam\}/.test(
      rawMainTex + "\n" + rawClassContent
    );

  const mainTex = prepareTextForRemote(rawMainTex, hasVietnam);
  const classContent = prepareTextForRemote(rawClassContent, hasVietnam);
  const pf = preflight(mainTex, filePaths, mainTexPath, classContent);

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

  const allTextSources = files
    .filter((f) => typeof f.content === "string")
    .map((f) => f.content as string)
    .join("\n");

  const resources = files
    .filter((f) => {
      if (typeof f.content === "string") return true;
      // Skip unreferenced sample/theme binaries (e.g. DDB.png/ERD.png/RSD.png
      // from templates) to keep the payload lean and avoid HTTP 413.
      const base = f.path.split("/").pop() ?? f.path;
      return allTextSources.includes(f.path) || allTextSources.includes(base);
    })
    .map((f) => {
      const isMain = f.path === mainTexPath;
      if (typeof f.content === "string") {
        const content =
          f.path.toLowerCase().endsWith(".tex") ||
          f.path.toLowerCase().endsWith(".cls")
            ? prepareTextForRemote(f.content, hasVietnam)
            : f.content.normalize("NFC");
        return {
          path: f.path,
          content,
          ...(isMain ? { main: true } : {}),
        };
      }
      return {
        path: f.path,
        fileBase64: uint8ToBase64(f.content),
      };
    });

  const compiler = pf.engine === "xelatex" ? "xelatex" : "pdflatex";
  const ytResources = resources.map((r) => {
    const out: Record<string, unknown> = { path: r.path };
    if ("main" in r && r.main) out.main = true;
    if ("content" in r && typeof r.content === "string") out.content = r.content;
    else if ("fileBase64" in r && typeof r.fileBase64 === "string") {
      out.file = r.fileBase64;
    }
    return out;
  });

  try {
    // Call YtoTech directly from browser (CORS enabled) to bypass Vercel's
    // 4.5 MB serverless body limit (which caused HTTP 413 on projects with images).
    let res: Response;
    try {
      res = await fetch("https://latex.ytotech.com/builds/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ compiler, resources: ytResources }),
      });
    } catch {
      res = await fetch("/api/compile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ compiler, mainTexPath, resources }),
      });
    }

    const contentType = res.headers.get("content-type") ?? "";
    if (res.ok && contentType.includes("application/pdf")) {
      const pdf = new Uint8Array(await res.arrayBuffer());
      return {
        success: true,
        pdf,
        log: "",
        preflight: pf,
        diagnostics: pf.diagnostics,
        timedOut: false,
        cancelled: false,
      };
    }

    const rawText = await res.text();
    let errorMsg = `HTTP ${res.status}`;
    let log = rawText;
    try {
      const errJson = JSON.parse(rawText) as {
        error?: string;
        logs?: string;
        log?: string;
      };
      if (errJson.error) errorMsg = errJson.error;
      if (typeof errJson.logs === "string") log = errJson.logs;
      else if (typeof errJson.log === "string") log = errJson.log;
    } catch {
      // keep rawText
    }
    const logDiags = parseTexLog(log, mainTexPath);
    const diagnostics =
      logDiags.length > 0
        ? [...pf.diagnostics, ...logDiags]
        : [
            ...pf.diagnostics,
            {
              id: "remote-compile-error",
              severity: "error" as const,
              file: mainTexPath,
              line: 0,
              message: errorMsg || "Biên dịch từ xa thất bại (xem log).",
            },
          ];

    return {
      success: false,
      log,
      preflight: pf,
      diagnostics,
      timedOut: false,
      cancelled: false,
    };
  } catch (err) {
    const msg =
      err instanceof Error
        ? err.message
        : "Lỗi kết nối khi gọi API biên dịch PDF.";
    return {
      success: false,
      log: msg,
      preflight: pf,
      diagnostics: [
        ...pf.diagnostics,
        {
          id: "remote-network-error",
          severity: "error",
          file: mainTexPath,
          line: 0,
          message: msg,
        },
      ],
      timedOut: false,
      cancelled: false,
    };
  }
}
