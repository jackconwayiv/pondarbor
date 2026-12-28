import { Heading, HStack, Input, Stack, Tabs, Text } from "@chakra-ui/react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";

import { useAppSession } from "../auth/AppSessionContext";
import { loadGuestDisplayName } from "../guest/guestIdentity";
import PondButton from "../PondButton";
import { APP_SHELL_TAB_LIST_PROPS, APP_SHELL_TAB_TRIGGER_PROPS } from "../theme/appShellTabs";
import { APP_TEXT_SIZES, PANEL_FIELD_PROPS } from "../theme/typography";
import {
  PondhopRoomNotFoundError,
  createPondhopSession,
  createPondhopSoloSession,
  fetchMyPondhopSessions,
  fetchPondhopSession,
  joinPondhopSession,
  rejoinPondhopSession,
  listStoredPondhopPlayerCodes,
  loadPlayerToken,
  resumePondhopHost,
  saveHostToken,
  savePlayerToken,
} from "./api";
import { PondhopHowToPlay } from "./PondhopHowToPlay";
import PondhopLifetimeStatsPanel from "./PondhopLifetimeStatsPanel";
import { formatOpenUntil, sanitizeDisplayNameInput, sanitizeRoomCodeInput, statusLabel } from "./pondhopUi";
import type {
  PondhopComputerDifficulty,
  PondhopMySessionRow,
  PondhopMySessionsResponse,
  PondhopSessionState,
  PondhopStatus,
} from "./types";
import "./pondhop.css";

type EntryTab = "join" | "host" | "continue" | "lifetime" | "help";

function roomPath(code: string, status: PondhopStatus): string {
  return status === "lobby" ? `/pondhop/lobby/${code}` : `/pondhop/play/${code}`;
}

const DIFFICULTY_OPTIONS: { value: PondhopComputerDifficulty; label: string }[] = [
  { value: "easy", label: "Easy" },
  { value: "medium", label: "Medium" },
  { value: "hard", label: "Hard" },
];

function continueLabel(row: PondhopMySessionRow): string {
  if (row.is_solo) {
    const name =
      row.computer_difficulty === "easy"
        ? "Easy"
        : row.computer_difficulty === "hard"
          ? "Hard"
          : "Medium";
    return `${row.short_code} · vs ${name} · ${statusLabel(row.status)}`;
  }
  return `${row.short_code} · ${statusLabel(row.status)}`;
}

function ContinueSummary({ label, openUntil }: { label: string; openUntil?: string | null }) {
  const expiry = formatOpenUntil(openUntil);
  return (
    <Stack gap="0" minW="0">
      <Text fontSize={APP_TEXT_SIZES.body}>{label}</Text>
      {expiry ? (
        <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
          {expiry}
        </Text>
      ) : null}
    </Stack>
  );
}

export default function PondhopEntryPage() {
  const navigate = useNavigate();
  const { sessionUser, isAuthenticated, getApiAccessToken } = useAppSession();
  const canHost = isAuthenticated && !!sessionUser?.user?.is_approved;
  const showLifetime = isAuthenticated;
  const [tab, setTab] = useState<EntryTab>("join");
  const [name, setName] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [joinPreview, setJoinPreview] = useState<PondhopSessionState | null>(null);
  const [joinNotFound, setJoinNotFound] = useState(false);
  const [mine, setMine] = useState<PondhopMySessionsResponse | null>(null);
  const [guestCodes, setGuestCodes] = useState<string[]>([]);
  const [guestOpenUntil, setGuestOpenUntil] = useState<Record<string, string | null>>({});
  const [soloDifficulty, setSoloDifficulty] = useState<PondhopComputerDifficulty>("medium");

  useEffect(() => {
    const raw = sessionUser?.profile?.display_name ?? "";
    if (isAuthenticated && raw) {
      setName(sanitizeDisplayNameInput(raw).trim());
      return;
    }
    setName(sanitizeDisplayNameInput(loadGuestDisplayName()).trim());
  }, [isAuthenticated, sessionUser?.profile?.display_name]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const token = isAuthenticated ? await getApiAccessToken() : null;
        const data = await fetchMyPondhopSessions(token);
        if (!cancelled) setMine(data);
      } catch {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [getApiAccessToken, isAuthenticated]);

  useEffect(() => {
    setGuestCodes(listStoredPondhopPlayerCodes());
  }, []);

  useEffect(() => {
    if (joinCode.length !== 4) {
      setJoinPreview(null);
      setJoinNotFound(false);
      return;
    }
    let cancelled = false;
    const t = window.setTimeout(() => {
      void (async () => {
        try {
          const s = await fetchPondhopSession(joinCode);
          if (cancelled) return;
          setJoinPreview(s);
          setJoinNotFound(false);
        } catch (e) {
          if (cancelled) return;
          setJoinPreview(null);
          setJoinNotFound(e instanceof PondhopRoomNotFoundError);
        }
      })();
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [joinCode]);

  const resumeRows = useMemo(() => {
    const rows = [...(mine?.in_progress ?? []), ...(mine?.open_lobby ?? [])];
    return rows.slice(0, 4);
  }, [mine]);

  const storedOnlyCodes = useMemo(
    () => guestCodes.filter((code) => !resumeRows.some((row) => row.short_code === code)),
    [guestCodes, resumeRows],
  );

  useEffect(() => {
    if (tab !== "continue" || storedOnlyCodes.length === 0) return;
    let cancelled = false;
    void Promise.all(
      storedOnlyCodes.map(async (code) => {
        try {
          const s = await fetchPondhopSession(code);
          return [code, s?.open_until ?? null] as const;
        } catch {
          return [code, null] as const;
        }
      }),
    ).then((entries) => {
      if (!cancelled) setGuestOpenUntil(Object.fromEntries(entries));
    });
    return () => {
      cancelled = true;
    };
  }, [tab, storedOnlyCodes]);

  const trimmedName = name.trim();
  const alreadySeated = joinCode.length === 4 && !!loadPlayerToken(joinCode);

  async function handleJoin() {
    if (alreadySeated && joinPreview) {
      navigate(roomPath(joinCode, joinPreview.status));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const token = isAuthenticated ? await getApiAccessToken() : null;
      const rejoined = await rejoinPondhopSession(joinCode, token);
      if (rejoined) {
        savePlayerToken(rejoined.session_code, rejoined.player_secret);
        if (rejoined.host_secret) saveHostToken(rejoined.session_code, rejoined.host_secret);
        navigate(roomPath(rejoined.session_code, rejoined.status ?? joinPreview?.status ?? "lobby"));
        return;
      }
      if (joinPreview && joinPreview.status !== "lobby") {
        setError(
          "That game has already started. New players can't join. If you were already playing, open Continue.",
        );
        return;
      }
      const res = await joinPondhopSession(joinCode, trimmedName, token);
      savePlayerToken(res.session_code, res.player_secret);
      navigate(`/pondhop/lobby/${res.session_code}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to join.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSolo() {
    setBusy(true);
    setError(null);
    try {
      const token = await getApiAccessToken();
      const res = await createPondhopSoloSession(token, {
        difficulty: soloDifficulty,
        ...(trimmedName ? { display_name: trimmedName } : {}),
      });
      saveHostToken(res.short_code, res.host_secret);
      savePlayerToken(res.short_code, res.player_secret);
      navigate(`/pondhop/play/${res.short_code}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to start a computer game.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreate() {
    setBusy(true);
    setError(null);
    try {
      const token = await getApiAccessToken();
      const res = await createPondhopSession(token, trimmedName ? { display_name: trimmedName } : {});
      saveHostToken(res.short_code, res.host_secret);
      savePlayerToken(res.short_code, res.player_secret);
      navigate(`/pondhop/lobby/${res.short_code}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to host.");
    } finally {
      setBusy(false);
    }
  }

  async function continueRoom(code: string, status: PondhopStatus, isOwner: boolean, secret: string | null) {
    setBusy(true);
    setError(null);
    try {
      if (isOwner && isAuthenticated) {
        const token = await getApiAccessToken();
        const res = await resumePondhopHost(token, code);
        saveHostToken(res.short_code, res.host_secret);
        if (res.player_secret) savePlayerToken(res.short_code, res.player_secret);
        status = res.status;
      } else if (secret) {
        savePlayerToken(code, secret);
      }
      navigate(roomPath(code, status));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not resume that room.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="pondhop-app">
      <div className="pondhop-shell">
        <Stack gap="3">
          <div className="pondhop-card-panel">
            <Heading as="h1" size="lg">
              🐸 Pondhop
            </Heading>
            <Text fontSize={APP_TEXT_SIZES.body} mt="1">
              A two-player frog-and-fly card game. Share a room code and play on your phones.
            </Text>
          </div>

          <Tabs.Root value={tab} onValueChange={(e) => setTab(e.value as EntryTab)}>
            <Tabs.List {...APP_SHELL_TAB_LIST_PROPS}>
              <Tabs.Trigger value="join" {...APP_SHELL_TAB_TRIGGER_PROPS}>
                Join
              </Tabs.Trigger>
              <Tabs.Trigger value="host" {...APP_SHELL_TAB_TRIGGER_PROPS}>
                Host
              </Tabs.Trigger>
              <Tabs.Trigger value="continue" {...APP_SHELL_TAB_TRIGGER_PROPS}>
                Continue
              </Tabs.Trigger>
              {showLifetime ? (
                <Tabs.Trigger value="lifetime" {...APP_SHELL_TAB_TRIGGER_PROPS}>
                  Lifetime
                </Tabs.Trigger>
              ) : null}
              <Tabs.Trigger value="help" {...APP_SHELL_TAB_TRIGGER_PROPS}>
                How to play
              </Tabs.Trigger>
            </Tabs.List>
          </Tabs.Root>

          {tab === "join" || tab === "host" ? (
            <div className="pondhop-card-panel">
              <Stack gap="2">
                <Input
                  {...PANEL_FIELD_PROPS}
                  placeholder="Your name"
                  value={name}
                  onChange={(e) => setName(sanitizeDisplayNameInput(e.target.value))}
                />
                {tab === "join" ? (
                  <Input
                    {...PANEL_FIELD_PROPS}
                    placeholder="Room code"
                    value={joinCode}
                    onChange={(e) => setJoinCode(sanitizeRoomCodeInput(e.target.value))}
                    autoCapitalize="characters"
                  />
                ) : null}
                {joinNotFound ? (
                  <Text fontSize={APP_TEXT_SIZES.helper}>No room with that code.</Text>
                ) : null}
                {joinPreview ? (
                  <Text fontSize={APP_TEXT_SIZES.helper}>
                    {joinPreview.players.map((p) => p.display_name).join(" vs ") || "Open room"} ·{" "}
                    {statusLabel(joinPreview.status)}
                  </Text>
                ) : null}
                {tab === "join" ? (
                  <PondButton
                    disabled={
                      busy ||
                      joinCode.length !== 4 ||
                      (!alreadySeated &&
                        joinPreview?.status === "lobby" &&
                        !trimmedName) ||
                      (!alreadySeated && !joinPreview && !trimmedName)
                    }
                    loading={busy}
                    onClick={() => void handleJoin()}
                  >
                    {alreadySeated ? "Rejoin" : "Join room"}
                  </PondButton>
                ) : (
                  <>
                    <PondButton disabled={busy || !canHost} loading={busy} onClick={() => void handleCreate()}>
                      {canHost ? "Create room" : "Sign in to host"}
                    </PondButton>
                    {canHost ? (
                      <Stack gap="2">
                        <Text fontSize={APP_TEXT_SIZES.helper}>Play vs Computer</Text>
                        <Stack gap="1" role="radiogroup" aria-label="Computer difficulty">
                          {DIFFICULTY_OPTIONS.map((opt) => (
                            <label
                              key={opt.value}
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: "0.5rem",
                                cursor: busy ? "not-allowed" : "pointer",
                              }}
                            >
                              <input
                                type="radio"
                                name="pondhop-solo-difficulty"
                                value={opt.value}
                                checked={soloDifficulty === opt.value}
                                disabled={busy}
                                onChange={() => setSoloDifficulty(opt.value)}
                              />
                              <Text fontSize={APP_TEXT_SIZES.body}>{opt.label}</Text>
                            </label>
                          ))}
                        </Stack>
                        <PondButton disabled={busy} loading={busy} onClick={() => void handleSolo()}>
                          Play vs Computer
                        </PondButton>
                      </Stack>
                    ) : null}
                  </>
                )}
              </Stack>
            </div>
          ) : null}

          {tab === "continue" ? (
            <div className="pondhop-card-panel">
              <Stack gap="2">
                {resumeRows.length === 0 && guestCodes.length === 0 ? (
                  <Text fontSize={APP_TEXT_SIZES.body}>No games to continue on this device.</Text>
                ) : null}
                {resumeRows.map((row) => (
                  <HStack key={row.short_code} justify="space-between">
                    <ContinueSummary label={continueLabel(row)} openUntil={row.open_until} />
                    <PondButton
                      size="sm"
                      flexShrink={0}
                      disabled={busy}
                      onClick={() =>
                        void continueRoom(row.short_code, row.status, row.is_owner, row.player_secret)
                      }
                    >
                      Open
                    </PondButton>
                  </HStack>
                ))}
                {storedOnlyCodes
                  .map((code) => (
                    <HStack key={code} justify="space-between">
                      <ContinueSummary label={code} openUntil={guestOpenUntil[code]} />
                      <PondButton
                        size="sm"
                        flexShrink={0}
                        disabled={busy}
                        onClick={() => void continueRoom(code, "lobby", false, loadPlayerToken(code))}
                      >
                        Open
                      </PondButton>
                    </HStack>
                  ))}
              </Stack>
            </div>
          ) : null}

          {tab === "lifetime" && showLifetime ? (
            <div className="pondhop-card-panel">
              <PondhopLifetimeStatsPanel />
            </div>
          ) : null}

          {tab === "help" ? (
            <div className="pondhop-card-panel">
              <PondhopHowToPlay />
            </div>
          ) : null}

          {error ? (
            <Text role="alert" fontSize={APP_TEXT_SIZES.helper}>
              {error}
            </Text>
          ) : null}
        </Stack>
      </div>
    </div>
  );
}
