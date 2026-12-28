import { useEffect, useState } from "react";

import { useAppSession } from "../auth/AppSessionContext";
import {
  loadHostToken,
  loadPlayerToken,
  rejoinOnesEnoughSession,
  saveHostToken,
  savePlayerToken,
} from "./api";

/** Player and host tokens for this tab, reclaiming a signed-in seat if the tab token is gone. */
export function useOnesEnoughSeatTokens(roomCode: string): {
  playerToken: string | null;
  hostToken: string | null;
  reclaiming: boolean;
} {
  const { isAuthenticated, isLoading, getApiAccessToken } = useAppSession();
  const [playerToken, setPlayerToken] = useState<string | null>(() => loadPlayerToken(roomCode));
  const [hostToken, setHostToken] = useState<string | null>(() => loadHostToken(roomCode));
  const [reclaiming, setReclaiming] = useState(() => !loadPlayerToken(roomCode));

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
        const accessToken = await getApiAccessToken();
        const rejoined = await rejoinOnesEnoughSession(roomCode, accessToken);
        if (cancelled || !rejoined) return;
        savePlayerToken(rejoined.session_code, rejoined.player_secret);
        if (rejoined.host_secret) saveHostToken(rejoined.session_code, rejoined.host_secret);
        setPlayerToken(rejoined.player_secret);
        if (rejoined.host_secret) setHostToken(rejoined.host_secret);
      } catch {
        /* stay on the no-seat screen */
      } finally {
        if (!cancelled) setReclaiming(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [getApiAccessToken, isAuthenticated, isLoading, roomCode]);

  return { playerToken, hostToken, reclaiming };
}
