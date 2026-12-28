import type {
  GetRankedCard,
  GetRankedDecidedBy,
  GetRankedMode,
  GetRankedPlayer,
  GetRankedStatus,
} from "./types";

export function sanitizeDisplayNameInput(raw: string): string {
  return raw.replace(/[^A-Za-z0-9 ]/g, "").slice(0, 12);
}

/** A profile name that can become a seat without editing. */
export function usableSeatName(raw: string): string | null {
  const trimmed = raw.trim();
  return /^[A-Za-z0-9 ]{1,12}$/.test(trimmed) ? trimmed : null;
}

export function formatElapsed(startedAt: string | null | undefined, nowMs = Date.now()): string {
  if (!startedAt) return "";
  const start = Date.parse(startedAt);
  if (Number.isNaN(start)) return "";
  const secs = Math.max(0, Math.floor((nowMs - start) / 1000));
  const minutes = Math.floor(secs / 60);
  const seconds = secs % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function sanitizeRoomCodeInput(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
}

export const TOPIC_TEXT_MAX = 80;

export function sanitizeTopicInput(raw: string): string {
  return raw.replace(/[\r\n]+/g, " ").slice(0, TOPIC_TEXT_MAX);
}

export function isInGameStatus(status: GetRankedStatus): boolean {
  return status === "ranking" || status === "reveal";
}

export const MODE_LABELS: Record<GetRankedMode, string> = {
  collaborative: "Collaborative",
  competitive: "Competitive",
  head_to_head: "Head-to-Head",
};

export const MODE_BLURBS: Record<GetRankedMode, string> = {
  collaborative:
    "The group ranks together. Each round the player after the Subject is the Ranker and moves the cards. The group earns a percentage grade from its total points out of the points possible.",
  competitive:
    "Every guesser ranks privately after the Subject locks in. +1 per card in the right spot, and each correct run of 2 or more cards adds its length. Highest total wins.",
  head_to_head:
    "Two players take turns as the Subject, 3 times each (6 rounds). +1 per card in the right spot, and each correct run of 2 or more cards adds its length.",
};

export const MAX_ROUND_POINTS = 10;

export const FLAG_HINT = "Swipe a card left to flag it for review. The card stays in this round.";

/** Collaborative grade with at most one decimal place, such as 82% or 89.5%. */
export function formatGrade(grade: number | null | undefined): string {
  if (grade == null) return "—";
  const rounded = Math.round(grade * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}%`;
}

export function decidedByLabel(decidedBy: GetRankedDecidedBy): string {
  switch (decidedBy) {
    case "rank_distance":
      return "Tiebreak: closest overall rankings";
    case "best_round_matches":
      return "Tiebreak: best single round";
    case "taste_head_to_head":
      return "Tiebreak: head-to-head taste";
    case "seat_order":
      return "Dead heat";
    default:
      return "";
  }
}

export function endedReasonLabel(reason: string): string {
  switch (reason) {
    case "no_more_topics":
      return "The deck ran out of topics, so the game ended early.";
    case "stale_lobby":
      return "This room was closed before the game started.";
    default:
      return "";
  }
}

export function playerName(
  players: Pick<GetRankedPlayer, "id" | "display_name">[],
  id: number | null | undefined,
): string {
  if (!id) return "…";
  return players.find((p) => p.id === id)?.display_name ?? "…";
}

/** Order cards by a best→worst id list; any card missing from the list keeps deal order at the end. */
export function orderCards(cards: GetRankedCard[], ranking: number[] | null | undefined): GetRankedCard[] {
  if (!ranking?.length) return cards;
  const byId = new Map(cards.map((c) => [c.topic_id, c]));
  const ordered = ranking.map((id) => byId.get(id)).filter((c): c is GetRankedCard => !!c);
  const seen = new Set(ordered.map((c) => c.topic_id));
  return [...ordered, ...cards.filter((c) => !seen.has(c.topic_id))];
}

export const WAITING_SUGGESTIONS = [
  "rank your favorite pizza toppings in your head",
  "decide which season you like best, and why",
  "pick the snack you would bring on a long trip",
  "think of a song you would happily hear twice in a row",
  "choose between a beach day and a mountain day",
  "remember the last meal that surprised you",
];

export function waitingSuggestion(round: number): string {
  return WAITING_SUGGESTIONS[Math.max(0, round - 1) % WAITING_SUGGESTIONS.length];
}

export function sameOrder(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

export const RULES_HELP = [
  "Each round one player is the Subject and the rest are guessers.",
  "Five topic cards are dealt. The Subject secretly ranks them from 1 (best) to 5 (worst).",
  "Guessers try to match the Subject's order. Drag cards to reorder.",
  "In games with more than 2 players, the Subject locks in their ranking before the guessers rank.",
  "Each card in the same slot scores 1 point. Each run of 2 or more cards that are next to each other in the guess and next to each other, in the same order, in the Subject's ranking adds points equal to the length of that run. A guess can earn up to 10 points. There are no negative points.",
  "In collaborative mode, the player after the Subject is the Ranker. Only the Ranker moves the group's cards and confirms them. The group's grade is its total points out of the total points possible.",
  "On the reveal, green cards are in the exact position, yellow cards are in the wrong position but part of a correct run, and red cards are wrong.",
  "A guess with all 5 cards in the exact position earns Nailed It!",
  "Anyone can swipe a card left to flag it for review. Flagging does not remove the card from the round.",
].join("\n");
