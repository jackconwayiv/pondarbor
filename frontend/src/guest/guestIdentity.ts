const GUEST_STORAGE_KEY = "pondarbor.guest-identity";
export const GUEST_TOKEN_HEADER = "X-Pondarbor-Guest-Token";

type GuestIdentityCache = {
  secret: string;
  displayName: string;
};

function apiBase(): string {
  return import.meta.env.VITE_API_BASE_URL ?? "";
}

function readCache(): GuestIdentityCache | null {
  try {
    const raw = localStorage.getItem(GUEST_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GuestIdentityCache>;
    if (typeof parsed.secret !== "string" || !parsed.secret.trim()) return null;
    return {
      secret: parsed.secret.trim(),
      displayName: typeof parsed.displayName === "string" ? parsed.displayName : "",
    };
  } catch {
    return null;
  }
}

function writeCache(cache: GuestIdentityCache): void {
  localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(cache));
}

export function loadGuestSecret(): string | null {
  return readCache()?.secret ?? null;
}

export function loadGuestDisplayName(): string {
  return readCache()?.displayName ?? "";
}

export function saveGuestSecret(secret: string, displayName?: string): void {
  const trimmed = secret.trim();
  if (!trimmed) return;
  const prev = readCache();
  writeCache({
    secret: trimmed,
    displayName: displayName ?? prev?.displayName ?? "",
  });
}

function guestDisplayNameFromBody(body: Record<string, unknown>): string | undefined {
  if (typeof body.display_name === "string" && body.display_name.trim()) {
    return body.display_name.trim();
  }
  const player = body.player;
  if (player && typeof player === "object") {
    const name = (player as { display_name?: unknown }).display_name;
    if (typeof name === "string" && name.trim()) return name.trim();
  }
  return undefined;
}

export function rememberGuestSecretFromBody(body: unknown): void {
  if (!body || typeof body !== "object") return;
  const record = body as Record<string, unknown>;
  const secret = record.guest_secret;
  const displayName = guestDisplayNameFromBody(record);
  if (typeof secret === "string" && secret.trim()) {
    saveGuestSecret(secret, displayName);
    return;
  }
  if (displayName && loadGuestSecret()) {
    saveGuestSecret(loadGuestSecret() as string, displayName);
  }
}

export function guestAuthHeaders(): Record<string, string> {
  const secret = loadGuestSecret();
  return secret ? { [GUEST_TOKEN_HEADER]: secret } : {};
}

let ensurePromise: Promise<string> | null = null;

export async function ensureGuestIdentity(): Promise<string> {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      const existing = loadGuestSecret();
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (existing) headers[GUEST_TOKEN_HEADER] = existing;
      const response = await fetch(`${apiBase()}/api/v1/guests/ensure/`, {
        method: "POST",
        headers,
        credentials: "omit",
        body: JSON.stringify({}),
      });
      if (!response.ok) {
        throw new Error("Could not start a guest session.");
      }
      const body = (await response.json()) as {
        guest_secret?: string;
        display_name?: string;
      };
      const secret = (body.guest_secret || existing || "").trim();
      if (!secret) {
        throw new Error("Could not start a guest session.");
      }
      saveGuestSecret(secret, typeof body.display_name === "string" ? body.display_name : undefined);
      return secret;
    })().catch((err) => {
      ensurePromise = null;
      throw err;
    });
  }
  return ensurePromise;
}

export async function guestFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  try {
    await ensureGuestIdentity();
  } catch {
    /* Game calls can still mint a guest identity on join. */
  }
  const headers = new Headers(init.headers);
  const secret = loadGuestSecret();
  if (secret && !headers.has(GUEST_TOKEN_HEADER)) {
    headers.set(GUEST_TOKEN_HEADER, secret);
  }
  const response = await fetch(input, { ...init, headers, credentials: init.credentials ?? "omit" });
  try {
    const clone = response.clone();
    const contentType = clone.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      rememberGuestSecretFromBody(await clone.json());
    }
  } catch {
    /* ignore non-JSON or empty bodies */
  }
  return response;
}
