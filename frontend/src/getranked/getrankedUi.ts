import type {
  GetRankedCard,
  GetRankedCollabOutcome,
  GetRankedDecidedBy,
  GetRankedMode,
  GetRankedPlayer,
  GetRankedStatus,
} from "./types";

export function sanitizeDisplayNameInput(raw: string): string {
  return raw.replace(/[^A-Za-z0-9 ]/g, "").slice(0, 12);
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
    "Guessers build one shared ranking together. Each match scores for the group; each miss scores for the game.",
  competitive:
    "Every guesser ranks privately. +1 per card in the right spot, −1 per miss, and +1 per matching neighboring pair. Highest total wins.",
  head_to_head:
    "Two players take turns as the Subject, 3 times each (6 rounds). +1 per match, −1 per miss, and +1 per matching neighboring pair.",
};

export function collabOutcomeLabel(outcome: GetRankedCollabOutcome | "" | null | undefined): string {
  switch (outcome) {
    case "win":
      return "The group wins!";
    case "tie":
      return "It's a tie with the game.";
    case "loss":
      return "The game wins this time.";
    default:
      return "";
  }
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

export function sameOrder(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

export const RULES_HELP = [
  "Each round one player is the Subject and the rest are guessers.",
  "Five topic cards are dealt. The Subject secretly ranks them from 1 (best) to 5 (worst).",
  "Guessers try to match the Subject's order. Drag cards to reorder.",
  "Each card in the same slot scores 1 point. Each pair of neighboring cards that is also neighboring, in the same order, in the Subject's ranking scores 1 extra point. A guess can earn up to 9 points.",
  "Anyone can flag a topic with ⚠️ for review. Flagging does not remove the card from the round.",
].join("\n");
