"use client";

import React, { useMemo } from "react";
import { FileText, Image as ImageIcon, Printer } from "lucide-react";
import { renderLatexPreview } from "@/lib/preview/latex-to-html";

interface PreviewPaneProps {
  path: string | null;
  content: string;
  isBinary: boolean;
  assetUrlMap: Record<string, string>;
  textFilesMap: Record<string, string>;
}

export function PreviewPane({
  path,
  content,
  isBinary,
  assetUrlMap,
  textFilesMap,
}: PreviewPaneProps) {
  const html = useMemo(() => {
    if (!path || isBinary) return "";
    return renderLatexPreview(content, assetUrlMap, textFilesMap);
  }, [path, content, isBinary, assetUrlMap, textFilesMap]);

  const binaryUrl = path ? assetUrlMap[path] : undefined;
  const isImageFile = path ? /\.(png|jpg|jpeg|gif|svg|webp)$/i.test(path) : false;

  return (
    <section className="w-[44%] min-w-[340px] print:w-full print:border-0 bg-[#181a22] border-l border-white/8 flex flex-col h-full shrink-0">
      <div className="print:hidden h-9 px-3.5 bg-[#101218] border-b border-white/8 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 text-xs text-zinc-300 min-w-0">
          {isBinary ? (
            <ImageIcon className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          ) : (
            <FileText className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
          )}
          <span className="truncate font-medium">
            {path ? `Trang xem: ${path}` : "Xem trang tài liệu"}
          </span>
        </div>

        {!isBinary && path && (
          <button
            type="button"
            onClick={() => window.print()}
            title="In hoặc Lưu thành PDF qua trình duyệt"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-200 transition shrink-0"
          >
            <Printer className="w-3 h-3 text-indigo-300" />
            <span>In / Lưu PDF</span>
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-6 print:p-0 bg-[#181a22] print:bg-white">
        {!path ? (
          <div className="h-full flex items-center justify-center text-xs text-zinc-500">
            Chọn một tệp bên trái để xem trang tài liệu tương ứng.
          </div>
        ) : isBinary ? (
          <div className="bg-white rounded-sm shadow-2xl p-8 max-w-[794px] mx-auto flex flex-col items-center justify-center min-h-[340px]">
            {isImageFile && binaryUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={binaryUrl}
                alt={path}
                className="max-w-full max-h-[70vh] rounded border border-zinc-200"
              />
            ) : (
              <p className="text-xs text-zinc-500">
                Tệp nhị phân ({path}) — được đóng gói nguyên vẹn khi xuất .zip.
              </p>
            )}
          </div>
        ) : (
          <article className="bg-white text-zinc-900 rounded-sm shadow-2xl print:shadow-none px-10 py-12 max-w-[794px] mx-auto min-h-full font-[Georgia,'Times_New_Roman',serif]">
            {html ? (
              <div
                className="prose prose-sm max-w-none"
                dangerouslySetInnerHTML={{ __html: html }}
              />
            ) : (
              <p className="text-xs text-zinc-400 italic font-sans">
                Tệp này hiện không có nội dung hiển thị (hoặc chỉ chứa cấu hình LaTeX).
              </p>
            )}
          </article>
        )}
      </div>
    </section>
  );
}
