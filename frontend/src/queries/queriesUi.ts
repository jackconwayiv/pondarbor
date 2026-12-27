import type { QueriesStatus } from "./types";

export function sanitizeDisplayNameInput(raw: string): string {
  return raw.replace(/[^A-Za-z0-9 ]/g, "").slice(0, 12);
}

export function sanitizeRoomCodeInput(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
}

export const PROMPT_TEXT_MAX = 280;
export const JOURNAL_BODY_MAX = 4000;

export function sanitizePromptInput(raw: string): string {
  return raw.replace(/[\r\n]+/g, " ").slice(0, PROMPT_TEXT_MAX);
}

export function statusLabel(status: QueriesStatus, round: number): string {
  if (status === "lobby") return "In lobby";
  if (status === "ended") return "Closed";
  return `Round ${round}`;
}

export function endedReasonLabel(reason: string): string {
  if (reason === "no_more_prompts") return "The prompt tin is empty. Time for another pot of tea.";
  if (reason === "stale_session") return "This table closed after 24 hours.";
  if (reason === "host_ended") return "The host closed the table.";
  return "";
}

export function skipMotionCopy(count: number): string {
  if (count <= 0) return "";
  if (count === 1) return "1 player has requested to skip this question.";
  return `${count} players have requested to skip this question.`;
}
