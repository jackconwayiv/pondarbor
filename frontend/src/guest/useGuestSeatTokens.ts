import { useCallback, useEffect, useState } from "react";

import { useAppSession } from "../auth/AppSessionContext";

type RejoinResult = {
  session_code: string;
  player_secret: string;
  host_secret?: string | null;
};

export function useGuestSeatTokens(
  roomCode: string,
  loadPlayerToken: (code: string) => string | null,
  loadHostToken: (code: string) => string | null,
  savePlayerToken: (code: string, token: string) => void,
  saveHostToken: (code: string, token: string) => void,
  rejoin: (code: string, accessToken: string | null) => Promise<RejoinResult | null>,
): {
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
    if (roomCode.length !== 4) return null;
    try {
      const accessToken = isAuthenticated ? await getApiAccessToken() : null;
      const rejoined = await rejoin(roomCode, accessToken);
      if (!rejoined) return null;
      savePlayerToken(rejoined.session_code, rejoined.player_secret);
      if (rejoined.host_secret) saveHostToken(rejoined.session_code, rejoined.host_secret);
      setPlayerToken(rejoined.player_secret);
      if (rejoined.host_secret) setHostToken(rejoined.host_secret);
      return rejoined.player_secret;
    } catch {
      return null;
    }
  }, [getApiAccessToken, isAuthenticated, rejoin, roomCode, saveHostToken, savePlayerToken]);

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

    let cancelled = false;
    setReclaiming(true);
    void (async () => {
      try {
        await reclaimSeat();
      } finally {
        if (!cancelled) setReclaiming(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isLoading, loadHostToken, loadPlayerToken, reclaimSeat, roomCode]);

  return { playerToken, hostToken, reclaiming, reclaimSeat };
}
