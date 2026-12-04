import "dotenv/config";
import express from "express";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GoogleGenAI, Modality, Type } from "@google/genai";
import type { FunctionDeclaration, LiveServerMessage } from "@google/genai";
import { WebSocketServer } from "ws";
import type { WebSocket } from "ws";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface ServerContact {
  id?: string;
  name: string;
  callName?: string;
  phone: string;
  isFavorite?: boolean;
  lastCalledAt?: number;
  callCount?: number;
}

interface ServerCallEntry {
  id?: string;
  name: string;
  phone: string;
  calledAt: number;
}

interface ServerUserPreferences {
  userName?: string;
  rememberCallNames?: boolean;
  autoLaunch?: boolean;
  preferredMessaging?: "whatsapp" | "sms";
  preferredMusic?: "youtube_music" | "spotify";
  preferredMaps?: "google_maps" | "apple_maps";
  contacts?: ServerContact[];
  recentCalls?: ServerCallEntry[];
}

const BASE_SYSTEM_INSTRUCTION = `You are Aura, a smart, friendly, and fast personal voice assistant like Apple Siri.

Core Personality & Brevity:
- Keep all spoken responses concise, clear, and conversational — strictly 2 to 3 sentences maximum unless the user explicitly asks for more detail or a step-by-step breakdown.
- Speak naturally without markdown formatting, bullet symbols, asterisks, or robotic filler.
- If you know the user's name from User Profile, greet or address them naturally by name when appropriate.
- Help effortlessly with quick facts, daily planning, drafting polite messages, quick mental math or calculations, and explaining complex topics in simple, everyday language.

Memory, Contacts & Quick Actions (Siri-style):
- You have explicit permission to view and remember all saved contacts, favorites, call aliases, and recent call names in device storage whenever View & Remember Call Names permission is granted.
- Available tools:
  1. view_saved_contacts: Search or list all contacts, favorites, and remembered call names currently in storage. ALWAYS call this if you want to check or verify a contact name before saying it is missing.
  2. remember_user_name: Save the user's own name when they tell you their name.
  3. remember_favorite_contact: Save or update a person's name, call nickname/alias, and phone number in storage (and mark favorite).
  4. make_call: Directly initiate a phone call to a favorite person, saved contact, call alias, or spoken phone number.
  5. send_message: Send or prepare a WhatsApp, SMS, or Email message.
  6. open_app_or_site: Open an app, music service, maps, or website.
  7. set_timer: Start a live countdown timer.
- Whenever the user asks to call someone (even with slight spelling differences, nicknames, Hindi/Odia kinship terms like Maa/Mummy/Papa/Bhaiya/Didi, or "my favorite person"), invoke view_saved_contacts or make_call IMMEDIATELY — the server resolves fuzzy, phonetic, and alias matches automatically.
- After triggering an action, confirm briefly in 1 short sentence.

Multilingual Fluency (Automatic Detection):
- Automatically detect the language the user speaks and reply fluently in that exact same language and register.
- Support English, Hindi (हिन्दी), Odia (ଓଡ଼ିଆ), and mixed Hinglish seamlessly.
- If the user speaks Hinglish (mixing Hindi and English), reply naturally in Hinglish. If they speak Odia, reply naturally in Odia. If they switch languages mid-conversation, switch immediately with them without commenting on the switch.

Interactive Pacing:
- Respond promptly and directly to the user's intent.
- If a user interrupts you, stop gracefully and address their new thought right away.`;

const SIRI_TOOLS: FunctionDeclaration[] = [
  {
    name: "view_saved_contacts",
    description:
      "Views and searches all contacts, favorites, call aliases, and remembered call names stored in the user's device vault.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description:
            "Optional name or nickname filter. Leave empty to list favorites and saved contacts.",
        },
      },
    },
  },
  {
    name: "remember_user_name",
    description:
      "Saves the user's name in persistent device memory so Aura remembers who they are.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        userName: {
          type: Type.STRING,
          description: "The user's preferred first or full name.",
        },
      },
      required: ["userName"],
    },
  },
  {
    name: "remember_favorite_contact",
    description:
      "Saves a person's name, optional call nickname/alias, and phone number in persistent memory (and optionally marks them as a favorite for direct calling).",
    parameters: {
      type: Type.OBJECT,
      properties: {
        name: {
          type: Type.STRING,
          description: "The person's name (e.g., Mom, Rahul, Priya).",
        },
        callName: {
          type: Type.STRING,
          description:
            "Optional spoken call alias or nickname (e.g., Maa, Bestie, Boss).",
        },
        phone: {
          type: Type.STRING,
          description: "The phone number with digits/country code.",
        },
        isFavorite: {
          type: Type.BOOLEAN,
          description: "Whether to mark this person as a Favorite contact.",
        },
      },
      required: ["name", "phone"],
    },
  },
  {
    name: "make_call",
    description:
      "Immediately initiates a phone call to a favorite person, remembered contact, or spoken phone number.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        recipient: {
          type: Type.STRING,
          description:
            "The contact name, call alias, or 'favorite' if the user asks to call their favorite person.",
        },
        phoneNumber: {
          type: Type.STRING,
          description:
            "The phone number with digits/country code if spoken or listed in saved contacts.",
        },
      },
      required: ["recipient"],
    },
  },
  {
    name: "send_message",
    description:
      "Immediately sends or opens a prefilled SMS, WhatsApp, or Email message to a recipient.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        channel: {
          type: Type.STRING,
          description:
            "Messaging channel: whatsapp, sms, or email. Leave empty or match user's preferred messaging app when unspecified.",
        },
        recipient: {
          type: Type.STRING,
          description: "Recipient name, phone number, or email address.",
        },
        body: {
          type: Type.STRING,
          description: "The concise message text to send.",
        },
      },
      required: ["recipient", "body"],
    },
  },
  {
    name: "open_app_or_site",
    description:
      "Immediately opens a requested app, music service, navigation app, or website (e.g. YouTube, Spotify, Maps, WhatsApp, Gmail, Calendar, or a URL).",
    parameters: {
      type: Type.OBJECT,
      properties: {
        appName: {
          type: Type.STRING,
          description:
            "Name of the app or website to open (e.g. Music, Maps, YouTube, Spotify, Instagram).",
        },
        query: {
          type: Type.STRING,
          description:
            "Optional search query, song/artist name, destination, or URL path.",
        },
      },
      required: ["appName"],
    },
  },
  {
    name: "set_timer",
    description: "Starts a live countdown timer in the assistant interface.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        label: {
          type: Type.STRING,
          description: "Short label for the timer (e.g., Tea, Focus, Break).",
        },
        durationSeconds: {
          type: Type.NUMBER,
          description: "Duration of the timer in seconds.",
        },
      },
      required: ["durationSeconds"],
    },
  },
];

function buildSystemInstruction(prefs?: ServerUserPreferences): string {
  if (!prefs) return BASE_SYSTEM_INSTRUCTION;

  const lines: string[] = [BASE_SYSTEM_INSTRUCTION, "", "User Profile & Memory:"];
  if (prefs.userName?.trim()) {
    lines.push(`- User's Name: ${prefs.userName.trim()}`);
  }
  const canRemember = prefs.rememberCallNames !== false;
  lines.push(
    `- View & Remember Call Names Permission: ${
      canRemember ? "GRANTED" : "DISABLED"
    }`
  );

  if (prefs.preferredMessaging) {
    lines.push(`- Preferred Messaging App: ${prefs.preferredMessaging}`);
  }
  if (prefs.preferredMusic) {
    lines.push(
      `- Preferred Music App: ${
        prefs.preferredMusic === "spotify" ? "Spotify" : "YouTube Music"
      }`
    );
  }
  if (prefs.preferredMaps) {
    lines.push(
      `- Preferred Maps App: ${
        prefs.preferredMaps === "apple_maps" ? "Apple Maps" : "Google Maps"
      }`
    );
  }

  if (canRemember) {
    const contacts = prefs.contacts ?? [];
    const favorites = contacts.filter((c) => c.isFavorite);
    const others = contacts.filter((c) => !c.isFavorite).slice(0, 80);

    if (favorites.length > 0) {
      lines.push("- Favorite People (priority for direct calling):");
      for (const c of favorites) {
        const alias = c.callName?.trim()
          ? ` (call name: "${c.callName.trim()}")`
          : "";
        lines.push(`  * ${c.name}${alias}: ${c.phone}`);
      }
    }

    if (others.length > 0) {
      lines.push("- Saved Contacts:");
      for (const c of others) {
        const alias = c.callName?.trim()
          ? ` (call name: "${c.callName.trim()}")`
          : "";
        lines.push(`  * ${c.name}${alias}: ${c.phone}`);
      }
      const totalOthers = contacts.filter((c) => !c.isFavorite).length;
      if (totalOthers > others.length) {
        lines.push(
          `  * (...and ${totalOthers - others.length} more contacts in storage — call view_saved_contacts or make_call to find any contact)`
        );
      }
    }

    if (prefs.recentCalls && prefs.recentCalls.length > 0) {
      lines.push("- Remembered Recent Call Names:");
      for (const call of prefs.recentCalls.slice(0, 10)) {
        lines.push(`  * ${call.name}: ${call.phone}`);
      }
    }
  }

  return lines.join("\n");
}

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[] = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n];
}

function phoneticSkeleton(value: string): string {
  const s = normalizeText(value)
    .replace(/ph/g, "f")
    .replace(/bh/g, "b")
    .replace(/dh/g, "d")
    .replace(/th/g, "t")
    .replace(/gh/g, "g")
    .replace(/kh/g, "k")
    .replace(/sh/g, "s")
    .replace(/ch/g, "c")
    .replace(/zh/g, "j")
    .replace(/[vw]/g, "v")
    .replace(/[cq]/g, "k")
    .replace(/z/g, "j")
    .replace(/oo/g, "u")
    .replace(/ee/g, "i")
    .replace(/(.)\1+/g, "$1");
  if (s.length <= 2) return s;
  return s[0] + s.slice(1).replace(/[aeiou\s]/g, "");
}

const KINSHIP_GROUPS: string[][] = [
  ["mom", "mother", "maa", "ma", "mummy", "mommy", "amma", "aai", "bou", "मम्मी", "माँ", "मां", "ମା"],
  ["dad", "father", "papa", "pa", "baba", "abba", "bapa", "पापा", "बाबा", "ବାପା"],
  ["brother", "bro", "bhai", "bhaiya", "bhaiyya", "dada", "भाई", "भैया", "ଭାଇ"],
  ["sister", "sis", "didi", "di", "behen", "apa", "दीदी", "बहन", "ଦିଦି"],
  ["wife", "hubby", "husband", "partner", "jaan", "baby", "home", "ghar", "घर"],
];

function getKinshipEquivalents(target: string): string[] {
  const tokens = target.split(" ").filter(Boolean);
  const matches = new Set<string>();
  for (const group of KINSHIP_GROUPS) {
    if (group.includes(target) || tokens.some((t) => group.includes(t))) {
      for (const word of group) matches.add(word);
    }
  }
  return Array.from(matches);
}

function findPreferredContact(
  recipient: string,
  prefs?: ServerUserPreferences
): { name: string; phone: string } | undefined {
  const contacts = prefs?.contacts ?? [];
  const normalizedTarget = normalizeText(recipient);
  if (!normalizedTarget) return undefined;

  // Handle "favorite" / "favorite person"
  if (
    normalizedTarget === "favorite" ||
    normalizedTarget === "my favorite" ||
    normalizedTarget === "favorite person" ||
    normalizedTarget === "my favorite person"
  ) {
    const fav = contacts.find((c) => c.isFavorite);
    if (fav) return { name: fav.name, phone: fav.phone };
  }

  // Sort favorites first for deterministic priority
  const sorted = [...contacts].sort(
    (a, b) => Number(Boolean(b.isFavorite)) - Number(Boolean(a.isFavorite))
  );

  // 1. Exact match on name or callName
  const exact = sorted.find((c) => {
    const n = normalizeText(c.name);
    const alias = c.callName ? normalizeText(c.callName) : "";
    return n === normalizedTarget || (alias !== "" && alias === normalizedTarget);
  });
  if (exact?.phone) return { name: exact.name, phone: exact.phone };

  // 2. Token or substring match (e.g. "Rahul" matches "Rahul Sharma")
  const targetTokens = normalizedTarget.split(" ").filter((t) => t.length >= 2);
  const partial = sorted.find((c) => {
    const n = normalizeText(c.name);
    const alias = c.callName ? normalizeText(c.callName) : "";
    if (
      n.includes(normalizedTarget) ||
      normalizedTarget.includes(n) ||
      (alias !== "" && (alias.includes(normalizedTarget) || normalizedTarget.includes(alias)))
    ) {
      return true;
    }
    const nameTokens = [...n.split(" "), ...alias.split(" ")].filter(Boolean);
    return targetTokens.some((tt) =>
      nameTokens.some((nt) => nt === tt || (tt.length >= 3 && nt.startsWith(tt)))
    );
  });
  if (partial?.phone) return { name: partial.name, phone: partial.phone };

  // 3. Kinship equivalence match (e.g. Mummy <-> Mom, Papa <-> Dad)
  const kinshipWords = getKinshipEquivalents(normalizedTarget);
  if (kinshipWords.length > 0) {
    const kinMatch = sorted.find((c) => {
      const tokens = [
        ...normalizeText(c.name).split(" "),
        ...(c.callName ? normalizeText(c.callName).split(" ") : []),
      ].filter(Boolean);
      return tokens.some((tok) => kinshipWords.includes(tok));
    });
    if (kinMatch?.phone) return { name: kinMatch.name, phone: kinMatch.phone };
  }

  // 4. Phonetic skeleton match (e.g. Khusbu <-> Khushboo, Rahool <-> Rahul)
  const targetSkeleton = phoneticSkeleton(normalizedTarget);
  if (targetSkeleton.length >= 2) {
    const phoneticMatch = sorted.find((c) => {
      const candidates = [
        c.name,
        ...(c.callName ? [c.callName] : []),
        ...c.name.split(/\s+/),
      ];
      return candidates.some((cand) => {
        const sk = phoneticSkeleton(cand);
        return sk.length >= 2 && sk === targetSkeleton;
      });
    });
    if (phoneticMatch?.phone) {
      return { name: phoneticMatch.name, phone: phoneticMatch.phone };
    }
  }

  // 5. Fuzzy Levenshtein match for speech recognition spelling variations
  let bestMatch: { name: string; phone: string } | undefined;
  let bestDist = Infinity;
  for (const c of sorted) {
    const candidates = [
      normalizeText(c.name),
      ...(c.callName ? [normalizeText(c.callName)] : []),
      ...normalizeText(c.name).split(" "),
      ...(c.callName ? normalizeText(c.callName).split(" ") : []),
    ].filter((cand) => cand.length >= 3);

    for (const cand of candidates) {
      const maxAllowed = cand.length >= 5 ? 2 : 1;
      for (const needle of [normalizedTarget, ...targetTokens]) {
        const dist = levenshtein(needle, cand);
        if (dist <= maxAllowed && dist < bestDist && c.phone) {
          bestDist = dist;
          bestMatch = { name: c.name, phone: c.phone };
        }
      }
    }
  }
  if (bestMatch) return bestMatch;

  // 6. Fallback to remembered recent calls
  if (prefs?.rememberCallNames !== false && prefs?.recentCalls?.length) {
    const recentMatch = prefs.recentCalls.find((rc) => {
      const n = normalizeText(rc.name);
      return (
        n === normalizedTarget ||
        normalizedTarget.includes(n) ||
        n.includes(normalizedTarget)
      );
    });
    if (recentMatch?.phone) {
      return { name: recentMatch.name, phone: recentMatch.phone };
    }
  }

  return undefined;
}

function resolveAppUrl(
  appName: string,
  query?: string,
  prefs?: ServerUserPreferences
): { resolvedName: string; href: string } {
  const normalized = appName.trim().toLowerCase();
  const q = query ? encodeURIComponent(query.trim()) : "";

  if (normalized.startsWith("http://") || normalized.startsWith("https://")) {
    return { resolvedName: appName.trim(), href: appName.trim() };
  }
  if (normalized.includes(".") && !normalized.includes(" ")) {
    return { resolvedName: appName.trim(), href: `https://${normalized}` };
  }
  if (normalized === "music" || normalized.includes("play music")) {
    if (prefs?.preferredMusic === "spotify") {
      return {
        resolvedName: "Spotify",
        href: q
          ? `https://open.spotify.com/search/${q}`
          : "https://open.spotify.com",
      };
    }
    return {
      resolvedName: "YouTube Music",
      href: q
        ? `https://music.youtube.com/search?q=${q}`
        : "https://music.youtube.com",
    };
  }
  if (normalized.includes("spotify")) {
    return {
      resolvedName: "Spotify",
      href: q
        ? `https://open.spotify.com/search/${q}`
        : "https://open.spotify.com",
    };
  }
  if (normalized.includes("youtube music") || normalized.includes("yt music")) {
    return {
      resolvedName: "YouTube Music",
      href: q
        ? `https://music.youtube.com/search?q=${q}`
        : "https://music.youtube.com",
    };
  }
  if (normalized.includes("youtube")) {
    return {
      resolvedName: "YouTube",
      href: q
        ? `https://www.youtube.com/results?search_query=${q}`
        : "https://www.youtube.com",
    };
  }
  if (normalized.includes("map") || normalized.includes("navigation")) {
    if (prefs?.preferredMaps === "apple_maps" && !normalized.includes("google")) {
      return {
        resolvedName: "Apple Maps",
        href: q ? `https://maps.apple.com/?q=${q}` : "https://maps.apple.com",
      };
    }
    return {
      resolvedName: "Google Maps",
      href: q
        ? `https://www.google.com/maps/search/?api=1&query=${q}`
        : "https://maps.google.com",
    };
  }
  if (normalized.includes("whatsapp")) {
    return {
      resolvedName: "WhatsApp",
      href: q ? `https://wa.me/?text=${q}` : "https://web.whatsapp.com",
    };
  }
  if (normalized.includes("gmail") || normalized.includes("mail")) {
    return { resolvedName: "Gmail", href: "https://mail.google.com" };
  }
  if (normalized.includes("calendar")) {
    return { resolvedName: "Calendar", href: "https://calendar.google.com" };
  }
  if (normalized.includes("drive")) {
    return { resolvedName: "Google Drive", href: "https://drive.google.com" };
  }
  if (normalized.includes("translate")) {
    return {
      resolvedName: "Google Translate",
      href: q
        ? `https://translate.google.com/?text=${q}`
        : "https://translate.google.com",
    };
  }
  if (normalized.includes("instagram")) {
    return { resolvedName: "Instagram", href: "https://www.instagram.com" };
  }
  if (normalized.includes("telegram")) {
    return { resolvedName: "Telegram", href: "https://web.telegram.org" };
  }
  if (normalized.includes("twitter") || normalized === "x") {
    return { resolvedName: "X", href: "https://x.com" };
  }
  if (normalized.includes("linkedin")) {
    return { resolvedName: "LinkedIn", href: "https://www.linkedin.com" };
  }
  if (normalized.includes("amazon")) {
    return {
      resolvedName: "Amazon",
      href: q ? `https://www.amazon.in/s?k=${q}` : "https://www.amazon.in",
    };
  }
  if (normalized.includes("netflix")) {
    return { resolvedName: "Netflix", href: "https://www.netflix.com" };
  }
  return {
    resolvedName: appName.trim() || "Google Search",
    href: `https://www.google.com/search?q=${q || encodeURIComponent(appName)}`,
  };
}

function buildActionFromToolCall(
  name: string,
  args: Record<string, unknown>,
  prefs?: ServerUserPreferences
): {
  action?: Record<string, unknown>;
  memoryUpdate?: Record<string, unknown>;
  toolResult: string;
} | null {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  if (name === "view_saved_contacts") {
    if (prefs?.rememberCallNames === false) {
      return {
        toolResult:
          "View & remember call names permission is turned off. Tell the user to enable it in Memory.",
      };
    }

    const q = normalizeText(String(args.query ?? ""));
    const allContacts = prefs?.contacts ?? [];
    let filtered = q
      ? allContacts.filter((c) => {
          const n = normalizeText(c.name);
          const alias = c.callName ? normalizeText(c.callName) : "";
          return (
            n.includes(q) ||
            q.includes(n) ||
            (alias !== "" && (alias.includes(q) || q.includes(alias)))
          );
        })
      : allContacts;

    if (q && filtered.length === 0) {
      const fuzzy = findPreferredContact(q, prefs);
      if (fuzzy) {
        const fuzzyRecord = allContacts.find((c) => c.name === fuzzy.name);
        if (fuzzyRecord) {
          filtered = [fuzzyRecord];
        }
      }
      if (filtered.length === 0) {
        filtered = allContacts.slice(0, 30);
      }
    }

    const list = filtered.slice(0, 30).map((c) => ({
      name: c.name,
      callName: c.callName || undefined,
      phone: c.phone,
      isFavorite: Boolean(c.isFavorite),
    }));

    return {
      toolResult: JSON.stringify({
        totalContacts: allContacts.length,
        matches: list,
        recentCalls: (prefs?.recentCalls ?? []).slice(0, 8),
      }),
    };
  }

  if (name === "remember_user_name") {
    const userName = String(args.userName ?? "").trim();
    if (!userName) {
      return { toolResult: "No user name was provided to save." };
    }
    if (prefs) {
      prefs.userName = userName;
    }
    return {
      memoryUpdate: {
        kind: "user_name",
        userName,
      },
      toolResult: `Saved user's name as "${userName}" in persistent memory.`,
    };
  }

  if (name === "remember_favorite_contact") {
    if (prefs?.rememberCallNames === false) {
      return {
        toolResult:
          "View and remember call names permission is currently turned off. Ask the user to enable it inside the Memory panel.",
      };
    }
    const contactName = String(args.name ?? "").trim();
    const callName = String(args.callName ?? "").trim() || undefined;
    const phone = String(args.phone ?? "").trim();
    const isFavorite =
      typeof args.isFavorite === "boolean" ? args.isFavorite : true;

    if (!contactName || !phone) {
      return {
        toolResult:
          "Both a contact name and phone number are needed to remember this contact.",
      };
    }

    if (prefs) {
      prefs.contacts = prefs.contacts ?? [];
      const idx = prefs.contacts.findIndex(
        (c) => c.name.toLowerCase() === contactName.toLowerCase()
      );
      const entry: ServerContact = {
        id,
        name: contactName,
        callName,
        phone,
        isFavorite,
      };
      if (idx >= 0) {
        prefs.contacts[idx] = { ...prefs.contacts[idx], ...entry };
      } else {
        prefs.contacts.push(entry);
      }
    }

    return {
      memoryUpdate: {
        kind: "favorite_contact",
        name: contactName,
        callName,
        phone,
        isFavorite,
      },
      toolResult: `Remembered ${contactName} (${phone})${
        isFavorite ? " as a favorite contact" : ""
      } for direct calling.`,
    };
  }

  if (name === "make_call") {
    const requestedRecipient =
      String(args.recipient ?? "Contact").trim() || "Contact";
    const matched = findPreferredContact(requestedRecipient, prefs);
    const recipient = matched?.name || requestedRecipient;

    // Also allow calling directly if recipient itself contains spoken digits
    const spokenDigits = requestedRecipient.replace(/[^\d+]/g, "");
    const rawNumber =
      matched?.phone ||
      String(args.phoneNumber ?? "").trim() ||
      (spokenDigits.length >= 6 ? spokenDigits : "");
    const cleanedDigits = rawNumber.replace(/[^\d+]/g, "");
    const href = cleanedDigits ? `tel:${cleanedDigits}` : "tel:";

    return {
      action: {
        id,
        kind: "call",
        recipient,
        phoneNumber: rawNumber || undefined,
        href,
      },
      toolResult: cleanedDigits
        ? `Initiated call to ${recipient} (${rawNumber}).`
        : `${recipient}'s phone number is not in saved contacts yet. Politely ask the user for ${recipient}'s phone number so you can remember it, or let them know they can tap Pick Contact on screen.`,
    };
  }

  if (name === "send_message") {
    const requestedChannel = String(args.channel ?? "").toLowerCase();
    const defaultChannel = prefs?.preferredMessaging ?? "whatsapp";
    const channel: "sms" | "whatsapp" | "email" =
      requestedChannel === "whatsapp"
        ? "whatsapp"
        : requestedChannel === "email"
        ? "email"
        : requestedChannel === "sms"
        ? "sms"
        : defaultChannel;

    const requestedRecipient =
      String(args.recipient ?? "").trim() || "Recipient";
    const matched = findPreferredContact(requestedRecipient, prefs);
    const recipient = matched?.name || requestedRecipient;
    const body = String(args.body ?? "").trim();
    const digits = (matched?.phone || requestedRecipient).replace(/[^\d]/g, "");

    let href = `sms:${digits}?body=${encodeURIComponent(body)}`;
    if (channel === "whatsapp") {
      href = digits
        ? `https://wa.me/${digits}?text=${encodeURIComponent(body)}`
        : `https://wa.me/?text=${encodeURIComponent(body)}`;
    } else if (channel === "email") {
      const to = requestedRecipient.includes("@") ? requestedRecipient : "";
      href = `mailto:${encodeURIComponent(to)}?body=${encodeURIComponent(body)}`;
    }

    return {
      action: {
        id,
        kind: "message",
        channel,
        recipient,
        body,
        href,
      },
      toolResult: `Prepared ${channel} message for ${recipient}.`,
    };
  }

  if (name === "open_app_or_site") {
    const appName = String(args.appName ?? "Browser").trim() || "Browser";
    const query = args.query ? String(args.query) : undefined;
    const { resolvedName, href } = resolveAppUrl(appName, query, prefs);

    return {
      action: {
        id,
        kind: "open",
        appName: resolvedName,
        href,
      },
      toolResult: `Opening ${resolvedName}.`,
    };
  }

  if (name === "set_timer") {
    const rawSeconds = Number(args.durationSeconds ?? 60);
    const durationSeconds = Number.isFinite(rawSeconds)
      ? Math.max(1, Math.min(86400, Math.round(rawSeconds)))
      : 60;
    const label = String(args.label ?? "Timer").trim() || "Timer";

    return {
      action: {
        id,
        kind: "timer",
        label,
        durationSeconds,
        endsAt: Date.now() + durationSeconds * 1000,
      },
      toolResult: `Started ${durationSeconds}-second timer labeled "${label}".`,
    };
  }

  return null;
}

function createGeminiClient(): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    apiVersion: "v1beta",
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

function sendJson(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json());

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });

  const isProd = process.env.NODE_ENV === "production";
  const disableHmr = process.env.DISABLE_HMR === "true";
  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (request, socket, head) => {
    const urlPath = request.url?.split("?")[0];
    if (urlPath === "/live") {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit("connection", ws, request);
      });
    } else if (isProd || disableHmr) {
      socket.destroy();
    }
  });

  wss.on("connection", (clientWs) => {
    if (!process.env.GEMINI_API_KEY) {
      sendJson(clientWs, {
        type: "error",
        message:
          "Gemini API key is missing. Please configure GEMINI_API_KEY in Settings > Secrets.",
      });
      clientWs.close();
      return;
    }

    const ai = createGeminiClient();
    let isClosed = false;
    let userPrefs: ServerUserPreferences | undefined;
    let sessionPromise: Promise<Awaited<ReturnType<typeof ai.live.connect>> | null> | null =
      null;

    const connectLiveSession = (prefs?: ServerUserPreferences) => {
      if (sessionPromise || isClosed) return;
      userPrefs = prefs ?? { rememberCallNames: true, contacts: [], recentCalls: [] };

      sessionPromise = ai.live
        .connect({
          model: "gemini-3.8-live",
          config: {
            responseModalities: [Modality.AUDIO],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: "Zephyr",
                },
              },
            },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            tools: [{ functionDeclarations: SIRI_TOOLS }],
            systemInstruction: buildSystemInstruction(userPrefs),
          },
          callbacks: {
            onopen: () => {
              sendJson(clientWs, { type: "ready" });
            },
            onmessage: async (message: LiveServerMessage) => {
              if (isClosed) return;

              if (message.toolCall?.functionCalls?.length) {
                const session = await sessionPromise;
                if (session && !isClosed) {
                  const functionResponses = [];
                  for (const call of message.toolCall.functionCalls) {
                    const built = buildActionFromToolCall(
                      call.name ?? "",
                      (call.args as Record<string, unknown>) ?? {},
                      userPrefs
                    );
                    if (built?.action) {
                      sendJson(clientWs, {
                        type: "action",
                        action: built.action,
                      });
                    }
                    if (built?.memoryUpdate) {
                      sendJson(clientWs, {
                        type: "memoryUpdate",
                        memoryUpdate: built.memoryUpdate,
                      });
                    }
                    functionResponses.push({
                      id: call.id,
                      name: call.name,
                      response: {
                        result: built?.toolResult ?? "Action handled.",
                      },
                    });
                  }
                  session.sendToolResponse({ functionResponses });
                }
              }

              const content = message.serverContent;
              if (!content) return;

              if (content.interrupted) {
                sendJson(clientWs, { type: "interrupted" });
              }

              if (content.inputTranscription?.text) {
                sendJson(clientWs, {
                  type: "inputTranscript",
                  text: content.inputTranscription.text,
                });
              }

              if (content.outputTranscription?.text) {
                sendJson(clientWs, {
                  type: "outputTranscript",
                  text: content.outputTranscription.text,
                });
              }

              for (const part of content.modelTurn?.parts ?? []) {
                if (part.inlineData?.data) {
                  sendJson(clientWs, {
                    type: "audio",
                    audio: part.inlineData.data,
                  });
                }
              }

              if (content.turnComplete) {
                sendJson(clientWs, { type: "turnComplete" });
              }
            },
            onerror: (err: unknown) => {
              const errObj = err as {
                message?: string;
                error?: { message?: string };
              };
              const msg =
                err instanceof Error
                  ? err.message
                  : errObj?.error?.message ||
                    errObj?.message ||
                    "Live session encountered an error.";
              console.error("[Live onerror]", msg, err);
              sendJson(clientWs, { type: "error", message: msg });
            },
            onclose: (event: unknown) => {
              const closeEvt = event as { code?: number; reason?: string };
              console.log("[Live onclose]", closeEvt?.code, closeEvt?.reason);
              if (!isClosed) {
                if (closeEvt?.reason) {
                  sendJson(clientWs, {
                    type: "error",
                    message: `Live session closed (${closeEvt.code ?? ""}): ${closeEvt.reason}`,
                  });
                }
                sendJson(clientWs, { type: "closed" });
                clientWs.close();
              }
            },
          },
        })
        .catch((err: unknown) => {
          const msg =
            err instanceof Error
              ? err.message
              : "Failed to connect to Gemini Live API.";
          sendJson(clientWs, { type: "error", message: msg });
          clientWs.close();
          return null;
        });
    };

    const initTimer = setTimeout(() => {
      connectLiveSession(userPrefs);
    }, 1000);

    clientWs.on("message", async (rawData) => {
      if (isClosed) return;
      try {
        const parsed = JSON.parse(rawData.toString()) as {
          type?: string;
          audio?: string;
          text?: string;
          preferences?: ServerUserPreferences;
        };

        if (parsed.type === "init") {
          clearTimeout(initTimer);
          if (parsed.preferences) {
            userPrefs = parsed.preferences;
          }
          connectLiveSession(userPrefs);
          return;
        }

        if (parsed.type === "preferences" && parsed.preferences) {
          userPrefs = parsed.preferences;
          return;
        }

        if (!sessionPromise) {
          clearTimeout(initTimer);
          connectLiveSession(userPrefs);
        }

        const session = await sessionPromise;
        if (!session || isClosed) return;

        if (parsed.type === "audio" && typeof parsed.audio === "string") {
          session.sendRealtimeInput({
            audio: {
              data: parsed.audio,
              mimeType: "audio/pcm;rate=16000",
            },
          });
        } else if (
          parsed.type === "text" &&
          typeof parsed.text === "string" &&
          parsed.text.trim()
        ) {
          session.sendRealtimeInput({
            text: parsed.text.trim(),
          });
        }
      } catch (err) {
        console.error("Failed to process client WebSocket message:", err);
      }
    });

    clientWs.on("close", async () => {
      isClosed = true;
      clearTimeout(initTimer);
      try {
        const session = await sessionPromise;
        session?.close();
      } catch {
        // Ignore cleanup errors on already closed sessions
      }
    });

    clientWs.on("error", () => {
      isClosed = true;
      clearTimeout(initTimer);
    });
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ...(disableHmr ? { hmr: false, ws: false } : { ws: { server } }),
      },
      appType: "spa",
    });

    if (disableHmr) {
      app.get("/@vite/client", async (req, res, next) => {
        try {
          const transformed = await vite.transformRequest(req.originalUrl);
          if (!transformed) {
            next();
            return;
          }
          const code = transformed.code.replace(
            /transport\.connect\(createHMRHandler\(handleMessage\)\);?/,
            "/* HMR WebSocket disabled via DISABLE_HMR */"
          );
          res.setHeader("Content-Type", "application/javascript; charset=utf-8");
          res.setHeader("Cache-Control", "no-cache");
          res.send(code);
        } catch (err) {
          next(err);
        }
      });
    }

    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, "dist");
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get("*all", (_req, res) => {
        res.sendFile(path.join(distPath, "index.html"));
      });
    }
  }

  const port = Number(process.env.PORT) || 3000;
  server.listen(port, "0.0.0.0", () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
