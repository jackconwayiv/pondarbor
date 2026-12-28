import { guestFetch } from "../guest/guestIdentity";
import { clearSeatToken, listStoredSeatCodes, loadSeatToken, saveSeatToken } from "../guest/seatTokenStorage";
import type {
  QueriesAction,
  QueriesCreateResponse,
  QueriesHeartRow,
  QueriesJoinResponse,
  QueriesMySessionsResponse,
  QueriesPendingCount,
  QueriesPromptAdmin,
  QueriesResumeHostResponse,
  QueriesReviewStatus,
  QueriesSessionState,
  QueriesSoloState,
} from "./types";

export class QueriesRoomNotFoundError extends Error {
  constructor() {
    super("Room code not found. Check the 4-letter code and try again.");
    this.name = "QueriesRoomNotFoundError";
  }
}

export class QueriesSeatNotFoundError extends Error {
  constructor() {
    super("Your seat in this room could not be found. Rejoin from the Comfy Queries page.");
    this.name = "QueriesSeatNotFoundError";
  }
}

export const QUERIES_LIST_FILTERS = ["all", "active", "inactive", "pending", "rejected"] as const;
export type QueriesListFilter = (typeof QUERIES_LIST_FILTERS)[number];

export const QUERIES_LIST_FILTER_LABELS: Record<QueriesListFilter, string> = {
  all: "All",
  active: "Active only",
  inactive: "Inactive only",
  pending: "Pending only",
  rejected: "Rejected only",
};

const PLAYER_TOKEN_PREFIX = "queries.playerToken:";
const HOST_TOKEN_PREFIX = "queries.hostToken:";
const PLAYER_TOKEN_HEADER = "X-Queries-Player-Token";
const HOST_TOKEN_HEADER = "X-Queries-Host-Token";

function apiBase(): string {
  return import.meta.env.VITE_API_BASE_URL ?? "";
}

function sessionUrl(code: string, suffix = ""): string {
  return `${apiBase()}/api/v1/queries/sessions/${code.toUpperCase()}/${suffix}`;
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
  saveSeatToken(`${PLAYER_TOKEN_PREFIX}${code.toUpperCase()}`, token);
}

export function loadPlayerToken(code: string): string | null {
  return loadSeatToken(`${PLAYER_TOKEN_PREFIX}${code.toUpperCase()}`);
}

export function clearPlayerToken(code: string): void {
  clearSeatToken(`${PLAYER_TOKEN_PREFIX}${code.toUpperCase()}`);
}

export function saveHostToken(code: string, token: string): void {
  saveSeatToken(`${HOST_TOKEN_PREFIX}${code.toUpperCase()}`, token);
}

export function loadHostToken(code: string): string | null {
  return loadSeatToken(`${HOST_TOKEN_PREFIX}${code.toUpperCase()}`);
}

export function listStoredQueriesPlayerCodes(): string[] {
  return listStoredSeatCodes(PLAYER_TOKEN_PREFIX);
}

export async function createQueriesSession(
  accessToken: string,
  payload: { display_name?: string } = {},
): Promise<QueriesCreateResponse> {
  const response = await guestFetch(`${apiBase()}/api/v1/queries/sessions/`, {
    method: "POST",
    headers: jsonHeaders(accessToken),
    credentials: "omit",
    body: JSON.stringify(payload),
  });
  return expectJson(response, "Failed to create game");
}

export async function fetchMyQueriesSessions(
  accessToken: string | null,
): Promise<QueriesMySessionsResponse> {
  const response = await guestFetch(`${apiBase()}/api/v1/queries/sessions/mine/`, {
    headers: jsonHeaders(accessToken),
    credentials: "omit",
  });
  return expectJson(response, "Failed to load your games");
}

export async function resumeQueriesHost(
  accessToken: string,
  code: string,
): Promise<QueriesResumeHostResponse> {
  const response = await guestFetch(sessionUrl(code, "resume-host/"), {
    method: "POST",
    headers: jsonHeaders(accessToken),
    credentials: "omit",
  });
  return expectJson(response, "Failed to resume this room");
}

export async function rejoinQueriesSession(
  code: string,
  accessToken: string | null,
): Promise<QueriesJoinResponse | null> {
  const response = await guestFetch(sessionUrl(code, "rejoin/"), {
    method: "POST",
    headers: jsonHeaders(accessToken),
    credentials: "omit",
  });
  if (response.status === 404) return null;
  if (response.status === 401 || response.status === 403) return null;
  return expectJson(response, "Failed to rejoin this game");
}

export async function joinQueriesSession(
  code: string,
  displayName: string,
  accessToken: string | null,
): Promise<QueriesJoinResponse> {
  const response = await guestFetch(sessionUrl(code, "join/"), {
    method: "POST",
    headers: jsonHeaders(accessToken),
    credentials: "omit",
    body: JSON.stringify({ display_name: displayName }),
  });
  if (response.status === 404) throw new QueriesRoomNotFoundError();
  return expectJson(response, "Failed to join game");
}

export async function fetchQueriesSession(
  code: string,
  since?: number,
): Promise<QueriesSessionState | null> {
  const query = typeof since === "number" ? `?since=${since}` : "";
  const response = await guestFetch(`${sessionUrl(code)}${query}`, { cache: "no-store" });
  if (response.status === 304) return null;
  if (response.status === 404) throw new QueriesRoomNotFoundError();
  return expectJson(response, "Failed to fetch session");
}

export async function fetchQueriesHand(
  code: string,
  playerToken: string,
  since?: number,
  accessToken?: string | null,
): Promise<QueriesSessionState | null> {
  const query = typeof since === "number" ? `?since=${since}` : "";
  const headers: Record<string, string> = { [PLAYER_TOKEN_HEADER]: playerToken };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  const response = await guestFetch(`${sessionUrl(code, "hand/")}${query}`, {
    cache: "no-store",
    headers,
  });
  if (response.status === 304) return null;
  if (response.status === 404) throw new QueriesRoomNotFoundError();
  if (response.status === 403) throw new QueriesSeatNotFoundError();
  return expectJson(response, "Failed to fetch your hand");
}

export async function postQueriesAction(
  code: string,
  action: QueriesAction,
  opts: { playerToken?: string | null; hostToken?: string | null; accessToken?: string | null },
): Promise<QueriesSessionState> {
  const headers = jsonHeaders(opts.accessToken);
  if (opts.playerToken) headers[PLAYER_TOKEN_HEADER] = opts.playerToken;
  if (opts.hostToken) headers[HOST_TOKEN_HEADER] = opts.hostToken;
  const response = await guestFetch(sessionUrl(code, "action/"), {
    method: "POST",
    headers,
    body: JSON.stringify(action),
  });
  return expectJson(response, "Action failed");
}

function adminUrl(path: string, params?: URLSearchParams): string {
  const qs = params?.toString();
  return `${apiBase()}/api/v1/queries/${path}${qs ? `?${qs}` : ""}`;
}

export async function listQueriesPrompts(
  accessToken: string,
  opts: { q?: string; listFilter?: QueriesListFilter } = {},
): Promise<QueriesPromptAdmin[]> {
  const params = new URLSearchParams();
  if (opts.q?.trim()) params.set("q", opts.q.trim());
  if (opts.listFilter && opts.listFilter !== "all") params.set("list_filter", opts.listFilter);
  const response = await guestFetch(adminUrl("prompts/", params), {
    headers: jsonHeaders(accessToken),
  });
  return expectJson(response, "Failed to list prompts");
}

export type QueriesPromptPatch = Partial<{
  text: string;
  is_active: boolean;
  review_status: QueriesReviewStatus;
}>;

export async function createQueriesPrompt(
  accessToken: string,
  payload: { text: string; is_active?: boolean },
): Promise<QueriesPromptAdmin> {
  const response = await guestFetch(adminUrl("prompts/"), {
    method: "POST",
    headers: jsonHeaders(accessToken),
    body: JSON.stringify(payload),
  });
  return expectJson(response, "Failed to add prompt");
}

export async function patchQueriesPrompt(
  accessToken: string,
  id: number,
  payload: QueriesPromptPatch,
): Promise<QueriesPromptAdmin> {
  const response = await guestFetch(adminUrl(`prompts/${id}/`), {
    method: "PATCH",
    headers: jsonHeaders(accessToken),
    body: JSON.stringify(payload),
  });
  return expectJson(response, "Failed to update prompt");
}

export async function deleteQueriesPrompt(accessToken: string, id: number): Promise<void> {
  const response = await guestFetch(adminUrl(`prompts/${id}/`), {
    method: "DELETE",
    headers: jsonHeaders(accessToken),
  });
  if (!response.ok) throw new Error(await errorDetail(response, "Failed to delete prompt"));
}

export async function bulkImportQueriesPrompts(
  accessToken: string,
  text: string,
): Promise<{
  created_count: number;
  skipped_count: number;
  skipped: string[];
  prompts: QueriesPromptAdmin[];
}> {
  const response = await guestFetch(adminUrl("prompts/bulk-import/"), {
    method: "POST",
    headers: jsonHeaders(accessToken),
    body: JSON.stringify({ text }),
  });
  if (!response.ok) {
    throw new Error(await errorDetail(response, `Bulk import failed (${response.status})`));
  }
  return response.json();
}

export function queriesReviewPatch(approve: boolean): {
  review_status: QueriesReviewStatus;
  is_active: boolean;
} {
  return approve
    ? { review_status: "approved", is_active: true }
    : { review_status: "rejected", is_active: false };
}

export async function fetchQueriesPendingCount(
  accessToken: string,
): Promise<QueriesPendingCount> {
  const response = await guestFetch(adminUrl("pending-count/"), {
    headers: jsonHeaders(accessToken),
  });
  return expectJson(response, "Failed to load pending count");
}

export async function proposeQueriesPrompt(
  accessToken: string,
  payload: { text: string },
): Promise<QueriesPromptAdmin> {
  const response = await guestFetch(adminUrl("prompts/propose/"), {
    method: "POST",
    headers: jsonHeaders(accessToken),
    body: JSON.stringify(payload),
  });
  return expectJson(response, "Failed to submit prompt");
}

export async function fetchQueriesHearts(accessToken: string): Promise<QueriesHeartRow[]> {
  const response = await guestFetch(`${apiBase()}/api/v1/queries/hearts/`, {
    headers: jsonHeaders(accessToken),
    credentials: "omit",
  });
  return expectJson(response, "Failed to load hearted prompts");
}

export async function fetchQueriesSolo(accessToken: string): Promise<QueriesSoloState> {
  const response = await guestFetch(`${apiBase()}/api/v1/queries/solo/`, {
    headers: jsonHeaders(accessToken),
    credentials: "omit",
  });
  return expectJson(response, "Failed to load solo mode");
}

export async function startQueriesSolo(accessToken: string): Promise<QueriesSoloState> {
  const response = await guestFetch(`${apiBase()}/api/v1/queries/solo/start/`, {
    method: "POST",
    headers: jsonHeaders(accessToken),
    credentials: "omit",
    body: JSON.stringify({}),
  });
  return expectJson(response, "Failed to start solo mode");
}

export async function postQueriesSoloAction(
  accessToken: string,
  payload: { type: "save" | "next" | "skip" | "heart"; body?: string; shared?: boolean },
): Promise<QueriesSoloState> {
  const response = await guestFetch(`${apiBase()}/api/v1/queries/solo/action/`, {
    method: "POST",
    headers: jsonHeaders(accessToken),
    credentials: "omit",
    body: JSON.stringify(payload),
  });
  return expectJson(response, "Solo action failed");
}
