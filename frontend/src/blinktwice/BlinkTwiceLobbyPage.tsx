import { Box, Heading, HStack, RadioGroup, SimpleGrid, Stack, Text } from "@chakra-ui/react";
import { useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";

import PondButton from "../PondButton";
import PondNativeSelect from "../components/PondNativeSelect";
import { useIsMobile } from "../responsive";
import { APP_TEXT_SIZES } from "../theme/typography";
import {
  BlinkTwiceRoomNotFoundError,
  BlinkTwiceSeatNotFoundError,
  clearPlayerToken,
  postBlinkTwiceAction,
} from "./api";
import {
  BlinkTwiceAvatar,
  BlinkTwiceCard,
  BlinkTwiceError,
  BlinkTwiceRoomCode,
  BlinkTwiceShell,
} from "./BlinkTwiceBits";
import { ROUNDS_MAX, ROUNDS_MIN, TILES_MAX, TILES_MIN, isCasualSession } from "./blinktwiceUi";
import type { BlinkTwiceAction, BlinkTwiceSessionState } from "./types";
import { useBlinkTwiceSeatTokens } from "./useBlinkTwiceSeatTokens";
import { useBlinkTwiceSessionSync } from "./useBlinkTwiceSessionSync";

const ROUND_OPTIONS = Array.from({ length: ROUNDS_MAX - ROUNDS_MIN + 1 }, (_, i) => ROUNDS_MIN + i);
const TILE_OPTIONS = Array.from(
  new Set([
    ...Array.from({ length: (TILES_MAX - TILES_MIN) / 4 + 1 }, (_, i) => TILES_MIN + i * 4),
    30,
  ]),
).sort((a, b) => a - b);

export default function BlinkTwiceLobbyPage() {
  const navigate = useNavigate();
  const { code = "" } = useParams();
  const roomCode = code.toUpperCase();
  const { playerToken, hostToken, reclaiming, reclaimSeat } = useBlinkTwiceSeatTokens(roomCode);
  const [session, setSession] = useState<BlinkTwiceSessionState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const skipRefetchAtVersionRef = useRef(0);
  const isMobile = useIsMobile();

  const { refetch } = useBlinkTwiceSessionSync({
    roomCode,
    playerToken,
    skipRefetchAtVersionRef,
    onState: (next) => {
      setSession(next);
      if (next.status !== "lobby" && next.status !== "ended") {
        navigate(`/blinktwice/play/${roomCode}`, { replace: true });
      }
    },
    onError: (e) => {
      if (e instanceof BlinkTwiceRoomNotFoundError) {
        setFatal(e.message);
        return;
      }
      if (e instanceof BlinkTwiceSeatNotFoundError) {
        clearPlayerToken(roomCode);
        void reclaimSeat().then((secret) => {
          if (secret) {
            setFatal(null);
            if (secret === playerToken) void refetch();
            return;
          }
          setFatal(e.message);
        });
        return;
      }
      setError(e instanceof Error ? e.message : "Could not load the room.");
    },
  });

  async function act(action: BlinkTwiceAction) {
    setBusy(true);
    setError(null);
    try {
      const next = await postBlinkTwiceAction(roomCode, action, { playerToken, hostToken });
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
    if (next) navigate(`/blinktwice/play/${roomCode}`, { replace: true });
  }

  async function handleLeave() {
    const next = await act({ type: "leave_game" });
    if (next) {
      clearPlayerToken(roomCode);
      navigate("/blinktwice");
    }
  }

  if (reclaiming) {
    return (
      <BlinkTwiceShell>
        <BlinkTwiceCard>
          <Text fontSize={APP_TEXT_SIZES.body}>Looking for your seat…</Text>
        </BlinkTwiceCard>
      </BlinkTwiceShell>
    );
  }

  if (!playerToken || fatal) {
    return (
      <BlinkTwiceShell>
        <BlinkTwiceCard>
          <Stack gap="2">
            <Heading size="md">👀 Room {roomCode}</Heading>
            <Text fontSize={APP_TEXT_SIZES.body}>
              {fatal ??
                "This device doesn't have a seat in this room. Join with the room code, sign in if you already have a seat, or resume from My games."}
            </Text>
            {!isMobile && !fatal && session && session.status !== "ended" && !session.tv_connected ? (
              <PondButton alignSelf="flex-start" onClick={() => navigate(`/blinktwice/tv/${roomCode}`)}>
                Open TV scoreboard
              </PondButton>
            ) : null}
            <PondButton alignSelf="flex-start" onClick={() => navigate("/blinktwice")}>
              Back to Blink Twice
            </PondButton>
          </Stack>
        </BlinkTwiceCard>
      </BlinkTwiceShell>
    );
  }

  const players = session?.players ?? [];
  const youId = session?.state.you?.player_id ?? null;
  const isHost = !!hostToken;
  const casual = session ? isCasualSession(session) : false;
  const maxPlayers = session?.max_players ?? 8;
  const minPlayers = session?.min_players ?? (casual ? 2 : 3);
  const ended = session?.status === "ended";
  const canStart = !!session && !ended && players.length >= minPlayers;

  return (
    <BlinkTwiceShell>
      <BlinkTwiceCard>
        <HStack justify="space-between" align="flex-start" gap="2">
          <Stack gap="1" flex="1" minW={0}>
            <Heading as="h1" size="lg">
              👀 Blink Twice lobby
            </Heading>
            <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
              Share the code. Everyone plays on their own phone.
              {casual ? " Casual Mode." : " Competitive Mode."}
            </Text>
          </Stack>
          <BlinkTwiceRoomCode code={roomCode} />
        </HStack>
      </BlinkTwiceCard>

      {ended ? (
        <BlinkTwiceCard>
          <Stack gap="2">
            <Text fontSize={APP_TEXT_SIZES.body}>This room was closed before the game started.</Text>
            <PondButton alignSelf="flex-start" onClick={() => navigate("/blinktwice")}>
              Back to Blink Twice
            </PondButton>
          </Stack>
        </BlinkTwiceCard>
      ) : null}

      <BlinkTwiceCard>
        <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted" mb="2">
          {players.length} / {maxPlayers} seats · need at least {minPlayers}
        </Text>
        {casual ? (
          <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted" mb="2">
            Casual Mode: compose and read notes to each other — no ranking or scores. It won&apos;t
            count toward achievements or lifetime stats, but finishing still unlocks proposing new
            words and prompts.
          </Text>
        ) : (
          <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted" mb="2">
            Competitive Mode: after everyone reads, players rank the notes and scores add up.
          </Text>
        )}
        <SimpleGrid columns={2} gap="2">
          {players.map((p) => (
            <HStack
              key={p.id}
              gap="2"
              px="2"
              py="2"
              borderWidth="1px"
              borderColor={p.id === youId ? "#8c2f2a" : "#8a7652"}
              borderRadius="2px"
              bg="#f7f0dc"
              minW={0}
            >
              <BlinkTwiceAvatar player={p} />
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
          {Array.from({ length: Math.max(0, maxPlayers - players.length) }, (_, i) => (
            <Box
              key={`open-${i}`}
              px="2"
              py="2"
              borderWidth="1px"
              borderStyle="dashed"
              borderColor="#8a7652"
              borderRadius="2px"
              color="fg.muted"
              fontSize={APP_TEXT_SIZES.helper}
            >
              Open seat
            </Box>
          ))}
        </SimpleGrid>
      </BlinkTwiceCard>

      <BlinkTwiceCard>
        <Stack gap="2">
          <Text fontWeight="semibold" fontSize={APP_TEXT_SIZES.body}>
            Game settings
          </Text>
          <SimpleGrid columns={2} gap="2">
            <Stack gap="1">
              <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                Rounds
              </Text>
              {isHost ? (
                <PondNativeSelect
                  rootProps={{ disabled: busy || !session || ended }}
                  fieldProps={{
                    value: String(session?.round_count ?? 3),
                    onChange: (e) => void act({ type: "update_settings", round_count: Number(e.target.value) }),
                  }}
                >
                  {ROUND_OPTIONS.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </PondNativeSelect>
              ) : (
                <Text fontWeight="semibold">{session?.round_count ?? "—"}</Text>
              )}
            </Stack>
            <Stack gap="1">
              <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                Tiles per player
              </Text>
              {isHost ? (
                <PondNativeSelect
                  rootProps={{ disabled: busy || !session || ended }}
                  fieldProps={{
                    value: String(session?.tiles_per_round ?? 30),
                    onChange: (e) =>
                      void act({ type: "update_settings", tiles_per_round: Number(e.target.value) }),
                  }}
                >
                  {TILE_OPTIONS.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </PondNativeSelect>
              ) : (
                <Text fontWeight="semibold">{session?.tiles_per_round ?? 30}</Text>
              )}
            </Stack>
          </SimpleGrid>
          {isHost ? (
            <RadioGroup.Root
              value={casual ? "casual" : "competitive"}
              disabled={busy || !session || ended}
              onValueChange={(d) => {
                const nextCasual = d.value === "casual";
                if (nextCasual === casual) return;
                void act({ type: "update_settings", is_exhibition: nextCasual });
              }}
            >
              <Stack gap="1">
                <RadioGroup.Item value="competitive">
                  <RadioGroup.ItemHiddenInput />
                  <RadioGroup.ItemIndicator />
                  <RadioGroup.ItemText fontSize={APP_TEXT_SIZES.helper} fontWeight="medium">
                    Competitive Mode (ranking and scores, 3–8 players)
                  </RadioGroup.ItemText>
                </RadioGroup.Item>
                <RadioGroup.Item value="casual">
                  <RadioGroup.ItemHiddenInput />
                  <RadioGroup.ItemIndicator />
                  <RadioGroup.ItemText fontSize={APP_TEXT_SIZES.helper} fontWeight="medium">
                    Casual Mode (no scoring, 2–8 players)
                  </RadioGroup.ItemText>
                </RadioGroup.Item>
              </Stack>
            </RadioGroup.Root>
          ) : (
            <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
              {casual ? "Casual Mode is on." : "Competitive Mode is on."}
            </Text>
          )}
          {!isMobile && session && !ended && !session.tv_connected ? (
            <PondButton
              alignSelf="flex-start"
              variant="outline"
              colorPalette="sky"
              onClick={() => navigate(`/blinktwice/tv/${roomCode}`)}
            >
              Open TV scoreboard
            </PondButton>
          ) : null}
          <BlinkTwiceError message={error} />
          <HStack gap="2" flexWrap="wrap">
            {isHost ? (
              <PondButton
                loading={busy}
                disabled={!canStart || busy}
                onClick={() => void handleStart()}
              >
                Start game
              </PondButton>
            ) : (
              <>
                <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted" flex="1">
                  Waiting for the room creator to start…
                </Text>
                <PondButton
                  variant="outline"
                  colorPalette="nautical"
                  size="sm"
                  disabled={busy || ended}
                  onClick={() => void handleLeave()}
                >
                  Leave room
                </PondButton>
              </>
            )}
          </HStack>
          {isHost && !canStart && !ended ? (
            <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
              {`Waiting for ${minPlayers - players.length} more player${
                minPlayers - players.length === 1 ? "" : "s"
              }.`}
            </Text>
          ) : null}
        </Stack>
      </BlinkTwiceCard>
    </BlinkTwiceShell>
  );
}
