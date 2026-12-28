import type {
  BlinkTwiceBoardTile,
  BlinkTwiceStatus,
  BlinkTwiceTile,
  BlinkTwiceTileZone,
  BlinkTwiceYouState,
} from "./types";

export const PLACE_MEDALS = ["🥇", "🥈", "🥉"] as const;
export const PLACE_LABELS = ["1st", "2nd", "3rd"] as const;
export const ROUND_POINTS = [3, 2, 1] as const;

export const ROUNDS_MIN = 1;
export const ROUNDS_MAX = 15;
export const TILES_MIN = 8;
export const TILES_MAX = 40;

/** Keep tile centers off the very edge so the magnet stays readable on the board. */
const EDGE_MARGIN = 0.06;
const MAX_TILT = 8;

export function sanitizeDisplayNameInput(raw: string): string {
  return raw.replace(/[^A-Za-z0-9 ]/g, "").slice(0, 12);
}

/** A profile name that can become a seat without editing. */
export function usableSeatName(raw: string): string | null {
  const trimmed = raw.trim();
  return /^[A-Za-z0-9 ]{1,12}$/.test(trimmed) ? trimmed : null;
}

export function isCasualSession(session: {
  is_exhibition?: boolean;
  is_casual?: boolean;
  state?: { is_exhibition?: boolean; is_casual?: boolean };
}): boolean {
  return !!(
    session.is_casual ||
    session.is_exhibition ||
    session.state?.is_casual ||
    session.state?.is_exhibition
  );
}

export function sanitizeRoomCodeInput(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
}

export function isInGameStatus(status: BlinkTwiceStatus): boolean {
  return status === "compose" || status === "reading" || status === "ranking" || status === "results";
}

export function clampBoardCoord(value: number): number {
  return Math.min(1 - EDGE_MARGIN, Math.max(EDGE_MARGIN, value));
}

export function randomTilt(): number {
  return Math.round((Math.random() * 2 - 1) * MAX_TILT);
}

/** First open grid spot on the board for tap-to-place (no drag). */
export function autoBoardPosition(board: BlinkTwiceBoardTile[]): { x: number; y: number } {
  for (let y = 0.1; y <= 0.9; y += 0.1) {
    for (let x = 0.18; x <= 0.85; x += 0.22) {
      const crowded = board.some((t) => Math.abs(t.x - x) < 0.16 && Math.abs(t.y - y) < 0.07);
      if (!crowded) return { x, y };
    }
  }
  return { x: 0.5, y: 0.5 };
}

function stripBoardFields(tile: BlinkTwiceTile | BlinkTwiceBoardTile): BlinkTwiceTile {
  return { id: tile.id, text: tile.text, category: tile.category };
}

/** Optimistic mirror of the server `move_tile` reducer for the local seat. */
export function applyLocalTileMove(
  you: BlinkTwiceYouState,
  tileId: number,
  destination: BlinkTwiceTileZone,
  placement?: { x: number; y: number; rotation: number },
): BlinkTwiceYouState {
  const found =
    you.pool.find((t) => t.id === tileId) ??
    you.board.find((t) => t.id === tileId) ??
    you.trash.find((t) => t.id === tileId);
  if (!found) return you;
  const base = stripBoardFields(found);
  const pool = you.pool.filter((t) => t.id !== tileId);
  const board = you.board.filter((t) => t.id !== tileId);
  const trash = you.trash.filter((t) => t.id !== tileId);
  if (destination === "board") {
    board.push({
      ...base,
      x: placement?.x ?? 0.5,
      y: placement?.y ?? 0.5,
      rotation: placement?.rotation ?? 0,
    });
  } else if (destination === "pool") {
    pool.push(base);
  } else {
    trash.push(base);
  }
  return { ...you, pool, board, trash };
}

export function formatPoints(points: number): string {
  return `${points} pt${points === 1 ? "" : "s"}`;
}
