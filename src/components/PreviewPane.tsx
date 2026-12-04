"use client";

import React, { useMemo } from "react";
import { Eye, Image as ImageIcon } from "lucide-react";
import { renderLatexPreview } from "@/lib/preview/latex-to-html";

interface PreviewPaneProps {
  path: string | null;
  content: string;
  isBinary: boolean;
  assetUrlMap: Record<string, string>;
}

export function PreviewPane({
  path,
  content,
  isBinary,
  assetUrlMap,
}: PreviewPaneProps) {
  const html = useMemo(() => {
    if (!path || isBinary) return "";
    return renderLatexPreview(content, assetUrlMap);
  }, [path, content, isBinary, assetUrlMap]);

  const binaryUrl = path ? assetUrlMap[path] : undefined;
  const isImageFile = path ? /\.(png|jpg|jpeg|gif|svg|webp)$/i.test(path) : false;

  return (
    <section className="w-[42%] min-w-[320px] bg-zinc-100 border-l border-zinc-800 flex flex-col h-full shrink-0">
      <div className="h-8 px-3 bg-zinc-900 border-b border-zinc-800 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-1.5 text-xs text-zinc-300">
          {isBinary ? (
            <ImageIcon className="w-3.5 h-3.5 text-emerald-400" />
          ) : (
            <Eye className="w-3.5 h-3.5 text-indigo-400" />
          )}
          <span>Xem trước nhanh (HTML + KaTeX)</span>
        </div>
        <span className="text-[11px] text-zinc-500">
          Xuất .zip để biên dịch PDF chuẩn
        </span>
      </div>

      <div className="flex-1 overflow-y-auto p-5">
        {!path ? (
          <div className="h-full flex items-center justify-center text-xs text-zinc-500">
            Chưa chọn tệp để xem trước.
          </div>
        ) : isBinary ? (
          <div className="bg-white rounded-lg shadow-sm border border-zinc-200 p-6 flex flex-col items-center justify-center min-h-[300px]">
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
          <article className="bg-white rounded-lg shadow-sm border border-zinc-200 p-7 max-w-3xl mx-auto min-h-full text-zinc-900">
            {html ? (
              <div
                className="prose prose-sm max-w-none"
                dangerouslySetInnerHTML={{ __html: html }}
              />
            ) : (
              <p className="text-xs text-zinc-400 italic">
                Tệp hiện tại chưa có nội dung hiển thị.
              </p>
            )}
          </article>
        )}
      </div>
    </section>
  );
}
