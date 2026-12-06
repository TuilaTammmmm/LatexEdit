import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "fs";
import { parseDocx } from "@/lib/docx/parser";
import { buildSmartSplitPlan, applySplitPlan } from "@/lib/splitter";
import { getBuiltinLatexTemplate } from "@/lib/presets/latex-template";
import type { VariablesData } from "@/lib/splitter";

// P0 audit fix (Windows): see regression-v13-tables.test.ts — the real
// baocao.docx is outside the repo; skip instead of ENOENT when absent.
const BAOCAO_DOCX =
  process.env.LATEXEDIT_BAOCAO_DOCX ??
  "/home/hatch/workspace/user/files/baocao.docx";
const HAS_BAOCAO = existsSync(BAOCAO_DOCX);

const VARS: VariablesData = {
  title: "BÁO CÁO BÀI TẬP LỚN",
  subtitle: "X",
  authors: ["Đào Duy Tâm – B23DVCN169"],
  supervisor: "ThS. Vũ Đình Tân",
  supervisormail: "tanvd@ptit.edu.vn",
  university: "HỌC VIỆN CÔNG NGHỆ BƯU CHÍNH VIỄN THÔNG",
  department: "Khoa Công nghệ Thông tin 1",
  degree: "Lớp D23VH11 - Nhóm 11 (VH11)",
  course: "Phân tích và Thiết kế Hệ thống Thông tin",
  date: "Hà Nội, 2026",
};

describe("v14 converter: code listings + raggedright tables", () => {
  it.skipIf(!HAS_BAOCAO)(
    "emits Java runs as lstlisting and raggedright table columns",
    async () => {
    const buf = readFileSync(BAOCAO_DOCX);
    const parsed = await parseDocx(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    const plan = buildSmartSplitPlan(parsed, getBuiltinLatexTemplate());
    const { files } = applySplitPlan(plan.items, parsed.media, VARS, getBuiltinLatexTemplate());
    const allTex = files
      .filter((f) => typeof f.content === "string")
      .map((f) => f.content as string)
      .join("\n");

    // Code: at least one Java lstlisting, the MedicalRecordDAO class inside
    // it, no stray bare "Java" language-label paragraph, and the code is
    // NOT emitted as plain paragraphs.
    const listings = [...allTex.matchAll(/\\begin\{lstlisting\}\[language=(\w+)\]([\s\S]*?)\\end\{lstlisting\}/g)];
    console.log("lstlistings:", listings.length, listings.map((m) => m[1]).join(","));
    expect(listings.length).toBeGreaterThan(0);
    expect(listings.some((m) => m[1] === "Java")).toBe(true);
    const dao = listings.find((m) => m[2].includes("public class MedicalRecordDAO"));
    expect(dao).toBeDefined();
    // Indentation survives inside the listing (a leading-space line).
    expect(dao![2]).toMatch(/\n    public boolean saveCompleteRecord/);
    // No stray bare "Java" label paragraph left in the output.
    expect(allTex).not.toMatch(/\nJava\n/);
    // The DAO code is not also present as plain paragraphs.
    expect(allTex).not.toMatch(/\npublic class MedicalRecordDAO \\\{\n/);

    // Tables: longtable p-columns and tabularx X-columns are raggedright.
    expect(allTex).toContain(">{\\raggedright\\arraybackslash}p{");
    expect(allTex).toContain("\\raggedright\\arraybackslash}X");
    }
  );
});
