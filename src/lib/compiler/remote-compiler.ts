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

  const resources = files.map((f) => {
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

  try {
    const res = await fetch("/api/compile", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        compiler: pf.engine === "xelatex" ? "xelatex" : "pdflatex",
        mainTexPath,
        resources,
      }),
    });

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

    const errJson = (await res.json().catch(() => ({}))) as {
      error?: string;
      log?: string;
    };
    const log = errJson.log || errJson.error || `HTTP ${res.status}`;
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
              message: errJson.error || "Biên dịch từ xa thất bại (xem log).",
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
