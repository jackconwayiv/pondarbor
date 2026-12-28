import { useCallback, useEffect, useRef, type MutableRefObject } from "react";

import { fetchOnesEnoughHand, fetchOnesEnoughSession } from "./api";
import { onesenoughSessionWsUrl } from "./onesenoughWs";
import { connectOnesEnoughWebSocket } from "./onesenoughWsClient";
import type { OnesEnoughSessionState } from "./types";

function useSinceParam(): boolean {
  return !import.meta.env.DEV;
}

export type UseOnesEnoughSessionSyncOptions = {
  roomCode: string;
  playerToken: string | null;
  mode?: "hand" | "tv";
  enabled?: boolean;
  onState: (state: OnesEnoughSessionState) => void;
  onError?: (error: unknown) => void;
  onConnectionChange?: (connected: boolean) => void;
  skipRefetchAtVersionRef?: MutableRefObject<number>;
};

export function useOnesEnoughSessionSync(options: UseOnesEnoughSessionSyncOptions): {
  refetch: () => Promise<void>;
} {
  const {
    roomCode,
    playerToken,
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
          ? await fetchOnesEnoughSession(roomCode, since)
          : await fetchOnesEnoughHand(roomCode, playerToken as string, since);
      if (!next) return;
      const skipAt = skipRefetchAtVersionRef?.current ?? 0;
      if (next.state_version <= lastVersionRef.current) return;
      lastVersionRef.current = next.state_version;
      if (next.state_version <= skipAt) return;
      onStateRef.current(next);
    } catch (e) {
      onErrorRef.current?.(e);
    }
  }, [mode, playerToken, roomCode, skipRefetchAtVersionRef, useSince]);

  useEffect(() => {
    lastVersionRef.current = 0;
  }, [roomCode, playerToken, mode]);

  useEffect(() => {
    if (!enabled || roomCode.length !== 4) return;
    if (mode === "hand" && !playerToken) return;

    void doRefetch();

    const disconnect = connectOnesEnoughWebSocket({
      getUrl: async () => onesenoughSessionWsUrl(roomCode, mode === "tv" ? null : playerToken),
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
