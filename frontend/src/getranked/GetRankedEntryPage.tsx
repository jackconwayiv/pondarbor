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
  GetRankedRoomNotFoundError,
  createGetRankedSession,
  fetchGetRankedHand,
  fetchGetRankedSession,
  fetchMyGetRankedSessions,
  joinGetRankedSession,
  listStoredGetRankedPlayerCodes,
  loadPlayerToken,
  rejoinGetRankedSession,
  resumeGetRankedHost,
  saveHostToken,
  savePlayerToken,
} from "./api";
import { GetRankedError } from "./GetRankedBits";
import "./getranked.css";
import GetRankedLifetimeStatsPanel from "./GetRankedLifetimeStatsPanel";
import GetRankedProposePanel from "./GetRankedProposePanel";
import {
  MODE_LABELS,
  formatGrade,
  sanitizeDisplayNameInput,
  sanitizeRoomCodeInput,
} from "./getrankedUi";
import type {
  GetRankedMySessionRow,
  GetRankedMySessionsResponse,
  GetRankedSessionState,
  GetRankedStatus,
} from "./types";

type EntryTab = "join" | "host" | "continue" | "lifetime" | "propose";
const ENTRY_TABS: EntryTab[] = ["join", "host", "continue", "lifetime", "propose"];

type ResumeTarget = {
  short_code: string;
  status: GetRankedStatus;
  is_owner: boolean;
  player_secret: string | null;
  label: string;
  tv_hosted?: boolean;
  tv_connected?: boolean;
};

function statusLabel(status: GetRankedStatus, round: number, roundCount: number): string {
  if (status === "lobby") return "In lobby";
  if (status === "ended") return "Finished";
  return `Round ${round} of ${roundCount}`;
}

function roomPath(code: string, status: GetRankedStatus): string {
  return status === "lobby" ? `/getranked/lobby/${code}` : `/getranked/play/${code}`;
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function resultSummary(row: GetRankedMySessionRow): string {
  const res = row.result;
  if (!res) return "";
  if (res.mode === "collaborative") {
    return res.grade != null ? `Grade: ${formatGrade(res.grade)}` : "";
  }
  return res.winner_names.length ? `Winner: ${res.winner_names.join(", ")}` : "Dead heat";
}

export default function GetRankedEntryPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { sessionUser, isAuthenticated, getApiAccessToken } = useAppSession();
  const isStaff = !!sessionUser?.user?.is_staff;
  const canHost = isAuthenticated && !!sessionUser?.user?.is_approved;
  const showLifetime = isAuthenticated && !!sessionUser?.profile?.getranked_completed_session;
  const canPropose = canHost && showLifetime;
  const isMobile = useIsMobile();
  const showProposeTab = canPropose && !isMobile;

  const [tab, setTab] = useState<EntryTab>("join");
  const [proposeOpen, setProposeOpen] = useState(false);
  const [name, setName] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [joinPreview, setJoinPreview] = useState<GetRankedSessionState | null>(null);
  const [joinNotFound, setJoinNotFound] = useState(false);
  const [mine, setMine] = useState<GetRankedMySessionsResponse | null>(null);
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
        const data = await fetchMyGetRankedSessions(token);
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
          const data = await fetchMyGetRankedSessions(token);
          setMine(data);
        } catch {
          /* keep the last successful list */
        }
      })();
    }, 4000);
    return () => window.clearInterval(id);
  }, [canHost, getApiAccessToken, isAuthenticated, isMobile]);

  useEffect(() => {
    const codes = listStoredGetRankedPlayerCodes();
    if (codes.length === 0) return;
    let cancelled = false;
    const load = () => {
      void (async () => {
        const found: ResumeTarget[] = [];
        for (const code of codes) {
          const secret = loadPlayerToken(code);
          if (!secret) continue;
          try {
            const s = await fetchGetRankedHand(code, secret);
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
    return out;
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
          const s = await fetchGetRankedSession(joinCode);
          if (cancelled) return;
          setJoinPreview(s);
          setJoinNotFound(false);
        } catch (e) {
          if (cancelled) return;
          setJoinPreview(null);
          setJoinNotFound(e instanceof GetRankedRoomNotFoundError);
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
        const res = await resumeGetRankedHost(token, target.short_code);
        saveHostToken(res.short_code, res.host_secret);
        if (res.player_secret) savePlayerToken(res.short_code, res.player_secret);
        status = res.status;
      } else if (target.player_secret) {
        savePlayerToken(target.short_code, target.player_secret);
      }
      if (!loadPlayerToken(target.short_code)) {
        if (target.is_owner && target.tv_hosted) {
          navigate(`/getranked/tv/${target.short_code}`);
          return;
        }
        if (target.is_owner) {
          navigate(`/getranked/join/${target.short_code}`);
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
        const rejoined = await rejoinGetRankedSession(joinCode, token);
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
      const res = await joinGetRankedSession(joinCode, trimmedName, token);
      savePlayerToken(res.session_code, res.player_secret);
      if (res.host_secret) saveHostToken(res.session_code, res.host_secret);
      navigate(`/getranked/lobby/${res.session_code}`);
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
      const res = await createGetRankedSession(token, trimmedName ? { display_name: trimmedName } : {});
      saveHostToken(res.short_code, res.host_secret);
      if (res.player_secret) savePlayerToken(res.short_code, res.player_secret);
      navigate(`/getranked/lobby/${res.short_code}`);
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
      const res = await createGetRankedSession(token, { tv_hosted: true });
      saveHostToken(res.short_code, res.host_secret);
      navigate(`/getranked/tv/${res.short_code}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to create a TV room.");
    } finally {
      setBusy(false);
    }
  }

  const nameField = (
    <Stack gap="1">
      <Text className="getranked-label" fontSize={APP_TEXT_SIZES.label} fontWeight="medium">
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

  function renderRow(row: GetRankedMySessionRow) {
    const ended = row.status === "ended";
    const summary = ended ? resultSummary(row) : "";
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
        <Text className="getranked-mono" fontFamily="mono" fontWeight="bold">
          {row.short_code}
        </Text>
        <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
          {formatDate(row.created_at)} · {MODE_LABELS[row.mode] ?? row.mode}
        </Text>
        <Stack gap="0" flex="1" minW="8rem">
          <Text fontSize={APP_TEXT_SIZES.helper}>{row.player_names.join(", ") || "—"}</Text>
          {summary ? (
            <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
              {summary}
            </Text>
          ) : null}
        </Stack>
        {ended ? (
          <Badge bg="yellow.200" color="black">
            Completed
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
            className="getranked-button-outline"
            disabled={busy}
            onClick={() => navigate(`/getranked/tv/${row.short_code}`)}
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

  function renderSection(title: string, rows: GetRankedMySessionRow[]) {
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
    <Stack flex="1" minH="full" gap="0" className="getranked-lab" {...fullBleedStackProps}>
      <Box flex="1" className="getranked-lab__canvas" bg="bg" px={0} py="2">
        <Box {...APP_SHELL_TRAY_PROPS} className="getranked-lab__tray" maxW="3xl">
          <Tabs.Root value={tab} onValueChange={(d) => setTab(d.value as EntryTab)} variant="plain">
            <Stack gap="2" px="2" pt="2" pb="2">
              <Box {...PANEL_ENTRY_CARD_PROPS} className="getranked-intro">
                <HStack justify="space-between" align="flex-start" gap="2" flexWrap="wrap">
                  <Stack gap="1" flex="1" minW="14rem">
                    <Heading as="h1" size={{ base: "lg", md: "xl" }}>
                      📊 Get Ranked!
                    </Heading>
                    <Text fontSize={APP_TEXT_SIZES.body} lineHeight="tall">
                      A how-well-do-you-know-me ranking party game for 3–8 phones (or 2 in
                      Head-to-Head). Each round the Subject secretly ranks five topics from best to
                      worst; everyone else tries to match their order. Play together for a group
                      grade, or compete for the top spot.
                    </Text>
                  </Stack>
                  {isStaff ? (
                    <PondButton asChild size="sm" variant="outline"
                      className="getranked-button-outline" colorPalette="sky">
                      <RouterLink to="/getranked/admin">Content admin</RouterLink>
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
                  className="getranked-resume"
                  borderRadius="lg"
                  bg="lilypad.subtle"
                  borderWidth="1px"
                  borderColor="lilypad.solid"
                >
                  <Stack gap="0">
                    <Text fontSize={APP_TEXT_SIZES.body}>
                      Resume game <b className="getranked-mono">{t.short_code}</b>
                    </Text>
                    <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                      {t.label}. Tap Resume to return to your seat.
                    </Text>
                  </Stack>
                  <HStack gap="2">
                    {!isMobile && t.status !== "ended" && !t.tv_connected ? (
                      <PondButton
                        size="sm"
                        variant="outline"
                        className="getranked-button-outline"
                        disabled={busy}
                        onClick={() => navigate(`/getranked/tv/${t.short_code}`)}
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
                  <Text className="getranked-label" fontSize={APP_TEXT_SIZES.label} fontWeight="medium">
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
                {alreadySeated || (isAuthenticated && joinStarted) ? null : nameField}
                {joinNotFound ? (
                  <GetRankedError message="Room code not found. Double-check it with the host." />
                ) : null}
                {joinStarted && !alreadySeated ? (
                  <GetRankedError message="That game has already started. New players can't join. If you were already playing, sign in with the same account or tap Resume above." />
                ) : null}
                {joinFull && !alreadySeated && !joinStarted ? (
                  <GetRankedError message="That room is full." />
                ) : null}
                {nameTaken && !alreadySeated ? (
                  <GetRankedError message="That name is already taken in this room." />
                ) : null}
                {joinPreview && !joinStarted ? (
                  <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                    {joinPreview.players.length} / {joinPreview.max_players} seated:{" "}
                    {joinPreview.players.map((p) => p.display_name).join(", ")}
                  </Text>
                ) : null}
                <GetRankedError message={tab === "join" ? error : null} />
                <PondButton
                  alignSelf="flex-start"
                  loading={busy}
                  disabled={
                    joinCode.length !== 4 ||
                    joinNotFound ||
                    (!alreadySeated &&
                      !isAuthenticated &&
                      (!trimmedName || nameTaken || joinStarted || joinFull)) ||
                    (!alreadySeated && isAuthenticated && !joinStarted && (!trimmedName || nameTaken || joinFull))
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
                    optional. Pick Collaborative or Competitive and how many times each player is
                    the Subject in the lobby. Two players always play Head-to-Head.
                  </Text>
                  {nameField}
                  <GetRankedError message={tab === "host" ? error : null} />
                  <HStack gap="2" flexWrap="wrap">
                    <PondButton loading={busy} onClick={() => void handleCreate()}>
                      Create room
                    </PondButton>
                    <PondButton
                      variant="outline"
                      className="getranked-button-outline"
                      loading={busy}
                      onClick={() => void handleCreateTv()}
                    >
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
                  <GetRankedError message={mineError ?? (tab === "continue" ? error : null)} />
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
                <GetRankedLifetimeStatsPanel />
              </Tabs.Content>
            ) : null}

            {showProposeTab ? (
              <Tabs.Content value="propose" p="2">
                <GetRankedProposePanel />
              </Tabs.Content>
            ) : null}

            {canPropose && isMobile ? (
              <Box px="2" pb="2">
                <Box {...PANEL_ENTRY_CARD_PROPS} className="getranked-intro">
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
                          Propose a topic
                        </Text>
                      </HStack>
                    </Collapsible.Trigger>
                    <Collapsible.Content>
                      <Box pt="2">
                        <GetRankedProposePanel />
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
