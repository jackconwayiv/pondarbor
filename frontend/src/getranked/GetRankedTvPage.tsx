import { Box, Heading, HStack, QrCode, SimpleGrid, Stack, Text } from "@chakra-ui/react";
import { useState } from "react";
import { useNavigate, useParams } from "react-router";

import PondButton from "../PondButton";
import { APP_TEXT_SIZES } from "../theme/typography";
import { GetRankedRoomNotFoundError } from "./api";
import { GetRankedAwardsList } from "./GetRankedAwards";
import {
  GetRankedAvatar,
  GetRankedCard,
  GetRankedError,
  GetRankedRoomCode,
  GetRankedShell,
} from "./GetRankedBits";
import { MODE_LABELS, endedReasonLabel, formatGrade, orderCards, playerName } from "./getrankedUi";
import { RankedReadout } from "./RankingList";
import type { GetRankedSessionState } from "./types";
import { useGetRankedElapsed } from "./useGetRankedElapsed";
import { useGetRankedSessionSync } from "./useGetRankedSessionSync";

function joinUrl(code: string): string {
  return `${window.location.origin}/getranked/join/${code}`;
}

export default function GetRankedTvPage() {
  const navigate = useNavigate();
  const { code = "" } = useParams();
  const roomCode = code.toUpperCase();
  const [session, setSession] = useState<GetRankedSessionState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);

  useGetRankedSessionSync({
    roomCode,
    playerToken: null,
    mode: "tv",
    onState: setSession,
    onError: (e) => {
      if (e instanceof GetRankedRoomNotFoundError) setFatal(e.message);
      else setError(e instanceof Error ? e.message : "Could not load the TV view.");
    },
  });

  const elapsed = useGetRankedElapsed(
    session?.status === "ranking" ? session.state.round_started_at : null,
    session?.status === "ranking",
  );

  if (fatal) {
    return (
      <GetRankedShell maxW="5xl" tv>
        <GetRankedCard>
          <Stack gap="2">
            <Heading size="md">Room {roomCode}</Heading>
            <Text fontSize={APP_TEXT_SIZES.body}>{fatal}</Text>
            <PondButton alignSelf="flex-start" onClick={() => navigate("/getranked")}>
              Back to Get Ranked!
            </PondButton>
          </Stack>
        </GetRankedCard>
      </GetRankedShell>
    );
  }

  if (!session) {
    return (
      <GetRankedShell maxW="5xl" tv>
        <GetRankedCard>
          <Text fontSize={APP_TEXT_SIZES.body}>Opening the scoreboard…</Text>
        </GetRankedCard>
      </GetRankedShell>
    );
  }

  const players = session.players;
  const state = session.state;
  const status = session.status;
  const subjectName = playerName(players, state.subject_player_id);
  const rankerName = playerName(players, state.ranker_player_id);
  const gradeLine =
    state.mode === "collaborative" && state.grade != null ? ` · Grade ${formatGrade(state.grade)}` : "";
  const timerLine = elapsed ? ` · ${elapsed}` : "";

  return (
    <GetRankedShell maxW="6xl" tv>
      <GetRankedCard>
        <HStack justify="space-between" align="flex-start" gap="4" flexWrap="wrap">
          <Stack gap="1" flex="1" minW="14rem">
            <Heading as="h1" size="xl" className="getranked-game-title">
              Get Ranked!
            </Heading>
            <Text className="getranked-label" fontSize={APP_TEXT_SIZES.body} color="fg.muted">
              {status === "lobby"
                ? "Lobby"
                : status === "ended"
                  ? "Game over"
                  : `Round ${state.round} / ${state.round_count} · ${MODE_LABELS[state.mode]}${gradeLine}${timerLine}`}
            </Text>
            {status === "ranking" || status === "reveal" ? (
              <Heading as="h2" size="lg">
                Subject: {subjectName}
                {state.mode === "collaborative" && state.ranker_player_id
                  ? ` · Ranker: ${rankerName}`
                  : ""}
              </Heading>
            ) : null}
          </Stack>
          <GetRankedRoomCode code={roomCode} />
        </HStack>
      </GetRankedCard>

      {status === "lobby" ? (
        <GetRankedCard>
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
              <Text className="getranked-label" fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                {players.length} / {session.max_players} seated
              </Text>
              <SimpleGrid columns={{ base: 1, md: 2 }} gap="2">
                {players.map((p) => (
                  <HStack
                    key={p.id}
                    gap="2"
                    px="2"
                    py="2"
                    borderWidth="1px"
                    borderColor="border"
                    borderRadius="md"
                  >
                    <GetRankedAvatar player={p} />
                    <Text fontSize={APP_TEXT_SIZES.body} truncate>
                      {p.display_name}
                    </Text>
                    {p.is_host ? (
                      <Text as="span" aria-label="Room creator">
                        ★
                      </Text>
                    ) : null}
                  </HStack>
                ))}
              </SimpleGrid>
            </Stack>
          </HStack>
        </GetRankedCard>
      ) : null}

      {status === "ranking" ? (
        <GetRankedCard>
          <Stack gap="3">
            {state.waiting_for_subject ? (
              <Text fontSize={APP_TEXT_SIZES.body}>Waiting for {subjectName} to lock in.</Text>
            ) : (
              <Stack gap="1">
                <Text className="getranked-label" fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                  Topics
                </Text>
                {state.cards.map((card) => (
                  <Text key={card.topic_id} fontSize={APP_TEXT_SIZES.body}>
                    {card.text}
                  </Text>
                ))}
              </Stack>
            )}
            <SimpleGrid columns={{ base: 1, md: 2 }} gap="2">
              {players.map((p) => {
                const row = state.players[String(p.id)];
                const collabDone = state.mode === "collaborative" && !!state.ranker_confirmed;
                const done =
                  p.id === state.subject_player_id
                    ? !!row?.submitted
                    : state.mode === "collaborative"
                      ? collabDone
                      : !!row?.submitted;
                const label =
                  p.id === state.subject_player_id
                    ? row?.submitted
                      ? "Locked in"
                      : "Ranking"
                    : state.waiting_for_subject
                      ? "Waiting"
                      : done
                        ? "Finished"
                        : "Ranking";
                return (
                  <HStack key={p.id} gap="2">
                    <GetRankedAvatar player={p} size="1.5rem" />
                    <Text flex="1" fontSize={APP_TEXT_SIZES.body} truncate>
                      {p.display_name}
                    </Text>
                    <Text fontSize={APP_TEXT_SIZES.helper} color={done ? "lilypad.solid" : "fg.muted"}>
                      {label}
                    </Text>
                  </HStack>
                );
              })}
            </SimpleGrid>
          </Stack>
        </GetRankedCard>
      ) : null}

      {status === "reveal" && state.last_round ? (
        <GetRankedCard>
          <Stack gap="3">
            <Text fontWeight="semibold">Subject ranking</Text>
            <RankedReadout
              cards={orderCards(state.last_round.cards, state.last_round.subject_ranking)}
              role="subject"
            />
            {state.last_round.mode === "collaborative" ? (
              <Stack gap="1">
                <Text fontWeight="semibold">
                  Group ranking · {state.last_round.earned ?? 0} points
                  {state.last_round.grade != null ? ` · ${formatGrade(state.last_round.grade)}` : ""}
                </Text>
                <RankedReadout
                  cards={orderCards(state.last_round.cards, state.last_round.shared_ranking)}
                />
              </Stack>
            ) : (
              (state.last_round.guesses ?? []).map((guess) => (
                <Stack key={guess.player_id} gap="1">
                  <Text fontWeight="semibold">
                    {playerName(players, guess.player_id)} · {guess.delta} points
                  </Text>
                  <RankedReadout cards={orderCards(state.last_round!.cards, guess.ranking)} />
                </Stack>
              ))
            )}
          </Stack>
        </GetRankedCard>
      ) : null}

      {status === "ended" ? (
        <GetRankedCard>
          <Stack gap="3">
            {state.final?.mode === "collaborative" ? (
              <Stack gap="1" align="center" textAlign="center">
                <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                  Final grade
                </Text>
                <Heading>{formatGrade(state.final.grade)}</Heading>
              </Stack>
            ) : state.final ? (
              <Stack gap="1">
                <Heading size="lg" textAlign="center">
                  {state.final.standings.find((s) => s.is_winner)?.display_name ?? "Dead heat"}
                  {state.final.standings.find((s) => s.is_winner) ? " wins!" : "!"}
                </Heading>
                {state.final.standings.map((s) => (
                  <HStack key={s.player_id} gap="2">
                    <Text minW="1.5rem">{s.rank}.</Text>
                    <Text flex="1">{s.display_name}</Text>
                    <Text fontWeight="semibold">{s.score}</Text>
                  </HStack>
                ))}
              </Stack>
            ) : null}
            {endedReasonLabel(state.ended_reason || session.ended_reason) ? (
              <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                {endedReasonLabel(state.ended_reason || session.ended_reason)}
              </Text>
            ) : null}
            <GetRankedAwardsList awards={state.final?.awards} />
          </Stack>
        </GetRankedCard>
      ) : null}

      <GetRankedError message={error} />
      <Box />
    </GetRankedShell>
  );
}
