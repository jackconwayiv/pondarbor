import { Heading, HStack, Stack, Text } from "@chakra-ui/react";
import { useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";

import { useAppSession } from "../auth/AppSessionContext";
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
  QueriesBanner,
  QueriesCard,
  QueriesError,
  QueriesShell,
} from "./QueriesBits";
import { endedReasonLabel, skipMotionCopy } from "./queriesUi";
import type { QueriesAction, QueriesSessionState } from "./types";
import { useQueriesSessionSync } from "./useQueriesSessionSync";

export default function QueriesPlayPage() {
  const navigate = useNavigate();
  const { code = "" } = useParams();
  const roomCode = code.toUpperCase();
  const { isAuthenticated, getApiAccessToken } = useAppSession();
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
      if (next.status === "lobby") {
        navigate(`/queries/lobby/${roomCode}`, { replace: true });
      }
    },
    onError: (e) => {
      if (e instanceof QueriesSeatNotFoundError || e instanceof QueriesRoomNotFoundError) {
        clearPlayerToken(roomCode);
        setFatal(e.message);
      } else {
        setError(e instanceof Error ? e.message : "Could not load the table.");
      }
    },
  });

  async function act(action: QueriesAction) {
    setBusy(true);
    setError(null);
    try {
      const accessToken = isAuthenticated ? await getApiAccessToken() : null;
      const next = await postQueriesAction(roomCode, action, {
        playerToken,
        hostToken,
        accessToken,
      });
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
              {fatal ?? "No seat on this device. Rejoin from the Comfy Queries page."}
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
  const you = session?.state.you;
  const youId = you?.player_id ?? null;
  const reader = players.find((p) => p.is_reader) ?? null;
  const isReader = !!you?.is_reader;
  const isHost = !!hostToken || !!you?.is_host;
  const readerGone = session?.status === "playing" && !session.state.reader_connected;
  const canControl = isReader || (readerGone && isHost);
  const ended = session?.status === "ended";
  const motionCount = session?.state.skip_motion_count ?? 0;

  return (
    <QueriesShell>
      <QueriesCard>
        <HStack justify="space-between" align="flex-start" gap="2">
          <Stack gap="1" flex="1" minW={0}>
            <Text className="queries-kicker">
              {ended ? "Table closed" : `Round ${session?.current_round ?? 1}`}
            </Text>
            <Heading as="h1" size="lg">
              🥐 Comfy Queries
            </Heading>
            {reader && !ended ? (
              <Text className="queries-muted" fontSize={APP_TEXT_SIZES.helper}>
                {reader.display_name} is reading
                {readerGone ? " · disconnected" : ""}
              </Text>
            ) : null}
          </Stack>
          {you?.can_heart && !ended && session?.state.prompt_id ? (
            <PondButton
              size="sm"
              variant="outline"
              disabled={busy}
              aria-pressed={!!you.has_hearted}
              onClick={() => void act({ type: "toggle_heart" })}
            >
              <span className="queries-heart">{you.has_hearted ? "♥" : "♡"}</span>
            </PondButton>
          ) : null}
        </HStack>
      </QueriesCard>

      {ended ? (
        <QueriesCard>
          <Stack gap="2">
            <Text fontSize={APP_TEXT_SIZES.body}>
              {endedReasonLabel(session?.ended_reason ?? "") || "This table has closed."}
            </Text>
            <PondButton alignSelf="flex-start" onClick={() => navigate("/queries")}>
              Back to Comfy Queries
            </PondButton>
          </Stack>
        </QueriesCard>
      ) : (
        <QueriesCard>
          <Text className="queries-prompt">{session?.state.prompt_text || "Drawing a question…"}</Text>
        </QueriesCard>
      )}

      {readerGone && !ended ? (
        <QueriesBanner>
          The reader is away. The table keeps going; the host can skip or pass the question.
        </QueriesBanner>
      ) : null}

      {motionCount > 0 && !ended ? (
        <QueriesBanner>{skipMotionCopy(motionCount)}</QueriesBanner>
      ) : null}

      <QueriesCard>
        <Text className="queries-muted" fontSize={APP_TEXT_SIZES.helper} mb="2">
          {players.length} at the table
        </Text>
        <Stack gap="2" className="queries-roster">
          {players.map((p) => (
            <HStack
              key={p.id}
              className={`queries-seat${p.is_reader ? " queries-seat--reader" : ""}`}
              gap="2"
              minW={0}
              opacity={p.connected ? 1 : 0.55}
            >
              <QueriesAvatar player={p} />
              <Text fontSize={APP_TEXT_SIZES.body} truncate flex="1">
                {p.display_name}
                {p.id === youId ? " (you)" : ""}
              </Text>
              {p.is_reader ? (
                <Text as="span" aria-label="Reader">
                  📖
                </Text>
              ) : null}
              {p.is_host ? (
                <Text as="span" aria-label="Room creator">
                  👑
                </Text>
              ) : null}
              {!p.connected ? (
                <Text as="span" aria-label="Disconnected">
                  📵
                </Text>
              ) : null}
            </HStack>
          ))}
        </Stack>
      </QueriesCard>

      <QueriesError message={error} />

      {!ended ? (
        <HStack gap="2" flexWrap="wrap">
          {canControl ? (
            <>
              <PondButton disabled={busy} loading={busy} onClick={() => void act({ type: "next" })}>
                Next
              </PondButton>
              <PondButton
                variant="outline"
                disabled={busy}
                onClick={() => void act({ type: "skip" })}
              >
                Skip
              </PondButton>
            </>
          ) : (
            <PondButton
              variant="outline"
              disabled={busy || !!you?.has_skip_motion}
              onClick={() => void act({ type: "motion_skip" })}
            >
              {you?.has_skip_motion ? "Skip requested" : "Motion to skip"}
            </PondButton>
          )}
          {isReader && motionCount > 0 ? (
            <>
              <PondButton
                disabled={busy}
                onClick={() => void act({ type: "resolve_skip", approve: true })}
              >
                Approve skip
              </PondButton>
              <PondButton
                variant="outline"
                disabled={busy}
                onClick={() => void act({ type: "resolve_skip", approve: false })}
              >
                Keep this question
              </PondButton>
            </>
          ) : null}
          {isHost ? (
            <PondButton
              variant="outline"
              disabled={busy}
              onClick={() => void act({ type: "end_game" })}
            >
              Close table
            </PondButton>
          ) : null}
        </HStack>
      ) : null}

      {!isReader && !ended ? (
        <Text className="queries-muted" fontSize={APP_TEXT_SIZES.helper}>
          The reader taps Next when the table is ready for the next question.
        </Text>
      ) : null}
    </QueriesShell>
  );
}
