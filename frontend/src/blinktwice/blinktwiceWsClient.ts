/** Blink Twice WebSocket connect with exponential backoff. */

const RECONNECT_BASE_MS = 1200;
const RECONNECT_MAX_MS = 30_000;

export type BlinkTwiceWsMessage = {
  type?: string;
  state_version?: number | null;
};

export type BlinkTwiceWsConnectOptions = {
  getUrl: () => Promise<string>;
  onMessage: (data: BlinkTwiceWsMessage) => void;
  onOpen?: (socket: WebSocket) => void;
  onClose?: () => void;
};

export function connectBlinkTwiceWebSocket(options: BlinkTwiceWsConnectOptions): () => void {
  let cancelled = false;
  let socket: WebSocket | null = null;
  let reconnectTimer: number | null = null;
  let attempt = 0;

  const scheduleReconnect = () => {
    if (cancelled) return;
    const delay = Math.min(RECONNECT_BASE_MS * 2 ** attempt, RECONNECT_MAX_MS);
    attempt += 1;
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = null;
      void connect();
    }, delay);
  };

  const connect = async () => {
    if (cancelled) return;
    try {
      const url = await options.getUrl();
      if (cancelled) return;
      const s = new WebSocket(url);
      socket = s;
      s.onopen = () => {
        attempt = 0;
        options.onOpen?.(s);
      };
      s.onmessage = (event) => {
        try {
          options.onMessage(JSON.parse(event.data) as BlinkTwiceWsMessage);
        } catch {
          /* ignore malformed events */
        }
      };
      s.onclose = () => {
        if (cancelled) return;
        options.onClose?.();
        scheduleReconnect();
      };
      s.onerror = () => {
        s.close();
      };
    } catch {
      if (!cancelled) scheduleReconnect();
    }
  };

  void connect();

  return () => {
    cancelled = true;
    if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
    if (socket) {
      socket.onclose = null;
      socket.close();
    }
  };
}
