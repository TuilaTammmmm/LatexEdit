"use client";

import React, { useEffect, useMemo, useRef } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { StreamLanguage } from "@codemirror/language";
import { stex } from "@codemirror/legacy-modes/mode/stex";
import { EditorView } from "@codemirror/view";

export interface JumpTarget {
  file: string;
  line: number;
  nonce: number;
}

interface CodeEditorProps {
  path: string | null;
  value: string;
  isBinary: boolean;
  onChange: (nextValue: string) => void;
  jumpTarget?: JumpTarget | null;
}

export function CodeEditor({
  path,
  value,
  isBinary,
  onChange,
  jumpTarget,
}: CodeEditorProps) {
  const extensions = useMemo(
    () => [StreamLanguage.define(stex), EditorView.lineWrapping],
    []
  );
  const viewRef = useRef<EditorView | null>(null);
  // Nonce of the last jump this editor actually performed. The jump effect
  // depends on `value` (so a jump to another file still lands after the new
  // content arrives), but a jumpTarget that is never cleared would otherwise
  // re-fire on EVERY keystroke: typing/deleting changes `value`, the effect
  // re-runs, and the cursor is yanked back to the jumped-to line — "nhấn
  // xóa 1 cái là bị nhảy chuột qua chỗ khác". A nonce is unique per jump,
  // so once it has been performed, later value changes skip it.
  const lastJumpNonceRef = useRef<number | null>(null);

  // Jump-to-line (editable-preview plan v2, Task 3): the effect depends on
  // [jumpTarget, value, path] because jumping to another file changes `value`
  // afterwards — selecting before CodeMirror renders the new content would
  // land on the wrong line. One requestAnimationFrame waits for that render.
  // The nonce makes a repeat jump to the same file + line re-trigger.
  useEffect(() => {
    if (!jumpTarget || !path || jumpTarget.file !== path || !viewRef.current) {
      return;
    }
    if (lastJumpNonceRef.current === jumpTarget.nonce) {
      return;
    }
    const view = viewRef.current;
    const line = jumpTarget.line;
    const nonce = jumpTarget.nonce;
    const raf = requestAnimationFrame(() => {
      const total = view.state.doc.lines;
      const clamped = Math.max(1, Math.min(line, total));
      const lineInfo = view.state.doc.line(clamped);
      view.dispatch({
        selection: { anchor: lineInfo.from, head: lineInfo.to },
      });
      view.dispatch({
        effects: EditorView.scrollIntoView(lineInfo.from, { y: "center" }),
      });
      view.focus();
      lastJumpNonceRef.current = nonce;
    });
    return () => cancelAnimationFrame(raf);
  }, [jumpTarget, value, path]);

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
          onCreateEditor={(view) => {
            viewRef.current = view;
          }}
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
