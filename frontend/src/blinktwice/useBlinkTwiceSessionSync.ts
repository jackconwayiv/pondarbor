import { useCallback, useEffect, useRef, type MutableRefObject } from "react";

import { fetchBlinkTwiceHand, fetchBlinkTwiceSession } from "./api";
import { blinktwiceSessionWsUrl } from "./blinktwiceWs";
import { connectBlinkTwiceWebSocket } from "./blinktwiceWsClient";
import type { BlinkTwiceSessionState } from "./types";

/** Skip conditional GET in dev — Vite proxy can turn HTTP 304 into 502. */
function useSinceParam(): boolean {
  return !import.meta.env.DEV;
}

export type UseBlinkTwiceSessionSyncOptions = {
  roomCode: string;
  playerToken: string | null;
  mode?: "hand" | "tv";
  enabled?: boolean;
  onState: (state: BlinkTwiceSessionState) => void;
  onError?: (error: unknown) => void;
  /** WebSocket open/closed; an open player socket is what keeps this seat un-paused in-game. */
  onConnectionChange?: (connected: boolean) => void;
  /** After a successful POST, set to the response state_version to skip a redundant refetch. */
  skipRefetchAtVersionRef?: MutableRefObject<number>;
};

/** Phone hand sync or TV public sync: HTTP fetch, refetched on every WebSocket version nudge. */
export function useBlinkTwiceSessionSync(options: UseBlinkTwiceSessionSyncOptions): {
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
          ? await fetchBlinkTwiceSession(roomCode, undefined, { view: "tv" })
          : await fetchBlinkTwiceHand(
              roomCode,
              playerToken as string,
              since,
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
  }, [mode, playerToken, roomCode, skipRefetchAtVersionRef, useSince]);

  useEffect(() => {
    lastVersionRef.current = 0;
  }, [roomCode, playerToken, mode]);

  useEffect(() => {
    if (!enabled || roomCode.length !== 4) return;
    if (mode === "hand" && !playerToken) return;

    void doRefetch();

    const disconnect = connectBlinkTwiceWebSocket({
      getUrl: async () => blinktwiceSessionWsUrl(roomCode, mode === "tv" ? null : playerToken),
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
