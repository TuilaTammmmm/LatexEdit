"use client";

import React, { useState } from "react";
import { ModalShell } from "./ui/ModalShell";

interface DialogModalProps {
  open: boolean;
  title: string;
  description?: string;
  mode: "prompt" | "confirm";
  defaultValue?: string;
  placeholder?: string;
  confirmLabel?: string;
  danger?: boolean;
  onCancel: () => void;
  onConfirm: (value: string) => void;
}

export function DialogModal({
  open,
  title,
  description,
  mode,
  defaultValue = "",
  placeholder = "",
  confirmLabel = "Xác nhận",
  danger = false,
  onCancel,
  onConfirm,
}: DialogModalProps) {
  const [value, setValue] = useState(defaultValue);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === "prompt" && !value.trim()) return;
    onConfirm(value.trim());
  };

  return (
    <ModalShell
      open={open}
      onClose={onCancel}
      title={title}
      maxWidthClass="max-w-md"
    >
      <form onSubmit={handleSubmit}>
        <div className="p-5 space-y-3">
          {description && (
            <p className="text-xs text-zinc-400 leading-relaxed">{description}</p>
          )}
          {mode === "prompt" && (
            <input
              autoFocus
              type="text"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder={placeholder}
              className="w-full bg-[#0a0c10] border border-white/15 focus:border-indigo-500 rounded-lg px-3 py-2 text-xs text-white outline-none transition"
            />
          )}
        </div>

        <div className="px-5 py-3 bg-[#0e1017] border-t border-white/8 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="px-3 py-1.5 rounded-lg text-xs text-zinc-300 hover:bg-white/8 transition"
          >
            Hủy
          </button>
          <button
            type="submit"
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium text-white transition ${
              danger
                ? "bg-red-600 hover:bg-red-500"
                : "bg-indigo-600 hover:bg-indigo-500"
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}
