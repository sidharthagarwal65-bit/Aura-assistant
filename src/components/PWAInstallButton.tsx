import { useState } from "react";
import { Download, Smartphone, X } from "lucide-react";
import { usePWAInstall } from "../hooks/usePWAInstall";

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className="min-h-[44px] px-3 flex items-center gap-1.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/30 text-sky-300 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
      >
        <Download className="h-3.5 w-3.5 shrink-0" />
        <span className="hidden sm:inline">Add to Home</span>
        <span className="sm:hidden">Install</span>
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setShowGuide(true)}
        aria-label="Add Aura to Home Screen"
        className="min-h-[44px] px-3 flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-white/[0.03] text-slate-300 hover:bg-white/[0.07] hover:text-slate-100 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
      >
        <Smartphone className="h-3.5 w-3.5 text-sky-400 shrink-0" />
        <span className="sm:hidden">Home</span>
        <span className="hidden sm:inline">Home Screen</span>
      </button>

      {showGuide && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Add Aura to Home Screen"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/65 backdrop-blur-sm p-0 sm:p-4"
        >
          <div className="w-full sm:max-w-sm rounded-t-3xl sm:rounded-2xl border border-white/[0.1] bg-[#0D111A] p-5 text-slate-100 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-base font-semibold text-slate-100">
                Add Aura to Home Screen
              </h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close instructions"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-100 hover:bg-white/[0.06] transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {isIOS ? (
              <ol className="space-y-1.5 text-xs sm:text-sm text-slate-300 leading-relaxed list-decimal list-inside">
                <li>
                  Tap the <span className="font-medium text-slate-100">Share</span>{" "}
                  button in Safari&apos;s toolbar.
                </li>
                <li>
                  Scroll down and tap{" "}
                  <span className="font-medium text-sky-300">
                    Add to Home Screen
                  </span>
                  .
                </li>
                <li>Open Aura from your Home Screen to launch straight into listening mode.</li>
              </ol>
            ) : (
              <ol className="space-y-1.5 text-xs sm:text-sm text-slate-300 leading-relaxed list-decimal list-inside">
                <li>
                  Tap the browser menu (<span className="font-medium text-slate-100">&#8942;</span>) in Chrome.
                </li>
                <li>
                  Tap{" "}
                  <span className="font-medium text-sky-300">
                    Add to Home screen
                  </span>{" "}
                  or{" "}
                  <span className="font-medium text-sky-300">Install app</span>.
                </li>
                <li>
                  Launch Aura directly from your Home Screen in full-screen standalone mode.
                </li>
              </ol>
            )}

            <p className="text-[11px] text-slate-400 leading-relaxed pt-1 border-t border-white/[0.07]">
              Note: Opening Aura from your Home Screen launches straight into the Siri-style bottom voice overlay. Web apps cannot bind to the phone&apos;s physical Home button over other apps without a native Android app.
            </p>
          </div>
        </div>
      )}
    </>
  );
}
