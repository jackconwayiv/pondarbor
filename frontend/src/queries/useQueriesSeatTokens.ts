import { useGuestSeatTokens } from "../guest/useGuestSeatTokens";
import {
  loadHostToken,
  loadPlayerToken,
  rejoinQueriesSession,
  saveHostToken,
  savePlayerToken,
} from "./api";

export function useQueriesSeatTokens(roomCode: string) {
  return useGuestSeatTokens(
    roomCode,
    loadPlayerToken,
    loadHostToken,
    savePlayerToken,
    saveHostToken,
    rejoinQueriesSession,
  );
}
