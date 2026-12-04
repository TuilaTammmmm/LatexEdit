const ESCAPE_MAP: Record<string, string> = {
  "\\": "\\textbackslash{}",
  "%": "\\%",
  "$": "\\$",
  "&": "\\&",
  "#": "\\#",
  "_": "\\_",
  "{": "\\{",
  "}": "\\}",
  "~": "\\textasciitilde{}",
  "^": "\\textasciicircum{}",
};

export function escapeLatex(text: string): string {
  return text.replace(/[\\$%&#_{}~^]/g, (ch) => ESCAPE_MAP[ch] ?? ch);
}
