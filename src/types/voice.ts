export type VoiceSessionState =
  | "idle"
  | "connecting"
  | "listening"
  | "speaking"
  | "error";

export type MicPermissionState = "unknown" | "granted" | "prompt" | "denied";

export interface PreferredContact {
  id: string;
  name: string;
  callName?: string;
  phone: string;
  isFavorite?: boolean;
  lastCalledAt?: number;
  callCount?: number;
}

export interface CallMemoryEntry {
  id: string;
  name: string;
  phone: string;
  calledAt: number;
}

export interface UserPreferences {
  userName: string;
  rememberCallNames: boolean;
  autoLaunch: boolean;
  preferredMessaging: "whatsapp" | "sms";
  preferredMusic: "youtube_music" | "spotify";
  preferredMaps: "google_maps" | "apple_maps";
  contacts: PreferredContact[];
  recentCalls: CallMemoryEntry[];
}

export interface StorageStats {
  usageBytes: number;
  quotaBytes: number;
  persisted: boolean;
  supported: boolean;
}

export interface TranscriptEntry {
  id: string;
  role: "user" | "assistant";
  text: string;
  timestamp: number;
  isFinal: boolean;
}

export type AssistantAction =
  | {
      id: string;
      kind: "call";
      recipient: string;
      phoneNumber?: string;
      href: string;
    }
  | {
      id: string;
      kind: "message";
      channel: "sms" | "whatsapp" | "email";
      recipient: string;
      body: string;
      href: string;
    }
  | {
      id: string;
      kind: "open";
      appName: string;
      href: string;
    }
  | {
      id: string;
      kind: "timer";
      label: string;
      durationSeconds: number;
      endsAt: number;
    };

export type MemoryUpdateEvent =
  | {
      kind: "user_name";
      userName: string;
    }
  | {
      kind: "favorite_contact";
      name: string;
      callName?: string;
      phone: string;
      isFavorite: boolean;
    };

export interface ServerLiveMessage {
  type:
    | "ready"
    | "audio"
    | "inputTranscript"
    | "outputTranscript"
    | "action"
    | "memoryUpdate"
    | "interrupted"
    | "turnComplete"
    | "closed"
    | "error";
  audio?: string;
  text?: string;
  message?: string;
  action?: AssistantAction;
  memoryUpdate?: MemoryUpdateEvent;
}
