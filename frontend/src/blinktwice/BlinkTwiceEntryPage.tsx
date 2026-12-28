import { Badge, Box, Collapsible, Flex, Heading, HStack, Input, Stack, Tabs, Text } from "@chakra-ui/react";
import { useEffect, useMemo, useState } from "react";
import { Link as RouterLink, useNavigate, useSearchParams } from "react-router";

import { useAppSession } from "../auth/AppSessionContext";
import { loadGuestDisplayName } from "../guest/guestIdentity";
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
  BlinkTwiceRoomNotFoundError,
  createBlinkTwiceSession,
  fetchBlinkTwiceSession,
  fetchMyBlinkTwiceSessions,
  joinBlinkTwiceSession,
  listStoredBlinkTwicePlayerCodes,
  loadPlayerToken,
  rejoinBlinkTwiceSession,
  resumeBlinkTwiceHost,
  saveHostToken,
  savePlayerToken,
} from "./api";
import { BlinkTwiceError } from "./BlinkTwiceBits";
import "./blinktwice.css";
import BlinkTwiceLifetimeStatsPanel from "./BlinkTwiceLifetimeStatsPanel";
import BlinkTwiceProposePanel from "./BlinkTwiceProposePanel";
import { sanitizeDisplayNameInput, sanitizeRoomCodeInput } from "./blinktwiceUi";
import type {
  BlinkTwiceMySessionRow,
  BlinkTwiceMySessionsResponse,
  BlinkTwiceSessionState,
  BlinkTwiceStatus,
} from "./types";

type EntryTab = "join" | "host" | "continue" | "lifetime" | "propose";
const ENTRY_TABS: EntryTab[] = ["join", "host", "continue", "lifetime", "propose"];

type ResumeTarget = {
  short_code: string;
  status: BlinkTwiceStatus;
  is_owner: boolean;
  player_secret: string | null;
  tv_hosted?: boolean;
  tv_connected?: boolean;
  label: string;
};

function statusLabel(status: BlinkTwiceStatus, round: number, roundCount: number): string {
  if (status === "lobby") return "In lobby";
  if (status === "ended") return "Finished";
  return `Round ${round} of ${roundCount}`;
}

function roomPath(code: string, status: BlinkTwiceStatus): string {
  return status === "lobby" ? `/blinktwice/lobby/${code}` : `/blinktwice/play/${code}`;
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export default function BlinkTwiceEntryPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { sessionUser, isAuthenticated, getApiAccessToken } = useAppSession();
  const isStaff = !!sessionUser?.user?.is_staff;
  const canHost = isAuthenticated && !!sessionUser?.user?.is_approved;
  const showLifetime = isAuthenticated && !!sessionUser?.profile?.blinktwice_completed_session;
  const canPropose = canHost && showLifetime;
  const isMobile = useIsMobile();
  const showProposeTab = canPropose && !isMobile;

  const [tab, setTab] = useState<EntryTab>("join");
  const [proposeOpen, setProposeOpen] = useState(false);
  const [name, setName] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [joinPreview, setJoinPreview] = useState<BlinkTwiceSessionState | null>(null);
  const [joinNotFound, setJoinNotFound] = useState(false);

  const [mine, setMine] = useState<BlinkTwiceMySessionsResponse | null>(null);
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
        const data = await fetchMyBlinkTwiceSessions(token);
        if (!cancelled) setMine(data);
      } catch (e) {
        if (!cancelled) setMineError(e instanceof Error ? e.message : "Could not load your games.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [getApiAccessToken, isAuthenticated]);

  // Guests resume from this browser's guest identity and any stored seat tokens.
  useEffect(() => {
    const codes = listStoredBlinkTwicePlayerCodes();
    if (codes.length === 0) return;
    let cancelled = false;
    void (async () => {
      const found: ResumeTarget[] = [];
      for (const code of codes) {
        try {
          const s = await fetchBlinkTwiceSession(code);
          if (s && s.status !== "ended") {
            found.push({
              short_code: s.short_code,
              status: s.status,
              is_owner: false,
              player_secret: loadPlayerToken(code),
              tv_hosted: s.tv_hosted,
              tv_connected: s.tv_connected,
              label: statusLabel(s.status, s.current_round, s.round_count),
            });
          }
        } catch {
          /* stale code */
        }
      }
      if (!cancelled) setGuestTargets(found);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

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
        tv_hosted: row.tv_hosted,
        tv_connected: row.tv_connected,
        label: statusLabel(row.status, row.current_round, row.round_count),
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
          const s = await fetchBlinkTwiceSession(joinCode);
          if (cancelled) return;
          setJoinPreview(s);
          setJoinNotFound(false);
        } catch (e) {
          if (cancelled) return;
          setJoinPreview(null);
          setJoinNotFound(e instanceof BlinkTwiceRoomNotFoundError);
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
        const res = await resumeBlinkTwiceHost(token, target.short_code);
        saveHostToken(res.short_code, res.host_secret);
        if (res.player_secret) savePlayerToken(res.short_code, res.player_secret);
        status = res.status;
      } else if (target.player_secret) {
        savePlayerToken(target.short_code, target.player_secret);
      }
      if (!loadPlayerToken(target.short_code)) {
        if (target.is_owner && target.tv_hosted) {
          navigate(`/blinktwice/tv/${target.short_code}`);
          return;
        }
        if (target.is_owner) {
          navigate(`/blinktwice/join/${target.short_code}`);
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
      const rejoined = await rejoinBlinkTwiceSession(joinCode, token);
      if (rejoined) {
        savePlayerToken(rejoined.session_code, rejoined.player_secret);
        if (rejoined.host_secret) saveHostToken(rejoined.session_code, rejoined.host_secret);
        navigate(roomPath(rejoined.session_code, rejoined.status ?? joinPreview?.status ?? "lobby"));
        return;
      }
      if (joinStarted) {
        setError(
          "That game has already started. New players can't join. If you were already playing, tap Resume above.",
        );
        return;
      }
      const res = await joinBlinkTwiceSession(joinCode, trimmedName, token);
      savePlayerToken(res.session_code, res.player_secret);
      if (res.host_secret) saveHostToken(res.session_code, res.host_secret);
      navigate(`/blinktwice/lobby/${res.session_code}`);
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
      const res = await createBlinkTwiceSession(token, trimmedName ? { display_name: trimmedName } : {});
      saveHostToken(res.short_code, res.host_secret);
      if (res.player_secret) savePlayerToken(res.short_code, res.player_secret);
      navigate(`/blinktwice/lobby/${res.short_code}`);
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
      const res = await createBlinkTwiceSession(token, { tv_hosted: true });
      saveHostToken(res.short_code, res.host_secret);
      navigate(`/blinktwice/tv/${res.short_code}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to create a TV room.");
    } finally {
      setBusy(false);
    }
  }

  const nameField = (
    <Stack gap="1">
      <Text fontSize={APP_TEXT_SIZES.label} fontWeight="medium">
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

  function renderRow(row: BlinkTwiceMySessionRow) {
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
        <Text fontFamily='"Special Elite", "Courier New", Courier, monospace' fontWeight="bold" letterSpacing="0.12em">
          {row.short_code}
        </Text>
        <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
          {formatDate(row.created_at)}
        </Text>
        <Text flex="1" minW="8rem" fontSize={APP_TEXT_SIZES.helper}>
          {row.player_names.join(", ") || "—"}
        </Text>
        {ended ? (
          <Badge bg="yellow.200" color="black">
            {row.you_won ? "You won!" : row.winner_display_name ? `Winner: ${row.winner_display_name}` : "Completed"}
          </Badge>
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
            onClick={() => navigate(`/blinktwice/tv/${row.short_code}`)}
          >
            Open TV scoreboard
          </PondButton>
        ) : null}
        {row.player_secret || row.is_owner ? (
          <PondButton size="sm" variant={ended ? "outline" : "solid"} disabled={busy} onClick={() => void continueRoom(row)}>
            {ended ? "Results" : "Open"}
          </PondButton>
        ) : null}
      </Flex>
    );
  }

  function renderSection(title: string, rows: BlinkTwiceMySessionRow[]) {
    if (rows.length === 0) return null;
    return (
      <Stack gap="0">
        <Text fontWeight="bold" fontSize={APP_TEXT_SIZES.body}>
          {title}
        </Text>
        {rows.map(renderRow)}
      </Stack>
    );
  }

  const mineEmpty =
    !!mine && mine.open_lobby.length + mine.in_progress.length + mine.completed.length === 0;

  return (
    <Stack flex="1" minH="full" gap="0" className="blinktwice-noir" {...fullBleedStackProps}>
      <Box flex="1" bg="#d8ccb0" px={0} py="2">
        <Box
          {...APP_SHELL_TRAY_PROPS}
          className="blinktwice-noir__sheet"
          maxW="3xl"
          bg="#efe6cf"
          borderColor="#5c5040"
        >
          <Tabs.Root value={tab} onValueChange={(d) => setTab(d.value as EntryTab)} variant="plain">
            <Stack gap="2" px="2" pt="2" pb="2">
              <Box {...PANEL_ENTRY_CARD_PROPS}>
                <HStack justify="space-between" align="flex-start" gap="2" flexWrap="wrap">
                  <Stack gap="1" flex="1" minW="14rem">
                    <Heading as="h1" size={{ base: "lg", md: "xl" }}>
                      👀 Blink Twice
                    </Heading>
                    <Text fontSize={APP_TEXT_SIZES.body} lineHeight="tall">
                      A ransom-note party game for 2–8 phones. Everyone gets a pile of cut-out
                      words, answers the same prompt by arranging magnets on their board, then
                      reads their note aloud. Competitive Mode ranks the notes. Casual Mode skips
                      scoring.
                    </Text>
                  </Stack>
                  {isStaff ? (
                    <PondButton asChild size="sm" variant="outline" colorPalette="sky">
                      <RouterLink to="/blinktwice/admin">Word &amp; prompt admin</RouterLink>
                    </PondButton>
                  ) : null}
                </HStack>
              </Box>
              {resumeTargets.map((t) => (
                <HStack
                  key={t.short_code}
                  justify="space-between"
                  gap="2"
                  px="3"
                  py="2"
                  borderRadius="2px"
                  bg="#e4d3a8"
                  borderWidth="1px"
                  borderColor="#6b5d48"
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
                        onClick={() => navigate(`/blinktwice/tv/${t.short_code}`)}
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
                  <Text fontSize={APP_TEXT_SIZES.label} fontWeight="medium">
                    Room code
                  </Text>
                  <Input
                    {...PANEL_FIELD_PROPS}
                    value={joinCode}
                    placeholder="4-letter code"
                    autoCapitalize="characters"
                    onChange={(e) => setJoinCode(sanitizeRoomCodeInput(e.target.value))}
                  />
                </Stack>
                {alreadySeated || joinStarted ? null : nameField}
                {joinNotFound ? (
                  <BlinkTwiceError message="Room code not found. Double-check it with the host." />
                ) : null}
                {joinStarted && !alreadySeated ? (
                  <BlinkTwiceError message="That game has already started. New players can't join." />
                ) : null}
                {joinFull && !alreadySeated && !joinStarted ? (
                  <BlinkTwiceError message="That room is full." />
                ) : null}
                {nameTaken && !alreadySeated ? (
                  <BlinkTwiceError message="That name is already taken in this room." />
                ) : null}
                {joinPreview && !joinStarted ? (
                  <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                    {joinPreview.players.length} / {joinPreview.max_players} seated:{" "}
                    {joinPreview.players.map((p) => p.display_name).join(", ")}
                  </Text>
                ) : null}
                <BlinkTwiceError message={tab === "join" ? error : null} />
                <PondButton
                  alignSelf="flex-start"
                  loading={busy}
                  disabled={
                    joinCode.length !== 4 ||
                    joinNotFound ||
                    (!alreadySeated && !joinStarted && (!trimmedName || nameTaken || joinFull))
                  }
                  onClick={() => void handleJoin()}
                >
                  {alreadySeated || joinStarted ? "Back to my seat" : "Join game"}
                </PondButton>
              </Stack>
            </Tabs.Content>

            <Tabs.Content value="host" p="2">
              {canHost ? (
                <Stack gap="3">
                  <Text fontSize={APP_TEXT_SIZES.body}>
                    Create a room and share the code. You play on this phone. A TV scoreboard is
                    optional. Pick Competitive or Casual and the number of rounds in the lobby.
                    Casual starts at 2 players; Competitive needs 3.
                  </Text>
                  {nameField}
                  <BlinkTwiceError message={tab === "host" ? error : null} />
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
                  <BlinkTwiceError message={mineError ?? (tab === "continue" ? error : null)} />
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
                <BlinkTwiceLifetimeStatsPanel />
              </Tabs.Content>
            ) : null}

            {showProposeTab ? (
              <Tabs.Content value="propose" p="2">
                <BlinkTwiceProposePanel />
              </Tabs.Content>
            ) : null}

            {canPropose && isMobile ? (
              <Box px="2" pb="2">
                <Box {...PANEL_ENTRY_CARD_PROPS}>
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
                          Propose a word or prompt
                        </Text>
                      </HStack>
                    </Collapsible.Trigger>
                    <Collapsible.Content>
                      <Box pt="2">
                        <BlinkTwiceProposePanel />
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
