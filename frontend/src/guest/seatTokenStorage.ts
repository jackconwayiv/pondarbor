function migrateFromSession(key: string): string | null {
  try {
    const fromSession = sessionStorage.getItem(key);
    if (!fromSession) return null;
    localStorage.setItem(key, fromSession);
    sessionStorage.removeItem(key);
    return fromSession;
  } catch {
    return null;
  }
}

export function saveSeatToken(key: string, token: string): void {
  localStorage.setItem(key, token);
  try {
    sessionStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

export function loadSeatToken(key: string): string | null {
  try {
    const fromLocal = localStorage.getItem(key);
    if (fromLocal) return fromLocal;
  } catch {
    /* ignore */
  }
  return migrateFromSession(key);
}

export function clearSeatToken(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
  try {
    sessionStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

export function listStoredSeatCodes(prefix: string): string[] {
  const codes = new Set<string>();
  const collect = (storage: Storage) => {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key?.startsWith(prefix)) continue;
      const code = key.slice(prefix.length).trim().toUpperCase();
      if (code.length === 4) codes.add(code);
    }
  };
  try {
    collect(localStorage);
  } catch {
    /* ignore */
  }
  try {
    collect(sessionStorage);
  } catch {
    /* ignore */
  }
  return [...codes];
}
