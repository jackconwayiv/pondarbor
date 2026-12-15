/** WebSocket URL for live Blink Twice session sync. The server requires a player token. */

export function blinktwiceSessionWsUrl(code: string, playerToken: string): string {
  const params = new URLSearchParams({ player_token: playerToken.trim() });
  const pathWithQuery = `/api/v1/blinktwice/ws/session/${code.toUpperCase()}/?${params}`;

  const raw = (import.meta.env.VITE_API_BASE_URL ?? "").trim();
  if (!raw) {
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${proto}//${window.location.host}${pathWithQuery}`;
  }
  if (/^https?:\/\//i.test(raw)) {
    const u = new URL(raw);
    const wsProto = u.protocol === "https:" ? "wss:" : "ws:";
    const prefix = (u.pathname || "").replace(/\/$/, "");
    return `${wsProto}//${u.host}${prefix}${pathWithQuery}`;
  }
  const prefix = raw.startsWith("/") ? raw : `/${raw}`;
  const base = prefix.replace(/\/$/, "");
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${window.location.host}${base}${pathWithQuery}`;
}
