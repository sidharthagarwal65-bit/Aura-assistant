import { useEffect, useRef } from "react";
import type { VoiceSessionState } from "../types/voice";

interface VoiceOrbProps {
  state: VoiceSessionState;
  micAnalyser: AnalyserNode | null;
  speakerAnalyser: AnalyserNode | null;
  onToggle: () => void;
  size?: "compact" | "default";
}

function getAnalyserEnergy(analyser: AnalyserNode | null, dataArray: Uint8Array<ArrayBuffer>): number {
  if (!analyser) return 0;
  analyser.getByteFrequencyData(dataArray);
  let sum = 0;
  const bins = Math.min(dataArray.length, 48);
  for (let i = 0; i < bins; i++) {
    sum += dataArray[i];
  }
  return Math.min(1, sum / (bins * 145));
}

export function VoiceOrb({
  state,
  micAnalyser,
  speakerAnalyser,
  onToggle,
  size = "compact",
}: VoiceOrbProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<VoiceSessionState>(state);
  const micAnalyserRef = useRef<AnalyserNode | null>(micAnalyser);
  const speakerAnalyserRef = useRef<AnalyserNode | null>(speakerAnalyser);

  stateRef.current = state;
  micAnalyserRef.current = micAnalyser;
  speakerAnalyserRef.current = speakerAnalyser;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const freqBuffer = new Uint8Array(new ArrayBuffer(128));
    let animId = 0;
    let smoothedEnergy = 0;
    let phase = 0;

    const render = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const targetWidth = Math.round(rect.width * dpr);
      const targetHeight = Math.round(rect.height * dpr);

      if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
        canvas.width = targetWidth;
        canvas.height = targetHeight;
      }

      const width = canvas.width;
      const height = canvas.height;
      const cx = width / 2;
      const cy = height / 2;
      const baseRadius = Math.min(width, height) * 0.28;

      ctx.clearRect(0, 0, width, height);

      const currentState = stateRef.current;
      let rawEnergy = 0;

      if (currentState === "speaking") {
        rawEnergy = Math.max(
          0.18,
          getAnalyserEnergy(speakerAnalyserRef.current, freqBuffer)
        );
      } else if (currentState === "listening") {
        rawEnergy = Math.max(
          0.08,
          getAnalyserEnergy(micAnalyserRef.current, freqBuffer)
        );
      } else if (currentState === "connecting") {
        rawEnergy = 0.12;
      } else {
        rawEnergy = 0.03;
      }

      smoothedEnergy += (rawEnergy - smoothedEnergy) * 0.16;
      const motionFactor = prefersReducedMotion ? 0.15 : 1;
      phase += (0.018 + smoothedEnergy * 0.045) * motionFactor;

      // Color palette shifts smoothly by state
      let primaryRgb = "99, 102, 241"; // Indigo
      let secondaryRgb = "56, 189, 248"; // Sky
      let coreRgb = "14, 165, 233";

      if (currentState === "speaking") {
        primaryRgb = "34, 211, 238"; // Cyan
        secondaryRgb = "129, 140, 248"; // Soft Indigo
        coreRgb = "56, 189, 248";
      } else if (currentState === "listening") {
        primaryRgb = "56, 189, 248"; // Sky
        secondaryRgb = "45, 212, 191"; // Teal
        coreRgb = "34, 211, 238";
      } else if (currentState === "error") {
        primaryRgb = "244, 63, 94"; // Rose
        secondaryRgb = "251, 146, 60"; // Amber
        coreRgb = "244, 63, 94";
      } else if (currentState === "connecting") {
        primaryRgb = "96, 165, 250";
        secondaryRgb = "167, 139, 250";
        coreRgb = "96, 165, 250";
      }

      // Outer atmospheric glow halo
      const haloRadius = baseRadius * (1.75 + smoothedEnergy * 0.65);
      const haloGrad = ctx.createRadialGradient(cx, cy, baseRadius * 0.4, cx, cy, haloRadius);
      haloGrad.addColorStop(0, `rgba(${coreRgb}, ${0.22 + smoothedEnergy * 0.25})`);
      haloGrad.addColorStop(0.55, `rgba(${primaryRgb}, ${0.09 + smoothedEnergy * 0.12})`);
      haloGrad.addColorStop(1, "rgba(7, 9, 14, 0)");

      ctx.fillStyle = haloGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, haloRadius, 0, Math.PI * 2);
      ctx.fill();

      // Organic acoustic wave rings when active
      const ringCount = currentState === "idle" ? 2 : 3;
      for (let r = 0; r < ringCount; r++) {
        const ringOffset = r * 0.85;
        const ringScale = 1 + r * 0.12 + smoothedEnergy * (0.18 + r * 0.08);
        const ringRadius = baseRadius * ringScale;
        const points = 72;

        ctx.beginPath();
        for (let i = 0; i <= points; i++) {
          const angle = (i / points) * Math.PI * 2;
          const wave1 = Math.sin(angle * 3 + phase * (1.2 + r * 0.3) + ringOffset);
          const wave2 = Math.cos(angle * 5 - phase * (0.9 + r * 0.2) - ringOffset);
          const amplitude =
            baseRadius *
            (currentState === "idle" ? 0.018 : 0.025 + smoothedEnergy * 0.12) *
            motionFactor;
          const dynamicRadius = ringRadius + (wave1 * 0.6 + wave2 * 0.4) * amplitude;
          const x = cx + Math.cos(angle) * dynamicRadius;
          const y = cy + Math.sin(angle) * dynamicRadius;

          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();

        const alpha =
          currentState === "idle"
            ? 0.22 - r * 0.07
            : Math.max(0.12, 0.52 - r * 0.14 + smoothedEnergy * 0.22);
        ctx.strokeStyle =
          r % 2 === 0
            ? `rgba(${secondaryRgb}, ${alpha})`
            : `rgba(${primaryRgb}, ${alpha})`;
        ctx.lineWidth = (2.2 - r * 0.45) * dpr;
        ctx.stroke();
      }

      // Connecting arc indicator
      if (currentState === "connecting") {
        ctx.beginPath();
        ctx.arc(
          cx,
          cy,
          baseRadius * 1.18,
          phase * 1.8,
          phase * 1.8 + Math.PI * 0.85
        );
        ctx.strokeStyle = `rgba(${secondaryRgb}, 0.75)`;
        ctx.lineWidth = 2.5 * dpr;
        ctx.lineCap = "round";
        ctx.stroke();
      }

      // Inner luminous orb sphere
      const orbRadius = baseRadius * (0.92 + Math.sin(phase) * 0.015 * motionFactor + smoothedEnergy * 0.14);
      const orbGrad = ctx.createRadialGradient(
        cx - orbRadius * 0.25,
        cy - orbRadius * 0.28,
        orbRadius * 0.1,
        cx,
        cy,
        orbRadius
      );

      if (currentState === "idle") {
        orbGrad.addColorStop(0, "rgba(56, 189, 248, 0.34)");
        orbGrad.addColorStop(0.5, "rgba(30, 41, 59, 0.88)");
        orbGrad.addColorStop(1, "rgba(15, 23, 42, 0.96)");
      } else if (currentState === "error") {
        orbGrad.addColorStop(0, "rgba(251, 113, 133, 0.45)");
        orbGrad.addColorStop(0.55, "rgba(136, 19, 55, 0.65)");
        orbGrad.addColorStop(1, "rgba(15, 23, 42, 0.95)");
      } else {
        orbGrad.addColorStop(0, `rgba(224, 242, 254, ${0.42 + smoothedEnergy * 0.35})`);
        orbGrad.addColorStop(0.4, `rgba(${coreRgb}, ${0.55 + smoothedEnergy * 0.25})`);
        orbGrad.addColorStop(0.8, `rgba(${primaryRgb}, 0.42)`);
        orbGrad.addColorStop(1, "rgba(15, 23, 42, 0.92)");
      }

      ctx.fillStyle = orbGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, orbRadius, 0, Math.PI * 2);
      ctx.fill();

      // Subtle inner specular ring
      ctx.strokeStyle =
        currentState === "idle"
          ? "rgba(148, 163, 184, 0.22)"
          : `rgba(224, 242, 254, ${0.28 + smoothedEnergy * 0.35})`;
      ctx.lineWidth = 1.25 * dpr;
      ctx.stroke();

      animId = requestAnimationFrame(render);
    };

    animId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(animId);
  }, []);

  const ariaLabel =
    state === "idle" || state === "error"
      ? "Start voice conversation"
      : "Stop voice conversation";

  const sizeClasses =
    size === "compact"
      ? "h-20 w-20 sm:h-24 sm:w-24"
      : "h-48 w-48 sm:h-56 sm:w-56";

  return (
    <div className="relative flex items-center justify-center shrink-0">
      <button
        type="button"
        onClick={onToggle}
        aria-label={ariaLabel}
        className="group relative flex items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-4 focus-visible:ring-offset-[#0D111A] cursor-pointer transition-transform duration-150 active:scale-[0.97]"
      >
        <canvas ref={canvasRef} className={sizeClasses} />
      </button>
    </div>
  );
}
