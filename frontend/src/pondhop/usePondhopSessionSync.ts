import { useCallback, useEffect, useRef, type MutableRefObject } from "react";

import { fetchPondhopHand } from "./api";
import { pondhopSessionWsUrl } from "./pondhopWs";
import { connectPondhopWebSocket } from "./pondhopWsClient";
import type { PondhopSessionState } from "./types";

function useSinceParam(): boolean {
  return !import.meta.env.DEV;
}

export function usePondhopSessionSync(options: {
  roomCode: string;
  playerToken: string | null;
  enabled?: boolean;
  onState: (state: PondhopSessionState) => void;
  onError?: (error: unknown) => void;
  skipRefetchAtVersionRef?: MutableRefObject<number>;
}): { refetch: () => Promise<void> } {
  const {
    roomCode,
    playerToken,
    enabled = true,
    onState,
    onError,
    skipRefetchAtVersionRef,
  } = options;

  const onStateRef = useRef(onState);
  const onErrorRef = useRef(onError);
  const lastVersionRef = useRef(0);
  const useSince = useSinceParam();

  onStateRef.current = onState;
  onErrorRef.current = onError;

  const doRefetch = useCallback(async () => {
    if (!playerToken) return;
    try {
      const next = await fetchPondhopHand(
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

    const disconnect = connectPondhopWebSocket({
      getUrl: async () => pondhopSessionWsUrl(roomCode, playerToken),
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
    };
  }, [doRefetch, enabled, playerToken, roomCode, skipRefetchAtVersionRef]);

  return { refetch: doRefetch };
}
