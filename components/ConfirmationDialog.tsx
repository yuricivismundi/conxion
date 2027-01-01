"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { toUserMessage } from "@/lib/errors/user-message";
import { useBodyScrollLock } from "@/lib/useBodyScrollLock";

type ConfirmationDialogProps = {
  open: boolean;
  title: string;
  description?: string;
  summary?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  confirmVariant?: "primary" | "danger";
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  error?: string | null;
};

export default function ConfirmationDialog({
  open,
  title,
  description,
  summary,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  confirmVariant = "primary",
  busy = false,
  onCancel,
  onConfirm,
  error,
}: ConfirmationDialogProps) {
  useBodyScrollLock(open);
  const onCancelRef = useRef(onCancel);
  useEffect(() => {
    onCancelRef.current = onCancel;
  });
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCancelRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[1000] flex items-end justify-center bg-black/70 px-4 py-4 backdrop-blur-sm sm:items-center sm:px-6"
      data-testid="confirmation-dialog"
    >
      <div className="flex max-h-[calc(100dvh-1rem)] w-full max-w-md flex-col overflow-hidden rounded-[28px] border border-white/10 bg-[#121414] shadow-[0_30px_60px_rgba(0,0,0,0.45)] sm:max-h-[min(88dvh,640px)] sm:rounded-2xl">
        <div className="h-px w-full bg-gradient-to-r from-[#0df2f2]/60 via-[#0df2f2]/10 to-[#f20db1]/60" />
        <div className="min-h-0 overflow-y-auto overscroll-contain p-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-lg font-bold text-white">{title}</p>
              {description ? <p className="mt-1 text-xs text-white/55">{description}</p> : null}
            </div>
            <button
              type="button"
              className="text-white/50 transition hover:text-white"
              onClick={onCancel}
              aria-label="Close"
            >
              <span className="material-symbols-outlined text-lg">close</span>
            </button>
          </div>

          {summary ? <div className="mt-4 rounded-xl border border-white/10 bg-white/[0.04] p-3 text-sm text-white/75">{summary}</div> : null}
          {error ? <div className="mt-3 text-xs text-red-300">{toUserMessage(error)}</div> : null}

          <div className="mt-5 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onCancel}
              data-testid="confirmation-cancel"
              className="rounded-full border border-white/15 px-4 py-2 text-xs font-bold uppercase tracking-widest text-white/65 transition hover:border-white/30 hover:text-white"
            >
              {cancelLabel}
            </button>
            <button
              type="button"
              onClick={onConfirm}
              disabled={busy}
              data-testid="confirmation-confirm"
              className={[
                "rounded-full px-4 py-2 text-xs font-bold uppercase tracking-widest text-white transition disabled:opacity-60",
                confirmVariant === "danger"
                  ? "bg-gradient-to-r from-[#f97316] to-[#ef4444] shadow-[0_12px_24px_rgba(239,68,68,0.22)]"
                  : "bg-gradient-to-r from-[#0df2f2] to-[#f20db1] shadow-[0_12px_24px_rgba(13,242,242,0.22)]",
              ].join(" ")}
            >
              {busy ? "Working..." : confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
