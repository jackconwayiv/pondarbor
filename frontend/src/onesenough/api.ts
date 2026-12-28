import type {
  OnesEnoughAction,
  OnesEnoughCreateResponse,
  OnesEnoughFullLifetimeStats,
  OnesEnoughJoinResponse,
  OnesEnoughMarqueeAdmin,
  OnesEnoughMySessionsResponse,
  OnesEnoughPendingCount,
  OnesEnoughResumeHostResponse,
  OnesEnoughReviewStatus,
  OnesEnoughSecretWordAdmin,
  OnesEnoughSessionState,
  OnesEnoughSuggestAxis,
  OnesEnoughSuggestPair,
} from "./types";

export class OnesEnoughRoomNotFoundError extends Error {
  constructor() {
    super("Room code not found. Check the 4-letter code and try again.");
    this.name = "OnesEnoughRoomNotFoundError";
  }
}

export class OnesEnoughSeatNotFoundError extends Error {
  constructor() {
    super("Your seat in this room could not be found. Rejoin from the One's Enough page.");
    this.name = "OnesEnoughSeatNotFoundError";
  }
}

export const ONESENOUGH_LIST_FILTERS = ["all", "active", "inactive", "rejected"] as const;
export type OnesEnoughListFilter = (typeof ONESENOUGH_LIST_FILTERS)[number];

export const ONESENOUGH_LIST_FILTER_LABELS: Record<OnesEnoughListFilter, string> = {
  all: "All",
  active: "Active only",
  inactive: "Inactive only",
  rejected: "Rejected only",
};

const PLAYER_TOKEN_PREFIX = "onesenough.playerToken:";
const HOST_TOKEN_PREFIX = "onesenough.hostToken:";
const PLAYER_TOKEN_HEADER = "X-Onesenough-Player-Token";
const HOST_TOKEN_HEADER = "X-Onesenough-Host-Token";

function apiBase(): string {
  return import.meta.env.VITE_API_BASE_URL ?? "";
}

function sessionUrl(code: string, suffix = ""): string {
  return `${apiBase()}/api/v1/onesenough/sessions/${code.toUpperCase()}/${suffix}`;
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
    /* non-JSON */
  }
  return fallback;
}

async function expectJson<T>(response: Response, fallback: string): Promise<T> {
  if (!response.ok) {
    throw new Error(await errorDetail(response, `${fallback} (${response.status})`));
  }
  return (await response.json()) as T;
}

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

export function listStoredOnesEnoughPlayerCodes(): string[] {
  const codes: string[] = [];
  for (let i = 0; i < sessionStorage.length; i++) {
    const key = sessionStorage.key(i);
    if (!key?.startsWith(PLAYER_TOKEN_PREFIX)) continue;
    const code = key.slice(PLAYER_TOKEN_PREFIX.length).trim().toUpperCase();
    if (code.length === 4) codes.push(code);
  }
  return codes;
}

export async function createOnesEnoughSession(
  accessToken: string,
  payload: { display_name?: string; tv_hosted?: boolean } = {},
): Promise<OnesEnoughCreateResponse> {
  const response = await fetch(`${apiBase()}/api/v1/onesenough/sessions/`, {
    method: "POST",
    headers: jsonHeaders(accessToken),
    credentials: "omit",
    body: JSON.stringify(payload),
  });
  return expectJson(response, "Failed to create game");
}

export async function fetchMyOnesEnoughSessions(
  accessToken: string,
): Promise<OnesEnoughMySessionsResponse> {
  const response = await fetch(`${apiBase()}/api/v1/onesenough/sessions/mine/`, {
    headers: jsonHeaders(accessToken),
    credentials: "omit",
  });
  return expectJson(response, "Failed to load your games");
}

export async function fetchOnesEnoughLifetimeStats(
  accessToken: string,
): Promise<OnesEnoughFullLifetimeStats> {
  const response = await fetch(`${apiBase()}/api/v1/onesenough/lifetime-stats/`, {
    headers: jsonHeaders(accessToken),
    credentials: "omit",
  });
  if (response.status === 401 || response.status === 403) {
    throw new Error("Sign in to view lifetime stats.");
  }
  return expectJson(response, "Failed to load lifetime stats");
}

export async function resumeOnesEnoughHost(
  accessToken: string,
  code: string,
): Promise<OnesEnoughResumeHostResponse> {
  const response = await fetch(sessionUrl(code, "resume-host/"), {
    method: "POST",
    headers: jsonHeaders(accessToken),
    credentials: "omit",
  });
  return expectJson(response, "Failed to resume this room");
}

export async function rejoinOnesEnoughSession(
  code: string,
  accessToken: string,
): Promise<OnesEnoughJoinResponse | null> {
  const response = await fetch(sessionUrl(code, "rejoin/"), {
    method: "POST",
    headers: jsonHeaders(accessToken),
    credentials: "omit",
  });
  if (response.status === 404) return null;
  if (response.status === 401 || response.status === 403) return null;
  return expectJson(response, "Failed to rejoin this game");
}

export async function joinOnesEnoughSession(
  code: string,
  displayName: string,
  accessToken: string | null,
): Promise<OnesEnoughJoinResponse> {
  const response = await fetch(sessionUrl(code, "join/"), {
    method: "POST",
    headers: jsonHeaders(accessToken),
    credentials: "omit",
    body: JSON.stringify({ display_name: displayName }),
  });
  if (response.status === 404) throw new OnesEnoughRoomNotFoundError();
  return expectJson(response, "Failed to join game");
}

export async function fetchOnesEnoughSession(
  code: string,
  since?: number,
): Promise<OnesEnoughSessionState | null> {
  const query = typeof since === "number" ? `?since=${since}` : "";
  const response = await fetch(`${sessionUrl(code)}${query}`, { cache: "no-store" });
  if (response.status === 304) return null;
  if (response.status === 404) throw new OnesEnoughRoomNotFoundError();
  return expectJson(response, "Failed to fetch session");
}

export async function fetchOnesEnoughHand(
  code: string,
  playerToken: string,
  since?: number,
): Promise<OnesEnoughSessionState | null> {
  const query = typeof since === "number" ? `?since=${since}` : "";
  const response = await fetch(`${sessionUrl(code, "hand/")}${query}`, {
    cache: "no-store",
    headers: { [PLAYER_TOKEN_HEADER]: playerToken },
  });
  if (response.status === 304) return null;
  if (response.status === 404) throw new OnesEnoughRoomNotFoundError();
  if (response.status === 403) throw new OnesEnoughSeatNotFoundError();
  return expectJson(response, "Failed to fetch your hand");
}

export async function postOnesEnoughAction(
  code: string,
  action: OnesEnoughAction,
  opts: { playerToken?: string | null; hostToken?: string | null },
): Promise<OnesEnoughSessionState> {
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

function adminUrl(path: string, params?: URLSearchParams): string {
  const qs = params?.toString();
  return `${apiBase()}/api/v1/onesenough/${path}${qs ? `?${qs}` : ""}`;
}

export async function listOnesEnoughSecretWords(
  accessToken: string,
  opts: { q?: string; listFilter?: OnesEnoughListFilter } = {},
): Promise<OnesEnoughSecretWordAdmin[]> {
  const params = new URLSearchParams();
  if (opts.q?.trim()) params.set("q", opts.q.trim());
  if (opts.listFilter && opts.listFilter !== "all") params.set("list_filter", opts.listFilter);
  const response = await fetch(adminUrl("secret-words/", params), {
    headers: jsonHeaders(accessToken),
  });
  return expectJson(response, "Failed to list secret words");
}

export type OnesEnoughWordPatch = Partial<{
  text: string;
  is_active: boolean;
  review_status: OnesEnoughReviewStatus;
}>;

export async function createOnesEnoughSecretWord(
  accessToken: string,
  payload: { text: string; is_active?: boolean },
): Promise<OnesEnoughSecretWordAdmin> {
  const response = await fetch(adminUrl("secret-words/"), {
    method: "POST",
    headers: jsonHeaders(accessToken),
    body: JSON.stringify(payload),
  });
  return expectJson(response, "Failed to add secret word");
}

export async function patchOnesEnoughSecretWord(
  accessToken: string,
  id: number,
  payload: OnesEnoughWordPatch,
): Promise<OnesEnoughSecretWordAdmin> {
  const response = await fetch(adminUrl(`secret-words/${id}/`), {
    method: "PATCH",
    headers: jsonHeaders(accessToken),
    body: JSON.stringify(payload),
  });
  return expectJson(response, "Failed to update secret word");
}

export async function deleteOnesEnoughSecretWord(accessToken: string, id: number): Promise<void> {
  const response = await fetch(adminUrl(`secret-words/${id}/`), {
    method: "DELETE",
    headers: jsonHeaders(accessToken),
  });
  if (!response.ok) throw new Error(await errorDetail(response, "Failed to delete secret word"));
}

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
    throw new Error(await errorDetail(response, `Bulk import failed (${response.status})`));
  }
  return (await response.json()) as T;
}

export function bulkImportOnesEnoughSecretWords(
  accessToken: string,
  text: string,
): Promise<{
  created_count: number;
  skipped_count: number;
  skipped: string[];
  words: OnesEnoughSecretWordAdmin[];
}> {
  return bulkImport("secret-words/bulk-import/", accessToken, { text });
}

export async function listOnesEnoughMarquees(
  accessToken: string,
  opts: { q?: string; listFilter?: OnesEnoughListFilter } = {},
): Promise<OnesEnoughMarqueeAdmin[]> {
  const params = new URLSearchParams();
  if (opts.q?.trim()) params.set("q", opts.q.trim());
  if (opts.listFilter && opts.listFilter !== "all") params.set("list_filter", opts.listFilter);
  const response = await fetch(adminUrl("marquees/", params), {
    headers: jsonHeaders(accessToken),
  });
  return expectJson(response, "Failed to list marquees");
}

export async function createOnesEnoughMarquee(
  accessToken: string,
  payload: { text: string; is_active?: boolean },
): Promise<OnesEnoughMarqueeAdmin> {
  const response = await fetch(adminUrl("marquees/"), {
    method: "POST",
    headers: jsonHeaders(accessToken),
    body: JSON.stringify(payload),
  });
  return expectJson(response, "Failed to add marquee");
}

export async function patchOnesEnoughMarquee(
  accessToken: string,
  id: number,
  payload: OnesEnoughWordPatch,
): Promise<OnesEnoughMarqueeAdmin> {
  const response = await fetch(adminUrl(`marquees/${id}/`), {
    method: "PATCH",
    headers: jsonHeaders(accessToken),
    body: JSON.stringify(payload),
  });
  return expectJson(response, "Failed to update marquee");
}

export async function deleteOnesEnoughMarquee(accessToken: string, id: number): Promise<void> {
  const response = await fetch(adminUrl(`marquees/${id}/`), {
    method: "DELETE",
    headers: jsonHeaders(accessToken),
  });
  if (!response.ok) throw new Error(await errorDetail(response, "Failed to delete marquee"));
}

export function bulkImportOnesEnoughMarquees(
  accessToken: string,
  text: string,
): Promise<{
  created_count: number;
  skipped_count: number;
  skipped: string[];
  marquees: OnesEnoughMarqueeAdmin[];
}> {
  return bulkImport("marquees/bulk-import/", accessToken, { text });
}

export async function listOnesEnoughSuggestAxes(
  accessToken: string,
): Promise<OnesEnoughSuggestAxis[]> {
  const response = await fetch(adminUrl("suggest-axes/"), {
    headers: jsonHeaders(accessToken),
  });
  return expectJson(response, "Failed to list suggest categories");
}

export async function createOnesEnoughSuggestAxis(
  accessToken: string,
  payload: { axis: "a" | "b"; label: string },
): Promise<OnesEnoughSuggestAxis> {
  const response = await fetch(adminUrl("suggest-axes/"), {
    method: "POST",
    headers: jsonHeaders(accessToken),
    body: JSON.stringify(payload),
  });
  return expectJson(response, "Failed to add category");
}

export async function patchOnesEnoughSuggestAxis(
  accessToken: string,
  id: number,
  payload: Partial<{ axis: "a" | "b"; label: string }>,
): Promise<OnesEnoughSuggestAxis> {
  const response = await fetch(adminUrl(`suggest-axes/${id}/`), {
    method: "PATCH",
    headers: jsonHeaders(accessToken),
    body: JSON.stringify(payload),
  });
  return expectJson(response, "Failed to update category");
}

export async function deleteOnesEnoughSuggestAxis(accessToken: string, id: number): Promise<void> {
  const response = await fetch(adminUrl(`suggest-axes/${id}/`), {
    method: "DELETE",
    headers: jsonHeaders(accessToken),
  });
  if (!response.ok) throw new Error(await errorDetail(response, "Failed to delete category"));
}

export async function fetchOnesEnoughSuggestPair(
  accessToken: string,
): Promise<OnesEnoughSuggestPair> {
  const response = await fetch(adminUrl("suggest-axes/pair/"), {
    headers: jsonHeaders(accessToken),
  });
  return expectJson(response, "Failed to load suggest prompt");
}

export async function proposeOnesEnoughSecretWordInGame(
  accessToken: string,
  payload: { text: string },
): Promise<OnesEnoughSecretWordAdmin> {
  const response = await fetch(adminUrl("secret-words/propose-in-game/"), {
    method: "POST",
    headers: jsonHeaders(accessToken),
    body: JSON.stringify(payload),
  });
  return expectJson(response, "Failed to submit secret word");
}

export function onesEnoughReviewPatch(approve: boolean): {
  review_status: OnesEnoughReviewStatus;
  is_active: boolean;
} {
  return approve
    ? { review_status: "approved", is_active: true }
    : { review_status: "rejected", is_active: false };
}

export async function fetchOnesEnoughPendingCount(
  accessToken: string,
): Promise<OnesEnoughPendingCount> {
  const response = await fetch(adminUrl("pending-count/"), {
    headers: jsonHeaders(accessToken),
  });
  return expectJson(response, "Failed to load pending count");
}

export async function proposeOnesEnoughSecretWord(
  accessToken: string,
  payload: { text: string },
): Promise<OnesEnoughSecretWordAdmin> {
  const response = await fetch(adminUrl("secret-words/propose/"), {
    method: "POST",
    headers: jsonHeaders(accessToken),
    body: JSON.stringify(payload),
  });
  return expectJson(response, "Failed to submit secret word");
}
