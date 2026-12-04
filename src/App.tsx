import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import {
  Calendar,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Keyboard,
  Lightbulb,
  MessageSquareText,
  Mic,
  PenLine,
  Phone,
  Send,
  SlidersHorizontal,
  Square,
  Star,
} from "lucide-react";
import { ActionCard } from "./components/ActionCard";
import { AssistantLightBar } from "./components/AssistantLightBar";
import { MicRecoveryCard } from "./components/MicRecoveryCard";
import type { MicIssueType } from "./components/MicRecoveryCard";
import { PreferencesSheet } from "./components/PreferencesSheet";
import { PWAInstallButton } from "./components/PWAInstallButton";
import { TranscriptPanel } from "./components/TranscriptPanel";
import { VoiceOrb } from "./components/VoiceOrb";
import { useOnlineStatus } from "./hooks/usePWAInstall";
import {
  base64PcmToAudioBuffer,
  downsampleTo16k,
  float32ToBase64Pcm,
} from "./lib/audioUtils";
import {
  isContactPickerSupported,
  pickPhoneContacts,
} from "./lib/contactsPicker";
import {
  loadSyncFallbackPreferences,
  loadVaultPreferences,
  saveVaultPreferences,
} from "./lib/memoryVault";
import type {
  AssistantAction,
  MemoryUpdateEvent,
  MicPermissionState,
  ServerLiveMessage,
  TranscriptEntry,
  UserPreferences,
  VoiceSessionState,
} from "./types/voice";

const STARTER_PROMPTS = [
  {
    id: "schedule",
    label: "Plan my schedule",
    icon: Calendar,
  },
  {
    id: "draft",
    label: "Draft a polite message",
    icon: PenLine,
  },
  {
    id: "explain",
    label: "Explain a tough topic",
    icon: Lightbulb,
  },
] as const;

function appendTranscriptChunk(existing: string, incoming: string): string {
  if (!existing) return incoming.trimStart();
  if (!incoming) return existing;
  const needsSpace =
    !/\s$/.test(existing) &&
    !/^\s/.test(incoming) &&
    !/^[.,!?;:'")\]}]/.test(incoming);
  return needsSpace ? `${existing} ${incoming}` : `${existing}${incoming}`;
}

function triggerDirectAction(
  action: AssistantAction,
  isEmbeddedFrame: boolean
): void {
  if (action.kind === "timer") return;
  if (action.kind === "call" && !action.phoneNumber) return;
  const isHttp =
    action.href.startsWith("http://") || action.href.startsWith("https://");
  const hasUserActivation =
    typeof navigator !== "undefined" &&
    "userActivation" in navigator &&
    Boolean((navigator as { userActivation?: { isActive: boolean } }).userActivation?.isActive);

  // Avoid silent popup/navigation blocks on async WS events unless user tapped or top-level tel:/sms:
  if (isHttp && !hasUserActivation) return;
  if (isEmbeddedFrame && !hasUserActivation) return;

  try {
    const link = document.createElement("a");
    link.href = action.href;
    if (isHttp) {
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    } else {
      link.target = "_top";
    }
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    link.remove();
  } catch {
    // Fallback ActionCard remains visible on screen for one-tap launch
  }
}

async function acquireMicStream(): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) {
    const unsupportedErr = new Error(
      "Microphone capture requires a secure HTTPS browser tab."
    );
    unsupportedErr.name = "UnsupportedMicError";
    throw unsupportedErr;
  }

  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
  } catch (err) {
    const name = err instanceof DOMException ? err.name : "";
    if (name === "OverconstrainedError" || name === "NotFoundError") {
      // Fallback to unrestricted audio constraint for Android / Bluetooth HAL compatibility
      return navigator.mediaDevices.getUserMedia({ audio: true });
    }
    throw err;
  }
}

function classifyMicError(err: unknown): MicIssueType {
  if (err instanceof Error && err.name === "UnsupportedMicError") {
    return "unsupported";
  }
  const name = err instanceof DOMException ? err.name : "";
  if (
    name === "NotFoundError" ||
    name === "DevicesNotFoundError" ||
    name === "OverconstrainedError"
  ) {
    return "not_found";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "in_use";
  }
  return "denied";
}

export default function App() {
  const isOnline = useOnlineStatus();
  const isEmbeddedFrame = useMemo(() => {
    try {
      return typeof window !== "undefined" && window.self !== window.top;
    } catch {
      return true;
    }
  }, []);

  const [sessionState, setSessionState] = useState<VoiceSessionState>("idle");
  const [micPermission, setMicPermission] =
    useState<MicPermissionState>("unknown");
  const [micIssue, setMicIssue] = useState<MicIssueType | null>(null);
  const [textModeOpen, setTextModeOpen] = useState<boolean>(false);
  const [textDraft, setTextDraft] = useState<string>("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [transcriptOpen, setTranscriptOpen] = useState<boolean>(false);
  const [prefsOpen, setPrefsOpen] = useState<boolean>(false);
  const [assistantOpen, setAssistantOpen] = useState<boolean>(true);
  const [preferences, setPreferences] = useState<UserPreferences>(() =>
    loadSyncFallbackPreferences()
  );
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [actions, setActions] = useState<AssistantAction[]>([]);
  const [micAnalyser, setMicAnalyser] = useState<AnalyserNode | null>(null);
  const [speakerAnalyser, setSpeakerAnalyser] = useState<AnalyserNode | null>(
    null
  );

  const wsRef = useRef<WebSocket | null>(null);
  const inputAudioCtxRef = useRef<AudioContext | null>(null);
  const outputAudioCtxRef = useRef<AudioContext | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const speakerAnalyserRef = useRef<AnalyserNode | null>(null);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextStartTimeRef = useRef<number>(0);
  const pendingPromptRef = useRef<string | null>(null);
  const sessionStateRef = useRef<VoiceSessionState>("idle");
  const hasMicStreamRef = useRef<boolean>(false);
  const isLiveReadyRef = useRef<boolean>(false);
  const preferencesRef = useRef<UserPreferences>(preferences);
  const vaultLoadPromiseRef = useRef<Promise<void> | null>(null);

  sessionStateRef.current = sessionState;
  preferencesRef.current = preferences;

  useEffect(() => {
    let mounted = true;
    const loadPromise = loadVaultPreferences()
      .then((loaded) => {
        if (mounted) {
          setPreferences(loaded);
          preferencesRef.current = loaded;
        }
      })
      .catch(() => {});
    vaultLoadPromiseRef.current = loadPromise;
    return () => {
      mounted = false;
    };
  }, []);

  const handlePreferencesChange = useCallback((next: UserPreferences) => {
    setPreferences(next);
    preferencesRef.current = next;
    saveVaultPreferences(next).catch(() => {});
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "preferences", preferences: next }));
    }
  }, []);

  const applyMemoryUpdate = useCallback(
    (update: MemoryUpdateEvent) => {
      const current = preferencesRef.current;
      if (update.kind === "user_name") {
        handlePreferencesChange({
          ...current,
          userName: update.userName,
        });
        return;
      }

      if (update.kind === "favorite_contact") {
        if (!current.rememberCallNames) return;
        const merged = [...current.contacts];
        const idx = merged.findIndex(
          (c) => c.name.toLowerCase() === update.name.toLowerCase()
        );
        const entry = {
          id:
            idx >= 0
              ? merged[idx].id
              : `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: update.name,
          callName:
            update.callName ?? (idx >= 0 ? merged[idx].callName : undefined),
          phone: update.phone,
          isFavorite: update.isFavorite,
        };
        if (idx >= 0) {
          merged[idx] = { ...merged[idx], ...entry };
        } else {
          merged.push(entry);
        }
        handlePreferencesChange({
          ...current,
          contacts: merged,
        });
      }
    },
    [handlePreferencesChange]
  );

  const recordCalledContact = useCallback(
    (name: string, phone?: string) => {
      if (!phone) return;
      const current = preferencesRef.current;
      if (!current.rememberCallNames) return;

      const now = Date.now();
      const filteredCalls = current.recentCalls.filter(
        (rc) => rc.name.toLowerCase() !== name.toLowerCase()
      );
      const nextCalls = [
        {
          id: `${now}-${Math.random().toString(36).slice(2, 6)}`,
          name,
          phone,
          calledAt: now,
        },
        ...filteredCalls,
      ].slice(0, 25);

      const nextContacts = current.contacts.map((c) =>
        c.name.toLowerCase() === name.toLowerCase()
          ? {
              ...c,
              lastCalledAt: now,
              callCount: (c.callCount ?? 0) + 1,
            }
          : c
      );

      handlePreferencesChange({
        ...current,
        contacts: nextContacts,
        recentCalls: nextCalls,
      });
    },
    [handlePreferencesChange]
  );

  const stopAllPlayback = useCallback(() => {
    for (const source of activeSourcesRef.current) {
      try {
        source.onended = null;
        source.stop();
        source.disconnect();
      } catch {
        // Source may already be stopped
      }
    }
    activeSourcesRef.current.clear();
    nextStartTimeRef.current = 0;
  }, []);

  const finalizeOpenEntries = useCallback(() => {
    setTranscript((prev) =>
      prev.map((item) => (item.isFinal ? item : { ...item, isFinal: true }))
    );
  }, []);

  const appendTurnText = useCallback(
    (role: "user" | "assistant", chunk: string, forceNew = false) => {
      if (!chunk) return;
      setTranscript((prev) => {
        const next = [...prev];
        for (let i = 0; i < next.length; i++) {
          if (next[i].role !== role && !next[i].isFinal) {
            next[i] = { ...next[i], isFinal: true };
          }
        }

        const lastIndex = next.length - 1;
        if (
          !forceNew &&
          lastIndex >= 0 &&
          next[lastIndex].role === role &&
          !next[lastIndex].isFinal
        ) {
          next[lastIndex] = {
            ...next[lastIndex],
            text: appendTranscriptChunk(next[lastIndex].text, chunk),
          };
          return next;
        }

        const trimmed = chunk.trimStart();
        if (!trimmed) return next;

        next.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          role,
          text: trimmed,
          timestamp: Date.now(),
          isFinal: forceNew,
        });
        return next;
      });
    },
    []
  );

  const cleanupSession = useCallback(
    (targetState: VoiceSessionState = "idle") => {
      stopAllPlayback();

      if (processorRef.current) {
        processorRef.current.onaudioprocess = null;
        processorRef.current.disconnect();
        processorRef.current = null;
      }

      if (sourceNodeRef.current) {
        sourceNodeRef.current.disconnect();
        sourceNodeRef.current = null;
      }

      if (mediaStreamRef.current) {
        for (const track of mediaStreamRef.current.getTracks()) {
          track.onended = null;
          track.stop();
        }
        mediaStreamRef.current = null;
      }
      hasMicStreamRef.current = false;
      isLiveReadyRef.current = false;

      if (inputAudioCtxRef.current) {
        inputAudioCtxRef.current.close().catch(() => {});
        inputAudioCtxRef.current = null;
      }

      if (outputAudioCtxRef.current) {
        outputAudioCtxRef.current.close().catch(() => {});
        outputAudioCtxRef.current = null;
      }

      if (wsRef.current) {
        wsRef.current.onopen = null;
        wsRef.current.onmessage = null;
        wsRef.current.onerror = null;
        wsRef.current.onclose = null;
        if (
          wsRef.current.readyState === WebSocket.OPEN ||
          wsRef.current.readyState === WebSocket.CONNECTING
        ) {
          wsRef.current.close();
        }
        wsRef.current = null;
      }

      speakerAnalyserRef.current = null;
      setMicAnalyser(null);
      setSpeakerAnalyser(null);
      finalizeOpenEntries();
      setSessionState(targetState);
    },
    [finalizeOpenEntries, stopAllPlayback]
  );

  useEffect(() => {
    return () => {
      cleanupSession("idle");
    };
  }, [cleanupSession]);

  const scheduleAudioChunk = useCallback((base64Audio: string) => {
    const outputCtx = outputAudioCtxRef.current;
    const analyser = speakerAnalyserRef.current;
    if (!outputCtx || !analyser) return;

    if (outputCtx.state === "suspended") {
      outputCtx.resume().catch(() => {});
    }

    const audioBuffer = base64PcmToAudioBuffer(base64Audio, outputCtx, 24000);
    const source = outputCtx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(analyser);

    const now = outputCtx.currentTime;
    const startTime = Math.max(now, nextStartTimeRef.current);
    nextStartTimeRef.current = startTime + audioBuffer.duration;

    activeSourcesRef.current.add(source);
    setSessionState("speaking");

    source.onended = () => {
      activeSourcesRef.current.delete(source);
      if (
        activeSourcesRef.current.size === 0 &&
        sessionStateRef.current === "speaking"
      ) {
        setSessionState("listening");
      }
    };

    source.start(startTime);
  }, []);

  const startSession = useCallback(
    async (options?: { initialPrompt?: string; speakerOnly?: boolean }) => {
      if (
        sessionStateRef.current === "connecting" ||
        sessionStateRef.current === "listening" ||
        sessionStateRef.current === "speaking"
      ) {
        return;
      }

      const initialPrompt = options?.initialPrompt;
      const speakerOnly = options?.speakerOnly ?? false;

      setErrorMessage(null);
      setSessionState("connecting");
      if (initialPrompt) {
        pendingPromptRef.current = initialPrompt;
      }

      try {
        // Unlock both output & input AudioContexts synchronously inside the tap gesture
        // so Android/iOS browsers keep audio active even after mic permission prompt resolves
        let outputCtx: AudioContext;
        try {
          outputCtx = new AudioContext({ sampleRate: 24000 });
        } catch {
          outputCtx = new AudioContext();
        }
        outputCtx.resume().catch(() => {});
        outputAudioCtxRef.current = outputCtx;

        const outAnalyser = outputCtx.createAnalyser();
        outAnalyser.fftSize = 256;
        outAnalyser.smoothingTimeConstant = 0.78;
        outAnalyser.connect(outputCtx.destination);
        speakerAnalyserRef.current = outAnalyser;
        setSpeakerAnalyser(outAnalyser);

        let preUnlockedInputCtx: AudioContext | null = null;
        if (!speakerOnly) {
          try {
            // Use native sample rate for reliable Android/Bluetooth HAL capture,
            // then downsample cleanly to 16kHz PCM in ScriptProcessor
            preUnlockedInputCtx = new AudioContext();
            preUnlockedInputCtx.resume().catch(() => {});
          } catch {
            preUnlockedInputCtx = null;
          }

          try {
            const stream = await acquireMicStream();
            if (stream.getAudioTracks().length === 0) {
              const noTrackErr = new Error("No active microphone track found.");
              noTrackErr.name = "NotFoundError";
              throw noTrackErr;
            }

            mediaStreamRef.current = stream;
            hasMicStreamRef.current = true;
            setMicPermission("granted");
            setMicIssue(null);

            const audioTrack = stream.getAudioTracks()[0];
            audioTrack.onended = () => {
              hasMicStreamRef.current = false;
              setMicAnalyser(null);
              setMicIssue("in_use");
              setTextModeOpen(true);
            };

            const inputCtx = preUnlockedInputCtx ?? new AudioContext();
            if (inputCtx.state === "suspended") {
              await inputCtx.resume();
            }
            inputAudioCtxRef.current = inputCtx;

            const inAnalyser = inputCtx.createAnalyser();
            inAnalyser.fftSize = 256;
            inAnalyser.smoothingTimeConstant = 0.75;
            setMicAnalyser(inAnalyser);

            const source = inputCtx.createMediaStreamSource(stream);
            sourceNodeRef.current = source;

            const processor = inputCtx.createScriptProcessor(4096, 1, 1);
            processorRef.current = processor;

            const silentGain = inputCtx.createGain();
            silentGain.gain.value = 0;

            source.connect(inAnalyser);
            inAnalyser.connect(processor);
            processor.connect(silentGain);
            silentGain.connect(inputCtx.destination);

            processor.onaudioprocess = (event) => {
              const activeWs = wsRef.current;
              if (
                !activeWs ||
                activeWs.readyState !== WebSocket.OPEN ||
                !isLiveReadyRef.current
              ) {
                return;
              }

              const inputData = event.inputBuffer.getChannelData(0);
              const downsampled = downsampleTo16k(
                inputData,
                inputCtx.sampleRate,
                16000
              );
              const base64Pcm = float32ToBase64Pcm(downsampled);

              activeWs.send(
                JSON.stringify({
                  type: "audio",
                  audio: base64Pcm,
                })
              );
            };
          } catch (micErr) {
            if (preUnlockedInputCtx) {
              preUnlockedInputCtx.close().catch(() => {});
              preUnlockedInputCtx = null;
            }
            hasMicStreamRef.current = false;
            const issue = classifyMicError(micErr);
            setMicIssue(issue);
            if (issue === "denied") {
              setMicPermission("denied");
            }
            setTextModeOpen(true);

            // If the user explicitly tapped Start to speak and mic failed,
            // stay idle with recovery card + keyboard input instead of showing a fake "Stop" state.
            if (!initialPrompt) {
              cleanupSession("idle");
              return;
            }
          }
        }

        if (vaultLoadPromiseRef.current) {
          await vaultLoadPromiseRef.current.catch(() => {});
        }

        const wsProtocol =
          window.location.protocol === "https:" ? "wss:" : "ws:";
        const ws = new WebSocket(`${wsProtocol}//${window.location.host}/live`);
        wsRef.current = ws;

        ws.onopen = () => {
          ws.send(
            JSON.stringify({
              type: "init",
              preferences: preferencesRef.current,
            })
          );
        };

        ws.onmessage = (event) => {
          try {
            const msg = JSON.parse(event.data) as ServerLiveMessage;

            switch (msg.type) {
              case "ready": {
                isLiveReadyRef.current = true;
                setSessionState("listening");
                if (pendingPromptRef.current) {
                  const promptToSend = pendingPromptRef.current;
                  pendingPromptRef.current = null;
                  appendTurnText("user", promptToSend, true);
                  ws.send(JSON.stringify({ type: "text", text: promptToSend }));
                }
                break;
              }
              case "audio": {
                if (msg.audio) {
                  scheduleAudioChunk(msg.audio);
                }
                break;
              }
              case "inputTranscript": {
                if (msg.text) {
                  appendTurnText("user", msg.text);
                }
                break;
              }
              case "outputTranscript": {
                if (msg.text) {
                  appendTurnText("assistant", msg.text);
                }
                break;
              }
              case "action": {
                if (msg.action) {
                  const newAction = msg.action;
                  setActions((prev) => [newAction, ...prev].slice(0, 3));
                  if (newAction.kind === "call" && newAction.phoneNumber) {
                    recordCalledContact(
                      newAction.recipient,
                      newAction.phoneNumber
                    );
                  }
                  if (preferencesRef.current.autoLaunch) {
                    triggerDirectAction(newAction, isEmbeddedFrame);
                  }
                }
                break;
              }
              case "memoryUpdate": {
                if (msg.memoryUpdate) {
                  applyMemoryUpdate(msg.memoryUpdate);
                }
                break;
              }
              case "interrupted": {
                stopAllPlayback();
                finalizeOpenEntries();
                setSessionState("listening");
                break;
              }
              case "turnComplete": {
                finalizeOpenEntries();
                break;
              }
              case "error": {
                setErrorMessage(
                  msg.message || "Voice connection encountered an error."
                );
                cleanupSession("error");
                break;
              }
              case "closed": {
                cleanupSession("idle");
                break;
              }
            }
          } catch {
            // Ignore malformed JSON frames
          }
        };

        ws.onerror = () => {
          setErrorMessage("Unable to connect to the live voice service.");
          cleanupSession("error");
        };

        ws.onclose = () => {
          if (
            sessionStateRef.current !== "idle" &&
            sessionStateRef.current !== "error"
          ) {
            cleanupSession("idle");
          }
        };
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : "Could not start voice assistant session.";
        setErrorMessage(message);
        pendingPromptRef.current = null;
        cleanupSession("error");
      }
    },
    [
      appendTurnText,
      applyMemoryUpdate,
      cleanupSession,
      finalizeOpenEntries,
      isEmbeddedFrame,
      recordCalledContact,
      scheduleAudioChunk,
      stopAllPlayback,
    ]
  );

  // Monitor browser microphone permission & support ?listen=1 instant launch
  useEffect(() => {
    let mounted = true;
    let statusObj: PermissionStatus | null = null;

    const checkPermissions = async () => {
      try {
        if (!navigator.permissions?.query) return;
        statusObj = await navigator.permissions.query({
          name: "microphone" as PermissionName,
        });
        if (!mounted) return;
        setMicPermission(statusObj.state as MicPermissionState);
        if (statusObj.state === "denied") {
          setMicIssue("denied");
        }

        statusObj.onchange = () => {
          if (!mounted || !statusObj) return;
          const nextState = statusObj.state as MicPermissionState;
          setMicPermission(nextState);
          if (nextState === "granted") {
            setMicIssue(null);
          } else if (nextState === "denied") {
            setMicIssue("denied");
          }
        };

        const params = new URLSearchParams(window.location.search);
        if (params.get("listen") === "1") {
          setAssistantOpen(true);
          if (statusObj.state === "granted") {
            startSession();
          }
        }
      } catch {
        // Safari and some browsers do not support permissions.query("microphone")
      }
    };

    checkPermissions();

    // Ensure auto-started AudioContexts unlock on the very first touch if browser suspended them
    const unlockSuspendedAudio = () => {
      if (outputAudioCtxRef.current?.state === "suspended") {
        outputAudioCtxRef.current.resume().catch(() => {});
      }
      if (inputAudioCtxRef.current?.state === "suspended") {
        inputAudioCtxRef.current.resume().catch(() => {});
      }
    };
    window.addEventListener("pointerdown", unlockSuspendedAudio, { passive: true });

    return () => {
      mounted = false;
      window.removeEventListener("pointerdown", unlockSuspendedAudio);
      if (statusObj) {
        statusObj.onchange = null;
      }
    };
  }, [startSession]);

  const sendTextToSession = useCallback(
    (promptText: string) => {
      const trimmed = promptText.trim();
      if (!trimmed) return;

      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        stopAllPlayback();
        finalizeOpenEntries();
        appendTurnText("user", trimmed, true);
        ws.send(JSON.stringify({ type: "text", text: trimmed }));
        setSessionState("listening");
      } else if (sessionStateRef.current === "connecting") {
        pendingPromptRef.current = trimmed;
      } else {
        startSession({
          initialPrompt: trimmed,
          speakerOnly: micPermission === "denied" || micIssue !== null || textModeOpen,
        });
      }
    },
    [
      appendTurnText,
      finalizeOpenEntries,
      micIssue,
      micPermission,
      startSession,
      stopAllPlayback,
      textModeOpen,
    ]
  );

  const handleToggleSession = useCallback(() => {
    setAssistantOpen(true);
    if (sessionState === "idle" || sessionState === "error") {
      startSession({ speakerOnly: false });
    } else {
      cleanupSession("idle");
    }
  }, [cleanupSession, sessionState, startSession]);

  const handleWakeFromDock = useCallback(() => {
    setAssistantOpen(true);
    if (sessionState === "idle" || sessionState === "error") {
      startSession({ speakerOnly: false });
    }
  }, [sessionState, startSession]);

  const handleMinimizeSheet = useCallback(() => {
    setTranscriptOpen(false);
    setAssistantOpen(false);
  }, []);

  const handleTextSubmit = useCallback(
    (e: FormEvent) => {
      e.preventDefault();
      if (!textDraft.trim()) return;
      sendTextToSession(textDraft);
      setTextDraft("");
    },
    [sendTextToSession, textDraft]
  );

  const handleRetryMic = useCallback(() => {
    cleanupSession("idle");
    setMicIssue(null);
    setTextModeOpen(false);
    startSession({ speakerOnly: false });
  }, [cleanupSession, startSession]);

  const handleUseTextMode = useCallback(() => {
    setTextModeOpen(true);
    if (sessionState === "idle" || sessionState === "error") {
      startSession({ speakerOnly: true });
    }
  }, [sessionState, startSession]);

  const handleSaveAndCall = useCallback(
    (actionId: string, recipient: string, phone: string) => {
      const cleanName = recipient.trim() || "Contact";
      const cleanPhone = phone.trim();
      const digits = cleanPhone.replace(/[^\d+]/g, "");
      if (!digits) return;

      const current = preferencesRef.current;
      const merged = [...current.contacts];
      const idx = merged.findIndex(
        (c) => c.name.toLowerCase() === cleanName.toLowerCase()
      );
      if (idx >= 0) {
        merged[idx] = { ...merged[idx], phone: cleanPhone, isFavorite: true };
      } else {
        merged.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: cleanName,
          phone: cleanPhone,
          isFavorite: true,
        });
      }
      handlePreferencesChange({
        ...current,
        contacts: merged,
      });

      const updatedAction: AssistantAction = {
        id: actionId,
        kind: "call",
        recipient: cleanName,
        phoneNumber: cleanPhone,
        href: `tel:${digits}`,
      };
      setActions((prev) =>
        prev.map((a) => (a.id === actionId ? updatedAction : a))
      );
      recordCalledContact(cleanName, cleanPhone);
      if (preferencesRef.current.autoLaunch) {
        triggerDirectAction(updatedAction, isEmbeddedFrame);
      }
    },
    [handlePreferencesChange, isEmbeddedFrame, recordCalledContact]
  );

  const handlePickContactForAction = useCallback(
    async (actionId: string, recipient: string) => {
      if (!isContactPickerSupported()) {
        setPrefsOpen(true);
        return;
      }

      try {
        const picked = await pickPhoneContacts();
        if (picked.length === 0) return;

        const mergedContacts = [...preferencesRef.current.contacts];
        for (const item of picked) {
          const idx = mergedContacts.findIndex(
            (c) => c.name.toLowerCase() === item.name.toLowerCase()
          );
          const entry = {
            id:
              idx >= 0
                ? mergedContacts[idx].id
                : `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            name: item.name,
            phone: item.phone,
          };
          if (idx >= 0) {
            mergedContacts[idx] = { ...mergedContacts[idx], ...entry };
          } else {
            mergedContacts.push(entry);
          }
        }
        handlePreferencesChange({
          ...preferencesRef.current,
          contacts: mergedContacts,
        });

        const targetLower = recipient.trim().toLowerCase();
        const chosen =
          picked.find((p) => p.name.toLowerCase().includes(targetLower)) ??
          picked[0];

        const digits = chosen.phone.replace(/[^\d+]/g, "");
        if (!digits) return;

        const updatedAction: AssistantAction = {
          id: actionId,
          kind: "call",
          recipient: chosen.name,
          phoneNumber: chosen.phone,
          href: `tel:${digits}`,
        };

        setActions((prev) =>
          prev.map((a) => (a.id === actionId ? updatedAction : a))
        );
        recordCalledContact(chosen.name, chosen.phone);

        if (preferencesRef.current.autoLaunch) {
          triggerDirectAction(updatedAction, isEmbeddedFrame);
        }
      } catch {
        setPrefsOpen(true);
      }
    },
    [handlePreferencesChange, isEmbeddedFrame, recordCalledContact]
  );

  const isSessionActive =
    sessionState === "connecting" ||
    sessionState === "listening" ||
    sessionState === "speaking";

  const statusHeadline = useMemo(() => {
    switch (sessionState) {
      case "connecting":
        return "Connecting to Aura...";
      case "listening":
        return hasMicStreamRef.current
          ? "Listening..."
          : "Ready · Type a request below";
      case "speaking":
        return hasMicStreamRef.current
          ? "Speaking · Interrupt anytime"
          : "Speaking...";
      case "error":
        return "Connection interrupted";
      default:
        return preferences.userName.trim()
          ? `Hi ${preferences.userName.trim()}, how can I help?`
          : "Hi, how can I help?";
    }
  }, [preferences.userName, sessionState]);

  const favoriteContacts = useMemo(
    () => preferences.contacts.filter((c) => c.isFavorite).slice(0, 3),
    [preferences.contacts]
  );

  const latestCaption = useMemo(() => {
    if (transcript.length === 0) return null;
    return transcript[transcript.length - 1];
  }, [transcript]);

  return (
    <div className="relative flex flex-col justify-end h-[100dvh] w-full overflow-hidden bg-[#07090E]/80 text-slate-100">
      {/* Subtle Siri-style bottom atmospheric glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_50%_92%,rgba(56,189,248,0.14),transparent_56%)]"
      />

      {!isOnline && (
        <div
          role="status"
          className="relative z-20 mx-auto mt-3 rounded-xl bg-amber-500/15 border border-amber-400/25 px-3.5 py-1 text-xs text-amber-200"
        >
          Offline — voice streaming requires an internet connection.
        </div>
      )}

      {/* Open Ambient Backdrop & Floating Cards (Tap empty upper area to minimize to Siri bottom dock) */}
      <main
        onClick={(e) => {
          if (e.target === e.currentTarget && assistantOpen && !isSessionActive) {
            handleMinimizeSheet();
          }
        }}
        className="relative z-10 flex-1 min-h-0 overflow-y-auto px-3 sm:px-6 max-w-2xl w-full mx-auto transcript-scroll"
      >
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget && assistantOpen && !isSessionActive) {
              handleMinimizeSheet();
            }
          }}
          className="min-h-full flex flex-col justify-end gap-2.5 pt-4 pb-3"
        >
          <TranscriptPanel
            entries={transcript}
            isOpen={transcriptOpen}
            onClose={() => setTranscriptOpen(false)}
            onClear={() => setTranscript([])}
          />

          {micIssue && assistantOpen && (
            <div className="flex justify-center">
              <MicRecoveryCard
                issue={micIssue}
                isEmbeddedFrame={isEmbeddedFrame}
                onRetryMic={handleRetryMic}
                onUseTextMode={handleUseTextMode}
              />
            </div>
          )}

          {actions.length > 0 && (
            <div
              aria-label="Quick actions"
              className="w-full max-w-xl mx-auto space-y-2"
            >
              {actions.map((act) => (
                <ActionCard
                  key={act.id}
                  action={act}
                  onDismiss={(id) =>
                    setActions((prev) => prev.filter((item) => item.id !== id))
                  }
                  onPickContact={handlePickContactForAction}
                  onSaveAndCall={handleSaveAndCall}
                />
              ))}
            </div>
          )}
        </div>
      </main>

      {/* Minimized Siri-style Floating Bottom Wake Bar OR Expanded Assistant Bottom Overlay */}
      {!assistantOpen ? (
        <div className="relative z-20 w-full max-w-md mx-auto px-4 pb-5 shrink-0">
          <div className="flex items-center justify-between gap-3 rounded-full border border-white/[0.12] bg-[#0D111A]/95 px-3 py-2 backdrop-blur-2xl shadow-[0_-10px_40px_rgba(0,0,0,0.65)]">
            <button
              type="button"
              onClick={handleWakeFromDock}
              className="flex flex-1 items-center gap-3 min-w-0 min-h-[48px] text-left cursor-pointer"
            >
              <div className="h-10 w-10 rounded-full bg-gradient-to-tr from-sky-500 via-cyan-400 to-indigo-400 flex items-center justify-center shrink-0 shadow-[0_0_20px_rgba(56,189,248,0.4)]">
                <Mic className="h-5 w-5 text-slate-950" />
              </div>
              <div className="min-w-0">
                <p className="font-display text-sm font-semibold text-slate-100 truncate">
                  {isSessionActive ? statusHeadline : "Tap to ask Aura"}
                </p>
                <p className="text-xs text-slate-400 truncate">
                  One-touch voice, calls &amp; apps
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setPrefsOpen(true)}
              aria-label="Contacts and memory"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full border border-white/[0.08] bg-white/[0.05] text-slate-300 hover:text-white cursor-pointer shrink-0"
            >
              <SlidersHorizontal className="h-4 w-4 text-sky-400" />
            </button>
          </div>
        </div>
      ) : (
        <section
          aria-label="Voice Assistant Overlay"
          className="relative z-20 w-full max-w-2xl mx-auto rounded-t-[28px] border-t border-x border-white/[0.1] bg-[#0D111A]/95 backdrop-blur-2xl shadow-[0_-18px_60px_rgba(0,0,0,0.75)] overflow-hidden shrink-0"
        >
          {/* Glowing audio-reactive light bar along top rim */}
          <AssistantLightBar
            state={sessionState}
            micAnalyser={micAnalyser}
            speakerAnalyser={speakerAnalyser}
          />

          <div className="px-4 sm:px-6 pt-2 pb-4 sm:pb-5 space-y-3">
            {/* Compact Sheet Header: Grab Handle + Quiet Utility Triggers */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPrefsOpen(true)}
                  aria-label="Memory and contacts"
                  className="min-h-[40px] px-2.5 flex items-center gap-1.5 rounded-xl text-xs font-medium text-slate-300 hover:text-slate-100 hover:bg-white/[0.06] transition-colors cursor-pointer whitespace-nowrap"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5 text-sky-400" />
                  <span>Contacts</span>
                  {preferences.contacts.length > 0 && (
                    <span className="text-slate-400 font-mono-tabular">
                      · {preferences.contacts.length}
                    </span>
                  )}
                </button>

                <PWAInstallButton />

                {isEmbeddedFrame && typeof window !== "undefined" && (
                  <a
                    href={window.location.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Open Assistant in full browser tab"
                    className="min-h-[40px] px-2.5 flex items-center gap-1.5 rounded-xl text-xs font-medium text-sky-300 hover:bg-white/[0.06] transition-colors whitespace-nowrap"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>Full Tab</span>
                  </a>
                )}
              </div>

              <button
                type="button"
                onClick={handleMinimizeSheet}
                aria-label="Minimize assistant to bottom dock"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-100 hover:bg-white/[0.06] transition-colors cursor-pointer shrink-0"
              >
                <ChevronDown className="h-4 w-4" />
              </button>
            </div>

            {/* Compact Orb + Live Assistant Headline & Streaming Caption */}
            <div className="flex items-center gap-3.5 sm:gap-4">
              <VoiceOrb
                size="compact"
                state={sessionState}
                micAnalyser={micAnalyser}
                speakerAnalyser={speakerAnalyser}
                onToggle={handleToggleSession}
              />

              <div className="min-w-0 flex-1 text-left space-y-1">
                <p className="font-display text-base sm:text-lg font-semibold tracking-tight text-slate-100 truncate">
                  {statusHeadline}
                </p>

                {errorMessage ? (
                  <p
                    role="alert"
                    className="text-xs sm:text-sm text-rose-300 leading-snug line-clamp-2"
                  >
                    {errorMessage}
                  </p>
                ) : !transcriptOpen && latestCaption ? (
                  <button
                    type="button"
                    onClick={() => setTranscriptOpen(true)}
                    className="block text-left text-xs sm:text-sm text-slate-300 hover:text-white transition-colors line-clamp-2 cursor-pointer"
                  >
                    <span className="text-slate-500 mr-1.5">
                      {latestCaption.role === "user" ? "You:" : "Aura:"}
                    </span>
                    {latestCaption.text}
                  </button>
                ) : (
                  <p className="text-xs text-slate-400 line-clamp-1">
                    {preferences.contacts.length > 0
                      ? `${preferences.contacts.length} saved contact${
                          preferences.contacts.length === 1 ? "" : "s"
                        } ready · English, हिन्दी, ଓଡ଼ିଆ, Hinglish`
                      : "English · हिन्दी · ଓଡ଼ିଆ · Hinglish"}
                  </p>
                )}
              </div>
            </div>

          {/* Direct One-Tap Favorite Contacts or Quick Import */}
          {favoriteContacts.length > 0 ? (
            <div
              aria-label="Favorite people quick call"
              className="flex items-center gap-2 overflow-x-auto pb-0.5 transcript-scroll"
            >
              {favoriteContacts.map((fav) => {
                const digits = fav.phone.replace(/[^\d+]/g, "");
                return (
                  <a
                    key={fav.id}
                    href={`tel:${digits}`}
                    target="_top"
                    onClick={() => recordCalledContact(fav.name, fav.phone)}
                    className="min-h-[44px] px-3.5 py-2 flex items-center gap-2 rounded-xl border border-amber-400/20 bg-amber-500/10 hover:bg-amber-500/20 text-xs sm:text-sm font-medium text-amber-100 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Star className="h-3.5 w-3.5 text-amber-300 fill-current shrink-0" />
                    <span>{fav.callName || fav.name}</span>
                    <Phone className="h-3.5 w-3.5 text-sky-300 shrink-0" />
                  </a>
                );
              })}
            </div>
          ) : preferences.contacts.length === 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setPrefsOpen(true)}
                className="min-h-[44px] px-3.5 py-2 flex items-center gap-2 rounded-xl border border-sky-400/25 bg-sky-500/10 hover:bg-sky-500/20 text-xs sm:text-sm font-medium text-sky-200 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Phone className="h-3.5 w-3.5 text-sky-300 shrink-0" />
                <span>Add or Import Phone Contacts</span>
              </button>
            </div>
          ) : null}

          {/* 3 Starter Prompt Buttons directly above the microphone */}
          <div
            aria-label="Starter suggestions"
            className="flex flex-wrap items-center gap-2"
          >
            {STARTER_PROMPTS.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => sendTextToSession(item.label)}
                  className="min-h-[44px] px-3.5 py-2 flex items-center gap-2 rounded-xl border border-white/[0.08] bg-white/[0.04] hover:bg-white/[0.08] hover:border-sky-400/30 text-xs sm:text-sm font-medium text-slate-200 transition-all duration-150 active:scale-[0.98] cursor-pointer whitespace-nowrap"
                >
                  <Icon className="h-3.5 w-3.5 text-sky-400 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          {/* Optional Keyboard Input inside Bottom Sheet */}
          {textModeOpen && (
            <form onSubmit={handleTextSubmit} className="flex items-center gap-2">
              <input
                type="text"
                value={textDraft}
                onChange={(e) => setTextDraft(e.target.value)}
                placeholder="Type to Aura (e.g. Call Mom, Open Maps)..."
                className="flex-1 min-w-0 min-h-[44px] rounded-xl border border-white/[0.1] bg-white/[0.04] px-3.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400/50"
              />
              <button
                type="submit"
                aria-label="Send message"
                className="min-h-[44px] min-w-[44px] px-3.5 flex items-center justify-center rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 transition-colors cursor-pointer shrink-0"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          )}

          {/* Bottom Assistant Thumb Control Bar */}
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => setTextModeOpen((prev) => !prev)}
              aria-label="Toggle keyboard input"
              aria-pressed={textModeOpen}
              className={`min-h-[44px] min-w-[44px] px-3 flex items-center justify-center gap-1.5 rounded-xl border text-xs font-medium transition-colors cursor-pointer shrink-0 ${
                textModeOpen
                  ? "bg-white/[0.1] border-white/[0.14] text-sky-400"
                  : "bg-white/[0.04] border-white/[0.08] text-slate-300 hover:bg-white/[0.08] hover:text-slate-100"
              }`}
            >
              <Keyboard className="h-4 w-4" />
              <span className="hidden sm:inline">Keyboard</span>
            </button>

            <button
              type="button"
              onClick={handleToggleSession}
              aria-pressed={isSessionActive}
              className={`min-h-[52px] min-w-[160px] sm:min-w-[192px] px-7 py-3 rounded-full flex items-center justify-center gap-2.5 font-display text-base font-semibold tracking-wide transition-all duration-150 active:scale-[0.97] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-4 focus-visible:ring-offset-[#0D111A] ${
                isSessionActive
                  ? "bg-rose-500/90 hover:bg-rose-500 text-white shadow-[0_0_28px_rgba(244,63,94,0.32)]"
                  : "bg-sky-500 hover:bg-sky-400 text-slate-950 shadow-[0_0_28px_rgba(56,189,248,0.28)]"
              }`}
            >
              {isSessionActive ? (
                <>
                  <Square className="h-4 w-4 fill-current shrink-0" />
                  <span>Stop</span>
                </>
              ) : (
                <>
                  <Mic className="h-5 w-5 shrink-0" />
                  <span>Start</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => setTranscriptOpen((prev) => !prev)}
              aria-expanded={transcriptOpen}
              aria-label="Toggle live transcript"
              className={`min-h-[44px] px-3 flex items-center justify-center gap-1.5 rounded-xl text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                transcriptOpen
                  ? "bg-white/[0.1] border-white/[0.14] text-slate-100"
                  : "bg-white/[0.04] border-white/[0.08] text-slate-300 hover:bg-white/[0.08] hover:text-slate-100"
              }`}
            >
              <MessageSquareText className="h-4 w-4 text-sky-400" />
              <span className="hidden sm:inline">Transcript</span>
              {transcript.length > 0 && (
                <span className="text-slate-400 font-mono-tabular">
                  · {transcript.length}
                </span>
              )}
              {transcriptOpen ? (
                <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
              ) : (
                <ChevronUp className="h-3.5 w-3.5 text-slate-400" />
              )}
            </button>
          </div>
        </div>
      </section>
      )}

      {/* Memory & Contacts Sheet */}
      <PreferencesSheet
        isOpen={prefsOpen}
        preferences={preferences}
        onChange={handlePreferencesChange}
        onClose={() => setPrefsOpen(false)}
      />
    </div>
  );
}
