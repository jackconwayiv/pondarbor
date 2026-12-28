export const ACTION_BEAT_MS = 5000;

export function sanitizeRoomCodeInput(value: string): string {
  return value.replace(/[^A-Za-z]/g, "").toUpperCase().slice(0, 4);
}

export function sanitizeDisplayNameInput(value: string): string {
  return value.replace(/[^A-Za-z0-9 ]/g, "").slice(0, 12);
}

export function statusLabel(status: string): string {
  if (status === "lobby") return "Lobby";
  if (status === "playing") return "Playing";
  if (status === "ended") return "Ended";
  return status;
}

export function turnHeadline(yourTurn: boolean, opponentName: string): string {
  return yourTurn ? "Your turn." : `${opponentName}'s Turn.`;
}

export function formatLogTime(at: string | undefined): string | null {
  if (!at) return null;
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function formatOpenUntil(at: string | null | undefined): string | null {
  if (!at) return null;
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return null;
  const pad = (value: number) => String(value).padStart(2, "0");
  const hours = date.getHours();
  const day = `${pad(date.getMonth() + 1)}/${pad(date.getDate())}`;
  const time = `${pad(hours % 12 || 12)}:${pad(date.getMinutes())} ${hours < 12 ? "am" : "pm"}`;
  return `Open until ${day} at ${time}`;
}

export function resultHeadline(
  result:
    | { winner_id: number; winner_tag: string; loser_tag: string; surrendered_player_id?: number }
    | null
    | undefined,
  youId: number | undefined,
  opponentName = "Opponent",
): string {
  if (!result || youId == null) return "Game over.";
  const won = result.winner_id === youId;
  if (result.surrendered_player_id != null) {
    return won
      ? `${opponentName} surrendered. You win through Victory!`
      : "You surrendered. You lose through Defeat.";
  }
  if (result.winner_tag === "endurance") {
    return won ? "You win through Endurance!" : "You lose from Exhaustion.";
  }
  return won ? "You win through Victory!" : "You lose through Defeat.";
}

export function viewerPads(seat: number): number[] {
  const pads = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  return seat === 0 ? pads : pads.map((pad) => 10 - pad);
}
