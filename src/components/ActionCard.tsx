import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import {
  Check,
  ContactRound,
  ExternalLink,
  MessageCircle,
  Phone,
  Timer,
  X,
} from "lucide-react";
import { isContactPickerSupported } from "../lib/contactsPicker";
import type { AssistantAction } from "../types/voice";

interface ActionCardProps {
  action: AssistantAction;
  onDismiss: (id: string) => void;
  onPickContact?: (actionId: string, recipient: string) => void;
  onSaveAndCall?: (actionId: string, recipient: string, phone: string) => void;
}

function playTimerChime(): void {
  try {
    const AudioCtx = window.AudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    [659.25, 880].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + idx * 0.16);
      gain.gain.setValueAtTime(0.001, now + idx * 0.16);
      gain.gain.exponentialRampToValueAtTime(0.18, now + idx * 0.16 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.16 + 0.45);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.16);
      osc.stop(now + idx * 0.16 + 0.48);
    });

    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 1200);
  } catch {
    // Ignore audio context errors
  }
}

function formatCountdown(totalSeconds: number): string {
  const clamped = Math.max(0, totalSeconds);
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function ActionCard({
  action,
  onDismiss,
  onPickContact,
  onSaveAndCall,
}: ActionCardProps) {
  const [remainingSeconds, setRemainingSeconds] = useState<number>(() =>
    action.kind === "timer"
      ? Math.max(0, Math.ceil((action.endsAt - Date.now()) / 1000))
      : 0
  );
  const [timerDone, setTimerDone] = useState(false);
  const [quickPhone, setQuickPhone] = useState("");

  useEffect(() => {
    if (action.kind !== "timer") return;

    const tick = () => {
      const left = Math.max(0, Math.ceil((action.endsAt - Date.now()) / 1000));
      setRemainingSeconds(left);
      if (left === 0 && !timerDone) {
        setTimerDone(true);
        playTimerChime();
      }
    };

    tick();
    const interval = window.setInterval(tick, 500);
    return () => window.clearInterval(interval);
  }, [action, timerDone]);

  if (action.kind === "timer") {
    return (
      <div className="flex items-center justify-between gap-3 rounded-2xl border border-sky-400/25 bg-[#101726]/95 px-4 py-3 backdrop-blur-md">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400">
            <Timer className="h-5 w-5" />
          </div>
          <div className="min-w-0 text-left">
            <p className="text-xs text-slate-400 truncate">{action.label}</p>
            <p className="font-mono-tabular text-lg font-semibold text-slate-100">
              {timerDone ? "Time is up" : formatCountdown(remainingSeconds)}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onDismiss(action.id)}
          aria-label="Dismiss timer"
          className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-100 hover:bg-white/[0.06] transition-colors cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    );
  }

  // If a call was requested for an unsaved contact without a phone number,
  // allow both 1-tap Contact Picker AND inline quick Save & Call right here.
  if (action.kind === "call" && !action.phoneNumber) {
    const canPick = isContactPickerSupported();
    const handleQuickSave = (e: FormEvent) => {
      e.preventDefault();
      if (!quickPhone.trim() || !onSaveAndCall) return;
      onSaveAndCall(action.id, action.recipient, quickPhone.trim());
    };

    return (
      <div className="rounded-2xl border border-amber-400/25 bg-[#111726]/95 p-3 backdrop-blur-md space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-300">
              <ContactRound className="h-4 w-4" />
            </div>
            <div className="min-w-0 text-left">
              <p className="text-sm font-medium text-slate-100 truncate">
                {action.recipient} isn&apos;t saved yet
              </p>
              <p className="text-xs text-slate-400 truncate">
                Save number once so Aura can direct-call anytime
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onDismiss(action.id)}
            aria-label="Dismiss action"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-100 hover:bg-white/[0.06] transition-colors cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleQuickSave} className="flex items-center gap-2">
          <input
            type="tel"
            value={quickPhone}
            onChange={(e) => setQuickPhone(e.target.value)}
            placeholder={`Enter ${action.recipient}'s number...`}
            className="flex-1 min-w-0 min-h-[44px] rounded-xl border border-white/[0.1] bg-white/[0.04] px-3 text-xs sm:text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400/50"
          />
          <button
            type="submit"
            disabled={!quickPhone.trim()}
            className="min-h-[44px] px-3.5 flex items-center gap-1.5 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-45 text-slate-950 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Check className="h-3.5 w-3.5" />
            <span>Save &amp; Call</span>
          </button>
          {canPick && onPickContact && (
            <button
              type="button"
              onClick={() => onPickContact(action.id, action.recipient)}
              aria-label="Pick from phone contacts"
              className="min-h-[44px] px-3 flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.05] hover:bg-white/[0.1] text-slate-200 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <ContactRound className="h-3.5 w-3.5 text-sky-400" />
              <span className="hidden sm:inline">Phone</span>
            </button>
          )}
        </form>
      </div>
    );
  }

  const isExternalWeb =
    action.href.startsWith("http://") || action.href.startsWith("https://");

  let title = "";
  let subtitle = "";
  let Icon = ExternalLink;

  if (action.kind === "call") {
    title = `Call ${action.recipient}`;
    subtitle = action.phoneNumber
      ? `${action.phoneNumber} · Tap to open phone dialer`
      : "Tap to open phone dialer";
    Icon = Phone;
  } else if (action.kind === "message") {
    const channelLabel =
      action.channel === "whatsapp"
        ? "WhatsApp"
        : action.channel === "email"
        ? "Email"
        : "SMS";
    title = `${channelLabel} · ${action.recipient}`;
    subtitle = action.body;
    Icon = MessageCircle;
  } else {
    title = `Open ${action.appName}`;
    subtitle = "Tap once to launch";
    Icon = ExternalLink;
  }

  return (
    <div className="flex items-center justify-between gap-2 rounded-2xl border border-white/[0.1] bg-[#111726]/95 pl-3 pr-2 py-2.5 backdrop-blur-md">
      <a
        href={action.href}
        target={isExternalWeb ? "_blank" : "_top"}
        rel={isExternalWeb ? "noopener noreferrer" : undefined}
        className="flex flex-1 items-center gap-3 min-w-0 min-h-[44px] rounded-xl px-1.5 hover:bg-white/[0.04] transition-colors"
      >
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400">
          <Icon className="h-4 w-4" />
        </div>
        <div className="min-w-0 text-left">
          <p className="text-sm font-medium text-slate-100 truncate">{title}</p>
          <p className="text-xs text-slate-400 truncate">{subtitle}</p>
        </div>
      </a>

      <button
        type="button"
        onClick={() => onDismiss(action.id)}
        aria-label="Dismiss action"
        className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-100 hover:bg-white/[0.06] transition-colors cursor-pointer shrink-0"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
