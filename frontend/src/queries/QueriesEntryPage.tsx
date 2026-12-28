import { Badge, Box, Collapsible, Flex, Heading, HStack, Input, Stack, Tabs, Text } from "@chakra-ui/react";
import { useEffect, useMemo, useState } from "react";
import { Link as RouterLink, useNavigate, useSearchParams } from "react-router";

import { useAppSession } from "../auth/AppSessionContext";
import { loadGuestDisplayName } from "../guest/guestIdentity";
import PondButton from "../PondButton";
import { APP_SHELL_TAB_LIST_PROPS, APP_SHELL_TAB_TRIGGER_PROPS } from "../theme/appShellTabs";
import {
  APP_TEXT_SIZES,
  PANEL_ENTRY_CARD_PROPS,
  PANEL_FIELD_PROPS,
} from "../theme/typography";
import { useIsMobile } from "../responsive";
import {
  QueriesRoomNotFoundError,
  createQueriesSession,
  fetchMyQueriesSessions,
  fetchQueriesSession,
  joinQueriesSession,
  rejoinQueriesSession,
  listStoredQueriesPlayerCodes,
  loadPlayerToken,
  resumeQueriesHost,
  saveHostToken,
  savePlayerToken,
} from "./api";
import { QueriesError, QueriesShell } from "./QueriesBits";
import QueriesHeartsPanel from "./QueriesHeartsPanel";
import QueriesProposePanel from "./QueriesProposePanel";
import {
  endedReasonLabel,
  sanitizeDisplayNameInput,
  sanitizeRoomCodeInput,
  statusLabel,
} from "./queriesUi";
import type {
  QueriesMySessionRow,
  QueriesMySessionsResponse,
  QueriesSessionState,
  QueriesStatus,
} from "./types";

type EntryTab = "join" | "host" | "continue" | "hearts" | "propose";
const ENTRY_TABS: EntryTab[] = ["join", "host", "continue", "hearts", "propose"];

type ResumeTarget = {
  short_code: string;
  status: QueriesStatus;
  is_owner: boolean;
  player_secret: string | null;
  label: string;
};

function roomPath(code: string, status: QueriesStatus): string {
  return status === "lobby" ? `/queries/lobby/${code}` : `/queries/play/${code}`;
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export default function QueriesEntryPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { sessionUser, isAuthenticated, getApiAccessToken } = useAppSession();
  const isStaff = !!sessionUser?.user?.is_staff;
  const canHost = isAuthenticated && !!sessionUser?.user?.is_approved;
  const canPropose = canHost && !!sessionUser?.profile?.queries_enrolled_session;
  const isMobile = useIsMobile();
  const showProposeTab = canPropose && !isMobile;

  const [tab, setTab] = useState<EntryTab>("join");
  const [proposeOpen, setProposeOpen] = useState(false);
  const [name, setName] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [joinPreview, setJoinPreview] = useState<QueriesSessionState | null>(null);
  const [joinNotFound, setJoinNotFound] = useState(false);
  const [mine, setMine] = useState<QueriesMySessionsResponse | null>(null);
  const [mineError, setMineError] = useState<string | null>(null);
  const [guestTargets, setGuestTargets] = useState<ResumeTarget[]>([]);

  useEffect(() => {
    const raw = searchParams.get("tab") as EntryTab | null;
    if (!raw || !ENTRY_TABS.includes(raw)) return;
    if (raw === "continue" && !canHost) return;
    if (raw === "hearts" && !canHost) return;
    if (raw === "propose") {
      if (!canPropose) return;
      if (isMobile) {
        setProposeOpen(true);
        return;
      }
    }
    setTab(raw);
  }, [canHost, canPropose, isMobile, searchParams]);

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
        const data = await fetchMyQueriesSessions(token);
        if (!cancelled) setMine(data);
      } catch (e) {
        if (!cancelled) setMineError(e instanceof Error ? e.message : "Could not load your games.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [getApiAccessToken, isAuthenticated]);

  useEffect(() => {
    const codes = listStoredQueriesPlayerCodes();
    if (codes.length === 0) return;
    let cancelled = false;
    void (async () => {
      const found: ResumeTarget[] = [];
      for (const code of codes) {
        try {
          const s = await fetchQueriesSession(code);
          if (s && s.status !== "ended") {
            found.push({
              short_code: s.short_code,
              status: s.status,
              is_owner: false,
              player_secret: loadPlayerToken(code),
              label: statusLabel(s.status, s.current_round),
            });
          }
        } catch {
          /* stale */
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
        label: statusLabel(row.status, row.current_round),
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
          const s = await fetchQueriesSession(joinCode);
          if (cancelled) return;
          setJoinPreview(s);
          setJoinNotFound(false);
        } catch (e) {
          if (cancelled) return;
          setJoinPreview(null);
          setJoinNotFound(e instanceof QueriesRoomNotFoundError);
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
  const alreadySeated = joinCode.length === 4 && !!loadPlayerToken(joinCode);

  async function continueRoom(
    target: Pick<ResumeTarget, "short_code" | "status" | "is_owner" | "player_secret">,
  ) {
    setBusy(true);
    setError(null);
    try {
      let status = target.status;
      if (target.is_owner && isAuthenticated) {
        const token = await getApiAccessToken();
        const res = await resumeQueriesHost(token, target.short_code);
        saveHostToken(res.short_code, res.host_secret);
        if (res.player_secret) savePlayerToken(res.short_code, res.player_secret);
        status = res.status;
      } else if (target.player_secret) {
        savePlayerToken(target.short_code, target.player_secret);
      }
      if (!loadPlayerToken(target.short_code)) {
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
      const rejoined = await rejoinQueriesSession(joinCode, token);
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
      const res = await joinQueriesSession(joinCode, trimmedName, token);
      savePlayerToken(res.session_code, res.player_secret);
      navigate(`/queries/lobby/${res.session_code}`);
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
      const res = await createQueriesSession(token, trimmedName ? { display_name: trimmedName } : {});
      saveHostToken(res.short_code, res.host_secret);
      savePlayerToken(res.short_code, res.player_secret);
      navigate(`/queries/lobby/${res.short_code}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to create a game.");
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

  function renderRow(row: QueriesMySessionRow) {
    const ended = row.status === "ended";
    const summary = ended ? endedReasonLabel(row.ended_reason) : "";
    return (
      <Flex
        key={row.short_code}
        gap="2"
        py="2"
        align="center"
        flexWrap="wrap"
        borderBottomWidth="1px"
        borderColor="var(--qb-line)"
      >
        <Text fontWeight="bold" letterSpacing="0.12em">
          {row.short_code}
        </Text>
        <Text className="queries-muted" fontSize={APP_TEXT_SIZES.helper}>
          {formatDate(row.created_at)}
        </Text>
        <Stack gap="0" flex="1" minW="8rem">
          <Text fontSize={APP_TEXT_SIZES.helper}>{row.player_names.join(", ") || "—"}</Text>
          {summary ? (
            <Text className="queries-muted" fontSize={APP_TEXT_SIZES.helper}>
              {summary}
            </Text>
          ) : null}
        </Stack>
        {ended ? (
          <Badge bg="var(--qb-butter)" color="var(--qb-coffee)">
            Closed
          </Badge>
        ) : (
          <Text className="queries-muted" fontSize={APP_TEXT_SIZES.helper}>
            {statusLabel(row.status, row.current_round)}
          </Text>
        )}
        {row.player_secret || row.is_owner ? (
          <PondButton
            size="sm"
            variant={ended ? "outline" : "solid"}
            disabled={busy}
            onClick={() => void continueRoom(row)}
          >
            Open
          </PondButton>
        ) : null}
      </Flex>
    );
  }

  function renderSection(title: string, rows: QueriesMySessionRow[]) {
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
    <QueriesShell maxW="3xl">
      <Tabs.Root value={tab} onValueChange={(d) => setTab(d.value as EntryTab)} variant="plain">
        <Stack gap="2">
          <Box {...PANEL_ENTRY_CARD_PROPS} className="queries-card">
            <HStack justify="space-between" align="flex-start" gap="2" flexWrap="wrap">
              <Stack gap="1" flex="1" minW="14rem">
                <Text className="queries-kicker">A table for two or more</Text>
                <Heading as="h1" size={{ base: "lg", md: "xl" }}>
                  🥐 Comfy Queries
                </Heading>
                <Text fontSize={APP_TEXT_SIZES.body} lineHeight="tall">
                  Sit down, pass a question, and talk. One reader at a time. Skip a prompt if
                  it doesn&apos;t fit, heart the ones you love, or journal alone with a pot of tea.
                </Text>
              </Stack>
              <HStack gap="2" flexWrap="wrap">
                {canHost ? (
                  <PondButton size="sm" onClick={() => navigate("/queries/solo")}>
                    Solo journal
                  </PondButton>
                ) : null}
                {isStaff ? (
                  <PondButton asChild size="sm" variant="outline">
                    <RouterLink to="/queries/admin">Content admin</RouterLink>
                  </PondButton>
                ) : null}
              </HStack>
            </HStack>
          </Box>
          {resumeTargets.map((t) => (
            <HStack
              key={t.short_code}
              justify="space-between"
              gap="2"
              px="3"
              py="2"
              className="queries-banner"
            >
              <Text fontSize={APP_TEXT_SIZES.body}>
                Resume <b>{t.short_code}</b> · {t.label}
              </Text>
              <PondButton size="sm" disabled={busy} onClick={() => void continueRoom(t)}>
                Resume
              </PondButton>
            </HStack>
          ))}
        </Stack>

        <Tabs.List {...APP_SHELL_TAB_LIST_PROPS} className="queries-tabs">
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
          {canHost ? (
            <Tabs.Trigger value="hearts" {...APP_SHELL_TAB_TRIGGER_PROPS}>
              Hearts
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
              <QueriesError message="Room code not found. Double-check it with the host." />
            ) : null}
            {joinStarted && !alreadySeated ? (
              <QueriesError message="That game has already started. New players can't join." />
            ) : null}
            {nameTaken && !alreadySeated ? (
              <QueriesError message="That name is already taken in this room." />
            ) : null}
            {joinPreview && !joinStarted ? (
              <Text className="queries-muted" fontSize={APP_TEXT_SIZES.helper}>
                {joinPreview.players.length} seated:{" "}
                {joinPreview.players.map((p) => p.display_name).join(", ")}
              </Text>
            ) : null}
            <QueriesError message={tab === "join" ? error : null} />
            <PondButton
              alignSelf="flex-start"
              loading={busy}
              disabled={
                joinCode.length !== 4 ||
                joinNotFound ||
                (!alreadySeated && !joinStarted && (!trimmedName || nameTaken))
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
                Create a room and share the code. You play too. Two players is enough; the
                table has no seat cap.
              </Text>
              {nameField}
              <QueriesError message={tab === "host" ? error : null} />
              <PondButton alignSelf="flex-start" loading={busy} onClick={() => void handleCreate()}>
                Create room
              </PondButton>
            </Stack>
          ) : (
            <Text className="queries-muted" fontSize={APP_TEXT_SIZES.body}>
              Sign in with an approved account to host. Guests can join any room with its code.
            </Text>
          )}
        </Tabs.Content>

        {canHost ? (
          <Tabs.Content value="continue" p="2">
            <Stack gap="3">
              <QueriesError message={mineError ?? (tab === "continue" ? error : null)} />
              {!mine && !mineError ? (
                <Text className="queries-muted" fontSize={APP_TEXT_SIZES.body}>
                  Loading your games…
                </Text>
              ) : null}
              {mineEmpty ? (
                <Text className="queries-muted" fontSize={APP_TEXT_SIZES.body}>
                  No games yet. Host one or join with a code.
                </Text>
              ) : null}
              {mine ? (
                <>
                  {renderSection("In progress", mine.in_progress)}
                  {renderSection("Open lobbies", mine.open_lobby)}
                  {renderSection("Closed", mine.completed.slice(0, 20))}
                </>
              ) : null}
            </Stack>
          </Tabs.Content>
        ) : null}

        {canHost ? (
          <Tabs.Content value="hearts" p="2">
            <QueriesHeartsPanel />
          </Tabs.Content>
        ) : null}

        {showProposeTab ? (
          <Tabs.Content value="propose" p="2">
            <QueriesProposePanel />
          </Tabs.Content>
        ) : null}

        {canPropose && isMobile ? (
          <Box pt="2">
            <Box {...PANEL_ENTRY_CARD_PROPS} className="queries-card">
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
                      Propose a question
                    </Text>
                  </HStack>
                </Collapsible.Trigger>
                <Collapsible.Content>
                  <Box pt="2">
                    <QueriesProposePanel />
                  </Box>
                </Collapsible.Content>
              </Collapsible.Root>
            </Box>
          </Box>
        ) : null}
      </Tabs.Root>
    </QueriesShell>
  );
}
