import { Box, Heading, HStack, SimpleGrid, Stack, Text } from "@chakra-ui/react";
import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";

import { useIsMobile } from "../responsive";

import PondButton from "../PondButton";
import { APP_TEXT_SIZES } from "../theme/typography";
import {
  GetRankedRoomNotFoundError,
  GetRankedSeatNotFoundError,
  clearPlayerToken,
  fetchGetRankedSession,
  postGetRankedAction,
} from "./api";
import {
  GetRankedAvatar,
  GetRankedCard,
  GetRankedError,
  GetRankedRoomCode,
  GetRankedShell,
} from "./GetRankedBits";
import { MODE_BLURBS, MODE_LABELS, endedReasonLabel } from "./getrankedUi";
import type { GetRankedAction, GetRankedSessionState, GetRankedStandardMode } from "./types";
import { useGetRankedAccessToken } from "./useGetRankedAccessToken";
import { useGetRankedSeatTokens } from "./useGetRankedSeatTokens";
import { useGetRankedSessionSync } from "./useGetRankedSessionSync";

const DEFAULT_MODE_CHOICES: GetRankedStandardMode[] = ["collaborative", "competitive"];
const DEFAULT_ROUNDS_CHOICES = [1, 2, 3];

export default function GetRankedLobbyPage() {
  const navigate = useNavigate();
  const { code = "" } = useParams();
  const roomCode = code.toUpperCase();
  const { playerToken, hostToken, reclaiming } = useGetRankedSeatTokens(roomCode);
  const accessToken = useGetRankedAccessToken();
  const isMobile = useIsMobile();
  const [session, setSession] = useState<GetRankedSessionState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [removeArmedId, setRemoveArmedId] = useState<number | null>(null);
  const skipRefetchAtVersionRef = useRef(0);

  useEffect(() => {
    if (removeArmedId == null) return;
    const cancel = (event: Event) => {
      const el = event.target as HTMLElement | null;
      if (el?.closest?.(`[data-armed-remove="${removeArmedId}"]`)) return;
      setRemoveArmedId(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setRemoveArmedId(null);
    };
    document.addEventListener("mousedown", cancel);
    document.addEventListener("touchstart", cancel);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", cancel);
      document.removeEventListener("touchstart", cancel);
      document.removeEventListener("keydown", onKey);
    };
  }, [removeArmedId]);

  useGetRankedSessionSync({
    roomCode,
    playerToken,
    accessToken,
    skipRefetchAtVersionRef,
    onState: (next) => {
      setSession(next);
      if (next.status !== "lobby" && next.status !== "ended") {
        navigate(`/getranked/play/${roomCode}`, { replace: true });
      }
    },
    onError: (e) => {
      if (e instanceof GetRankedSeatNotFoundError || e instanceof GetRankedRoomNotFoundError) {
        clearPlayerToken(roomCode);
        setFatal(e.message);
      } else {
        setError(e instanceof Error ? e.message : "Could not load the room.");
      }
    },
  });

  useEffect(() => {
    if (playerToken || isMobile || roomCode.length !== 4) return;
    let cancelled = false;
    const load = () => {
      void fetchGetRankedSession(roomCode)
        .then((next) => {
          if (!cancelled && next) setSession(next);
        })
        .catch((e) => {
          if (cancelled) return;
          if (e instanceof GetRankedRoomNotFoundError) setFatal(e.message);
          else setError(e instanceof Error ? e.message : "Could not load the room.");
        });
    };
    load();
    const id = window.setInterval(load, 4000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [isMobile, playerToken, roomCode]);

  async function act(action: GetRankedAction) {
    setBusy(true);
    setError(null);
    try {
      const next = await postGetRankedAction(roomCode, action, { playerToken, hostToken, accessToken });
      skipRefetchAtVersionRef.current = next.state_version;
      setSession(next);
      return next;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function handleStart() {
    const next = await act({ type: "start_game" });
    if (next) navigate(`/getranked/play/${roomCode}`, { replace: true });
  }

  async function handleLeave() {
    const next = await act({ type: "leave_game" });
    if (next) {
      clearPlayerToken(roomCode);
      navigate("/getranked");
    }
  }

  if (reclaiming) {
    return (
      <GetRankedShell>
        <GetRankedCard>
          <Text fontSize={APP_TEXT_SIZES.body}>Looking for your seat…</Text>
        </GetRankedCard>
      </GetRankedShell>
    );
  }

  if (!playerToken || fatal) {
    return (
      <GetRankedShell>
        <GetRankedCard>
          <Stack gap="2">
            <Heading size="md">Room {roomCode}</Heading>
            <Text fontSize={APP_TEXT_SIZES.body}>
              {fatal ??
                "This device doesn't have a seat in this room. Join with the room code, sign in if you already have a seat, or go back to Get Ranked! and tap Resume."}
            </Text>
            {!isMobile && !fatal && session && session.status !== "ended" && !session.tv_connected ? (
              <PondButton alignSelf="flex-start" onClick={() => navigate(`/getranked/tv/${roomCode}`)}>
                Open TV scoreboard
              </PondButton>
            ) : null}
            <PondButton alignSelf="flex-start" onClick={() => navigate("/getranked")}>
              Back to Get Ranked!
            </PondButton>
          </Stack>
        </GetRankedCard>
      </GetRankedShell>
    );
  }

  const players = session?.players ?? [];
  const youId = session?.state.you?.player_id ?? null;
  const isHost = !!hostToken || !!session?.viewer_is_owner;
  const maxPlayers = session?.max_players ?? 8;
  const minPlayers = session?.min_players ?? 2;
  const standardMin = session?.standard_min_players ?? 3;
  const ended = session?.status === "ended";
  const seated = players.filter((p) => !p.host_paused).length;
  const headToHead = seated === 2;
  const effectiveMode = session?.state.mode ?? "collaborative";
  const projected = session?.state.projected_round_count;
  const requestedMode = (session?.mode === "competitive" ? "competitive" : "collaborative") as GetRankedStandardMode;
  const requestedRounds = session?.rounds_per_player ?? 2;
  const modeChoices = session?.mode_choices?.length ? session.mode_choices : DEFAULT_MODE_CHOICES;
  const roundsChoices = session?.rounds_per_player_choices?.length
    ? session.rounds_per_player_choices
    : DEFAULT_ROUNDS_CHOICES;
  const canStart = isHost && seated >= minPlayers && !busy;
  const youAreCreator = !!players.find((p) => p.id === youId)?.is_host;

  return (
    <GetRankedShell>
      <GetRankedCard>
        <HStack justify="space-between" align="flex-start" gap="2">
          <Stack gap="1" flex="1" minW={0}>
            <Heading as="h1" size="lg">
              📊 Get Ranked! lobby
            </Heading>
            <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
              Share the code. Everyone plays on their own phone.
            </Text>
          </Stack>
          <GetRankedRoomCode code={roomCode} />
        </HStack>
      </GetRankedCard>

      {ended ? (
        <GetRankedCard>
          <Stack gap="2">
            <Text fontSize={APP_TEXT_SIZES.body}>
              {endedReasonLabel(session?.ended_reason ?? "") ||
                "This room was closed before the game started."}
            </Text>
            <PondButton alignSelf="flex-start" onClick={() => navigate("/getranked")}>
              Back to Get Ranked!
            </PondButton>
          </Stack>
        </GetRankedCard>
      ) : null}

      <GetRankedCard>
        <Stack gap="3">
          <Stack gap="1">
            <Text className="getranked-mono" fontWeight="semibold" fontSize={APP_TEXT_SIZES.body}>
              {MODE_LABELS[effectiveMode]}
              {projected ? ` · ${projected} rounds` : ""}
            </Text>
            <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
              {headToHead
                ? "Two seats: Head-to-Head is always 6 rounds, with each player the Subject 3 times. The turns-as-Subject choice applies only to games with 3 or more players."
                : MODE_BLURBS[effectiveMode]}
            </Text>
          </Stack>
          {isHost && !headToHead && !ended ? (
            <>
              <Stack gap="1">
                <Text className="getranked-label" fontSize={APP_TEXT_SIZES.label} fontWeight="medium">
                  Mode
                </Text>
                <HStack className="getranked-segments" gap="2" flexWrap="wrap">
                  {modeChoices.map((m) => (
                    <PondButton
                      key={m}
                      size="sm"
                      variant={requestedMode === m ? "solid" : "outline"}
                      aria-pressed={requestedMode === m}
                      disabled={busy}
                      onClick={() => {
                        if (requestedMode !== m) void act({ type: "set_options", mode: m });
                      }}
                    >
                      {MODE_LABELS[m]}
                    </PondButton>
                  ))}
                </HStack>
              </Stack>
              <Stack gap="1">
                <Text className="getranked-label" fontSize={APP_TEXT_SIZES.label} fontWeight="medium">
                  Turns as Subject per player
                </Text>
                <HStack className="getranked-segments" gap="2" flexWrap="wrap">
                  {roundsChoices.map((n) => (
                    <PondButton
                      key={n}
                      size="sm"
                      minW="3rem"
                      variant={requestedRounds === n ? "solid" : "outline"}
                      aria-pressed={requestedRounds === n}
                      disabled={busy}
                      onClick={() => {
                        if (requestedRounds !== n) {
                          void act({ type: "set_options", rounds_per_player: n });
                        }
                      }}
                    >
                      {n}
                    </PondButton>
                  ))}
                </HStack>
              </Stack>
            </>
          ) : null}
          {!isHost && !headToHead ? (
            <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
              Each player is the Subject {session?.state.rounds_per_player ?? requestedRounds}{" "}
              time{(session?.state.rounds_per_player ?? requestedRounds) === 1 ? "" : "s"}. The room
              creator picks the settings.
            </Text>
          ) : null}
        </Stack>
      </GetRankedCard>

      <GetRankedCard>
        <Text className="getranked-label" fontSize={APP_TEXT_SIZES.helper} color="fg.muted" mb="2">
          {players.length} / {maxPlayers} seats · need at least {minPlayers} (Collaborative and
          Competitive need {standardMin}+)
          {seated !== players.length ? ` · ${seated} playing` : ""}
        </Text>
        <SimpleGrid columns={2} gap="2">
          {players.map((p) => {
            const hostControls = isHost && !ended && !p.is_host;
            const removeArmed = removeArmedId === p.id;
            return (
            <Stack
              key={p.id}
              className={`getranked-seat${p.id === youId ? " getranked-seat--you" : ""}`}
              gap="1.5"
              px="2"
              py="2"
              borderWidth="1px"
              borderColor={p.id === youId ? "lilypad.solid" : "border"}
              borderRadius="md"
              opacity={p.host_paused ? 0.6 : 1}
              minW={0}
            >
              <HStack gap="2" minW={0}>
                <GetRankedAvatar player={p} />
                <Text fontSize={APP_TEXT_SIZES.body} truncate flex="1">
                  {p.display_name}
                  {p.id === youId ? " (you)" : ""}
                </Text>
                {p.is_host ? (
                  <Text as="span" aria-label="Room creator">
                    👑
                  </Text>
                ) : null}
              </HStack>
              {hostControls ? (
                <HStack gap="1" flexWrap="wrap">
                  <PondButton
                    size="xs"
                    variant="outline"
                    className="getranked-button-outline"
                    disabled={busy}
                    onClick={() =>
                      void act({
                        type: "set_player_paused",
                        target_player_id: p.id,
                        paused: !p.host_paused,
                      })
                    }
                  >
                    {p.host_paused ? "Unpause" : "Pause"}
                  </PondButton>
                  <PondButton
                    size="xs"
                    variant={removeArmed ? "solid" : "outline"}
                    className={removeArmed ? "getranked-button-danger" : "getranked-button-outline"}
                    data-armed-remove={p.id}
                    disabled={busy}
                    aria-label={removeArmed ? `Confirm remove ${p.display_name}` : `Remove ${p.display_name}`}
                    onClick={() => {
                      if (!removeArmed) {
                        setRemoveArmedId(p.id);
                        return;
                      }
                      setRemoveArmedId(null);
                      void act({ type: "remove_player", target_player_id: p.id });
                    }}
                  >
                    {removeArmed ? "Confirm" : "Remove"}
                  </PondButton>
                </HStack>
              ) : null}
            </Stack>
            );
          })}
          {Array.from({ length: Math.max(0, maxPlayers - players.length) }, (_, i) => (
            <Box
              key={`open-${i}`}
              className="getranked-seat--open"
              px="2"
              py="2"
              borderWidth="1px"
              borderStyle="dashed"
              borderColor="border"
              borderRadius="md"
              color="fg.muted"
              fontSize={APP_TEXT_SIZES.helper}
            >
              Open seat
            </Box>
          ))}
        </SimpleGrid>
      </GetRankedCard>

      <GetRankedError message={error} />

      {!isMobile && session && session.status !== "ended" && !session.tv_connected ? (
        <PondButton
          alignSelf="flex-start"
          variant="outline"
          className="getranked-button-outline"
          onClick={() => navigate(`/getranked/tv/${roomCode}`)}
        >
          Open TV scoreboard
        </PondButton>
      ) : null}

      <HStack gap="2" flexWrap="wrap">
        {isHost ? (
          <PondButton disabled={!canStart} loading={busy} onClick={() => void handleStart()}>
            Start game
          </PondButton>
        ) : (
          <Text fontSize={APP_TEXT_SIZES.body} color="fg.muted">
            Waiting for the room creator to start…
          </Text>
        )}
        {youAreCreator ? null : (
          <PondButton variant="outline"
          className="getranked-button-outline" disabled={busy} onClick={() => void handleLeave()}>
            Leave
          </PondButton>
        )}
      </HStack>
    </GetRankedShell>
  );
}
