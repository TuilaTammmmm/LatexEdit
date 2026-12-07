import type { RawDocxBlock } from "./parser";

export const CODE_START_KEYWORDS =
  /^(package|import|public|private|protected|class|interface|enum|try|catch|finally|if|else|for|while|do|switch|case|return|new|this|super|void|int|long|double|float|boolean|char|String|static|final|abstract|extends|implements|throw|throws|SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|FROM|WHERE|JOIN|ON|GROUP|ORDER|BY|HAVING|GO|BEGIN|END|DECLARE|SET|EXEC|USE|WITH)\b/i;

export const SQL_KEYWORDS =
  /^(SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|FROM|WHERE|JOIN|PRIMARY|FOREIGN|REFERENCES|VALUES|GO|BEGIN|END|DECLARE|SET|EXEC|ORDER|GROUP)\b/i;

const SQL_LINE_TOKENS =
  /\b(VARCHAR|NVARCHAR|CHAR|INT|BIGINT|DECIMAL|NUMERIC|DATE|DATETIME|BIT|FLOAT|PRIMARY\s+KEY|FOREIGN\s+KEY|REFERENCES|NOT\s+NULL|UNIQUE|CHECK|DEFAULT|VALUES|INTO|FROM|JOIN|WHERE|GROUP\s+BY|ORDER\s+BY|ON|AS|GO|BEGIN|END|PROCEDURE|VIEW|INDEX|NONCLUSTERED|CLUSTERED)\b/i;

const VN_DIACRITICS =
  /[àáâãèéêìíòóôõùúýăđĩũơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/;

export const CODE_LANGUAGE_LABELS =
  /^(Java|SQL|Python|JavaScript|TypeScript|C\+\+|C#|C|Go|Rust|Kotlin)$/;

function stripQuotedStrings(s: string): string {
  return s.replace(/N?'[^']*'/g, "''").replace(/"[^"]*"/g, '""');
}

export function isCodeLine(text: string, allCodeRuns = false): boolean {
  const t = text.trim();
  if (!t) return false;
  if (/^[{}();,]+$/.test(t)) return true;
  if (CODE_START_KEYWORDS.test(t)) return true;
  if (/^(\/\/|\/\*|--\s)/.test(t)) return true;
  if (/^@\w+/.test(t)) return true;
  const unquoted = stripQuotedStrings(t);
  // SQL VALUES tuple line, e.g. ('LK001', N'Đã hoàn tất', '2025-11-01'),
  if (/^\([^)]*\)[,;]?$/.test(unquoted) && !VN_DIACRITICS.test(unquoted)) {
    return true;
  }
  if (SQL_LINE_TOKENS.test(unquoted) && !VN_DIACRITICS.test(unquoted)) {
    return true;
  }
  if (allCodeRuns && !VN_DIACRITICS.test(unquoted)) {
    return true;
  }
  if (
    /[;{,()]$/.test(t) &&
    /[.=()<>[\]"]/.test(unquoted) &&
    !VN_DIACRITICS.test(unquoted)
  ) {
    return true;
  }
  if (/^\s+\S/.test(text) && /[;{]$/.test(t)) return true;
  return false;
}

export function codeRunLanguage(lines: string[], labelBefore?: string): string {
  if (labelBefore) {
    const label = labelBefore.trim();
    if (label === "Java") return "Java";
    if (label === "SQL") return "SQL";
    if (label === "Python") return "Python";
  }
  const sql = lines.filter((l) => SQL_KEYWORDS.test(l.trim())).length;
  return sql >= lines.length / 3 ? "SQL" : "Java";
}

/**
 * Returns the set of RawDocxBlock `blockIndex` values that will be
 * automatically grouped into `\begin{lstlisting}` code blocks, so the
 * Word Preview displays an accurate "Code" tag instead of "Thường".
 */
export function detectAutoCodeIndices(rawBlocks: RawDocxBlock[]): Set<number> {
  const result = new Set<number>();
  let i = 0;
  while (i < rawBlocks.length) {
    const b = rawBlocks[i];
    if (b.type !== "paragraph") {
      i++;
      continue;
    }
    const trimmed = b.plainText.trim();
    if (isCodeLine(b.plainText) && CODE_START_KEYWORDS.test(trimmed)) {
      const indices: number[] = [b.blockIndex];
      let j = i + 1;
      while (j < rawBlocks.length && rawBlocks[j].type === "paragraph") {
        const pb = rawBlocks[j] as Extract<RawDocxBlock, { type: "paragraph" }>;
        const allCode =
          pb.runs.length > 0 && pb.runs.every((r) => r.type === "text" && r.code);
        if (!isCodeLine(pb.plainText, allCode)) break;
        indices.push(pb.blockIndex);
        j++;
      }
      const minLines = /^(CREATE|SELECT|INSERT|UPDATE|DELETE)\b/i.test(trimmed)
        ? 2
        : 3;
      if (indices.length >= minLines) {
        for (const idx of indices) result.add(idx);
        i = j;
        continue;
      }
    }
    i++;
  }
  return result;
}
