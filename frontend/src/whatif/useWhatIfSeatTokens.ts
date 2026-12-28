import { useGuestSeatTokens } from "../guest/useGuestSeatTokens";
import {
  loadHostToken,
  loadPlayerToken,
  rejoinWhatIfSession,
  saveHostToken,
  savePlayerToken,
} from "./api";

export function useWhatIfSeatTokens(roomCode: string) {
  return useGuestSeatTokens(
    roomCode,
    loadPlayerToken,
    loadHostToken,
    savePlayerToken,
    saveHostToken,
    rejoinWhatIfSession,
  );
}
