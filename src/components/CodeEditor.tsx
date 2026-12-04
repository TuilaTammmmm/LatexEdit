"use client";

import React, { useMemo } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { StreamLanguage } from "@codemirror/language";
import { stex } from "@codemirror/legacy-modes/mode/stex";

interface CodeEditorProps {
  path: string | null;
  value: string;
  isBinary: boolean;
  onChange: (nextValue: string) => void;
}

export function CodeEditor({ path, value, isBinary, onChange }: CodeEditorProps) {
  const extensions = useMemo(() => [StreamLanguage.define(stex)], []);

  if (!path) {
    return (
      <div className="print:hidden flex-1 bg-[#0d0f14] flex items-center justify-center text-sm text-zinc-500">
        Chọn một tệp ở cây thư mục bên trái để chỉnh sửa.
      </div>
    );
  }

  if (isBinary) {
    return (
      <div className="print:hidden flex-1 bg-[#0d0f14] flex flex-col items-center justify-center text-sm text-zinc-400 gap-2 p-6 text-center">
        <span className="font-mono text-xs px-2.5 py-1 rounded-md bg-[#141720] border border-white/10 text-emerald-400">
          {path}
        </span>
        <p className="text-xs text-zinc-400">
          Tệp nhị phân / hình ảnh — xem trực tiếp ở khung bên phải.
        </p>
      </div>
    );
  }

  const lineCount = value ? value.split("\n").length : 0;

  return (
    <div className="print:hidden flex-1 flex flex-col min-w-0 bg-[#0d0f14] h-full overflow-hidden">
      <div className="h-9 px-3.5 border-b border-white/8 flex items-center justify-between bg-[#101218] shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="h-2 w-2 rounded-full bg-sky-400 shrink-0" />
          <span className="text-xs font-mono text-zinc-200 truncate">{path}</span>
        </div>
        <span className="text-[11px] text-zinc-500 shrink-0">
          {lineCount} dòng • LaTeX
        </span>
      </div>
      <div className="flex-1 overflow-auto">
        <CodeMirror
          value={value}
          height="100%"
          theme="dark"
          extensions={extensions}
          onChange={onChange}
          basicSetup={{
            lineNumbers: true,
            foldGutter: true,
            highlightActiveLine: true,
            searchKeymap: true,
          }}
          className="h-full text-[13px]"
        />
      </div>
    </div>
  );
}
