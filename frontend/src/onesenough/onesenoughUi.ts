import type { OnesEnoughRoundOutcome, OnesEnoughStatus } from "./types";

export function sanitizeDisplayNameInput(raw: string): string {
  return raw.replace(/[^A-Za-z0-9 ]/g, "").slice(0, 12);
}

/** A profile name that can become a seat without editing. */
export function usableSeatName(raw: string): string | null {
  const trimmed = raw.trim();
  return /^[A-Za-z0-9 ]{1,12}$/.test(trimmed) ? trimmed : null;
}

export function sanitizeRoomCodeInput(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
}

export function sanitizeClueInput(raw: string): string {
  return raw.replace(/\s+/g, "").slice(0, 64);
}

export function isInGameStatus(status: OnesEnoughStatus): boolean {
  return (
    status === "clue_writing" ||
    status === "comparing" ||
    status === "guessing" ||
    status === "round_result"
  );
}

export function outcomeLabel(outcome: OnesEnoughRoundOutcome | null | undefined): string {
  switch (outcome) {
    case "success":
      return "Correct! +1";
    case "fail":
      return "Incorrect. −1";
    case "skip":
      return "Skipped. +0";
    case "all_cancelled":
      return "All clues cancelled. +0";
    default:
      return "";
  }
}

export function formatTeamScore(points: number, rounds: number): string {
  if (rounds <= 0) return "0 / 0";
  const pct = Math.round((1000 * points) / rounds) / 10;
  return `${points} / ${rounds} (${pct}%)`;
}

export const MARQUEE_PREFIX = "While you're waiting for your clues, you could…";

export const CLUE_RULES_HELP = [
  "Must be a single word (digits, acronyms, onomatopoeia, and special characters count).",
  "Can't be the secret word written differently.",
  "Can't be the secret word in another language.",
  "Can't be from the same word family (e.g. Kingdom for King).",
  "Can't be a made-up word.",
  "Can't be a homophone or homonym of the secret word.",
  "Identical or very close clues must be cancelled before the guesser sees them.",
].join("\n");
