import { useEffect, useRef } from "react";
import { ChevronDown, Trash2, X } from "lucide-react";
import type { TranscriptEntry } from "../types/voice";

interface TranscriptPanelProps {
  entries: TranscriptEntry[];
  isOpen: boolean;
  onClose: () => void;
  onClear: () => void;
}

function formatTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function TranscriptPanel({
  entries,
  isOpen,
  onClose,
  onClear,
}: TranscriptPanelProps) {
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      scrollEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [entries, isOpen]);

  if (!isOpen) {
    return null;
  }

  return (
    <aside
      aria-label="Live conversation transcript"
      className="flex flex-col w-full max-w-3xl mx-auto max-h-[38dvh] sm:max-h-[44dvh] rounded-2xl border border-white/[0.1] bg-[#0D111A]/95 backdrop-blur-2xl overflow-hidden transition-all duration-200 shrink-0 shadow-2xl"
    >
      <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.07]">
        <div className="flex items-baseline gap-2">
          <h2 className="font-display text-sm font-semibold tracking-tight text-slate-100">
            Live Transcript
          </h2>
          {entries.length > 0 && (
            <span className="text-xs text-slate-400 font-mono-tabular">
              {entries.length}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          {entries.length > 0 && (
            <button
              type="button"
              onClick={onClear}
              aria-label="Clear transcript"
              className="min-h-[40px] min-w-[40px] px-2.5 flex items-center justify-center gap-1.5 rounded-lg text-xs text-slate-400 hover:text-slate-100 hover:bg-white/[0.06] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Clear</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Collapse transcript"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-100 hover:bg-white/[0.06] transition-colors cursor-pointer"
          >
            <ChevronDown className="h-4 w-4 lg:hidden" />
            <X className="h-4 w-4 hidden lg:block" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3 transcript-scroll">
        {entries.length === 0 ? (
          <div className="py-10 text-center">
            <p className="text-sm text-slate-400 leading-relaxed max-w-[26ch] mx-auto">
              Start speaking or tap a suggestion below to view your live conversation.
            </p>
          </div>
        ) : (
          entries.map((entry) => {
            const isUser = entry.role === "user";
            return (
              <div
                key={entry.id}
                className={`flex flex-col ${isUser ? "items-end" : "items-start"}`}
              >
                <div className="flex items-center gap-2 mb-1 px-1 text-[11px] text-slate-500">
                  <span className="font-medium text-slate-400">
                    {isUser ? "You" : "Aura"}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-tabular">
                    {formatTime(entry.timestamp)}
                  </span>
                </div>
                <div
                  className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
                    isUser
                      ? "bg-sky-500/15 text-sky-50 border border-sky-400/20"
                      : "bg-white/[0.04] text-slate-200 border border-white/[0.06]"
                  }`}
                >
                  <p className="whitespace-pre-wrap break-words">
                    {entry.text}
                    {!entry.isFinal && (
                      <span className="inline-block w-1.5 h-3.5 ml-1 align-middle bg-sky-400/75 animate-pulse rounded-xs" />
                    )}
                  </p>
                </div>
              </div>
            );
          })
        )}
        <div ref={scrollEndRef} />
      </div>
    </aside>
  );
}
