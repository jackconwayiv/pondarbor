import { Box, Heading, HStack, QrCode, SimpleGrid, Stack, Text } from "@chakra-ui/react";
import { useState } from "react";
import { useNavigate, useParams } from "react-router";

import PondButton from "../PondButton";
import { APP_TEXT_SIZES } from "../theme/typography";
import { OnesEnoughRoomNotFoundError } from "./api";
import {
  OnesEnoughAvatar,
  OnesEnoughBanner,
  OnesEnoughCard,
  OnesEnoughError,
  OnesEnoughRoomCode,
  OnesEnoughShell,
} from "./OnesEnoughBits";
import { formatTeamScore, outcomeLabel } from "./onesenoughUi";
import type { OnesEnoughSessionState } from "./types";
import { useOnesEnoughSessionSync } from "./useOnesEnoughSessionSync";

function joinUrl(code: string): string {
  return `${window.location.origin}/onesenough/join/${code}`;
}

function playerName(session: OnesEnoughSessionState, id: number | null | undefined): string {
  if (!id) return "…";
  return session.players.find((p) => p.id === id)?.display_name ?? "…";
}

export default function OnesEnoughTvPage() {
  const navigate = useNavigate();
  const { code = "" } = useParams();
  const roomCode = code.toUpperCase();
  const [session, setSession] = useState<OnesEnoughSessionState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);

  useOnesEnoughSessionSync({
    roomCode,
    playerToken: null,
    mode: "tv",
    onState: setSession,
    onError: (e) => {
      if (e instanceof OnesEnoughRoomNotFoundError) setFatal(e.message);
      else setError(e instanceof Error ? e.message : "Could not load the TV view.");
    },
  });

  if (fatal) {
    return (
      <OnesEnoughShell maxW="5xl" tv>
        <OnesEnoughCard>
          <Stack gap="2">
            <Heading size="md">Room {roomCode}</Heading>
            <Text fontSize={APP_TEXT_SIZES.body}>{fatal}</Text>
            <PondButton alignSelf="flex-start" onClick={() => navigate("/onesenough")}>
              Back to One&apos;s Enough
            </PondButton>
          </Stack>
        </OnesEnoughCard>
      </OnesEnoughShell>
    );
  }

  if (!session) {
    return (
      <OnesEnoughShell maxW="5xl" tv>
        <OnesEnoughCard>
          <Text fontSize={APP_TEXT_SIZES.body}>Opening the scoreboard…</Text>
        </OnesEnoughCard>
      </OnesEnoughShell>
    );
  }

  const players = session.players;
  const state = session.state;
  const status = session.status;
  const exhibition = state.exhibition || session.is_exhibition;
  const scoreLine = formatTeamScore(state.team_points, state.round_count || 1);
  const remaining = state.remaining_clues ?? [];
  const last = state.last_round;

  return (
    <OnesEnoughShell maxW="6xl" tv>
      <OnesEnoughCard>
        <HStack justify="space-between" align="flex-start" gap="4" flexWrap="wrap">
          <Stack gap="1" flex="1" minW="14rem">
            <Heading as="h1" className="onesenough-title">
              One&apos;s Enough
            </Heading>
            <Text className="onesenough-label" fontSize={APP_TEXT_SIZES.body}>
              {status === "lobby"
                ? "Lobby"
                : status === "ended"
                  ? "Game over"
                  : `Round ${state.round} / ${state.round_count} · Team ${scoreLine}${
                      exhibition ? " · Exhibition" : ""
                    }`}
            </Text>
            {status !== "lobby" && status !== "ended" ? (
              <Heading as="h2" size="lg">
                Guesser: {playerName(session, state.guesser_player_id)}
              </Heading>
            ) : null}
          </Stack>
          <OnesEnoughRoomCode code={roomCode} />
        </HStack>
      </OnesEnoughCard>

      {status === "lobby" ? (
        <OnesEnoughCard>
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
              <Text className="onesenough-label" fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                {players.length} / {session.max_players} seated
              </Text>
              <SimpleGrid columns={{ base: 1, md: 2 }} gap="2">
                {players.map((p, index) => (
                  <HStack
                    key={p.id}
                    className={`onesenough-seat${index % 4 === 1 || index % 4 === 2 ? " onesenough-seat--dark" : ""}`}
                    gap="2"
                    px="2"
                    py="2"
                  >
                    <OnesEnoughAvatar player={p} />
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
        </OnesEnoughCard>
      ) : null}

      {status === "clue_writing" ? (
        <OnesEnoughCard>
          <Stack gap="3">
            <Text fontSize={APP_TEXT_SIZES.body}>Clue givers are writing clues.</Text>
            <SimpleGrid columns={{ base: 1, md: 2 }} gap="2">
              {players.map((p) => {
                const row = state.players[String(p.id)];
                const isGuesser = p.id === state.guesser_player_id;
                const submitted = row?.clues_submitted ?? 0;
                const required = row?.clues_required ?? 0;
                const done = isGuesser || (required > 0 && submitted >= required);
                return (
                  <HStack key={p.id} gap="2">
                    <OnesEnoughAvatar player={p} size="1.5rem" />
                    <Text flex="1" fontSize={APP_TEXT_SIZES.body} truncate>
                      {p.display_name}
                    </Text>
                    <Text fontSize={APP_TEXT_SIZES.helper} color={done ? "fg" : "fg.muted"}>
                      {isGuesser ? "Guessing" : `${submitted} / ${required} clues`}
                    </Text>
                  </HStack>
                );
              })}
            </SimpleGrid>
          </Stack>
        </OnesEnoughCard>
      ) : null}

      {status === "comparing" ? (
        <OnesEnoughCard>
          <Stack gap="3">
            <Text fontSize={APP_TEXT_SIZES.body}>Clue givers are comparing clues.</Text>
            <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
              Confirmed {state.confirmed_player_ids.length} / {state.clue_giver_ids.length}
            </Text>
            <SimpleGrid columns={{ base: 1, md: 2 }} gap="2">
              {players
                .filter((p) => state.clue_giver_ids.includes(p.id))
                .map((p) => {
                  const confirmed = state.confirmed_player_ids.includes(p.id);
                  return (
                    <HStack key={p.id} gap="2">
                      <OnesEnoughAvatar player={p} size="1.5rem" />
                      <Text flex="1" fontSize={APP_TEXT_SIZES.body} truncate>
                        {p.display_name}
                      </Text>
                      <Text fontSize={APP_TEXT_SIZES.helper} color={confirmed ? "fg" : "fg.muted"}>
                        {confirmed ? "Confirmed" : "Reviewing"}
                      </Text>
                    </HStack>
                  );
                })}
            </SimpleGrid>
          </Stack>
        </OnesEnoughCard>
      ) : null}

      {status === "guessing" ? (
        <OnesEnoughCard>
          <Stack gap="3">
            <Text className="onesenough-label" fontSize={APP_TEXT_SIZES.body}>
              Surviving clues
            </Text>
            <SimpleGrid className="onesenough-clue-grid" columns={{ base: 1, md: 2 }} gap="3">
              {remaining.map((c) => (
                <Box key={c.clue_id} className="onesenough-domino">
                  <Text className="onesenough-domino__text">{c.text}</Text>
                </Box>
              ))}
            </SimpleGrid>
            <Text className="onesenough-vote-count" fontSize={APP_TEXT_SIZES.body}>
              {state.guess_yes} yes · {state.guess_no} no (locks at {state.vote_lock_threshold})
            </Text>
          </Stack>
        </OnesEnoughCard>
      ) : null}

      {status === "round_result" ? (
        <OnesEnoughCard>
          <Stack gap="3">
            <OnesEnoughBanner
              outcome
              tone={
                last?.outcome === "success" ? "success" : last?.outcome === "fail" ? "warning" : "info"
              }
            >
              {outcomeLabel(last?.outcome ?? state.round_outcome)}
              {typeof last?.delta === "number" ? ` ${last.delta > 0 ? "+" : ""}${last.delta}` : ""}
            </OnesEnoughBanner>
            {last?.secret_word ? (
              <Box className="onesenough-secret">
                <Text as="span" className="onesenough-secret__label">
                  Word was
                </Text>
                <Text as="span" className="onesenough-secret__word">
                  {last.secret_word}
                </Text>
              </Box>
            ) : null}
            <Text fontSize={APP_TEXT_SIZES.body}>Team {scoreLine}</Text>
          </Stack>
        </OnesEnoughCard>
      ) : null}

      {status === "ended" ? (
        <OnesEnoughCard>
          <Stack gap="3">
            <Heading as="h2" size="md">
              Final score
            </Heading>
            <Text fontSize={APP_TEXT_SIZES.body}>
              Team{" "}
              {formatTeamScore(
                state.final?.points ?? state.team_points,
                state.final?.rounds ?? (state.round_count || 1),
              )}
            </Text>
            {state.final?.perfect ? (
              <OnesEnoughBanner tone="success" outcome>
                Perfect game!
              </OnesEnoughBanner>
            ) : null}
            <SimpleGrid columns={{ base: 1, md: 2 }} gap="2">
              {players.map((p) => (
                <HStack key={p.id} gap="2">
                  <OnesEnoughAvatar player={p} />
                  <Text fontSize={APP_TEXT_SIZES.body} truncate>
                    {p.display_name}
                  </Text>
                </HStack>
              ))}
            </SimpleGrid>
          </Stack>
        </OnesEnoughCard>
      ) : null}

      {state.waiting_for_players && status !== "lobby" && status !== "ended" ? (
        <OnesEnoughBanner tone="warning">Waiting for players to reconnect.</OnesEnoughBanner>
      ) : null}

      <OnesEnoughError message={error} />
    </OnesEnoughShell>
  );
}
