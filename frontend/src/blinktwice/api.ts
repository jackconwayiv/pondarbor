import type {
  BlinkTwiceAction,
  BlinkTwiceCategory,
  BlinkTwiceCreateResponse,
  BlinkTwiceFullLifetimeStats,
  BlinkTwiceJoinResponse,
  BlinkTwiceMySessionsResponse,
  BlinkTwicePendingCount,
  BlinkTwicePromptAdmin,
  BlinkTwiceResumeHostResponse,
  BlinkTwiceReviewStatus,
  BlinkTwiceSessionState,
  BlinkTwiceWordAdmin,
} from "./types";

/** GET session returned 404 (room code not in this environment's database). */
export class BlinkTwiceRoomNotFoundError extends Error {
  constructor() {
    super("Room code not found. Check the 4-letter code and try again.");
    this.name = "BlinkTwiceRoomNotFoundError";
  }
}

/** Hand GET rejected the saved player token (seat gone or token stale). */
export class BlinkTwiceSeatNotFoundError extends Error {
  constructor() {
    super("Your seat in this room could not be found. Rejoin from the Blink Twice page.");
    this.name = "BlinkTwiceSeatNotFoundError";
  }
}

export const BLINKTWICE_LIST_FILTERS = ["all", "active", "inactive", "rejected"] as const;
export type BlinkTwiceListFilter = (typeof BLINKTWICE_LIST_FILTERS)[number];

export const BLINKTWICE_LIST_FILTER_LABELS: Record<BlinkTwiceListFilter, string> = {
  all: "All",
  active: "Active only",
  inactive: "Inactive only",
  rejected: "Rejected only",
};

const PLAYER_TOKEN_PREFIX = "blinktwice.playerToken:";
const HOST_TOKEN_PREFIX = "blinktwice.hostToken:";
const PLAYER_TOKEN_HEADER = "X-Blinktwice-Player-Token";
const HOST_TOKEN_HEADER = "X-Blinktwice-Host-Token";

function apiBase(): string {
  return import.meta.env.VITE_API_BASE_URL ?? "";
}

function sessionUrl(code: string, suffix = ""): string {
  return `${apiBase()}/api/v1/blinktwice/sessions/${code.toUpperCase()}/${suffix}`;
}

function jsonHeaders(accessToken?: string | null): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  return headers;
}

async function errorDetail(response: Response, fallback: string): Promise<string> {
  const text = await response.text();
  try {
    const body = JSON.parse(text) as Record<string, unknown>;
    if (typeof body.detail === "string" && body.detail.trim()) return body.detail.trim();
    for (const value of Object.values(body)) {
      if (Array.isArray(value) && typeof value[0] === "string") return value[0];
    }
  } catch {
    /* non-JSON body */
  }
  return fallback;
}

async function expectJson<T>(response: Response, fallback: string): Promise<T> {
  if (!response.ok) {
    throw new Error(await errorDetail(response, `${fallback} (${response.status})`));
  }
  return (await response.json()) as T;
}

// --- Tokens (sessionStorage, per tab) ---

export function savePlayerToken(code: string, token: string): void {
  sessionStorage.setItem(`${PLAYER_TOKEN_PREFIX}${code.toUpperCase()}`, token);
}

export function loadPlayerToken(code: string): string | null {
  return sessionStorage.getItem(`${PLAYER_TOKEN_PREFIX}${code.toUpperCase()}`);
}

export function clearPlayerToken(code: string): void {
  sessionStorage.removeItem(`${PLAYER_TOKEN_PREFIX}${code.toUpperCase()}`);
}

export function saveHostToken(code: string, token: string): void {
  sessionStorage.setItem(`${HOST_TOKEN_PREFIX}${code.toUpperCase()}`, token);
}

export function loadHostToken(code: string): string | null {
  return sessionStorage.getItem(`${HOST_TOKEN_PREFIX}${code.toUpperCase()}`);
}

export function clearHostToken(code: string): void {
  sessionStorage.removeItem(`${HOST_TOKEN_PREFIX}${code.toUpperCase()}`);
}

/** Room codes with a player token saved in this tab. */
export function listStoredBlinkTwicePlayerCodes(): string[] {
  const codes: string[] = [];
  for (let i = 0; i < sessionStorage.length; i++) {
    const key = sessionStorage.key(i);
    if (!key?.startsWith(PLAYER_TOKEN_PREFIX)) continue;
    const code = key.slice(PLAYER_TOKEN_PREFIX.length).trim().toUpperCase();
    if (code.length === 4) codes.push(code);
  }
  return codes;
}

// --- Sessions ---

export async function createBlinkTwiceSession(
  accessToken: string,
  payload: {
    display_name?: string;
    round_count?: number;
    tiles_per_round?: number;
    is_exhibition?: boolean;
    tv_hosted?: boolean;
  } = {},
): Promise<BlinkTwiceCreateResponse> {
  const response = await fetch(`${apiBase()}/api/v1/blinktwice/sessions/`, {
    method: "POST",
    headers: jsonHeaders(accessToken),
    credentials: "omit",
    body: JSON.stringify(payload),
  });
  return expectJson(response, "Failed to create game");
}

export async function fetchMyBlinkTwiceSessions(
  accessToken: string,
): Promise<BlinkTwiceMySessionsResponse> {
  const response = await fetch(`${apiBase()}/api/v1/blinktwice/sessions/mine/`, {
    headers: jsonHeaders(accessToken),
    credentials: "omit",
  });
  return expectJson(response, "Failed to load your games");
}

export async function fetchBlinkTwiceLifetimeStats(
  accessToken: string,
): Promise<BlinkTwiceFullLifetimeStats> {
  const response = await fetch(`${apiBase()}/api/v1/blinktwice/lifetime-stats/`, {
    headers: jsonHeaders(accessToken),
    credentials: "omit",
  });
  if (response.status === 401 || response.status === 403) {
    throw new Error("Sign in to view lifetime stats.");
  }
  return expectJson(response, "Failed to load lifetime stats");
}

/** Room owner only: re-issues host + seat secrets (e.g. after sessionStorage was cleared). */
export async function resumeBlinkTwiceHost(
  accessToken: string,
  code: string,
): Promise<BlinkTwiceResumeHostResponse> {
  const response = await fetch(sessionUrl(code, "resume-host/"), {
    method: "POST",
    headers: jsonHeaders(accessToken),
    credentials: "omit",
  });
  return expectJson(response, "Failed to resume this room");
}

export async function rejoinBlinkTwiceSession(
  code: string,
  accessToken: string,
): Promise<BlinkTwiceJoinResponse | null> {
  const response = await fetch(sessionUrl(code, "rejoin/"), {
    method: "POST",
    headers: jsonHeaders(accessToken),
    credentials: "omit",
  });
  if (response.status === 404) return null;
  if (response.status === 401 || response.status === 403) return null;
  return expectJson(response, "Failed to rejoin this game");
}

export async function joinBlinkTwiceSession(
  code: string,
  displayName: string,
  accessToken: string | null,
): Promise<BlinkTwiceJoinResponse> {
  const response = await fetch(sessionUrl(code, "join/"), {
    method: "POST",
    headers: jsonHeaders(accessToken),
    credentials: "omit",
    body: JSON.stringify({ display_name: displayName }),
  });
  if (response.status === 404) throw new BlinkTwiceRoomNotFoundError();
  return expectJson(response, "Failed to join game");
}

/** Public lobby/session state (no private holdings). Null on 304. TV view includes the current reader note. */
export async function fetchBlinkTwiceSession(
  code: string,
  since?: number,
  opts?: { view?: "tv" },
): Promise<BlinkTwiceSessionState | null> {
  const params = new URLSearchParams();
  if (typeof since === "number") params.set("since", String(since));
  if (opts?.view === "tv") params.set("view", "tv");
  const query = params.toString() ? `?${params}` : "";
  const response = await fetch(`${sessionUrl(code)}${query}`, { cache: "no-store" });
  if (response.status === 304) return null;
  if (response.status === 404) throw new BlinkTwiceRoomNotFoundError();
  return expectJson(response, "Failed to fetch session");
}

/** Session state plus `state.you` for the seat. Null on 304. */
export async function fetchBlinkTwiceHand(
  code: string,
  playerToken: string,
  since?: number,
): Promise<BlinkTwiceSessionState | null> {
  const query = typeof since === "number" ? `?since=${since}` : "";
  const response = await fetch(`${sessionUrl(code, "hand/")}${query}`, {
    cache: "no-store",
    headers: { [PLAYER_TOKEN_HEADER]: playerToken },
  });
  if (response.status === 304) return null;
  if (response.status === 404) throw new BlinkTwiceRoomNotFoundError();
  if (response.status === 403) throw new BlinkTwiceSeatNotFoundError();
  return expectJson(response, "Failed to fetch your hand");
}

export async function postBlinkTwiceAction(
  code: string,
  action: BlinkTwiceAction,
  opts: { playerToken?: string | null; hostToken?: string | null },
): Promise<BlinkTwiceSessionState> {
  const headers = jsonHeaders();
  if (opts.playerToken) headers[PLAYER_TOKEN_HEADER] = opts.playerToken;
  if (opts.hostToken) headers[HOST_TOKEN_HEADER] = opts.hostToken;
  const response = await fetch(sessionUrl(code, "action/"), {
    method: "POST",
    headers,
    body: JSON.stringify(action),
  });
  return expectJson(response, "Action failed");
}

// --- Staff admin ---

function adminUrl(path: string, params?: URLSearchParams): string {
  const qs = params?.toString();
  return `${apiBase()}/api/v1/blinktwice/${path}${qs ? `?${qs}` : ""}`;
}

export async function listBlinkTwiceWords(
  accessToken: string,
  opts: { q?: string; category?: BlinkTwiceCategory | ""; listFilter?: BlinkTwiceListFilter } = {},
): Promise<BlinkTwiceWordAdmin[]> {
  const params = new URLSearchParams();
  if (opts.q?.trim()) params.set("q", opts.q.trim());
  if (opts.category) params.set("category", opts.category);
  if (opts.listFilter && opts.listFilter !== "all") params.set("list_filter", opts.listFilter);
  const response = await fetch(adminUrl("words/", params), { headers: jsonHeaders(accessToken) });
  return expectJson(response, "Failed to list words");
}

export type BlinkTwiceWordPatch = Partial<{
  text: string;
  category: BlinkTwiceCategory;
  is_active: boolean;
  review_status: BlinkTwiceReviewStatus;
}>;

export async function createBlinkTwiceWord(
  accessToken: string,
  payload: { text: string; category: BlinkTwiceCategory; is_active?: boolean },
): Promise<BlinkTwiceWordAdmin> {
  const response = await fetch(adminUrl("words/"), {
    method: "POST",
    headers: jsonHeaders(accessToken),
    body: JSON.stringify(payload),
  });
  return expectJson(response, "Failed to add word");
}

export async function patchBlinkTwiceWord(
  accessToken: string,
  id: number,
  payload: BlinkTwiceWordPatch,
): Promise<BlinkTwiceWordAdmin> {
  const response = await fetch(adminUrl(`words/${id}/`), {
    method: "PATCH",
    headers: jsonHeaders(accessToken),
    body: JSON.stringify(payload),
  });
  return expectJson(response, "Failed to update word");
}

export async function deleteBlinkTwiceWord(accessToken: string, id: number): Promise<void> {
  const response = await fetch(adminUrl(`words/${id}/`), {
    method: "DELETE",
    headers: jsonHeaders(accessToken),
  });
  if (!response.ok) throw new Error(await errorDetail(response, "Failed to delete word"));
}

export type BlinkTwiceBulkError = { line: number; error: string };

async function bulkImport<T>(
  path: string,
  accessToken: string,
  body: Record<string, string>,
): Promise<T> {
  const response = await fetch(adminUrl(path), {
    method: "POST",
    headers: jsonHeaders(accessToken),
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const text = await response.text();
    let message = `Bulk import failed (${response.status})`;
    try {
      const j = JSON.parse(text) as { detail?: string; errors?: BlinkTwiceBulkError[] };
      if (j.errors?.length) {
        message = j.errors.map((e) => `Line ${e.line}: ${e.error}`).join("\n");
      } else if (j.detail) {
        message = j.detail;
      }
    } catch {
      /* non-JSON body */
    }
    throw new Error(message);
  }
  return (await response.json()) as T;
}

export function bulkImportBlinkTwiceWords(
  accessToken: string,
  text: string,
  category?: BlinkTwiceCategory | "",
): Promise<{ created_count: number; skipped: string[]; words: BlinkTwiceWordAdmin[] }> {
  return bulkImport("words/bulk-import/", accessToken, category ? { text, category } : { text });
}

export async function listBlinkTwicePrompts(
  accessToken: string,
  opts: { q?: string; listFilter?: BlinkTwiceListFilter } = {},
): Promise<BlinkTwicePromptAdmin[]> {
  const params = new URLSearchParams();
  if (opts.q?.trim()) params.set("q", opts.q.trim());
  if (opts.listFilter && opts.listFilter !== "all") params.set("list_filter", opts.listFilter);
  const response = await fetch(adminUrl("prompts/", params), { headers: jsonHeaders(accessToken) });
  return expectJson(response, "Failed to list prompts");
}

export type BlinkTwicePromptPatch = Partial<{
  text: string;
  is_active: boolean;
  review_status: BlinkTwiceReviewStatus;
}>;

export async function createBlinkTwicePrompt(
  accessToken: string,
  payload: { text: string; is_active?: boolean },
): Promise<BlinkTwicePromptAdmin> {
  const response = await fetch(adminUrl("prompts/"), {
    method: "POST",
    headers: jsonHeaders(accessToken),
    body: JSON.stringify(payload),
  });
  return expectJson(response, "Failed to add prompt");
}

export async function patchBlinkTwicePrompt(
  accessToken: string,
  id: number,
  payload: BlinkTwicePromptPatch,
): Promise<BlinkTwicePromptAdmin> {
  const response = await fetch(adminUrl(`prompts/${id}/`), {
    method: "PATCH",
    headers: jsonHeaders(accessToken),
    body: JSON.stringify(payload),
  });
  return expectJson(response, "Failed to update prompt");
}

export async function deleteBlinkTwicePrompt(accessToken: string, id: number): Promise<void> {
  const response = await fetch(adminUrl(`prompts/${id}/`), {
    method: "DELETE",
    headers: jsonHeaders(accessToken),
  });
  if (!response.ok) throw new Error(await errorDetail(response, "Failed to delete prompt"));
}

export function bulkImportBlinkTwicePrompts(
  accessToken: string,
  text: string,
): Promise<{ created_count: number; skipped: string[]; prompts: BlinkTwicePromptAdmin[] }> {
  return bulkImport("prompts/bulk-import/", accessToken, { text });
}

/** Staff: approve (activates) or reject (deactivates) a pending proposal. */
export function blinkTwiceReviewPatch(approve: boolean): { review_status: BlinkTwiceReviewStatus; is_active: boolean } {
  return approve
    ? { review_status: "approved", is_active: true }
    : { review_status: "rejected", is_active: false };
}

export async function fetchBlinkTwicePendingCount(accessToken: string): Promise<BlinkTwicePendingCount> {
  const response = await fetch(adminUrl("pending-count/"), { headers: jsonHeaders(accessToken) });
  return expectJson(response, "Failed to load pending count");
}

// --- Member proposals (requires one completed game) ---

export async function proposeBlinkTwiceWord(
  accessToken: string,
  payload: { text: string; category: BlinkTwiceCategory },
): Promise<BlinkTwiceWordAdmin> {
  const response = await fetch(adminUrl("words/propose/"), {
    method: "POST",
    headers: jsonHeaders(accessToken),
    body: JSON.stringify(payload),
  });
  return expectJson(response, "Failed to submit word");
}

export async function proposeBlinkTwicePrompt(
  accessToken: string,
  payload: { text: string },
): Promise<BlinkTwicePromptAdmin> {
  const response = await fetch(adminUrl("prompts/propose/"), {
    method: "POST",
    headers: jsonHeaders(accessToken),
    body: JSON.stringify(payload),
  });
  return expectJson(response, "Failed to submit prompt");
}
