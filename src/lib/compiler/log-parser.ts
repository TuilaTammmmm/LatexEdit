/**
 * Parse a TeX .log into structured diagnostics (Phase 1, Hướng A).
 *
 * pdfLaTeX writes one long log; the useful signal is buried in it. This
 * parser extracts the errors and warnings a user can act on, in the same
 * LatexDiagnostic shape as the static linter
 * (src/lib/preview/diagnostics.ts), with the file and line the log itself
 * reports. It understands the three shapes TeX actually emits:
 *
 *   ! LaTeX Error: ...            (followed by "l.123 ..." for the line)
 *   ./Chapters/01-....tex:123: ... (file:line: message, used by pdfTeX)
 *   LaTeX Warning: ... / Overfull \hbox ... / Package foo Warning: ...
 *
 * Anything else is ignored — the raw log stays available on the result
 * for the user to read in full.
 */
import type { LatexDiagnostic } from "../preview/diagnostics";

let diagSeq = 0;
function diag(
  severity: "error" | "warning",
  file: string,
  line: number,
  message: string
): LatexDiagnostic {
  return {
    id: `texlog-${++diagSeq}`,
    severity,
    file,
    line,
    message,
  };
}

/** A short Vietnamese gloss for the most common TeX errors. */
const VIETNAMESE_HINTS: Array<[RegExp, string]> = [
  [/File `([^']+)' not found/, "Thiếu file/gói $1 — kiểm tra lại tên file hoặc gói chưa được cài."],
  [/Undefined control sequence/, "Lệnh LaTeX không tồn tại (gõ sai tên lệnh hoặc thiếu gói định nghĩa nó)."],
  [/Missing \$ inserted/, "Thiếu $ — có ký tự toán ($, _, ^) nằm ngoài chế độ toán, hoặc quên đóng $."],
  [/Missing \} inserted/, "Thiếu dấu } — một nhóm { chưa được đóng."],
  [/Missing \{ inserted/, "Thiếu dấu { — kiểm tra lệnh vừa gõ."],
  [/Emergency stop/, "TeX dừng khẩn cấp — thường do một lỗi cú pháp nghiêm trọng ở trên."],
  [/Overfull \\hbox/, "Dòng bị tràn (overfull) — chữ/bảng/ảnh rộng hơn khổ giấy, cần thu nhỏ hoặc ngắt dòng."],
  [/Underfull \\hbox/, "Dòng bị thưa (underfull) — khoảng trắng lớn, thường do ngắt dòng/căn đều."],
  [/Citation .* undefined/, "Trích dẫn chưa có trong .bib hoặc chưa chạy biber/bibtex — biên dịch lại với bibliography."],
  [/Reference .* undefined/, "Tham chiếu \\ref chưa xác định — biên dịch thêm 1 lần nữa để TeX tính số."],
  [/Label\(s\) may have changed/, "Nhãn đã thay đổi — biên dịch thêm 1 lần nữa."],
  [/There were undefined references/, "Còn tham chiếu chưa xác định — biên dịch thêm 1 lần nữa."],
];

function hintFor(message: string): string | null {
  for (const [re, hint] of VIETNAMESE_HINTS) {
    const m = message.match(re);
    if (m) return hint.replace(/\$(\d+)/g, (_, idx) => m[Number(idx)] ?? "");
  }
  return null;
}

/**
 * Parse a TeX log. `mainFile` is used when the log reports a line but no
 * file (TeX's "l.123" form belongs to the file currently being read;
 * without a file stack we attribute it to the main file).
 */
export function parseTexLog(log: string, mainFile = "TopicDetail.tex"): LatexDiagnostic[] {
  const out: LatexDiagnostic[] = [];
  const seen = new Set<string>();
  const lines = log.split("\n");

  const push = (d: LatexDiagnostic) => {
    const key = `${d.severity}|${d.file}|${d.line}|${d.message}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(d);
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // --- "!" errors: "! LaTeX Error: ..." (or "! Undefined control sequence")
    // The offending line follows as "l.123 ..." (sometimes a few lines down).
    if (line.startsWith("! ")) {
      const message = line.slice(2).trim();
      let lineNo = 0;
      for (let j = i + 1; j < Math.min(i + 6, lines.length); j++) {
        const m = lines[j].match(/^l\.(\d+)\s/);
        if (m) {
          lineNo = Number(m[1]);
          break;
        }
        // A file:line form can appear right after the error too.
        const fm = lines[j].match(/^\.\/([^:]+):(\d+):/);
        if (fm) {
          lineNo = Number(fm[2]);
          break;
        }
      }
      const hint = hintFor(message);
      push(
        diag(
          "error",
          mainFile,
          lineNo,
          hint ? `${message} (${hint})` : message
        )
      );
      continue;
    }

    // --- "file:line: message" form (pdfTeX reports these for input errors).
    const fileLine = line.match(/^(?:\.\/)?([^:\s]+\.tex):(\d+):\s*(.*)$/);
    if (fileLine) {
      const [, file, lineNo, message] = fileLine;
      if (/error|undefined|missing|not found/i.test(message)) {
        const hint = hintFor(message);
        push(
          diag(
            "error",
            file,
            Number(lineNo),
            hint ? `${message} (${hint})` : message
          )
        );
      }
      continue;
    }

    // --- LaTeX / package warnings.
    const warn = line.match(/^(LaTeX Warning|Package [\w-]+ Warning|Class [\w-]+ Warning):\s*(.*)$/);
    if (warn) {
      const message = `${warn[1]}: ${warn[2]}`.trim();
      // Skip the noisy "Label(s) may have changed" rerun notice — the
      // compiler already reruns, so it is not actionable.
      if (/Label\(s\) may have changed/.test(message)) continue;
      const hint = hintFor(message);
      push(
        diag(
          "warning",
          mainFile,
          0,
          hint ? `${message} (${hint})` : message
        )
      );
      continue;
    }

    // --- Overfull / Underfull boxes (with a line range when present).
    const box = line.match(/^(Overfull|Underfull) \\(h|v)box \(([^)]+)\) (?:in paragraph at lines (\d+)--(\d+)|has occurred while \\output is active|detected at line (\d+))/);
    if (box) {
      const lineNo = Number(box[4] ?? box[6] ?? 0);
      const message = line.trim();
      const hint = hintFor(message);
      push(
        diag(
          "warning",
          mainFile,
          lineNo,
          hint ? `${message} (${hint})` : message
        )
      );
      continue;
    }
  }

  return out;
}
