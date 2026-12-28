import { useCallback, useEffect, useState } from "react";

import { useAppSession } from "../auth/AppSessionContext";
import {
  loadHostToken,
  loadPlayerToken,
  rejoinBlinkTwiceSession,
  saveHostToken,
  savePlayerToken,
} from "./api";

/** Player and host tokens for this tab, reclaiming a signed-in seat after a disconnect or lost tab token. */
export function useBlinkTwiceSeatTokens(roomCode: string): {
  playerToken: string | null;
  hostToken: string | null;
  reclaiming: boolean;
  reclaimSeat: () => Promise<string | null>;
} {
  const { isAuthenticated, isLoading, getApiAccessToken } = useAppSession();
  const [playerToken, setPlayerToken] = useState<string | null>(() => loadPlayerToken(roomCode));
  const [hostToken, setHostToken] = useState<string | null>(() => loadHostToken(roomCode));
  const [reclaiming, setReclaiming] = useState(() => !loadPlayerToken(roomCode));

  const reclaimSeat = useCallback(async () => {
    if (roomCode.length !== 4 || !isAuthenticated) return null;
    try {
      const accessToken = await getApiAccessToken();
      const rejoined = await rejoinBlinkTwiceSession(roomCode, accessToken);
      if (!rejoined) return null;
      savePlayerToken(rejoined.session_code, rejoined.player_secret);
      if (rejoined.host_secret) saveHostToken(rejoined.session_code, rejoined.host_secret);
      setPlayerToken(rejoined.player_secret);
      if (rejoined.host_secret) setHostToken(rejoined.host_secret);
      return rejoined.player_secret;
    } catch {
      return null;
    }
  }, [getApiAccessToken, isAuthenticated, roomCode]);

  useEffect(() => {
    const storedPlayer = loadPlayerToken(roomCode);
    const storedHost = loadHostToken(roomCode);
    setPlayerToken(storedPlayer);
    setHostToken(storedHost);
    if (storedPlayer || roomCode.length !== 4) {
      setReclaiming(false);
      return;
    }
    if (isLoading) {
      setReclaiming(true);
      return;
    }
    if (!isAuthenticated) {
      setReclaiming(false);
      return;
    }

    let cancelled = false;
    setReclaiming(true);
    void (async () => {
      try {
        const secret = await reclaimSeat();
        if (cancelled || secret) return;
      } finally {
        if (!cancelled) setReclaiming(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, isLoading, reclaimSeat, roomCode]);

  return { playerToken, hostToken, reclaiming, reclaimSeat };
}
