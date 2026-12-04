import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import {
  ContactRound,
  FileUp,
  HardDrive,
  Phone,
  Plus,
  Search,
  Star,
  Trash2,
  User,
  UserPlus,
  X,
} from "lucide-react";
import {
  isContactPickerSupported,
  pickPhoneContacts,
} from "../lib/contactsPicker";
import {
  formatBytes,
  getStorageStats,
  parseContactsFile,
  requestPersistentStorage,
} from "../lib/memoryVault";
import type { StorageStats, UserPreferences } from "../types/voice";

interface PreferencesSheetProps {
  isOpen: boolean;
  preferences: UserPreferences;
  onChange: (next: UserPreferences) => void;
  onClose: () => void;
}

export function PreferencesSheet({
  isOpen,
  preferences,
  onChange,
  onClose,
}: PreferencesSheetProps) {
  const [contactName, setContactName] = useState("");
  const [callAlias, setCallAlias] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [markFavorite, setMarkFavorite] = useState(true);
  const [contactSearch, setContactSearch] = useState("");
  const [pickerStatus, setPickerStatus] = useState<string | null>(null);
  const [storageStats, setStorageStats] = useState<StorageStats | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    getStorageStats().then(setStorageStats).catch(() => {});
  }, [isOpen, preferences]);

  if (!isOpen) return null;

  const canPickContacts = isContactPickerSupported();

  const handleRequestPersist = async () => {
    const nextStats = await requestPersistentStorage();
    setStorageStats(nextStats);
  };

  const handleImportContacts = async () => {
    setPickerStatus(null);
    try {
      const picked = await pickPhoneContacts();
      if (picked.length === 0) {
        setPickerStatus("No contacts with a phone number were selected.");
        return;
      }

      const merged = [...preferences.contacts];
      for (const entry of picked) {
        const idx = merged.findIndex(
          (c) => c.name.toLowerCase() === entry.name.toLowerCase()
        );
        const item = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: entry.name,
          phone: entry.phone,
          isFavorite: idx >= 0 ? merged[idx].isFavorite : true,
        };
        if (idx >= 0) {
          merged[idx] = { ...merged[idx], ...item };
        } else {
          merged.push(item);
        }
      }

      onChange({ ...preferences, contacts: merged });
      setPickerStatus(
        `Saved ${picked.length} contact${picked.length === 1 ? "" : "s"} to Aura memory.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      const isFrameBlocked =
        /frame|iframe|top-level|security|not allowed/i.test(msg);
      setPickerStatus(
        isFrameBlocked
          ? "Phone Contact Picker requires opening Aura from your Home Screen or a new tab. Or tap Import .vcf / CSV right next to it to load all contacts here."
          : msg ||
              "Could not open Phone Contacts. Try Import .vcf / CSV to load all contacts."
      );
    }
  };

  const handleFileImport = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setPickerStatus(null);
    try {
      const text = await file.text();
      const parsed = parseContactsFile(text);
      if (parsed.length === 0) {
        setPickerStatus(
          "No contacts with phone numbers were found in that file. Export a .vcf or .csv from your Contacts app."
        );
        return;
      }

      const merged = [...preferences.contacts];
      let addedCount = 0;
      let updatedCount = 0;

      for (const entry of parsed) {
        const entryDigits = entry.phone.replace(/[^\d+]/g, "");
        const idx = merged.findIndex(
          (c) =>
            c.name.toLowerCase() === entry.name.toLowerCase() ||
            (entryDigits.length >= 6 &&
              c.phone.replace(/[^\d+]/g, "") === entryDigits)
        );
        if (idx >= 0) {
          merged[idx] = {
            ...merged[idx],
            name: entry.name,
            phone: entry.phone,
          };
          updatedCount += 1;
        } else {
          merged.push(entry);
          addedCount += 1;
        }
      }

      onChange({ ...preferences, contacts: merged });
      setPickerStatus(
        `Imported ${addedCount} new contact${addedCount === 1 ? "" : "s"}${
          updatedCount > 0 ? ` and updated ${updatedCount}` : ""
        }. Aura now remembers all ${merged.length} contacts.`
      );
    } catch {
      setPickerStatus("Could not read that contacts file.");
    }
  };

  const handleAddContact = (e: FormEvent) => {
    e.preventDefault();
    const name = contactName.trim();
    const phone = contactPhone.trim();
    const alias = callAlias.trim() || undefined;
    if (!name || !phone) return;

    const nextContacts = [
      ...preferences.contacts.filter(
        (c) => c.name.toLowerCase() !== name.toLowerCase()
      ),
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name,
        callName: alias,
        phone,
        isFavorite: markFavorite,
      },
    ];

    onChange({
      ...preferences,
      contacts: nextContacts,
    });
    setContactName("");
    setCallAlias("");
    setContactPhone("");
    setPickerStatus(null);
  };

  const handleToggleFavorite = (id: string) => {
    onChange({
      ...preferences,
      contacts: preferences.contacts.map((c) =>
        c.id === id ? { ...c, isFavorite: !c.isFavorite } : c
      ),
    });
  };

  const handleRemoveContact = (id: string) => {
    onChange({
      ...preferences,
      contacts: preferences.contacts.filter((c) => c.id !== id),
    });
  };

  const sortedContacts = [...preferences.contacts].sort(
    (a, b) => Number(Boolean(b.isFavorite)) - Number(Boolean(a.isFavorite))
  );
  const searchQuery = contactSearch.trim().toLowerCase();
  const visibleContacts = searchQuery
    ? sortedContacts.filter(
        (c) =>
          c.name.toLowerCase().includes(searchQuery) ||
          (c.callName && c.callName.toLowerCase().includes(searchQuery)) ||
          c.phone.toLowerCase().includes(searchQuery)
      )
    : sortedContacts;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Memory, Favorites, and Storage"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/65 backdrop-blur-sm p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-lg max-h-[88dvh] flex flex-col rounded-t-3xl sm:rounded-2xl border border-white/[0.1] bg-[#0D111A] text-slate-100 overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08]">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-100">
              Memory &amp; Favorite Contacts
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Save your name, favorite people, and call aliases for direct calling.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close memory and preferences"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-100 hover:bg-white/[0.06] transition-colors cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5 transcript-scroll">
          {/* Your Name */}
          <div className="space-y-2">
            <label
              htmlFor="aura-user-name"
              className="flex items-center gap-2 text-xs font-medium text-slate-300"
            >
              <User className="h-3.5 w-3.5 text-sky-400" />
              <span>Your name</span>
            </label>
            <input
              id="aura-user-name"
              type="text"
              value={preferences.userName}
              onChange={(e) =>
                onChange({ ...preferences, userName: e.target.value })
              }
              placeholder="Enter your name (or tell Aura aloud)"
              className="w-full min-h-[44px] rounded-xl border border-white/[0.1] bg-white/[0.04] px-3.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400/50"
            />
          </div>

          {/* Permissions & Auto-Launch */}
          <div className="border-t border-white/[0.07] pt-4 space-y-3.5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-slate-100">
                  View &amp; remember call names
                </p>
                <p className="text-xs text-slate-400">
                  Allow Aura to view all saved contacts and favorites, remember spoken call names, and recall recent calls.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={preferences.rememberCallNames}
                onClick={() =>
                  onChange({
                    ...preferences,
                    rememberCallNames: !preferences.rememberCallNames,
                  })
                }
                className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                  preferences.rememberCallNames ? "bg-sky-500" : "bg-slate-700"
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 transform rounded-full bg-white transition-transform ${
                    preferences.rememberCallNames
                      ? "translate-x-6"
                      : "translate-x-1"
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-slate-100">
                  Direct auto-launch
                </p>
                <p className="text-xs text-slate-400">
                  Open phone dialer, messages, or apps immediately when matched.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={preferences.autoLaunch}
                onClick={() =>
                  onChange({
                    ...preferences,
                    autoLaunch: !preferences.autoLaunch,
                  })
                }
                className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                  preferences.autoLaunch ? "bg-sky-500" : "bg-slate-700"
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 transform rounded-full bg-white transition-transform ${
                    preferences.autoLaunch ? "translate-x-6" : "translate-x-1"
                  }`}
                />
              </button>
            </div>
          </div>

          {/* Favorite People & Contacts */}
          <div className="border-t border-white/[0.07] pt-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <UserPlus className="h-4 w-4 text-sky-400" />
                <h3 className="text-xs font-medium text-slate-300">
                  Saved contacts &amp; favorites ({preferences.contacts.length})
                </h3>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".vcf,.csv,.txt,text/vcard,text/x-vcard,text/csv"
                  onChange={handleFileImport}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[36px] px-3 flex items-center gap-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.1] text-slate-200 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                >
                  <FileUp className="h-3.5 w-3.5 text-sky-400" />
                  <span>Import .vcf / CSV</span>
                </button>

                {canPickContacts && (
                  <button
                    type="button"
                    onClick={handleImportContacts}
                    className="min-h-[36px] px-3 flex items-center gap-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/30 text-sky-300 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <ContactRound className="h-3.5 w-3.5" />
                    <span>Import from Phone</span>
                  </button>
                )}
              </div>
            </div>

            {pickerStatus && (
              <p className="text-xs text-sky-300">{pickerStatus}</p>
            )}

            <form onSubmit={handleAddContact} className="space-y-2">
              <div className="flex gap-2">
                <input
                  type="text"
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder="Person name (e.g. Mom)"
                  className="flex-1 min-h-[44px] rounded-xl border border-white/[0.1] bg-white/[0.04] px-3 text-xs sm:text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400/50"
                />
                <input
                  type="text"
                  value={callAlias}
                  onChange={(e) => setCallAlias(e.target.value)}
                  placeholder="Call alias (optional)"
                  className="w-2/5 min-h-[44px] rounded-xl border border-white/[0.1] bg-white/[0.04] px-3 text-xs sm:text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400/50"
                />
              </div>

              <div className="flex gap-2">
                <input
                  type="tel"
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                  placeholder="Phone number"
                  className="flex-1 min-h-[44px] rounded-xl border border-white/[0.1] bg-white/[0.04] px-3 text-xs sm:text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400/50"
                />
                <button
                  type="button"
                  onClick={() => setMarkFavorite((prev) => !prev)}
                  aria-label={
                    markFavorite ? "Marked as favorite" : "Mark as favorite"
                  }
                  aria-pressed={markFavorite}
                  className={`min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border transition-colors cursor-pointer shrink-0 ${
                    markFavorite
                      ? "bg-amber-500/15 border-amber-400/40 text-amber-300"
                      : "bg-white/[0.04] border-white/[0.1] text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <Star
                    className={`h-4 w-4 ${markFavorite ? "fill-current" : ""}`}
                  />
                </button>
                <button
                  type="submit"
                  aria-label="Add contact"
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 transition-colors cursor-pointer shrink-0"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            </form>

            {preferences.contacts.length > 5 && (
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="search"
                  value={contactSearch}
                  onChange={(e) => setContactSearch(e.target.value)}
                  placeholder={`Search ${preferences.contacts.length} saved contacts...`}
                  className="w-full min-h-[40px] rounded-xl border border-white/[0.08] bg-white/[0.03] pl-9 pr-3 text-xs sm:text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400/50"
                />
              </div>
            )}

            {sortedContacts.length === 0 ? (
              <p className="text-xs text-slate-400 leading-relaxed">
                {canPickContacts
                  ? "Tap Import .vcf / CSV (export from Contacts app), Import from Phone, add a person above, or tell Aura aloud to save a number."
                  : "Tap Import .vcf / CSV to load your full phonebook, add a person above, or tell Aura aloud (e.g. \"Save Mom's number 9876543210 as favorite\")."}
              </p>
            ) : visibleContacts.length === 0 ? (
              <p className="text-xs text-slate-400">
                No saved contacts match &ldquo;{contactSearch.trim()}&rdquo;.
              </p>
            ) : (
              <ul className="space-y-1.5">
                {visibleContacts.map((contact) => {
                  const dialDigits = contact.phone.replace(/[^\d+]/g, "");
                  return (
                    <li
                      key={contact.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2"
                    >
                      <button
                        type="button"
                        onClick={() => handleToggleFavorite(contact.id)}
                        aria-label={
                          contact.isFavorite
                            ? `Remove ${contact.name} from favorites`
                            : `Mark ${contact.name} as favorite`
                        }
                        className={`min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg transition-colors cursor-pointer shrink-0 ${
                          contact.isFavorite
                            ? "text-amber-300 hover:bg-white/[0.06]"
                            : "text-slate-500 hover:text-slate-300 hover:bg-white/[0.06]"
                        }`}
                      >
                        <Star
                          className={`h-4 w-4 ${
                            contact.isFavorite ? "fill-current" : ""
                          }`}
                        />
                      </button>

                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-slate-100 truncate">
                          {contact.name}
                          {contact.callName && (
                            <span className="text-xs text-slate-400 font-normal ml-1.5">
                              · {contact.callName}
                            </span>
                          )}
                        </p>
                        <p className="text-xs text-slate-400 font-mono-tabular truncate">
                          {contact.phone}
                        </p>
                      </div>

                      {dialDigits && (
                        <a
                          href={`tel:${dialDigits}`}
                          target="_top"
                          aria-label={`Call ${contact.name}`}
                          className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-sky-400 hover:bg-sky-500/15 transition-colors shrink-0"
                        >
                          <Phone className="h-4 w-4" />
                        </a>
                      )}

                      <button
                        type="button"
                        onClick={() => handleRemoveContact(contact.id)}
                        aria-label={`Remove ${contact.name}`}
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-300 hover:bg-white/[0.06] transition-colors cursor-pointer shrink-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Preferred default apps */}
          <div className="border-t border-white/[0.07] pt-4 space-y-3">
            <h3 className="text-xs font-medium text-slate-400">
              Preferred default apps
            </h3>

            <div className="flex items-center justify-between gap-3">
              <span className="text-sm text-slate-200">Messaging</span>
              <div className="flex items-center gap-1 rounded-xl bg-white/[0.04] p-1 border border-white/[0.07]">
                <button
                  type="button"
                  onClick={() =>
                    onChange({ ...preferences, preferredMessaging: "whatsapp" })
                  }
                  className={`min-h-[36px] px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    preferences.preferredMessaging === "whatsapp"
                      ? "bg-sky-500 text-slate-950"
                      : "text-slate-300 hover:text-slate-100"
                  }`}
                >
                  WhatsApp
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onChange({ ...preferences, preferredMessaging: "sms" })
                  }
                  className={`min-h-[36px] px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    preferences.preferredMessaging === "sms"
                      ? "bg-sky-500 text-slate-950"
                      : "text-slate-300 hover:text-slate-100"
                  }`}
                >
                  SMS
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3">
              <span className="text-sm text-slate-200">Music</span>
              <div className="flex items-center gap-1 rounded-xl bg-white/[0.04] p-1 border border-white/[0.07]">
                <button
                  type="button"
                  onClick={() =>
                    onChange({
                      ...preferences,
                      preferredMusic: "youtube_music",
                    })
                  }
                  className={`min-h-[36px] px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    preferences.preferredMusic === "youtube_music"
                      ? "bg-sky-500 text-slate-950"
                      : "text-slate-300 hover:text-slate-100"
                  }`}
                >
                  YT Music
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onChange({ ...preferences, preferredMusic: "spotify" })
                  }
                  className={`min-h-[36px] px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    preferences.preferredMusic === "spotify"
                      ? "bg-sky-500 text-slate-950"
                      : "text-slate-300 hover:text-slate-100"
                  }`}
                >
                  Spotify
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3">
              <span className="text-sm text-slate-200">Maps</span>
              <div className="flex items-center gap-1 rounded-xl bg-white/[0.04] p-1 border border-white/[0.07]">
                <button
                  type="button"
                  onClick={() =>
                    onChange({ ...preferences, preferredMaps: "google_maps" })
                  }
                  className={`min-h-[36px] px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    preferences.preferredMaps === "google_maps"
                      ? "bg-sky-500 text-slate-950"
                      : "text-slate-300 hover:text-slate-100"
                  }`}
                >
                  Google Maps
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onChange({ ...preferences, preferredMaps: "apple_maps" })
                  }
                  className={`min-h-[36px] px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    preferences.preferredMaps === "apple_maps"
                      ? "bg-sky-500 text-slate-950"
                      : "text-slate-300 hover:text-slate-100"
                  }`}
                >
                  Apple Maps
                </button>
              </div>
            </div>
          </div>

          {/* Device Persistent Storage Vault */}
          <div className="border-t border-white/[0.07] pt-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <HardDrive className="h-4 w-4 text-sky-400" />
                <h3 className="text-xs font-medium text-slate-300">
                  Device memory storage
                </h3>
              </div>
              {storageStats?.supported && !storageStats.persisted && (
                <button
                  type="button"
                  onClick={handleRequestPersist}
                  className="min-h-[36px] px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.1] text-xs font-medium text-slate-200 transition-colors cursor-pointer whitespace-nowrap"
                >
                  Lock Persistent Storage
                </button>
              )}
            </div>

            <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] px-3.5 py-2.5 text-xs text-slate-300 space-y-1">
              {storageStats?.supported ? (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-400">Browser quota</span>
                    <span className="font-mono-tabular text-slate-100">
                      {formatBytes(storageStats.usageBytes)} used ·{" "}
                      {formatBytes(storageStats.quotaBytes)} available
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400">
                    {storageStats.persisted
                      ? "Persistent IndexedDB vault is locked against automatic browser cleanup."
                      : "Stored locally in IndexedDB. Browser grants storage dynamically based on your device's free space."}
                  </p>
                </>
              ) : (
                <p className="text-[11px] text-slate-400">
                  Stored locally in your browser&apos;s persistent profile storage.
                </p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
