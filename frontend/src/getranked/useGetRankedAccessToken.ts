import { useEffect, useState } from "react";

import { useAppSession } from "../auth/AppSessionContext";

/** Access token for owner host actions and owner-aware hand sync. */
export function useGetRankedAccessToken(): string | null {
  const { isAuthenticated, getApiAccessToken } = useAppSession();
  const [token, setToken] = useState<string | null>(null);

  useEffect(() => {
    if (!isAuthenticated) {
      setToken(null);
      return;
    }
    let cancelled = false;
    void getApiAccessToken()
      .then((next) => {
        if (!cancelled) setToken(next);
      })
      .catch(() => {
        if (!cancelled) setToken(null);
      });
    return () => {
      cancelled = true;
    };
  }, [getApiAccessToken, isAuthenticated]);

  return token;
}
