import { Heading, HStack, Stack, Text } from "@chakra-ui/react";
import { useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";

import PondButton from "../PondButton";
import { APP_TEXT_SIZES } from "../theme/typography";
import {
  QueriesRoomNotFoundError,
  QueriesSeatNotFoundError,
  clearPlayerToken,
  postQueriesAction,
} from "./api";
import { useQueriesSeatTokens } from "./useQueriesSeatTokens";
import {
  QueriesAvatar,
  QueriesCard,
  QueriesError,
  QueriesRoomCode,
  QueriesShell,
} from "./QueriesBits";
import { endedReasonLabel } from "./queriesUi";
import type { QueriesAction, QueriesSessionState } from "./types";
import { useQueriesSessionSync } from "./useQueriesSessionSync";

export default function QueriesLobbyPage() {
  const navigate = useNavigate();
  const { code = "" } = useParams();
  const roomCode = code.toUpperCase();
  const { playerToken, hostToken, reclaiming } = useQueriesSeatTokens(roomCode);
  const [session, setSession] = useState<QueriesSessionState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const skipRefetchAtVersionRef = useRef(0);

  useQueriesSessionSync({
    roomCode,
    playerToken,
    skipRefetchAtVersionRef,
    onState: (next) => {
      setSession(next);
      if (next.status === "playing") {
        navigate(`/queries/play/${roomCode}`, { replace: true });
      }
    },
    onError: (e) => {
      if (e instanceof QueriesSeatNotFoundError || e instanceof QueriesRoomNotFoundError) {
        clearPlayerToken(roomCode);
        setFatal(e.message);
      } else {
        setError(e instanceof Error ? e.message : "Could not load the room.");
      }
    },
  });

  async function act(action: QueriesAction) {
    setBusy(true);
    setError(null);
    try {
      const next = await postQueriesAction(roomCode, action, { playerToken, hostToken });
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
    if (next?.status === "playing") navigate(`/queries/play/${roomCode}`, { replace: true });
  }

  async function handleLeave() {
    const next = await act({ type: "leave_game" });
    if (next) {
      clearPlayerToken(roomCode);
      navigate("/queries");
    }
  }

  if (reclaiming) {
    return (
      <QueriesShell>
        <QueriesCard>
          <Text fontSize={APP_TEXT_SIZES.body}>Looking for your seat…</Text>
        </QueriesCard>
      </QueriesShell>
    );
  }

  if (!playerToken || fatal) {
    return (
      <QueriesShell>
        <QueriesCard>
          <Stack gap="2">
            <Heading size="md">Room {roomCode}</Heading>
            <Text fontSize={APP_TEXT_SIZES.body}>
              {fatal ??
                "This device doesn't have a seat in this room. Join with the room code or resume from My games."}
            </Text>
            <PondButton alignSelf="flex-start" onClick={() => navigate("/queries")}>
              Back to Comfy Queries
            </PondButton>
          </Stack>
        </QueriesCard>
      </QueriesShell>
    );
  }

  const players = session?.players ?? [];
  const youId = session?.state.you?.player_id ?? null;
  const isHost = !!hostToken;
  const minPlayers = session?.min_players ?? 2;
  const ended = session?.status === "ended";
  const canStart = isHost && players.length >= minPlayers && !busy && !ended;
  const youAreCreator = !!players.find((p) => p.id === youId)?.is_host;

  return (
    <QueriesShell>
      <QueriesCard>
        <HStack justify="space-between" align="flex-start" gap="2">
          <Stack gap="1" flex="1" minW={0}>
            <Text className="queries-kicker">Lobby</Text>
            <Heading as="h1" size="lg">
              🥐 Comfy Queries
            </Heading>
            <Text className="queries-muted" fontSize={APP_TEXT_SIZES.helper}>
              Share the code. Everyone plays on their own phone.
            </Text>
          </Stack>
          <QueriesRoomCode code={roomCode} />
        </HStack>
      </QueriesCard>

      {ended ? (
        <QueriesCard>
          <Stack gap="2">
            <Text fontSize={APP_TEXT_SIZES.body}>
              {endedReasonLabel(session?.ended_reason ?? "") ||
                "This room was closed before the game started."}
            </Text>
            <PondButton alignSelf="flex-start" onClick={() => navigate("/queries")}>
              Back to Comfy Queries
            </PondButton>
          </Stack>
        </QueriesCard>
      ) : null}

      <QueriesCard>
        <Text className="queries-muted" fontSize={APP_TEXT_SIZES.helper} mb="2">
          {players.length} seated · need at least {minPlayers}. The table has no seat cap.
        </Text>
        <Stack gap="2" className="queries-roster">
          {players.map((p) => (
            <HStack
              key={p.id}
              className="queries-seat"
              gap="2"
              minW={0}
            >
              <QueriesAvatar player={p} />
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
          ))}
        </Stack>
      </QueriesCard>

      <QueriesError message={error} />

      <HStack gap="2" flexWrap="wrap">
        {isHost && !ended ? (
          <PondButton disabled={!canStart} loading={busy} onClick={() => void handleStart()}>
            Start game
          </PondButton>
        ) : !ended ? (
          <Text className="queries-muted" fontSize={APP_TEXT_SIZES.body}>
            Waiting for the room creator to start…
          </Text>
        ) : null}
        {youAreCreator || ended ? null : (
          <PondButton variant="outline" disabled={busy} onClick={() => void handleLeave()}>
            Leave
          </PondButton>
        )}
      </HStack>
    </QueriesShell>
  );
}
