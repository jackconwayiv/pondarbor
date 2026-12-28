import { guestFetch } from "../guest/guestIdentity";
import { clearSeatToken, listStoredSeatCodes, loadSeatToken, saveSeatToken } from "../guest/seatTokenStorage";
import type {
  PondhopAction,
  PondhopComputerDifficulty,
  PondhopCreateResponse,
  PondhopJoinResponse,
  PondhopLifetimeStats,
  PondhopMySessionsResponse,
  PondhopResumeHostResponse,
  PondhopSessionState,
} from "./types";

export class PondhopRoomNotFoundError extends Error {
  constructor() {
    super("Room code not found. Check the 4-letter code and try again.");
    this.name = "PondhopRoomNotFoundError";
  }
}

export class PondhopSeatNotFoundError extends Error {
  constructor() {
    super("Your seat in this room could not be found. Rejoin from the Pondhop page.");
    this.name = "PondhopSeatNotFoundError";
  }
}

const PLAYER_TOKEN_PREFIX = "pondhop.playerToken:";
const HOST_TOKEN_PREFIX = "pondhop.hostToken:";
const PLAYER_TOKEN_HEADER = "X-Pondhop-Player-Token";
const HOST_TOKEN_HEADER = "X-Pondhop-Host-Token";

function apiBase(): string {
  return import.meta.env.VITE_API_BASE_URL ?? "";
}

function sessionUrl(code: string, suffix = ""): string {
  return `${apiBase()}/api/v1/pondhop/sessions/${code.toUpperCase()}/${suffix}`;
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

export function listStoredPondhopPlayerCodes(): string[] {
  return listStoredSeatCodes(PLAYER_TOKEN_PREFIX);
}

export async function createPondhopSession(
  accessToken: string,
  payload: { display_name?: string } = {},
): Promise<PondhopCreateResponse> {
  const response = await guestFetch(`${apiBase()}/api/v1/pondhop/sessions/`, {
    method: "POST",
    headers: jsonHeaders(accessToken),
    credentials: "omit",
    body: JSON.stringify(payload),
  });
  return expectJson(response, "Failed to create game");
}

export async function createPondhopSoloSession(
  accessToken: string,
  payload: { display_name?: string; difficulty?: PondhopComputerDifficulty } = {},
): Promise<PondhopCreateResponse> {
  const response = await guestFetch(`${apiBase()}/api/v1/pondhop/sessions/solo/`, {
    method: "POST",
    headers: jsonHeaders(accessToken),
    credentials: "omit",
    body: JSON.stringify(payload),
  });
  return expectJson(response, "Failed to start a computer game");
}

export async function fetchMyPondhopSessions(
  accessToken: string | null,
): Promise<PondhopMySessionsResponse> {
  const response = await guestFetch(`${apiBase()}/api/v1/pondhop/sessions/mine/`, {
    headers: jsonHeaders(accessToken),
    credentials: "omit",
  });
  return expectJson(response, "Failed to load your games");
}

export async function resumePondhopHost(
  accessToken: string,
  code: string,
): Promise<PondhopResumeHostResponse> {
  const response = await guestFetch(sessionUrl(code, "resume-host/"), {
    method: "POST",
    headers: jsonHeaders(accessToken),
    credentials: "omit",
  });
  return expectJson(response, "Failed to resume this room");
}

export async function rejoinPondhopSession(
  code: string,
  accessToken: string | null,
): Promise<PondhopJoinResponse | null> {
  const response = await guestFetch(sessionUrl(code, "rejoin/"), {
    method: "POST",
    headers: jsonHeaders(accessToken),
    credentials: "omit",
  });
  if (response.status === 404) return null;
  if (response.status === 401 || response.status === 403) return null;
  return expectJson(response, "Failed to rejoin this game");
}

export async function joinPondhopSession(
  code: string,
  displayName: string,
  accessToken: string | null,
): Promise<PondhopJoinResponse> {
  const response = await guestFetch(sessionUrl(code, "join/"), {
    method: "POST",
    headers: jsonHeaders(accessToken),
    credentials: "omit",
    body: JSON.stringify({ display_name: displayName }),
  });
  if (response.status === 404) throw new PondhopRoomNotFoundError();
  return expectJson(response, "Failed to join game");
}

export async function fetchPondhopSession(
  code: string,
  since?: number,
): Promise<PondhopSessionState | null> {
  const query = typeof since === "number" ? `?since=${since}` : "";
  const response = await guestFetch(`${sessionUrl(code)}${query}`, { cache: "no-store" });
  if (response.status === 304) return null;
  if (response.status === 404) throw new PondhopRoomNotFoundError();
  return expectJson(response, "Failed to fetch session");
}

export async function fetchPondhopHand(
  code: string,
  playerToken: string,
  since?: number,
): Promise<PondhopSessionState | null> {
  const query = typeof since === "number" ? `?since=${since}` : "";
  const response = await guestFetch(`${sessionUrl(code, "hand/")}${query}`, {
    cache: "no-store",
    headers: { [PLAYER_TOKEN_HEADER]: playerToken },
  });
  if (response.status === 304) return null;
  if (response.status === 404) throw new PondhopRoomNotFoundError();
  if (response.status === 403) throw new PondhopSeatNotFoundError();
  return expectJson(response, "Failed to fetch your hand");
}

export async function fetchPondhopLifetimeStats(accessToken: string): Promise<PondhopLifetimeStats> {
  const response = await guestFetch(`${apiBase()}/api/v1/pondhop/lifetime-stats/`, {
    headers: jsonHeaders(accessToken),
    credentials: "omit",
  });
  if (response.status === 401 || response.status === 403) {
    throw new Error("Sign in to view lifetime stats.");
  }
  return expectJson(response, "Failed to load lifetime stats");
}

export async function postPondhopAction(
  code: string,
  action: PondhopAction,
  opts: { playerToken?: string | null; hostToken?: string | null; accessToken?: string | null },
): Promise<PondhopSessionState> {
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
