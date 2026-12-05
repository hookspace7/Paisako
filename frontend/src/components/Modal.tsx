import { useEffect, type ReactNode } from "react";

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  /** Wider panel for forms */
  wide?: boolean;
  /** Largest width — charts, glossary grids */
  extraWide?: boolean;
  /** Trading strategy builder theme (navy + cyan) */
  variant?: "default" | "strategy";
  /** Optional badge in header (e.g. "Algo") */
  headerBadge?: string;
}

/**
 * Accessible modal: backdrop, Escape to close, locks body scroll.
 */
export default function Modal({
  open,
  onClose,
  title,
  children,
  wide,
  extraWide,
  variant = "default",
  headerBadge,
}: ModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  if (!open) return null;

  const isStrategy = variant === "strategy";
  const maxW = extraWide ? "max-w-5xl" : wide || isStrategy ? "max-w-3xl" : "max-w-lg";

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-6">
      <button
        type="button"
        aria-label="Close dialog"
        className="absolute inset-0 bg-slate-900/50 backdrop-blur-[3px] transition-opacity"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
        className={`relative z-[101] flex max-h-[92vh] w-full flex-col overflow-hidden rounded-2xl border shadow-2xl ${
          isStrategy ? "border-[#0a4d6e]/30 bg-[#f4f9fc]" : "border-slate-200 bg-white"
        } ${maxW}`}
        onClick={(e) => e.stopPropagation()}
      >
        <header
          className={`flex shrink-0 items-center justify-between gap-3 px-4 py-3 sm:px-5 sm:py-4 ${
            isStrategy
              ? " border-b border-[#003F5C]/80 bg-gradient-to-r from-[#003F5C] to-[#004d70] text-white"
              : "border-b border-slate-100 bg-white"
          }`}
        >
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <h2
              id="modal-title"
              className={`truncate text-base font-bold sm:text-lg ${
                isStrategy ? "text-white" : "text-slate-800"
              }`}
            >
              {title}
            </h2>
            {headerBadge && isStrategy && (
              <span className="hidden shrink-0 items-center gap-1 rounded-full bg-emerald-500/25 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-200 sm:inline-flex">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                {headerBadge}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className={`shrink-0 rounded-xl p-2 transition-colors ${
              isStrategy
                ? "text-white/90 hover:bg-white/15"
                : "text-slate-500 hover:bg-slate-100 hover:text-slate-800"
            }`}
          >
            <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </header>
        <div
          className={`min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5 sm:py-5 ${
            isStrategy ? "bg-[#f4f9fc]" : ""
          }`}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
