import { useEffect, useRef } from "react";
import type { VoiceSessionState } from "../types/voice";

interface AssistantLightBarProps {
  state: VoiceSessionState;
  micAnalyser: AnalyserNode | null;
  speakerAnalyser: AnalyserNode | null;
}

export function AssistantLightBar({
  state,
  micAnalyser,
  speakerAnalyser,
}: AssistantLightBarProps) {
  const barRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef<VoiceSessionState>(state);
  const micRef = useRef<AnalyserNode | null>(micAnalyser);
  const speakerRef = useRef<AnalyserNode | null>(speakerAnalyser);

  stateRef.current = state;
  micRef.current = micAnalyser;
  speakerRef.current = speakerAnalyser;

  useEffect(() => {
    const el = barRef.current;
    if (!el) return;

    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;
    const freqBuffer = new Uint8Array(new ArrayBuffer(64));
    let rafId = 0;
    let smoothed = 0;

    const tick = () => {
      const current = stateRef.current;
      let energy = 0;
      const analyser =
        current === "speaking"
          ? speakerRef.current
          : current === "listening"
          ? micRef.current
          : null;

      if (analyser) {
        analyser.getByteFrequencyData(freqBuffer);
        let sum = 0;
        const bins = Math.min(freqBuffer.length, 32);
        for (let i = 0; i < bins; i++) {
          sum += freqBuffer[i];
        }
        energy = Math.min(1, sum / (bins * 135));
      } else if (current === "connecting") {
        energy = 0.25;
      }

      smoothed += (energy - smoothed) * 0.2;
      const scaleX =
        current === "idle"
          ? 0.45
          : prefersReducedMotion
          ? 0.85
          : 0.72 + smoothed * 0.28;
      const opacity =
        current === "idle" ? 0.35 : current === "error" ? 0.85 : 0.75 + smoothed * 0.25;

      el.style.transform = `scaleX(${scaleX.toFixed(3)})`;
      el.style.opacity = `${opacity.toFixed(3)}`;
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const gradientClass =
    state === "error"
      ? "from-rose-500 via-amber-400 to-rose-500"
      : "from-sky-400 via-teal-300 to-indigo-400";

  return (
    <div aria-hidden="true" className="relative h-[3px] w-full overflow-hidden bg-white/[0.04]">
      <div
        ref={barRef}
        className={`h-full w-full origin-center bg-gradient-to-r ${gradientClass} transition-colors duration-200`}
        style={{ transform: "scaleX(0.45)", opacity: 0.35 }}
      />
    </div>
  );
}
