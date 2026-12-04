import { ExternalLink, Keyboard, MicOff, RefreshCw } from "lucide-react";

export type MicIssueType =
  | "denied"
  | "not_found"
  | "in_use"
  | "unsupported";

interface MicRecoveryCardProps {
  issue: MicIssueType;
  isEmbeddedFrame?: boolean;
  onRetryMic: () => void;
  onUseTextMode: () => void;
}

export function MicRecoveryCard({
  issue,
  isEmbeddedFrame = false,
  onRetryMic,
  onUseTextMode,
}: MicRecoveryCardProps) {
  const title =
    issue === "not_found"
      ? "No microphone detected"
      : issue === "in_use"
      ? "Microphone is busy in another app"
      : issue === "unsupported"
      ? "Microphone unavailable in this view"
      : "Microphone access is blocked";

  return (
    <div
      role="status"
      className="w-full max-w-md rounded-2xl border border-amber-400/25 bg-[#121622]/95 p-4 text-left backdrop-blur-xl"
    >
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-300">
          <MicOff className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1 space-y-2">
          <h3 className="font-display text-sm font-semibold text-slate-100">
            {title}
          </h3>

          {issue === "not_found" ? (
            <p className="text-xs text-slate-300 leading-relaxed">
              This device or preview frame did not expose an audio input device. Connect a headset/mic, open in a full browser tab, or type directly below — Aura will still reply aloud.
            </p>
          ) : issue === "in_use" ? (
            <p className="text-xs text-slate-300 leading-relaxed">
              Close any other call, recorder, or browser tab using your microphone, then tap Try Microphone Again.
            </p>
          ) : issue === "unsupported" ? (
            <p className="text-xs text-slate-300 leading-relaxed">
              Open Aura in Chrome or Safari over HTTPS to enable live voice input, or type below to talk with Aura right now.
            </p>
          ) : (
            <ol className="space-y-1 text-xs text-slate-300 leading-relaxed list-decimal list-inside">
              <li>
                Tap the <span className="font-medium text-slate-100">Lock</span> or{" "}
                <span className="font-medium text-slate-100">Site Settings</span>{" "}
                icon in your address bar.
              </li>
              <li>
                Set <span className="font-medium text-slate-100">Microphone</span>{" "}
                to <span className="font-medium text-sky-300">Allow</span> (and check{" "}
                <span className="font-medium text-slate-100">
                  Phone Settings &gt; Browser &gt; Microphone
                </span>
                ).
              </li>
              <li>Tap Try Microphone Again below.</li>
            </ol>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={onRetryMic}
              className="min-h-[44px] px-4 py-2 flex items-center gap-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Try Microphone Again</span>
            </button>

            <button
              type="button"
              onClick={onUseTextMode}
              className="min-h-[44px] px-4 py-2 flex items-center gap-2 rounded-xl border border-white/[0.1] bg-white/[0.04] hover:bg-white/[0.08] text-slate-200 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
            >
              <Keyboard className="h-3.5 w-3.5 text-sky-400" />
              <span>Type Instead</span>
            </button>

            {isEmbeddedFrame && typeof window !== "undefined" && (
              <a
                href={window.location.href}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] px-3.5 py-2 flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.04] hover:bg-white/[0.08] text-sky-300 text-xs font-medium transition-colors whitespace-nowrap"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>Open in Browser</span>
              </a>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
