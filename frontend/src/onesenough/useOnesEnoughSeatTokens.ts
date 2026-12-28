import { useGuestSeatTokens } from "../guest/useGuestSeatTokens";
import {
  loadHostToken,
  loadPlayerToken,
  rejoinOnesEnoughSession,
  saveHostToken,
  savePlayerToken,
} from "./api";

/** Player and host tokens, reclaiming a guest or signed-in seat if local tokens are gone. */
export function useOnesEnoughSeatTokens(roomCode: string): {
  playerToken: string | null;
  hostToken: string | null;
  reclaiming: boolean;
} {
  const { playerToken, hostToken, reclaiming } = useGuestSeatTokens(
    roomCode,
    loadPlayerToken,
    loadHostToken,
    savePlayerToken,
    saveHostToken,
    rejoinOnesEnoughSession,
  );
  return { playerToken, hostToken, reclaiming };
}
