import { useCallback, useEffect, useRef, type MutableRefObject } from "react";

import { fetchOnesEnoughHand } from "./api";
import { onesenoughSessionWsUrl } from "./onesenoughWs";
import { connectOnesEnoughWebSocket } from "./onesenoughWsClient";
import type { OnesEnoughSessionState } from "./types";

function useSinceParam(): boolean {
  return !import.meta.env.DEV;
}

export type UseOnesEnoughSessionSyncOptions = {
  roomCode: string;
  playerToken: string | null;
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
    if (!playerToken) return;
    try {
      const next = await fetchOnesEnoughHand(
        roomCode,
        playerToken,
        useSince ? lastVersionRef.current : undefined,
      );
      if (!next) return;
      const skipAt = skipRefetchAtVersionRef?.current ?? 0;
      if (next.state_version <= lastVersionRef.current) return;
      lastVersionRef.current = next.state_version;
      if (next.state_version <= skipAt) return;
      onStateRef.current(next);
    } catch (e) {
      onErrorRef.current?.(e);
    }
  }, [playerToken, roomCode, skipRefetchAtVersionRef, useSince]);

  useEffect(() => {
    lastVersionRef.current = 0;
  }, [roomCode, playerToken]);

  useEffect(() => {
    if (!enabled || roomCode.length !== 4 || !playerToken) return;

    void doRefetch();

    const disconnect = connectOnesEnoughWebSocket({
      getUrl: async () => onesenoughSessionWsUrl(roomCode, playerToken),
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
  }, [doRefetch, enabled, playerToken, roomCode, skipRefetchAtVersionRef]);

  return { refetch: doRefetch };
}
