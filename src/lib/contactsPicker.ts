export interface PickedContact {
  name: string;
  phone: string;
}

interface BrowserContactRecord {
  name?: string[];
  tel?: string[];
}

interface BrowserContactsManager {
  select(
    properties: Array<"name" | "tel">,
    options?: { multiple?: boolean }
  ): Promise<BrowserContactRecord[]>;
}

export function isContactPickerSupported(): boolean {
  if (typeof navigator === "undefined") return false;
  const maybeContacts = (
    navigator as unknown as { contacts?: BrowserContactsManager }
  ).contacts;
  return typeof maybeContacts?.select === "function";
}

export async function pickPhoneContacts(): Promise<PickedContact[]> {
  if (!isContactPickerSupported()) {
    throw new Error(
      "Phone contact picker is supported in Chrome on Android."
    );
  }

  const manager = (
    navigator as unknown as { contacts: BrowserContactsManager }
  ).contacts;
  const records = await manager.select(["name", "tel"], { multiple: true });

  const picked: PickedContact[] = [];
  for (const record of records) {
    const name = record.name?.[0]?.trim();
    const phone = record.tel?.[0]?.trim();
    if (name && phone) {
      picked.push({ name, phone });
    }
  }
  return picked;
}
