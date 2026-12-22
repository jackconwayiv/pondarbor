/** Round results reveal timeline (ms from `results_revealed_at`). */

/** Keep in sync with backend RESULTS_PAUSE_MS in blinktwice/constants.py. */
export const RESULTS_PAUSE_MS = 5000;

export const RESULTS_HOLD_MS = 900;
export const RESULTS_DELTA_IN_MS = 450;
export const RESULTS_SCORE_COUNT_MS = 750;
export const RESULTS_SETTLE_MS = 700;
export const RESULTS_REORDER_MS = 500;

const DELTA_START_MS = RESULTS_HOLD_MS;
const SCORE_COUNT_START_MS = DELTA_START_MS + RESULTS_DELTA_IN_MS;
const SETTLE_START_MS = SCORE_COUNT_START_MS + RESULTS_SCORE_COUNT_MS;
const REORDER_START_MS = SETTLE_START_MS + RESULTS_SETTLE_MS;
export const RESULTS_REVEAL_TOTAL_MS = REORDER_START_MS + RESULTS_REORDER_MS;

export type ResultsRevealPhase = "hold" | "deltaIn" | "scoreCount" | "settle" | "reorder" | "done";

function parseIsoMs(value: string | null | undefined): number | null {
  if (!value) return null;
  const t = new Date(value).getTime();
  return Number.isFinite(t) ? t : null;
}

/** Milliseconds to add to the local clock to match the server clock. */
export function serverClockOffsetMs(serverNow: string | null | undefined, receivedAtMs: number): number {
  const server = parseIsoMs(serverNow);
  if (server == null) return 0;
  return server - receivedAtMs;
}

export function getResultsRevealElapsedMs(
  revealedAt: string | null | undefined,
  nowMs: number,
): number | null {
  const start = parseIsoMs(revealedAt);
  if (start == null) return null;
  return Math.max(0, nowMs - start);
}

export function getResultsRevealPhase(
  revealedAt: string | null | undefined,
  nowMs: number,
): ResultsRevealPhase {
  const elapsed = getResultsRevealElapsedMs(revealedAt, nowMs);
  if (elapsed == null) return "done";
  if (elapsed < DELTA_START_MS) return "hold";
  if (elapsed < SCORE_COUNT_START_MS) return "deltaIn";
  if (elapsed < SETTLE_START_MS) return "scoreCount";
  if (elapsed < REORDER_START_MS) return "settle";
  if (elapsed < RESULTS_REVEAL_TOTAL_MS) return "reorder";
  return "done";
}

export function usePreRevealOrder(phase: ResultsRevealPhase): boolean {
  return phase === "hold" || phase === "deltaIn" || phase === "scoreCount" || phase === "settle";
}

export function showRoundDelta(phase: ResultsRevealPhase): boolean {
  return phase !== "hold";
}

export function getAnimatedScore(
  previous: number,
  final: number,
  phase: ResultsRevealPhase,
  revealedAt: string | null | undefined,
  nowMs: number,
): number {
  if (phase === "hold" || phase === "deltaIn") return previous;
  if (phase === "scoreCount") {
    const elapsed = getResultsRevealElapsedMs(revealedAt, nowMs) ?? 0;
    const t = Math.min(1, Math.max(0, (elapsed - SCORE_COUNT_START_MS) / RESULTS_SCORE_COUNT_MS));
    return Math.round(previous + (final - previous) * t);
  }
  return final;
}

export type ResultsRow = {
  id: number;
  displayName: string;
  previous: number;
  final: number;
  delta: number;
};

export function buildResultsRows(
  players: Array<{ id: number; display_name: string; score: number; seat_order: number }>,
  points: Record<string, number> | undefined,
): ResultsRow[] {
  return players.map((p) => {
    const delta = Number(points?.[String(p.id)] ?? 0);
    return {
      id: p.id,
      displayName: p.display_name,
      previous: p.score - delta,
      final: p.score,
      delta,
    };
  });
}

export function sortResultsRows(rows: ResultsRow[], usePrevious: boolean, seatOrder: Map<number, number>): ResultsRow[] {
  return [...rows].sort((a, b) => {
    const scoreA = usePrevious ? a.previous : a.final;
    const scoreB = usePrevious ? b.previous : b.final;
    return scoreB - scoreA || (seatOrder.get(a.id) ?? 0) - (seatOrder.get(b.id) ?? 0) || a.id - b.id;
  });
}

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
