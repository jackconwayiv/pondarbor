import { useEffect, useState } from "react";

import { formatElapsed } from "./getrankedUi";

/** Live elapsed clock from an ISO start time. Empty when there is no start. */
export function useGetRankedElapsed(startedAt: string | null | undefined, running: boolean): string {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!running || !startedAt) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [running, startedAt]);

  if (!startedAt) return "";
  return formatElapsed(startedAt, running ? nowMs : Date.now());
}
