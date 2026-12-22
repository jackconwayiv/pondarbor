/** Blink Twice WebSocket connect with exponential backoff and keepalive pings. */

const RECONNECT_BASE_MS = 1200;
const RECONNECT_MAX_MS = 30_000;
const PING_MS = 20_000;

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
  let pingTimer: number | null = null;
  let attempt = 0;

  const stopPing = () => {
    if (pingTimer !== null) {
      window.clearInterval(pingTimer);
      pingTimer = null;
    }
  };

  const startPing = (s: WebSocket) => {
    stopPing();
    pingTimer = window.setInterval(() => {
      if (s.readyState === WebSocket.OPEN) {
        s.send(JSON.stringify({ type: "ping" }));
      }
    }, PING_MS);
  };

  const clearReconnect = () => {
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const scheduleReconnect = () => {
    if (cancelled || reconnectTimer !== null) return;
    const delay = Math.min(RECONNECT_BASE_MS * 2 ** attempt, RECONNECT_MAX_MS);
    attempt += 1;
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = null;
      void connect();
    }, delay);
  };

  const connect = async () => {
    if (cancelled) return;
    if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
      return;
    }
    try {
      const url = await options.getUrl();
      if (cancelled) return;
      const s = new WebSocket(url);
      socket = s;
      s.onopen = () => {
        attempt = 0;
        startPing(s);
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
        stopPing();
        if (socket === s) socket = null;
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

  const reconnectNow = () => {
    if (cancelled || document.visibilityState !== "visible") return;
    if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
      return;
    }
    clearReconnect();
    attempt = 0;
    void connect();
  };

  document.addEventListener("visibilitychange", reconnectNow);
  window.addEventListener("online", reconnectNow);

  void connect();

  return () => {
    cancelled = true;
    clearReconnect();
    stopPing();
    document.removeEventListener("visibilitychange", reconnectNow);
    window.removeEventListener("online", reconnectNow);
    if (socket) {
      socket.onclose = null;
      socket.close();
    }
  };
}
