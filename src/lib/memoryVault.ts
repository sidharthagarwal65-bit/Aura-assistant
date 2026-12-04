import type {
  PreferredContact,
  StorageStats,
  UserPreferences,
} from "../types/voice";

const DB_NAME = "aura_memory_vault";
const DB_VERSION = 1;
const STORE_NAME = "profile";
const PROFILE_KEY = "user_preferences";
const LEGACY_LOCALSTORAGE_KEY = "aura_voice_preferences_v1";

export const DEFAULT_PREFERENCES: UserPreferences = {
  userName: "",
  rememberCallNames: true,
  autoLaunch: true,
  preferredMessaging: "whatsapp",
  preferredMusic: "youtube_music",
  preferredMaps: "google_maps",
  contacts: [],
  recentCalls: [],
};

function sanitizePreferences(
  raw: Partial<UserPreferences> | null | undefined
): UserPreferences {
  if (!raw) return DEFAULT_PREFERENCES;
  return {
    userName: typeof raw.userName === "string" ? raw.userName : "",
    rememberCallNames: raw.rememberCallNames ?? true,
    autoLaunch: raw.autoLaunch ?? true,
    preferredMessaging: raw.preferredMessaging === "sms" ? "sms" : "whatsapp",
    preferredMusic:
      raw.preferredMusic === "spotify" ? "spotify" : "youtube_music",
    preferredMaps:
      raw.preferredMaps === "apple_maps" ? "apple_maps" : "google_maps",
    contacts: Array.isArray(raw.contacts) ? raw.contacts : [],
    recentCalls: Array.isArray(raw.recentCalls) ? raw.recentCalls : [],
  };
}

/**
 * Synchronous initial load from localStorage mirror so contacts are ready at 0ms
 * before async IndexedDB hydration completes.
 */
export function loadSyncFallbackPreferences(): UserPreferences {
  try {
    const raw = localStorage.getItem(LEGACY_LOCALSTORAGE_KEY);
    if (!raw) return DEFAULT_PREFERENCES;
    return sanitizePreferences(JSON.parse(raw) as Partial<UserPreferences>);
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is not available in this browser."));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("Failed to open memory vault."));
  });
}

export async function loadVaultPreferences(): Promise<UserPreferences> {
  const legacyData = loadSyncFallbackPreferences();

  try {
    const db = await openVaultDb();
    const stored = await new Promise<UserPreferences | null>(
      (resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(PROFILE_KEY);
        req.onsuccess = () => {
          if (req.result) {
            resolve(sanitizePreferences(req.result as Partial<UserPreferences>));
          } else {
            resolve(null);
          }
        };
        req.onerror = () => reject(req.error);
      }
    );
    db.close();

    if (stored) {
      // Keep localStorage mirror fresh (if under size limit)
      try {
        localStorage.setItem(LEGACY_LOCALSTORAGE_KEY, JSON.stringify(stored));
      } catch {
        // Ignore quota limit for very large contact lists in localStorage
      }
      return stored;
    }
    if (
      legacyData.contacts.length > 0 ||
      legacyData.userName ||
      legacyData.recentCalls.length > 0
    ) {
      await saveVaultPreferences(legacyData);
    }
    return legacyData;
  } catch {
    return legacyData;
  }
}

export async function saveVaultPreferences(
  prefs: UserPreferences
): Promise<void> {
  try {
    localStorage.setItem(LEGACY_LOCALSTORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // IndexedDB holds large contact lists even if localStorage reaches 5MB
  }

  try {
    const db = await openVaultDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(prefs, PROFILE_KEY);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
    db.close();
  } catch {
    // Fallback already attempted in localStorage
  }
}

/**
 * Parses vCard (.vcf), CSV, or plain "Name: Phone" contact files exported from Android/iOS Contacts.
 */
export function parseContactsFile(content: string): PreferredContact[] {
  const results: PreferredContact[] = [];
  const seen = new Set<string>();

  const addEntry = (nameRaw: string, phoneRaw: string) => {
    const name = nameRaw.trim();
    const phone = phoneRaw.trim();
    if (!name || !phone) return;
    const digits = phone.replace(/[^\d+]/g, "");
    if (digits.length < 3) return;
    const key = `${name.toLowerCase()}::${digits}`;
    if (seen.has(key)) return;
    seen.add(key);
    results.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${results.length}`,
      name,
      phone,
      isFavorite: false,
    });
  };

  // Unfold folded vCard lines (CRLF + space/tab)
  const unfolded = content.replace(/\r?\n[ \t]/g, "");

  if (unfolded.includes("BEGIN:VCARD")) {
    const cards = unfolded.split(/BEGIN:VCARD/i);
    for (const card of cards) {
      if (!card.trim()) continue;
      let fn = "";
      let structuredName = "";
      const phones: string[] = [];

      const lines = card.split(/\r?\n/);
      for (const line of lines) {
        const upper = line.toUpperCase();
        if (upper.startsWith("FN:") || upper.startsWith("FN;")) {
          const val = line.split(":").slice(1).join(":").trim();
          if (val) fn = val;
        } else if (upper.startsWith("N:") || upper.startsWith("N;")) {
          const val = line
            .split(":")
            .slice(1)
            .join(":")
            .split(";")
            .map((p) => p.trim())
            .filter(Boolean);
          if (val.length > 0) {
            // vCard N is Last;First;Middle
            structuredName =
              val.length >= 2 ? `${val[1]} ${val[0]}`.trim() : val[0];
          }
        } else if (upper.startsWith("TEL")) {
          const val = line
            .split(":")
            .slice(1)
            .join(":")
            .replace(/^tel:/i, "")
            .trim();
          if (val) phones.push(val);
        }
      }

      const displayName = fn || structuredName;
      if (displayName && phones.length > 0) {
        addEntry(displayName, phones[0]);
      }
    }
    return results;
  }

  // CSV or "Name, Phone" / "Name: Phone" lines
  const lines = unfolded.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^(name|first name|given name)[,;]/i.test(line)) continue;

    const parts = line.includes(",")
      ? line.split(",")
      : line.includes("\t")
      ? line.split("\t")
      : line.includes(":")
      ? line.split(":")
      : [];

    if (parts.length >= 2) {
      const candidateName = parts[0].replace(/^["']|["']$/g, "").trim();
      const candidatePhone =
        parts.find((p, idx) => idx > 0 && /\d{3,}/.test(p)) ?? "";
      if (candidateName && candidatePhone) {
        addEntry(
          candidateName,
          candidatePhone.replace(/^["']|["']$/g, "").trim()
        );
      }
    }
  }

  return results;
}

export async function getStorageStats(): Promise<StorageStats> {
  const supported =
    typeof navigator !== "undefined" &&
    !!navigator.storage &&
    typeof navigator.storage.estimate === "function";

  if (!supported) {
    return {
      usageBytes: 0,
      quotaBytes: 0,
      persisted: false,
      supported: false,
    };
  }

  try {
    const estimate = await navigator.storage.estimate();
    const persisted =
      typeof navigator.storage.persisted === "function"
        ? await navigator.storage.persisted()
        : false;
    return {
      usageBytes: estimate.usage ?? 0,
      quotaBytes: estimate.quota ?? 0,
      persisted,
      supported: true,
    };
  } catch {
    return {
      usageBytes: 0,
      quotaBytes: 0,
      persisted: false,
      supported: false,
    };
  }
}

export async function requestPersistentStorage(): Promise<StorageStats> {
  if (
    typeof navigator !== "undefined" &&
    navigator.storage &&
    typeof navigator.storage.persist === "function"
  ) {
    try {
      await navigator.storage.persist();
    } catch {
      // Browser may deny persist in incognito or iframe contexts
    }
  }
  return getStorageStats();
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  const kb = bytes / 1024;
  return `${Math.max(1, Math.round(kb))} KB`;
}
