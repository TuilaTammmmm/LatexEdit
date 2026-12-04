"use client";

import React, { useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  FileText,
  Image as ImageIcon,
  Printer,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { renderLatexPages } from "@/lib/preview/latex-to-html";
import { analyzeLatexProject } from "@/lib/preview/diagnostics";

interface PreviewPaneProps {
  mainFile: string;
  activePath: string | null;
  isActiveBinary: boolean;
  assetUrlMap: Record<string, string>;
  textFilesMap: Record<string, string>;
  onJumpToFile: (path: string) => void;
}

export function PreviewPane({
  mainFile,
  activePath,
  isActiveBinary,
  assetUrlMap,
  textFilesMap,
  onJumpToFile,
}: PreviewPaneProps) {
  const [activeTab, setActiveTab] = useState<"pdf" | "errors">("pdf");
  const [zoom, setZoom] = useState<number>(80);
  const scrollRef = useRef<HTMLDivElement>(null);

  const handlePreviewClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const anchor = (e.target as HTMLElement).closest('a[href^="#toc-heading-"]');
    if (!anchor) return;
    e.preventDefault();
    const id = anchor.getAttribute("href")?.slice(1);
    if (!id || !scrollRef.current) return;
    const target = scrollRef.current.querySelector(`#${CSS.escape(id)}`);
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const mainContent = textFilesMap[mainFile] ?? "";

  const pages = useMemo(() => {
    if (!mainContent) return [];
    return renderLatexPages(mainContent, assetUrlMap, textFilesMap);
  }, [mainContent, assetUrlMap, textFilesMap]);

  const diagnostics = useMemo(() => {
    const assetPaths = new Set(Object.keys(assetUrlMap));
    return analyzeLatexProject(mainFile, textFilesMap, assetPaths);
  }, [mainFile, textFilesMap, assetUrlMap]);

  const errorCount = diagnostics.filter((d) => d.severity === "error").length;
  const warningCount = diagnostics.filter((d) => d.severity === "warning").length;

  const binaryUrl = activePath ? assetUrlMap[activePath] : undefined;
  const isImageFile = activePath
    ? /\.(png|jpg|jpeg|gif|svg|webp)$/i.test(activePath)
    : false;

  return (
    <section className="w-[45%] min-w-[360px] print:w-full print:border-0 bg-[#181a22] border-l border-white/8 flex flex-col h-full shrink-0">
      <div className="print:hidden h-9 px-3 bg-[#101218] border-b border-white/8 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1 min-w-0">
          <button
            type="button"
            onClick={() => setActiveTab("pdf")}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition ${
              activeTab === "pdf"
                ? "bg-indigo-500/15 text-indigo-200 border border-indigo-400/30"
                : "text-zinc-400 hover:text-zinc-200 hover:bg-white/5 border border-transparent"
            }`}
          >
            <FileText className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
            <span className="truncate">
              {mainFile} ({pages.length} trang)
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("errors")}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition ${
              activeTab === "errors"
                ? "bg-white/10 text-white border border-white/15"
                : "text-zinc-400 hover:text-zinc-200 hover:bg-white/5 border border-transparent"
            }`}
          >
            {errorCount > 0 ? (
              <AlertCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />
            ) : warningCount > 0 ? (
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            )}
            <span>Báo lỗi ({diagnostics.length})</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {activeTab === "pdf" && (
            <div className="inline-flex items-center bg-white/5 border border-white/10 rounded-md px-1 py-0.5 text-[11px] text-zinc-200">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(40, z - 10))}
                title="Thu nhỏ"
                className="p-0.5 hover:text-white"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoom(100)}
                title="Đặt về 100% A4"
                className="px-1.5 font-mono text-[11px] hover:text-white"
              >
                {zoom}%
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(180, z + 10))}
                title="Phóng to"
                className="p-0.5 hover:text-white"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => window.print()}
            title="In hoặc Lưu thành PDF qua trình duyệt"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-200 transition shrink-0"
          >
            <Printer className="w-3 h-3 text-indigo-300" />
            <span className="hidden sm:inline">In / Lưu PDF</span>
          </button>
        </div>
      </div>

      <div
        ref={scrollRef}
        onClick={handlePreviewClick}
        className="flex-1 overflow-auto p-6 print:p-0 bg-[#181a22] print:bg-white"
      >
        {activeTab === "errors" ? (
          <div className="max-w-2xl mx-auto space-y-2">
            {diagnostics.length === 0 ? (
              <div className="bg-[#101218] border border-emerald-500/20 rounded-xl p-6 text-center space-y-2">
                <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto" />
                <p className="text-sm font-medium text-emerald-200">
                  Không phát hiện lỗi biên dịch cấu trúc!
                </p>
                <p className="text-xs text-zinc-400">
                  Mọi đường dẫn \include, hình ảnh \includegraphics, môi trường và dấu ngoặc đều hợp lệ.
                </p>
              </div>
            ) : (
              diagnostics.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => onJumpToFile(d.file)}
                  className="w-full text-left bg-[#101218] hover:bg-[#151822] border border-white/10 rounded-lg p-3 flex items-start gap-2.5 transition"
                >
                  {d.severity === "error" ? (
                    <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-mono text-sky-300 truncate">
                        {d.file}
                      </span>
                      <span className="text-zinc-500 shrink-0">
                        Dòng {d.line}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-200 mt-1">{d.message}</p>
                  </div>
                </button>
              ))
            )}
          </div>
        ) : isActiveBinary && activePath ? (
          <div className="bg-white rounded-sm shadow-2xl p-8 max-w-[794px] mx-auto flex flex-col items-center justify-center min-h-[400px] gap-3">
            <div className="flex items-center gap-2 text-xs text-zinc-500">
              <ImageIcon className="w-3.5 h-3.5 text-emerald-600" />
              <span className="font-mono">{activePath}</span>
            </div>
            {isImageFile && binaryUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={binaryUrl}
                alt={activePath}
                className="max-w-full max-h-[70vh] rounded border border-zinc-200"
              />
            ) : (
              <p className="text-xs text-zinc-500">
                Tệp nhị phân ({activePath}) — được đóng gói nguyên vẹn khi xuất .zip.
              </p>
            )}
          </div>
        ) : pages.length === 0 ? (
          <div className="h-full flex items-center justify-center text-xs text-zinc-500">
            Chưa có nội dung trong {mainFile}.
          </div>
        ) : (
          <div
            style={{ zoom: `${zoom}%` }}
            className="space-y-6 print:space-y-0 min-w-[794px] w-fit mx-auto"
          >
            {pages.map((pageHtml, idx) => (
              <article
                key={idx}
                className="bg-white text-zinc-900 rounded-sm shadow-2xl print:shadow-none px-12 py-12 w-[794px] min-w-[794px] min-h-[1123px] shrink-0 font-['Times_New_Roman',Times,serif] flex flex-col justify-between print:break-after-page overflow-hidden"
              >
                <div
                  className="prose prose-sm max-w-none"
                  dangerouslySetInnerHTML={{ __html: pageHtml }}
                />
                <footer className="pt-8 mt-8 border-t border-zinc-100 flex items-center justify-between text-[11px] text-zinc-400 font-sans">
                  <span>{mainFile}</span>
                  <span>
                    Trang {idx + 1} / {pages.length}
                  </span>
                </footer>
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
