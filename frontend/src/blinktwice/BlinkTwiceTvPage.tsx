import { Heading, HStack, QrCode, SimpleGrid, Stack, Text } from "@chakra-ui/react";
import { useState } from "react";
import { useNavigate, useParams } from "react-router";

import PondButton from "../PondButton";
import { APP_TEXT_SIZES } from "../theme/typography";
import { BlinkTwiceRoomNotFoundError } from "./api";
import {
  BlinkTwiceAvatar,
  BlinkTwiceCard,
  BlinkTwiceError,
  BlinkTwiceRoomCode,
  BlinkTwiceShell,
} from "./BlinkTwiceBits";
import { BlinkTwiceResultsPhase } from "./BlinkTwiceResults";
import { isCasualSession } from "./blinktwiceUi";
import { MagnetBoardView } from "./MagnetBoard";
import type { BlinkTwicePlayer, BlinkTwiceSessionState } from "./types";
import { useBlinkTwiceSessionSync } from "./useBlinkTwiceSessionSync";
import "./blinktwice.css";

function joinUrl(code: string): string {
  return `${window.location.origin}/blinktwice/join/${code}`;
}

function Scoreboard({
  session,
  casual,
}: {
  session: BlinkTwiceSessionState;
  casual: boolean;
}) {
  const ranked = [...session.players].sort((a, b) => b.score - a.score || a.seat_order - b.seat_order);
  return (
    <BlinkTwiceCard>
      <Stack gap="2">
        <Text fontWeight="semibold" fontSize={APP_TEXT_SIZES.body}>
          {casual ? "Players" : "Scoreboard"}
        </Text>
        {ranked.map((p) => (
          <HStack key={p.id} gap="2" px="2" py="1">
            <BlinkTwiceAvatar player={p} />
            <Text flex="1" truncate fontWeight="medium">
              {p.display_name}
            </Text>
            {!casual ? (
              <Text fontWeight="bold">{p.score}</Text>
            ) : null}
          </HStack>
        ))}
      </Stack>
    </BlinkTwiceCard>
  );
}

export default function BlinkTwiceTvPage() {
  const navigate = useNavigate();
  const { code = "" } = useParams();
  const roomCode = code.toUpperCase();
  const [session, setSession] = useState<BlinkTwiceSessionState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);

  useBlinkTwiceSessionSync({
    roomCode,
    playerToken: null,
    mode: "tv",
    onState: setSession,
    onError: (e) => {
      if (e instanceof BlinkTwiceRoomNotFoundError) setFatal(e.message);
      else setError(e instanceof Error ? e.message : "Could not load the TV view.");
    },
  });

  if (fatal) {
    return (
      <BlinkTwiceShell maxW="6xl">
        <BlinkTwiceCard>
          <Stack gap="2">
            <Heading size="md">Room {roomCode}</Heading>
            <Text fontSize={APP_TEXT_SIZES.body}>{fatal}</Text>
            <PondButton alignSelf="flex-start" onClick={() => navigate("/blinktwice")}>
              Back to Blink Twice
            </PondButton>
          </Stack>
        </BlinkTwiceCard>
      </BlinkTwiceShell>
    );
  }

  if (!session) {
    return (
      <BlinkTwiceShell maxW="6xl">
        <BlinkTwiceCard>
          <Text fontSize={APP_TEXT_SIZES.body}>Opening the TV view…</Text>
          <BlinkTwiceError message={error} />
        </BlinkTwiceCard>
      </BlinkTwiceShell>
    );
  }

  const players = session.players;
  const state = session.state;
  const status = session.status;
  const casual = isCasualSession(session);
  const byId = new Map(players.map((p) => [p.id, p]));
  const readerId = state.reading_player_id;
  const reader = readerId != null ? byId.get(readerId) : undefined;
  const readingTiles = state.reading_board?.board ?? [];

  return (
    <BlinkTwiceShell maxW="6xl">
      <BlinkTwiceCard>
        <HStack justify="space-between" align="flex-start" gap="4" flexWrap="wrap">
          <Stack gap="1" flex="1" minW="14rem">
            <Heading as="h1" size="xl">
              👀 Blink Twice
            </Heading>
            <Text fontSize={APP_TEXT_SIZES.body} color="fg.muted">
              {status === "lobby"
                ? "Lobby"
                : status === "ended"
                  ? "Game over"
                  : `Round ${state.round} / ${state.round_count}`}
              {casual ? " · Casual" : " · Competitive"}
            </Text>
          </Stack>
          <BlinkTwiceRoomCode code={roomCode} />
        </HStack>
      </BlinkTwiceCard>

      <BlinkTwiceError message={error} />

      {status === "lobby" ? (
        <BlinkTwiceCard>
          <HStack align="flex-start" gap="6" flexWrap="wrap">
            <Stack gap="2" align="center">
              <QrCode.Root value={joinUrl(roomCode)} size="xl">
                <QrCode.Frame>
                  <QrCode.Pattern />
                </QrCode.Frame>
              </QrCode.Root>
              <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                Scan to join on a phone
              </Text>
            </Stack>
            <Stack gap="2" flex="1" minW="16rem">
              <Text fontSize={APP_TEXT_SIZES.body}>
                Players join on their phones. The room creator starts the game from their phone.
              </Text>
              <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                {players.length} / {session.max_players} seated
                {casual ? " · Casual Mode" : " · Competitive Mode"}
                {` · ${session.round_count} rounds`}
              </Text>
              <SimpleGrid columns={{ base: 1, md: 2 }} gap="2">
                {players.map((p) => (
                  <HStack
                    key={p.id}
                    gap="2"
                    px="2"
                    py="2"
                    borderWidth="1px"
                    borderColor="#8a7652"
                    borderRadius="2px"
                    bg="#f7f0dc"
                  >
                    <BlinkTwiceAvatar player={p} />
                    <Text fontSize={APP_TEXT_SIZES.body} truncate>
                      {p.display_name}
                    </Text>
                    {p.is_host ? (
                      <Text as="span" aria-label="Room creator">
                        👑
                      </Text>
                    ) : null}
                  </HStack>
                ))}
              </SimpleGrid>
            </Stack>
          </HStack>
        </BlinkTwiceCard>
      ) : null}

      {status !== "lobby" && status !== "ended" ? <Scoreboard session={session} casual={casual} /> : null}

      {status === "compose" || status === "reading" || status === "ranking" ? (
        <BlinkTwiceCard className="blinktwice-prompt">
          <Text fontSize={APP_TEXT_SIZES.helper} color="#6a5c49" textTransform="uppercase" letterSpacing="0.1em">
            Round {state.round} of {state.round_count}
          </Text>
          <Text fontFamily='"Special Elite", "Courier New", Courier, monospace' fontSize={{ base: "lg", md: "2xl" }}>
            {state.prompt_text ?? "…"}
          </Text>
        </BlinkTwiceCard>
      ) : null}

      {status === "compose" ? (
        <BlinkTwiceCard>
          <Text fontSize={APP_TEXT_SIZES.body} mb="2">
            Players are writing their notes.
          </Text>
          <SimpleGrid columns={{ base: 1, md: 2 }} gap="2">
            {players.map((p) => (
              <SeatStatus key={p.id} player={p} done={!!state.players[String(p.id)]?.submitted} doneLabel="Submitted" />
            ))}
          </SimpleGrid>
        </BlinkTwiceCard>
      ) : null}

      {status === "reading" ? (
        <BlinkTwiceCard>
          <Stack gap="3" align="center">
            <Text fontWeight="semibold" fontSize={{ base: "lg", md: "2xl" }} textAlign="center">
              {reader ? `${reader.display_name} is reading` : "Waiting for the next reader…"}
            </Text>
            <Stack w="100%" maxW="36rem">
              <MagnetBoardView tiles={readingTiles} emptyLabel="Waiting for the note…" />
            </Stack>
          </Stack>
        </BlinkTwiceCard>
      ) : null}

      {status === "ranking" ? (
        <BlinkTwiceCard>
          <Text fontSize={APP_TEXT_SIZES.body} mb="2">
            Players are ranking the notes.
          </Text>
          <SimpleGrid columns={{ base: 1, md: 2 }} gap="2">
            {players.map((p) => (
              <SeatStatus key={p.id} player={p} done={!!state.players[String(p.id)]?.ranked} doneLabel="Ranked" />
            ))}
          </SimpleGrid>
        </BlinkTwiceCard>
      ) : null}

      {status === "results" ? (
        <BlinkTwiceResultsPhase session={session} youId={-1} byId={byId} />
      ) : null}

      {status === "ended" ? (
        <BlinkTwiceCard>
          <Stack gap="2">
            <Heading size="lg">{casual ? "Casual game over" : "Game over"}</Heading>
            {casual ? (
              players.map((p) => (
                <HStack key={p.id} gap="2">
                  <BlinkTwiceAvatar player={p} />
                  <Text>{p.display_name}</Text>
                </HStack>
              ))
            ) : (
              state.final_scores.map((row) => (
                <HStack key={row.player_id} gap="2">
                  <BlinkTwiceAvatar player={row} />
                  <Text flex="1">{row.display_name}</Text>
                  <Text fontWeight="bold">{row.score}</Text>
                </HStack>
              ))
            )}
          </Stack>
        </BlinkTwiceCard>
      ) : null}
    </BlinkTwiceShell>
  );
}

function SeatStatus({
  player,
  done,
  doneLabel,
}: {
  player: BlinkTwicePlayer;
  done: boolean;
  doneLabel: string;
}) {
  return (
    <HStack gap="2" px="2" py="2" borderWidth="1px" borderColor="#8a7652" borderRadius="2px" bg="#f7f0dc">
      <BlinkTwiceAvatar player={player} />
      <Text flex="1" truncate>
        {player.display_name}
      </Text>
      <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
        {done ? doneLabel : "Working…"}
      </Text>
    </HStack>
  );
}
