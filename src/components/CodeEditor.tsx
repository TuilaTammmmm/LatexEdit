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
      <div className="flex-1 bg-zinc-950 flex items-center justify-center text-sm text-zinc-500">
        Chọn một tệp ở cây thư mục bên trái để chỉnh sửa.
      </div>
    );
  }

  if (isBinary) {
    return (
      <div className="flex-1 bg-zinc-950 flex flex-col items-center justify-center text-sm text-zinc-400 gap-2 p-6 text-center">
        <span className="font-mono text-xs px-2 py-1 rounded bg-zinc-900 border border-zinc-800 text-emerald-400">
          {path}
        </span>
        <p>Tệp nhị phân / hình ảnh — xem trước trực tiếp ở khung bên phải.</p>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-w-0 bg-zinc-950 h-full overflow-hidden">
      <div className="h-8 px-3 border-b border-zinc-800 flex items-center justify-between bg-zinc-900/60 shrink-0">
        <span className="text-xs font-mono text-zinc-300 truncate">{path}</span>
        <span className="text-[11px] text-zinc-500">LaTeX • Auto-save</span>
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
