import { useGuestSeatTokens } from "../guest/useGuestSeatTokens";
import {
  loadHostToken,
  loadPlayerToken,
  rejoinBlinkTwiceSession,
  saveHostToken,
  savePlayerToken,
} from "./api";

/** Player and host tokens, reclaiming a guest or signed-in seat after a disconnect or lost token. */
export function useBlinkTwiceSeatTokens(roomCode: string): {
  playerToken: string | null;
  hostToken: string | null;
  reclaiming: boolean;
  reclaimSeat: () => Promise<string | null>;
} {
  return useGuestSeatTokens(
    roomCode,
    loadPlayerToken,
    loadHostToken,
    savePlayerToken,
    saveHostToken,
    rejoinBlinkTwiceSession,
  );
}
