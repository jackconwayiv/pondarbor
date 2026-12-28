import { useCallback, useEffect, useRef, type MutableRefObject } from "react";

import { fetchGetRankedHand, fetchGetRankedSession } from "./api";
import { getrankedSessionWsUrl } from "./getrankedWs";
import { connectGetRankedWebSocket } from "./getrankedWsClient";
import type { GetRankedSessionState } from "./types";

function useSinceParam(): boolean {
  return !import.meta.env.DEV;
}

export type UseGetRankedSessionSyncOptions = {
  roomCode: string;
  playerToken: string | null;
  accessToken?: string | null;
  mode?: "hand" | "tv";
  enabled?: boolean;
  onState: (state: GetRankedSessionState) => void;
  onError?: (error: unknown) => void;
  onConnectionChange?: (connected: boolean) => void;
  skipRefetchAtVersionRef?: MutableRefObject<number>;
};

export function useGetRankedSessionSync(options: UseGetRankedSessionSyncOptions): {
  refetch: () => Promise<void>;
} {
  const {
    roomCode,
    playerToken,
    accessToken = null,
    mode = "hand",
    enabled = true,
    onState,
    onError,
    onConnectionChange,
    skipRefetchAtVersionRef,
  } = options;

  const onStateRef = useRef(onState);
  const onErrorRef = useRef(onError);
  const onConnectionChangeRef = useRef(onConnectionChange);
  const lastVersionRef = useRef(0);
  const useSince = useSinceParam();

  onStateRef.current = onState;
  onErrorRef.current = onError;
  onConnectionChangeRef.current = onConnectionChange;

  const doRefetch = useCallback(async () => {
    if (mode === "hand" && !playerToken) return;
    try {
      const since = useSince ? lastVersionRef.current : undefined;
      const next =
        mode === "tv"
          ? await fetchGetRankedSession(roomCode, since)
          : await fetchGetRankedHand(roomCode, playerToken as string, since, accessToken);
      if (!next) return;
      const skipAt = skipRefetchAtVersionRef?.current ?? 0;
      if (next.state_version <= lastVersionRef.current) return;
      lastVersionRef.current = next.state_version;
      if (next.state_version <= skipAt) return;
      onStateRef.current(next);
    } catch (e) {
      onErrorRef.current?.(e);
    }
  }, [accessToken, mode, playerToken, roomCode, skipRefetchAtVersionRef, useSince]);

  useEffect(() => {
    lastVersionRef.current = 0;
  }, [roomCode, playerToken, mode]);

  useEffect(() => {
    if (!enabled || roomCode.length !== 4) return;
    if (mode === "hand" && !playerToken) return;

    void doRefetch();

    const disconnect = connectGetRankedWebSocket({
      getUrl: async () => getrankedSessionWsUrl(roomCode, mode === "tv" ? null : playerToken),
      onOpen: () => onConnectionChangeRef.current?.(true),
      onClose: () => onConnectionChangeRef.current?.(false),
      onMessage: (msg) => {
        if (msg.type !== "connected" && msg.type !== "session_update") return;
        const remote = msg.state_version;
        if (typeof remote === "number") {
          const skipAt = skipRefetchAtVersionRef?.current ?? 0;
          if (remote <= lastVersionRef.current || remote <= skipAt) return;
        }
        void doRefetch();
      },
    });

    const onVisible = () => {
      if (document.visibilityState === "visible") void doRefetch();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      disconnect();
      onConnectionChangeRef.current?.(false);
    };
  }, [doRefetch, enabled, mode, playerToken, roomCode, skipRefetchAtVersionRef]);

  return { refetch: doRefetch };
}
