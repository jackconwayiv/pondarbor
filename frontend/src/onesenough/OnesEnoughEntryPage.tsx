import { Badge, Box, Collapsible, Flex, Heading, HStack, Input, Stack, Tabs, Text } from "@chakra-ui/react";
import { useEffect, useMemo, useState } from "react";
import { Link as RouterLink, useNavigate, useSearchParams } from "react-router";

import { useAppSession } from "../auth/AppSessionContext";
import PondButton from "../PondButton";
import { APP_SHELL_TAB_LIST_PROPS, APP_SHELL_TAB_TRIGGER_PROPS } from "../theme/appShellTabs";
import {
  APP_SHELL_TRAY_PROPS,
  APP_TEXT_SIZES,
  PANEL_ENTRY_CARD_PROPS,
  PANEL_FIELD_PROPS,
} from "../theme/typography";
import { fullBleedStackProps, useIsMobile } from "../responsive";
import {
  OnesEnoughRoomNotFoundError,
  createOnesEnoughSession,
  fetchMyOnesEnoughSessions,
  fetchOnesEnoughSession,
  joinOnesEnoughSession,
  listStoredOnesEnoughPlayerCodes,
  loadPlayerToken,
  rejoinOnesEnoughSession,
  resumeOnesEnoughHost,
  saveHostToken,
  savePlayerToken,
} from "./api";
import { OnesEnoughError } from "./OnesEnoughBits";
import OnesEnoughLifetimeStatsPanel from "./OnesEnoughLifetimeStatsPanel";
import OnesEnoughProposePanel from "./OnesEnoughProposePanel";
import { sanitizeDisplayNameInput, sanitizeRoomCodeInput } from "./onesenoughUi";
import "./onesenough.css";
import type {
  OnesEnoughMySessionRow,
  OnesEnoughMySessionsResponse,
  OnesEnoughSessionState,
  OnesEnoughStatus,
} from "./types";

type EntryTab = "join" | "host" | "continue" | "lifetime" | "propose";
const ENTRY_TABS: EntryTab[] = ["join", "host", "continue", "lifetime", "propose"];

type ResumeTarget = {
  short_code: string;
  status: OnesEnoughStatus;
  is_owner: boolean;
  player_secret: string | null;
  label: string;
  tv_hosted?: boolean;
  tv_connected?: boolean;
};

function statusLabel(status: OnesEnoughStatus, round: number, roundCount: number): string {
  if (status === "lobby") return "In lobby";
  if (status === "ended") return "Finished";
  return `Round ${round} of ${roundCount}`;
}

function roomPath(code: string, status: OnesEnoughStatus): string {
  return status === "lobby" ? `/onesenough/lobby/${code}` : `/onesenough/play/${code}`;
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export default function OnesEnoughEntryPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { sessionUser, isAuthenticated, getApiAccessToken } = useAppSession();
  const isStaff = !!sessionUser?.user?.is_staff;
  const canHost = isAuthenticated && !!sessionUser?.user?.is_approved;
  const showLifetime = isAuthenticated && !!sessionUser?.profile?.onesenough_completed_session;
  const canPropose = canHost && showLifetime;
  const isMobile = useIsMobile();
  const showProposeTab = canPropose && !isMobile;

  const [tab, setTab] = useState<EntryTab>("join");
  const [proposeOpen, setProposeOpen] = useState(false);
  const [name, setName] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [joinPreview, setJoinPreview] = useState<OnesEnoughSessionState | null>(null);
  const [joinNotFound, setJoinNotFound] = useState(false);
  const [mine, setMine] = useState<OnesEnoughMySessionsResponse | null>(null);
  const [mineError, setMineError] = useState<string | null>(null);
  const [guestTargets, setGuestTargets] = useState<ResumeTarget[]>([]);

  useEffect(() => {
    const raw = searchParams.get("tab") as EntryTab | null;
    if (!raw || !ENTRY_TABS.includes(raw)) return;
    if (raw === "continue" && !canHost) return;
    if (raw === "lifetime" && !showLifetime) return;
    if (raw === "propose") {
      if (!canPropose) return;
      if (isMobile) {
        setProposeOpen(true);
        return;
      }
    }
    setTab(raw);
  }, [canHost, canPropose, isMobile, searchParams, showLifetime]);

  useEffect(() => {
    if (tab === "propose" && !showProposeTab) setTab("join");
  }, [showProposeTab, tab]);

  useEffect(() => {
    const raw = sessionUser?.profile?.display_name ?? "";
    setName(isAuthenticated && raw ? sanitizeDisplayNameInput(raw).trim() : "");
  }, [isAuthenticated, sessionUser?.profile?.display_name]);

  useEffect(() => {
    if (!isAuthenticated || !canHost) return;
    let cancelled = false;
    void (async () => {
      try {
        const token = await getApiAccessToken();
        const data = await fetchMyOnesEnoughSessions(token);
        if (!cancelled) setMine(data);
      } catch (e) {
        if (!cancelled) setMineError(e instanceof Error ? e.message : "Could not load your games.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [canHost, getApiAccessToken, isAuthenticated]);

  useEffect(() => {
    if (isMobile || !isAuthenticated || !canHost) return;
    const id = window.setInterval(() => {
      void (async () => {
        try {
          const token = await getApiAccessToken();
          const data = await fetchMyOnesEnoughSessions(token);
          setMine(data);
        } catch {
          /* keep the last successful list */
        }
      })();
    }, 4000);
    return () => window.clearInterval(id);
  }, [canHost, getApiAccessToken, isAuthenticated, isMobile]);

  useEffect(() => {
    const codes = listStoredOnesEnoughPlayerCodes();
    if (codes.length === 0) return;
    let cancelled = false;
    const load = () => {
      void (async () => {
        const found: ResumeTarget[] = [];
        for (const code of codes) {
          const secret = loadPlayerToken(code);
          if (!secret) continue;
          try {
            const s = await fetchOnesEnoughSession(code);
            if (s && s.status !== "ended") {
              found.push({
                short_code: s.short_code,
                status: s.status,
                is_owner: false,
                player_secret: secret,
                label: statusLabel(s.status, s.current_round, s.round_count),
                tv_hosted: s.tv_hosted,
                tv_connected: s.tv_connected,
              });
            }
          } catch {
            /* stale */
          }
        }
        if (!cancelled) setGuestTargets(found);
      })();
    };
    load();
    if (isMobile) {
      return () => {
        cancelled = true;
      };
    }
    const id = window.setInterval(load, 4000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [isMobile]);

  const resumeTargets = useMemo(() => {
    const out: ResumeTarget[] = [];
    const seen = new Set<string>();
    for (const row of [...(mine?.in_progress ?? []), ...(mine?.open_lobby ?? [])]) {
      seen.add(row.short_code);
      out.push({
        short_code: row.short_code,
        status: row.status,
        is_owner: row.is_owner,
        player_secret: row.player_secret,
        label: statusLabel(row.status, row.current_round, row.round_count),
        tv_hosted: row.tv_hosted,
        tv_connected: row.tv_connected,
      });
    }
    for (const t of guestTargets) if (!seen.has(t.short_code)) out.push(t);
    return out.slice(0, 3);
  }, [guestTargets, mine]);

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
          const s = await fetchOnesEnoughSession(joinCode);
          if (cancelled) return;
          setJoinPreview(s);
          setJoinNotFound(false);
        } catch (e) {
          if (cancelled) return;
          setJoinPreview(null);
          setJoinNotFound(e instanceof OnesEnoughRoomNotFoundError);
        }
      })();
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [joinCode]);

  const trimmedName = name.trim();
  const nameTaken =
    !!trimmedName &&
    !!joinPreview?.players.some((p) => p.display_name.toLowerCase() === trimmedName.toLowerCase());
  const joinStarted = !!joinPreview && joinPreview.status !== "lobby";
  const joinFull = !!joinPreview && joinPreview.players.length >= joinPreview.max_players;
  const alreadySeated = joinCode.length === 4 && !!loadPlayerToken(joinCode);

  async function continueRoom(
    target: Pick<ResumeTarget, "short_code" | "status" | "is_owner" | "player_secret" | "tv_hosted">,
  ) {
    setBusy(true);
    setError(null);
    try {
      let status = target.status;
      if (target.is_owner && isAuthenticated) {
        const token = await getApiAccessToken();
        const res = await resumeOnesEnoughHost(token, target.short_code);
        saveHostToken(res.short_code, res.host_secret);
        if (res.player_secret) savePlayerToken(res.short_code, res.player_secret);
        status = res.status;
      } else if (target.player_secret) {
        savePlayerToken(target.short_code, target.player_secret);
      }
      if (!loadPlayerToken(target.short_code)) {
        if (target.is_owner && target.tv_hosted) {
          navigate(`/onesenough/tv/${target.short_code}`);
          return;
        }
        if (target.is_owner) {
          navigate(`/onesenough/join/${target.short_code}`);
          return;
        }
        throw new Error("No seat found for this room on this device.");
      }
      navigate(roomPath(target.short_code, status));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not resume that room.");
    } finally {
      setBusy(false);
    }
  }

  async function handleJoin() {
    if (alreadySeated && joinPreview) {
      navigate(roomPath(joinCode, joinPreview.status));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const token = isAuthenticated ? await getApiAccessToken() : null;
      if (token) {
        const rejoined = await rejoinOnesEnoughSession(joinCode, token);
        if (rejoined) {
          savePlayerToken(rejoined.session_code, rejoined.player_secret);
          if (rejoined.host_secret) saveHostToken(rejoined.session_code, rejoined.host_secret);
          navigate(roomPath(rejoined.session_code, rejoined.status ?? joinPreview?.status ?? "lobby"));
          return;
        }
      }
      if (joinStarted) {
        setError(
          "That game has already started. New players can't join. If you were already playing, sign in with the same account or tap Resume above.",
        );
        return;
      }
      const res = await joinOnesEnoughSession(joinCode, trimmedName, token);
      savePlayerToken(res.session_code, res.player_secret);
      if (res.host_secret) saveHostToken(res.session_code, res.host_secret);
      navigate(`/onesenough/lobby/${res.session_code}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to join.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreate() {
    setBusy(true);
    setError(null);
    try {
      const token = await getApiAccessToken();
      const res = await createOnesEnoughSession(token, trimmedName ? { display_name: trimmedName } : {});
      saveHostToken(res.short_code, res.host_secret);
      if (res.player_secret) savePlayerToken(res.short_code, res.player_secret);
      navigate(`/onesenough/lobby/${res.short_code}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to create a game.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateTv() {
    setBusy(true);
    setError(null);
    try {
      const token = await getApiAccessToken();
      const res = await createOnesEnoughSession(token, { tv_hosted: true });
      saveHostToken(res.short_code, res.host_secret);
      navigate(`/onesenough/tv/${res.short_code}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to create a TV room.");
    } finally {
      setBusy(false);
    }
  }

  const nameField = (
    <Stack gap="1">
      <Text className="onesenough-label" fontSize={APP_TEXT_SIZES.label} fontWeight="medium">
        Your name
      </Text>
      <Input
        {...PANEL_FIELD_PROPS}
        value={name}
        maxLength={12}
        placeholder="Letters, numbers, spaces (max 12)"
        onChange={(e) => setName(sanitizeDisplayNameInput(e.target.value))}
      />
    </Stack>
  );

  function renderRow(row: OnesEnoughMySessionRow) {
    const ended = row.status === "ended";
    return (
      <Flex
        key={row.short_code}
        gap="2"
        py="2"
        align="center"
        flexWrap="wrap"
        borderBottomWidth="1px"
        borderColor="border"
      >
        <Text className="onesenough-code-inline" fontWeight="bold">
          {row.short_code}
        </Text>
        <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
          {formatDate(row.created_at)}
        </Text>
        <Text flex="1" minW="8rem" fontSize={APP_TEXT_SIZES.helper}>
          {row.player_names.join(", ") || "—"}
        </Text>
        {ended ? (
          <Badge className="onesenough-badge">Completed</Badge>
        ) : (
          <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
            {statusLabel(row.status, row.current_round, row.round_count)}
          </Text>
        )}
        {!isMobile && !ended && !row.tv_connected ? (
          <PondButton
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => navigate(`/onesenough/tv/${row.short_code}`)}
          >
            Open TV scoreboard
          </PondButton>
        ) : null}
        {row.player_secret || row.is_owner ? (
          <PondButton
            size="sm"
            variant={ended ? "outline" : "solid"}
            disabled={busy}
            onClick={() => void continueRoom(row)}
          >
            {ended ? "Results" : "Open"}
          </PondButton>
        ) : null}
      </Flex>
    );
  }

  function renderSection(title: string, rows: OnesEnoughMySessionRow[]) {
    if (rows.length === 0) return null;
    return (
      <Stack gap="0">
        <Text className="onesenough-section-title" fontSize={APP_TEXT_SIZES.body}>
          {title}
        </Text>
        {rows.map(renderRow)}
      </Stack>
    );
  }

  const mineEmpty =
    !!mine && mine.open_lobby.length + mine.in_progress.length + mine.completed.length === 0;

  return (
    <Stack flex="1" minH="full" gap="0" className="onesenough-court" {...fullBleedStackProps}>
      <Box
        flex="1"
        className="onesenough-court__canvas"
        px={{ base: "6px", md: "10px" }}
        py={{ base: "6px", md: "10px" }}
      >
        <Box {...APP_SHELL_TRAY_PROPS} className="onesenough-court__tray" maxW="3xl">
          <Tabs.Root value={tab} onValueChange={(d) => setTab(d.value as EntryTab)} variant="plain">
            <Stack gap="3" px="3" pt="3" pb="3">
              <Box {...PANEL_ENTRY_CARD_PROPS} className="onesenough-intro">
                <HStack justify="space-between" align="flex-start" gap="2" flexWrap="wrap">
                  <Stack gap="2" flex="1" minW="14rem">
                    <Heading as="h1" className="onesenough-title">
                      One&apos;s Enough
                    </Heading>
                    <Text className="onesenough-editorial" fontSize={APP_TEXT_SIZES.body} lineHeight="tall">
                      A cooperative one-word clue party game for 3–8 phones (or 2 in exhibition
                      mode). Clue givers write single-word clues for a secret word; cancel
                      duplicates; the guesser gets one spoken try. Team score is remembered as a %.
                    </Text>
                  </Stack>
                  {isStaff ? (
                    <PondButton asChild size="sm" variant="outline" colorPalette="sky">
                      <RouterLink to="/onesenough/admin">Content admin</RouterLink>
                    </PondButton>
                  ) : null}
                </HStack>
              </Box>
              {resumeTargets.map((t) => (
                <HStack
                  key={t.short_code}
                  className="onesenough-resume"
                  justify="space-between"
                  gap="2"
                  px="3"
                  py="2"
                >
                  <Text fontSize={APP_TEXT_SIZES.body}>
                    Resume <b>{t.short_code}</b> · {t.label}
                  </Text>
                  <HStack gap="2">
                    {!isMobile && t.status !== "ended" && !t.tv_connected ? (
                      <PondButton
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => navigate(`/onesenough/tv/${t.short_code}`)}
                      >
                        Open TV scoreboard
                      </PondButton>
                    ) : null}
                    <PondButton size="sm" disabled={busy} onClick={() => void continueRoom(t)}>
                      Resume
                    </PondButton>
                  </HStack>
                </HStack>
              ))}
            </Stack>

            <Tabs.List {...APP_SHELL_TAB_LIST_PROPS}>
              <Tabs.Trigger value="join" {...APP_SHELL_TAB_TRIGGER_PROPS}>
                Join
              </Tabs.Trigger>
              <Tabs.Trigger value="host" {...APP_SHELL_TAB_TRIGGER_PROPS}>
                Host
              </Tabs.Trigger>
              {canHost ? (
                <Tabs.Trigger value="continue" {...APP_SHELL_TAB_TRIGGER_PROPS}>
                  My games
                </Tabs.Trigger>
              ) : null}
              {showLifetime ? (
                <Tabs.Trigger value="lifetime" {...APP_SHELL_TAB_TRIGGER_PROPS}>
                  Lifetime
                </Tabs.Trigger>
              ) : null}
              {showProposeTab ? (
                <Tabs.Trigger value="propose" {...APP_SHELL_TAB_TRIGGER_PROPS}>
                  Propose
                </Tabs.Trigger>
              ) : null}
            </Tabs.List>

            <Tabs.Content value="join" p="2">
              <Stack gap="3">
                <Stack gap="1">
                  <Text className="onesenough-label" fontSize={APP_TEXT_SIZES.label} fontWeight="medium">
                    Room code
                  </Text>
                  <Input
                    {...PANEL_FIELD_PROPS}
                    className="onesenough-code-input"
                    value={joinCode}
                    placeholder="4-letter code"
                    autoCapitalize="characters"
                    onChange={(e) => setJoinCode(sanitizeRoomCodeInput(e.target.value))}
                  />
                </Stack>
                {alreadySeated || (isAuthenticated && joinStarted) ? null : nameField}
                {joinNotFound ? (
                  <OnesEnoughError message="Room code not found. Double-check it with the host." />
                ) : null}
                {joinStarted && !alreadySeated ? (
                  <OnesEnoughError message="That game has already started. New players can't join. If you were already playing, sign in with the same account or tap Resume above." />
                ) : null}
                {joinFull && !alreadySeated && !joinStarted ? (
                  <OnesEnoughError message="That room is full." />
                ) : null}
                {nameTaken && !alreadySeated ? (
                  <OnesEnoughError message="That name is already taken in this room." />
                ) : null}
                {joinPreview && !joinStarted ? (
                  <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                    {joinPreview.players.length} / {joinPreview.max_players} seated:{" "}
                    {joinPreview.players.map((p) => p.display_name).join(", ")}
                  </Text>
                ) : null}
                <OnesEnoughError message={tab === "join" ? error : null} />
                <PondButton
                  alignSelf="flex-start"
                  loading={busy}
                  disabled={
                    joinCode.length !== 4 ||
                    joinNotFound ||
                    (!alreadySeated &&
                      !isAuthenticated &&
                      (!trimmedName || nameTaken || joinStarted || joinFull)) ||
                    (!alreadySeated &&
                      isAuthenticated &&
                      !joinStarted &&
                      (!trimmedName || nameTaken || joinFull))
                  }
                  onClick={() => void handleJoin()}
                >
                  {alreadySeated || (isAuthenticated && joinStarted) ? "Back to my seat" : "Join game"}
                </PondButton>
              </Stack>
            </Tabs.Content>

            <Tabs.Content value="host" p="2">
              {canHost ? (
                <Stack gap="3">
                  <Text fontSize={APP_TEXT_SIZES.body}>
                    Create a room and share the code. You play on this phone. A TV scoreboard is
                    optional. Round count is set from how many people sit when you start. Two
                    players starts exhibition mode (3 clues, no cancel step).
                  </Text>
                  {nameField}
                  <OnesEnoughError message={tab === "host" ? error : null} />
                  <HStack gap="2" flexWrap="wrap">
                    <PondButton loading={busy} onClick={() => void handleCreate()}>
                      Create room
                    </PondButton>
                    <PondButton variant="outline" loading={busy} onClick={() => void handleCreateTv()}>
                      Host on TV
                    </PondButton>
                  </HStack>
                </Stack>
              ) : (
                <Text fontSize={APP_TEXT_SIZES.body} color="fg.muted">
                  Sign in with an approved account to host. Guests can join any room with its code.
                </Text>
              )}
            </Tabs.Content>

            {canHost ? (
              <Tabs.Content value="continue" p="2">
                <Stack gap="3">
                  <OnesEnoughError message={mineError ?? (tab === "continue" ? error : null)} />
                  {!mine && !mineError ? (
                    <Text fontSize={APP_TEXT_SIZES.body} color="fg.muted">
                      Loading your games…
                    </Text>
                  ) : null}
                  {mineEmpty ? (
                    <Text fontSize={APP_TEXT_SIZES.body} color="fg.muted">
                      No games yet. Host one or join with a code.
                    </Text>
                  ) : null}
                  {mine ? (
                    <>
                      {renderSection("In progress", mine.in_progress)}
                      {renderSection("Open lobbies", mine.open_lobby)}
                      {renderSection("Completed", mine.completed.slice(0, 20))}
                    </>
                  ) : null}
                </Stack>
              </Tabs.Content>
            ) : null}

            {showLifetime ? (
              <Tabs.Content value="lifetime" p="2">
                <OnesEnoughLifetimeStatsPanel />
              </Tabs.Content>
            ) : null}

            {showProposeTab ? (
              <Tabs.Content value="propose" p="2">
                <OnesEnoughProposePanel />
              </Tabs.Content>
            ) : null}

            {canPropose && isMobile ? (
              <Box px="2" pb="2">
                <Box {...PANEL_ENTRY_CARD_PROPS} className="onesenough-card">
                  <Collapsible.Root open={proposeOpen} onOpenChange={(d) => setProposeOpen(d.open)}>
                    <Collapsible.Trigger asChild>
                      <HStack as="button" w="full" gap="2" textAlign="left" cursor="pointer">
                        <Text
                          as="span"
                          transform={proposeOpen ? "rotate(90deg)" : "rotate(0deg)"}
                          transition="transform 0.15s ease"
                          lineHeight="1"
                        >
                          ›
                        </Text>
                        <Text as="span" flex="1" fontWeight="semibold" fontSize={APP_TEXT_SIZES.body}>
                          Propose a secret word
                        </Text>
                      </HStack>
                    </Collapsible.Trigger>
                    <Collapsible.Content>
                      <Box pt="2">
                        <OnesEnoughProposePanel />
                      </Box>
                    </Collapsible.Content>
                  </Collapsible.Root>
                </Box>
              </Box>
            ) : null}
          </Tabs.Root>
        </Box>
      </Box>
    </Stack>
  );
}
