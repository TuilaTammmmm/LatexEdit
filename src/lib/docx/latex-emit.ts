import { escapeLatex } from "./escape";
import type { DocxBlock, DocxRun, DocxSection, DocxTableRow } from "./parser";

function emitRuns(runs: DocxRun[]): string {
  return runs
    .map((run) => {
      if (run.type === "math") {
        return `$${run.mathLatex ?? ""}$`;
      }
      if (run.type === "image" && run.imagePath) {
        return `\\includegraphics[width=0.8\\textwidth]{${run.imagePath}}`;
      }
      const raw = run.text ?? "";
      if (!raw) return "";
      let out = escapeLatex(raw);
      if (run.code) {
        out = `\\texttt{${out}}`;
      } else {
        if (run.bold) out = `\\textbf{${out}}`;
        if (run.italic) out = `\\textit{${out}}`;
        if (run.underline) out = `\\underline{${out}}`;
      }
      return out;
    })
    .join("");
}

function emitTable(rows: DocxTableRow[]): string {
  if (rows.length === 0) return "";
  const colCount = Math.max(
    1,
    ...rows.map((r) => r.cells.reduce((sum, c) => sum + c.colSpan, 0))
  );
  const colSpec = Array.from({ length: colCount }, () => "X").join(" ");

  const lines: string[] = [
    "\\begin{table}[H]",
    "\\centering",
    `\\begin{tabularx}{\\textwidth}{${colSpec}}`,
    "\\toprule",
  ];

  rows.forEach((row, rIdx) => {
    const cellStrs = row.cells.map((cell) => {
      let content = emitRuns(cell.runs).trim();
      if (cell.vMerge === "continue") {
        content = "";
      } else if (cell.rowSpan && cell.rowSpan > 1) {
        content = `\\multirow{${cell.rowSpan}}{*}{${content}}`;
      }
      if (cell.colSpan > 1) {
        content = `\\multicolumn{${cell.colSpan}}{l}{${content}}`;
      }
      return content;
    });
    lines.push(`${cellStrs.join(" & ")} \\\\`);
    if (rIdx === 0 && rows.length > 1) {
      lines.push("\\midrule");
    }
  });

  lines.push("\\bottomrule", "\\end{tabularx}", "\\end{table}");
  return lines.join("\n");
}

export function emitSectionLatex(section: DocxSection): string {
  const out: string[] = [];
  const blocks: DocxBlock[] = section.blocks;

  let i = 0;
  while (i < blocks.length) {
    const block = blocks[i];

    if (block.type === "heading") {
      const cmd =
        block.level === 1
          ? "\\chapter"
          : block.level === 2
            ? "\\section"
            : block.level === 3
              ? "\\subsection"
              : "\\subsubsection";
      out.push(`${cmd}{${escapeLatex(block.text)}}`);
      out.push("");
      i++;
      continue;
    }

    if (block.type === "listItem") {
      const env = block.ordered ? "enumerate" : "itemize";
      out.push(`\\begin{${env}}`);
      while (i < blocks.length && blocks[i].type === "listItem") {
        const li = blocks[i] as Extract<DocxBlock, { type: "listItem" }>;
        out.push(`  \\item ${emitRuns(li.runs).trim()}`);
        i++;
      }
      out.push(`\\end{${env}}`);
      out.push("");
      continue;
    }

    if (block.type === "mathBlock") {
      out.push(`\\[\n  ${block.latex}\n\\]`);
      out.push("");
      i++;
      continue;
    }

    if (block.type === "image") {
      out.push("\\begin{figure}[H]");
      out.push("  \\centering");
      out.push(`  \\includegraphics[width=0.8\\textwidth]{${block.path}}`);
      if (block.caption) {
        out.push(`  \\caption{${escapeLatex(block.caption)}}`);
      }
      out.push("\\end{figure}");
      out.push("");
      i++;
      continue;
    }

    if (block.type === "table") {
      out.push(emitTable(block.rows));
      out.push("");
      i++;
      continue;
    }

    if (block.type === "paragraph") {
      const line = emitRuns(block.runs).trim();
      if (line) {
        out.push(line);
        out.push("");
      }
      i++;
    }
  }

  return out.join("\n").trim() + "\n";
}
