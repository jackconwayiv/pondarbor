import { useGuestSeatTokens } from "../guest/useGuestSeatTokens";
import {
  loadHostToken,
  loadPlayerToken,
  rejoinGetRankedSession,
  saveHostToken,
  savePlayerToken,
} from "./api";

/** Player and host tokens, reclaiming a guest or signed-in seat if local tokens are gone. */
export function useGetRankedSeatTokens(roomCode: string): {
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
    rejoinGetRankedSession,
  );
  return { playerToken, hostToken, reclaiming };
}
