"use client";

import React, { useState } from "react";
import { X } from "lucide-react";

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

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === "prompt" && !value.trim()) return;
    onConfirm(value.trim());
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md bg-[#12141b] border border-white/10 rounded-xl shadow-2xl overflow-hidden text-zinc-100"
      >
        <div className="px-5 py-3.5 border-b border-white/8 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white">{title}</h3>
          <button
            type="button"
            onClick={onCancel}
            className="p-1 rounded-md text-zinc-400 hover:text-white hover:bg-white/8 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3">
          {description && (
            <p className="text-xs text-zinc-400 leading-relaxed">{description}</p>
          )}
          {mode === "prompt" && (
            <input
              autoFocus
              type="text"
              value={value}
              placeholder={placeholder}
              onChange={(e) => setValue(e.target.value)}
              className="w-full bg-[#0a0c10] border border-white/15 focus:border-indigo-500 rounded-lg px-3 py-2 text-xs text-white outline-none transition"
            />
          )}
        </div>

        <div className="px-5 py-3 bg-[#0d0f15] border-t border-white/8 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-300 bg-white/5 hover:bg-white/10 transition"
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
    </div>
  );
}
