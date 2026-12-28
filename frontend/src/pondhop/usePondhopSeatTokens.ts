import { useGuestSeatTokens } from "../guest/useGuestSeatTokens";
import {
  loadHostToken,
  loadPlayerToken,
  rejoinPondhopSession,
  saveHostToken,
  savePlayerToken,
} from "./api";

export function usePondhopSeatTokens(roomCode: string) {
  return useGuestSeatTokens(
    roomCode,
    loadPlayerToken,
    loadHostToken,
    savePlayerToken,
    saveHostToken,
    rejoinPondhopSession,
  );
}
