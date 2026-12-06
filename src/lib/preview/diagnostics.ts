export interface LatexDiagnostic {
  id: string;
  severity: "error" | "warning";
  file: string;
  line: number;
  message: string;
}

function stripLineComment(line: string): string {
  // Remove unescaped % comments
  return line.replace(/(^|[^\\])%.*$/, "$1");
}

function checkFileDiagnostics(
  filePath: string,
  content: string,
  textFiles: Record<string, string>,
  assetPaths: Set<string>,
  out: LatexDiagnostic[]
) {
  const lines = content.split("\n");
  const envStack: Array<{ name: string; line: number }> = [];
  let braceBalance = 0;

  lines.forEach((rawLine, idx) => {
    const lineNum = idx + 1;
    const line = stripLineComment(rawLine);

    // 1. Check \include{...} and \input{...}
    const incRegex = /\\(?:include|input)\{([^}]+)\}/g;
    let incMatch: RegExpExecArray | null;
    while ((incMatch = incRegex.exec(line)) !== null) {
      const target = incMatch[1].trim();
      const exists = target in textFiles || `${target}.tex` in textFiles;
      if (!exists) {
        out.push({
          id: `${filePath}:${lineNum}:missing-include:${target}`,
          severity: "error",
          file: filePath,
          line: lineNum,
          message: `Không tìm thấy tệp được nhúng: "${target}"`,
        });
      }
    }

    // 2. Check \includegraphics{...}
    const imgRegex = /\\includegraphics(?:\[[^\]]*\])?\{([^}]+)\}/g;
    let imgMatch: RegExpExecArray | null;
    while ((imgMatch = imgRegex.exec(line)) !== null) {
      const imgPath = imgMatch[1].trim();
      if (!imgPath.startsWith("\\") && !assetPaths.has(imgPath)) {
        out.push({
          id: `${filePath}:${lineNum}:missing-img:${imgPath}`,
          severity: "warning",
          file: filePath,
          line: lineNum,
          message: `Thiếu tệp hình ảnh: "${imgPath}"`,
        });
      }
    }

    // 3. Track \begin{...} / \end{...}
    const envRegex = /\\(begin|end)\{([^}]+)\}/g;
    let envMatch: RegExpExecArray | null;
    while ((envMatch = envRegex.exec(line)) !== null) {
      const kind = envMatch[1];
      const name = envMatch[2].trim();
      if (kind === "begin") {
        envStack.push({ name, line: lineNum });
      } else {
        const last = envStack[envStack.length - 1];
        if (!last) {
          out.push({
            id: `${filePath}:${lineNum}:extra-end:${name}`,
            severity: "error",
            file: filePath,
            line: lineNum,
            message: `Thừa \\end{${name}} không có \\begin{${name}} tương ứng`,
          });
        } else if (last.name !== name) {
          out.push({
            id: `${filePath}:${lineNum}:mismatch-end:${name}`,
            severity: "error",
            file: filePath,
            line: lineNum,
            message: `Đóng môi trường sai: gặp \\end{${name}} nhưng đang mở \\begin{${last.name}} (dòng ${last.line})`,
          });
          envStack.pop();
        } else {
          envStack.pop();
        }
      }
    }

    // 4. Count unescaped braces { }
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      const prev = i > 0 ? line[i - 1] : "";
      if (prev === "\\") continue;
      if (ch === "{") braceBalance++;
      else if (ch === "}") braceBalance--;
    }
  });

  for (const unclosed of envStack) {
    out.push({
      id: `${filePath}:${unclosed.line}:unclosed-env:${unclosed.name}`,
      severity: "error",
      file: filePath,
      line: unclosed.line,
      message: `Môi trường \\begin{${unclosed.name}} chưa được đóng bằng \\end{${unclosed.name}}`,
    });
  }

  if (braceBalance !== 0) {
    out.push({
      id: `${filePath}:braces`,
      severity: "error",
      file: filePath,
      line: lines.length,
      message: `Mất cân bằng dấu ngoặc nhọn { } (lệch ${braceBalance > 0 ? `+${braceBalance}` : braceBalance})`,
    });
  }
}

export function analyzeLatexProject(
  mainFile: string,
  textFiles: Record<string, string>,
  assetPaths: Set<string>
): LatexDiagnostic[] {
  const diagnostics: LatexDiagnostic[] = [];

  if (!(mainFile in textFiles)) {
    diagnostics.push({
      id: `missing-main:${mainFile}`,
      severity: "error",
      file: mainFile,
      line: 1,
      message: `Không tìm thấy tệp gốc "${mainFile}"`,
    });
    return diagnostics;
  }

  for (const [path, content] of Object.entries(textFiles)) {
    if (!path.toLowerCase().endsWith(".tex")) continue;
    checkFileDiagnostics(path, content, textFiles, assetPaths, diagnostics);
  }

  // Duplicate \chapter titles: the classic symptom of TOC entries being
  // converted into chapters (the same "PHẦN 1" appears twice, once from the
  // contents list and once from the real heading).
  const chapterTitles = new Map<string, Array<{ file: string; line: number }>>();
  for (const [path, content] of Object.entries(textFiles)) {
    if (!path.toLowerCase().endsWith(".tex")) continue;
    content.split("\n").forEach((line, idx) => {
      const m = line.match(/\\chapter\*?\{([^}]+)\}/);
      if (!m) return;
      const key = m[1].trim().toLowerCase();
      const list = chapterTitles.get(key) ?? [];
      list.push({ file: path, line: idx + 1 });
      chapterTitles.set(key, list);
    });
  }
  for (const [title, occurrences] of chapterTitles) {
    if (occurrences.length > 1) {
      const files = [...new Set(occurrences.map((o) => o.file))].join(", ");
      diagnostics.push({
        id: `duplicate-chapter:${title}`,
        severity: "warning",
        file: occurrences[0].file,
        line: occurrences[0].line,
        message: `Tiêu đề chương "${title}" xuất hiện ${occurrences.length} lần (${files}) — có thể mục lục Word đã bị tách thành chương trùng lặp`,
      });
    }
  }

  return diagnostics;
}
