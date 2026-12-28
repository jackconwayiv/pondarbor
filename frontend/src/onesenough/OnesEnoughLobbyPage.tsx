import { Box, Heading, HStack, SimpleGrid, Stack, Text } from "@chakra-ui/react";
import { useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";

import PondButton from "../PondButton";
import { useIsMobile } from "../responsive";
import { APP_TEXT_SIZES } from "../theme/typography";
import {
  OnesEnoughRoomNotFoundError,
  OnesEnoughSeatNotFoundError,
  clearPlayerToken,
  postOnesEnoughAction,
} from "./api";
import {
  OnesEnoughAvatar,
  OnesEnoughCard,
  OnesEnoughError,
  OnesEnoughRoomCode,
  OnesEnoughShell,
} from "./OnesEnoughBits";
import type { OnesEnoughAction, OnesEnoughSessionState } from "./types";
import { useOnesEnoughSeatTokens } from "./useOnesEnoughSeatTokens";
import { useOnesEnoughSessionSync } from "./useOnesEnoughSessionSync";

export default function OnesEnoughLobbyPage() {
  const navigate = useNavigate();
  const { code = "" } = useParams();
  const roomCode = code.toUpperCase();
  const { playerToken, hostToken, reclaiming } = useOnesEnoughSeatTokens(roomCode);
  const isMobile = useIsMobile();
  const [session, setSession] = useState<OnesEnoughSessionState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const skipRefetchAtVersionRef = useRef(0);

  useOnesEnoughSessionSync({
    roomCode,
    playerToken,
    skipRefetchAtVersionRef,
    onState: (next) => {
      setSession(next);
      if (next.status !== "lobby" && next.status !== "ended") {
        navigate(`/onesenough/play/${roomCode}`, { replace: true });
      }
    },
    onError: (e) => {
      if (e instanceof OnesEnoughSeatNotFoundError || e instanceof OnesEnoughRoomNotFoundError) {
        clearPlayerToken(roomCode);
        setFatal(e.message);
      } else {
        setError(e instanceof Error ? e.message : "Could not load the room.");
      }
    },
  });

  async function act(action: OnesEnoughAction) {
    setBusy(true);
    setError(null);
    try {
      const next = await postOnesEnoughAction(roomCode, action, { playerToken, hostToken });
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
    if (next) navigate(`/onesenough/play/${roomCode}`, { replace: true });
  }

  async function handleLeave() {
    const next = await act({ type: "leave_game" });
    if (next) {
      clearPlayerToken(roomCode);
      navigate("/onesenough");
    }
  }

  if (reclaiming) {
    return (
      <OnesEnoughShell>
        <OnesEnoughCard>
          <Text fontSize={APP_TEXT_SIZES.body}>Looking for your seat…</Text>
        </OnesEnoughCard>
      </OnesEnoughShell>
    );
  }

  if (!playerToken || fatal) {
    return (
      <OnesEnoughShell>
        <OnesEnoughCard>
          <Stack gap="2">
            <Heading size="md">Room {roomCode}</Heading>
            <Text fontSize={APP_TEXT_SIZES.body}>
              {fatal ??
                "This device doesn't have a seat in this room. Join with the room code, sign in if you already have a seat, or go back to One's Enough and tap Resume."}
            </Text>
            {!isMobile && !fatal && session && session.status !== "ended" && !session.tv_connected ? (
              <PondButton alignSelf="flex-start" onClick={() => navigate(`/onesenough/tv/${roomCode}`)}>
                Open TV scoreboard
              </PondButton>
            ) : null}
            <PondButton alignSelf="flex-start" onClick={() => navigate("/onesenough")}>
              Back to One&apos;s Enough
            </PondButton>
          </Stack>
        </OnesEnoughCard>
      </OnesEnoughShell>
    );
  }

  const players = session?.players ?? [];
  const youId = session?.state.you?.player_id ?? null;
  const isHost = !!hostToken;
  const maxPlayers = session?.max_players ?? 8;
  const minPlayers = session?.min_players ?? 2;
  const standardMin = session?.standard_min_players ?? 3;
  const ended = session?.status === "ended";
  const projected = session?.state.projected_round_count;
  const exhibitionLobby = players.length === 2;
  const canStart = isHost && players.length >= minPlayers && !busy;

  return (
    <OnesEnoughShell>
      <OnesEnoughCard>
        <HStack justify="space-between" align="flex-start" gap="2">
          <Stack gap="1" flex="1" minW={0}>
            <Heading as="h1" className="onesenough-title">
              One&apos;s Enough lobby
            </Heading>
            <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
              Share the code. Everyone plays on their own phone.
            </Text>
          </Stack>
          <OnesEnoughRoomCode code={roomCode} />
        </HStack>
      </OnesEnoughCard>

      {ended ? (
        <OnesEnoughCard>
          <Stack gap="2">
            <Text fontSize={APP_TEXT_SIZES.body}>This room was closed before the game started.</Text>
            <PondButton alignSelf="flex-start" onClick={() => navigate("/onesenough")}>
              Back to One&apos;s Enough
            </PondButton>
          </Stack>
        </OnesEnoughCard>
      ) : null}

      <OnesEnoughCard>
        <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted" mb="2">
          {players.length} / {maxPlayers} seats · need at least {minPlayers} (standard{" "}
          {standardMin}+)
          {projected ? ` · ${projected} rounds when you start` : ""}
          {exhibitionLobby ? " · exhibition mode" : ""}
        </Text>
        {exhibitionLobby ? (
          <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted" mb="2">
            Exhibition: the clue giver writes 3 clues, there&apos;s no cancel step, and the game
            won&apos;t count toward achievements or lifetime stats (it still unlocks proposing
            secret words).
          </Text>
        ) : null}
        <SimpleGrid columns={2} gap="2">
          {players.map((p, index) => (
            <HStack
              key={p.id}
              className={[
                "onesenough-seat",
                index % 4 === 1 || index % 4 === 2 ? "onesenough-seat--dark" : "",
                p.id === youId ? "onesenough-seat--you" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              gap="2"
              px="2"
              py="2"
              minW={0}
            >
              <OnesEnoughAvatar player={p} />
              <Text fontSize={APP_TEXT_SIZES.body} truncate flex="1">
                {p.display_name}
                {p.id === youId ? " (you)" : ""}
              </Text>
              {p.is_host ? (
                <Text as="span" aria-label="Room creator">
                  👑
                </Text>
              ) : null}
              {isHost && !p.is_host ? (
                <PondButton
                  size="xs"
                  variant="outline"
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
              ) : null}
            </HStack>
          ))}
          {Array.from({ length: Math.max(0, maxPlayers - players.length) }, (_, i) => (
            <Box
              key={`open-${i}`}
              className="onesenough-seat onesenough-seat--open"
              px="2"
              py="2"
              fontSize={APP_TEXT_SIZES.helper}
            >
              Open seat
            </Box>
          ))}
        </SimpleGrid>
      </OnesEnoughCard>

      <OnesEnoughError message={error} />

      {!isMobile && session && session.status !== "ended" && !session.tv_connected ? (
        <PondButton
          alignSelf="flex-start"
          variant="outline"
          onClick={() => navigate(`/onesenough/tv/${roomCode}`)}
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
        <PondButton variant="outline" disabled={busy} onClick={() => void handleLeave()}>
          Leave
        </PondButton>
      </HStack>
    </OnesEnoughShell>
  );
}
