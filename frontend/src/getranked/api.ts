import type {
  GetRankedAction,
  GetRankedCreateResponse,
  GetRankedJoinResponse,
  GetRankedLifetimeCounters,
  GetRankedMySessionsResponse,
  GetRankedPendingCount,
  GetRankedResumeHostResponse,
  GetRankedReviewStatus,
  GetRankedSessionState,
  GetRankedStandardMode,
  GetRankedTopicAdmin,
} from "./types";

export class GetRankedRoomNotFoundError extends Error {
  constructor() {
    super("Room code not found. Check the 4-letter code and try again.");
    this.name = "GetRankedRoomNotFoundError";
  }
}

export class GetRankedSeatNotFoundError extends Error {
  constructor() {
    super("Your seat in this room could not be found. Rejoin from the Get Ranked! page.");
    this.name = "GetRankedSeatNotFoundError";
  }
}

export const GETRANKED_LIST_FILTERS = ["all", "active", "inactive", "pending", "rejected"] as const;
export type GetRankedListFilter = (typeof GETRANKED_LIST_FILTERS)[number];

export const GETRANKED_LIST_FILTER_LABELS: Record<GetRankedListFilter, string> = {
  all: "All",
  active: "Active only",
  inactive: "Inactive only",
  pending: "Pending only",
  rejected: "Rejected only",
};

const PLAYER_TOKEN_PREFIX = "getranked.playerToken:";
const HOST_TOKEN_PREFIX = "getranked.hostToken:";
const PLAYER_TOKEN_HEADER = "X-Getranked-Player-Token";
const HOST_TOKEN_HEADER = "X-Getranked-Host-Token";

function apiBase(): string {
  return import.meta.env.VITE_API_BASE_URL ?? "";
}

function sessionUrl(code: string, suffix = ""): string {
  return `${apiBase()}/api/v1/getranked/sessions/${code.toUpperCase()}/${suffix}`;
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

export function listStoredGetRankedPlayerCodes(): string[] {
  const codes: string[] = [];
  for (let i = 0; i < sessionStorage.length; i++) {
    const key = sessionStorage.key(i);
    if (!key?.startsWith(PLAYER_TOKEN_PREFIX)) continue;
    const code = key.slice(PLAYER_TOKEN_PREFIX.length).trim().toUpperCase();
    if (code.length === 4) codes.push(code);
  }
  return codes;
}

export async function createGetRankedSession(
  accessToken: string,
  payload: {
    display_name?: string;
    mode?: GetRankedStandardMode;
    rounds_per_player?: number;
    tv_hosted?: boolean;
  } = {},
): Promise<GetRankedCreateResponse> {
  const response = await fetch(`${apiBase()}/api/v1/getranked/sessions/`, {
    method: "POST",
    headers: jsonHeaders(accessToken),
    credentials: "omit",
    body: JSON.stringify(payload),
  });
  return expectJson(response, "Failed to create game");
}

export async function fetchMyGetRankedSessions(
  accessToken: string,
): Promise<GetRankedMySessionsResponse> {
  const response = await fetch(`${apiBase()}/api/v1/getranked/sessions/mine/`, {
    headers: jsonHeaders(accessToken),
    credentials: "omit",
  });
  return expectJson(response, "Failed to load your games");
}

export async function fetchGetRankedLifetimeStats(
  accessToken: string,
): Promise<GetRankedLifetimeCounters> {
  const response = await fetch(`${apiBase()}/api/v1/getranked/lifetime-stats/`, {
    headers: jsonHeaders(accessToken),
    credentials: "omit",
  });
  if (response.status === 401 || response.status === 403) {
    throw new Error("Sign in to view lifetime stats.");
  }
  return expectJson(response, "Failed to load lifetime stats");
}

export async function resumeGetRankedHost(
  accessToken: string,
  code: string,
): Promise<GetRankedResumeHostResponse> {
  const response = await fetch(sessionUrl(code, "resume-host/"), {
    method: "POST",
    headers: jsonHeaders(accessToken),
    credentials: "omit",
  });
  return expectJson(response, "Failed to resume this room");
}

export async function rejoinGetRankedSession(
  code: string,
  accessToken: string,
): Promise<GetRankedJoinResponse | null> {
  const response = await fetch(sessionUrl(code, "rejoin/"), {
    method: "POST",
    headers: jsonHeaders(accessToken),
    credentials: "omit",
  });
  if (response.status === 404) return null;
  if (response.status === 401 || response.status === 403) return null;
  return expectJson(response, "Failed to rejoin this game");
}

export async function joinGetRankedSession(
  code: string,
  displayName: string,
  accessToken: string | null,
): Promise<GetRankedJoinResponse> {
  const response = await fetch(sessionUrl(code, "join/"), {
    method: "POST",
    headers: jsonHeaders(accessToken),
    credentials: "omit",
    body: JSON.stringify({ display_name: displayName }),
  });
  if (response.status === 404) throw new GetRankedRoomNotFoundError();
  return expectJson(response, "Failed to join game");
}

export async function fetchGetRankedSession(
  code: string,
  since?: number,
): Promise<GetRankedSessionState | null> {
  const query = typeof since === "number" ? `?since=${since}` : "";
  const response = await fetch(`${sessionUrl(code)}${query}`, { cache: "no-store" });
  if (response.status === 304) return null;
  if (response.status === 404) throw new GetRankedRoomNotFoundError();
  return expectJson(response, "Failed to fetch session");
}

export async function fetchGetRankedHand(
  code: string,
  playerToken: string,
  since?: number,
  accessToken?: string | null,
): Promise<GetRankedSessionState | null> {
  const query = typeof since === "number" ? `?since=${since}` : "";
  const headers: Record<string, string> = { [PLAYER_TOKEN_HEADER]: playerToken };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  const response = await fetch(`${sessionUrl(code, "hand/")}${query}`, {
    cache: "no-store",
    headers,
  });
  if (response.status === 304) return null;
  if (response.status === 404) throw new GetRankedRoomNotFoundError();
  if (response.status === 403) throw new GetRankedSeatNotFoundError();
  return expectJson(response, "Failed to fetch your hand");
}

export async function postGetRankedAction(
  code: string,
  action: GetRankedAction,
  opts: { playerToken?: string | null; hostToken?: string | null; accessToken?: string | null },
): Promise<GetRankedSessionState> {
  const headers = jsonHeaders(opts.accessToken);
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
  return `${apiBase()}/api/v1/getranked/${path}${qs ? `?${qs}` : ""}`;
}

export async function listGetRankedTopics(
  accessToken: string,
  opts: { q?: string; listFilter?: GetRankedListFilter } = {},
): Promise<GetRankedTopicAdmin[]> {
  const params = new URLSearchParams();
  if (opts.q?.trim()) params.set("q", opts.q.trim());
  if (opts.listFilter && opts.listFilter !== "all") params.set("list_filter", opts.listFilter);
  const response = await fetch(adminUrl("topics/", params), {
    headers: jsonHeaders(accessToken),
  });
  return expectJson(response, "Failed to list topics");
}

export type GetRankedTopicPatch = Partial<{
  text: string;
  is_active: boolean;
  review_status: GetRankedReviewStatus;
}>;

export async function createGetRankedTopic(
  accessToken: string,
  payload: { text: string; is_active?: boolean },
): Promise<GetRankedTopicAdmin> {
  const response = await fetch(adminUrl("topics/"), {
    method: "POST",
    headers: jsonHeaders(accessToken),
    body: JSON.stringify(payload),
  });
  return expectJson(response, "Failed to add topic");
}

export async function patchGetRankedTopic(
  accessToken: string,
  id: number,
  payload: GetRankedTopicPatch,
): Promise<GetRankedTopicAdmin> {
  const response = await fetch(adminUrl(`topics/${id}/`), {
    method: "PATCH",
    headers: jsonHeaders(accessToken),
    body: JSON.stringify(payload),
  });
  return expectJson(response, "Failed to update topic");
}

export async function deleteGetRankedTopic(accessToken: string, id: number): Promise<void> {
  const response = await fetch(adminUrl(`topics/${id}/`), {
    method: "DELETE",
    headers: jsonHeaders(accessToken),
  });
  if (!response.ok) throw new Error(await errorDetail(response, "Failed to delete topic"));
}

export async function bulkImportGetRankedTopics(
  accessToken: string,
  text: string,
): Promise<{
  created_count: number;
  skipped_count: number;
  skipped: string[];
  topics: GetRankedTopicAdmin[];
}> {
  const response = await fetch(adminUrl("topics/bulk-import/"), {
    method: "POST",
    headers: jsonHeaders(accessToken),
    body: JSON.stringify({ text }),
  });
  if (!response.ok) {
    throw new Error(await errorDetail(response, `Bulk import failed (${response.status})`));
  }
  return response.json();
}

export function getRankedReviewPatch(approve: boolean): {
  review_status: GetRankedReviewStatus;
  is_active: boolean;
} {
  return approve
    ? { review_status: "approved", is_active: true }
    : { review_status: "rejected", is_active: false };
}

export async function fetchGetRankedPendingCount(
  accessToken: string,
): Promise<GetRankedPendingCount> {
  const response = await fetch(adminUrl("pending-count/"), {
    headers: jsonHeaders(accessToken),
  });
  return expectJson(response, "Failed to load pending count");
}

export async function proposeGetRankedTopic(
  accessToken: string,
  payload: { text: string },
): Promise<GetRankedTopicAdmin> {
  const response = await fetch(adminUrl("topics/propose/"), {
    method: "POST",
    headers: jsonHeaders(accessToken),
    body: JSON.stringify(payload),
  });
  return expectJson(response, "Failed to submit topic");
}
