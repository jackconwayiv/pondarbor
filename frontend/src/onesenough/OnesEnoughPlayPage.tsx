import {
  Box,
  Collapsible,
  Heading,
  HStack,
  Input,
  SimpleGrid,
  Stack,
  Switch,
  Text,
} from "@chakra-ui/react";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router";

import PondButton from "../PondButton";
import { APP_TEXT_SIZES } from "../theme/typography";
import {
  OnesEnoughRoomNotFoundError,
  OnesEnoughSeatNotFoundError,
  clearPlayerToken,
  loadHostToken,
  loadPlayerToken,
  postOnesEnoughAction,
} from "./api";
import {
  OnesEnoughAvatar,
  OnesEnoughBanner,
  OnesEnoughCard,
  OnesEnoughError,
  OnesEnoughShell,
} from "./OnesEnoughBits";
import OnesEnoughLifetimeStatsPanel from "./OnesEnoughLifetimeStatsPanel";
import {
  CLUE_RULES_HELP,
  MARQUEE_PREFIX,
  formatTeamScore,
  outcomeLabel,
  sanitizeClueInput,
} from "./onesenoughUi";
import type { OnesEnoughAction, OnesEnoughSessionState } from "./types";
import { useOnesEnoughSessionSync } from "./useOnesEnoughSessionSync";

function playerName(
  session: OnesEnoughSessionState,
  id: number | null | undefined,
): string {
  if (!id) return "…";
  return session.players.find((p) => p.id === id)?.display_name ?? "…";
}

export default function OnesEnoughPlayPage() {
  const navigate = useNavigate();
  const { code = "" } = useParams();
  const roomCode = code.toUpperCase();
  const playerToken = useMemo(() => loadPlayerToken(roomCode), [roomCode]);
  const hostToken = useMemo(() => loadHostToken(roomCode), [roomCode]);
  const [session, setSession] = useState<OnesEnoughSessionState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [clueDraft, setClueDraft] = useState("");
  const [helpOpen, setHelpOpen] = useState(false);
  const skipRefetchAtVersionRef = useRef(0);

  useOnesEnoughSessionSync({
    roomCode,
    playerToken,
    skipRefetchAtVersionRef,
    onState: (next) => {
      setSession(next);
      if (next.status === "lobby") {
        navigate(`/onesenough/lobby/${roomCode}`, { replace: true });
      }
    },
    onError: (e) => {
      if (e instanceof OnesEnoughSeatNotFoundError || e instanceof OnesEnoughRoomNotFoundError) {
        clearPlayerToken(roomCode);
        setFatal(e.message);
      } else {
        setError(e instanceof Error ? e.message : "Could not sync.");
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

  if (!playerToken || fatal) {
    return (
      <OnesEnoughShell>
        <OnesEnoughCard>
          <Stack gap="2">
            <Heading size="md">Room {roomCode}</Heading>
            <Text fontSize={APP_TEXT_SIZES.body}>
              {fatal ?? "No seat on this device. Rejoin from the One's Enough page."}
            </Text>
            <PondButton alignSelf="flex-start" onClick={() => navigate("/onesenough")}>
              Back
            </PondButton>
          </Stack>
        </OnesEnoughCard>
      </OnesEnoughShell>
    );
  }

  if (!session) {
    return (
      <OnesEnoughShell>
        <OnesEnoughCard>
          <Text color="fg.muted">Loading…</Text>
        </OnesEnoughCard>
      </OnesEnoughShell>
    );
  }

  const { status, state } = session;
  const you = state.you;
  const scoreLine = formatTeamScore(state.team_points, state.round_count || 1);
  const exhibition = state.exhibition || session.is_exhibition;

  const header = (
    <OnesEnoughCard>
      <HStack justify="space-between" align="flex-start" gap="2">
        <Stack gap="0" flex="1" minW={0}>
          <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
            Round {state.round} / {state.round_count} · Team {scoreLine}
            {exhibition ? " · Exhibition" : ""}
          </Text>
          <Heading as="h1" size="md">
            {status === "ended"
              ? "Game over"
              : `Guesser: ${playerName(session, state.guesser_player_id)}`}
          </Heading>
        </Stack>
        <PondButton
          size="sm"
          variant="outline"
          aria-label="Clue rules help"
          onClick={() => setHelpOpen((o) => !o)}
        >
          ?
        </PondButton>
      </HStack>
      <Collapsible.Root open={helpOpen} onOpenChange={(d) => setHelpOpen(d.open)}>
        <Collapsible.Content>
          <Box mt="2" whiteSpace="pre-wrap" fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
            {CLUE_RULES_HELP}
          </Box>
        </Collapsible.Content>
      </Collapsible.Root>
      {state.waiting_for_players ? (
        <Box mt="2">
          <OnesEnoughBanner tone="warning">Waiting for players to reconnect…</OnesEnoughBanner>
        </Box>
      ) : null}
    </OnesEnoughCard>
  );

  let body: ReactNode = null;

  if (status === "clue_writing" && you) {
    if (you.role === "guesser") {
      body = (
        <OnesEnoughCard>
          <Stack gap="3">
            <Text fontSize={APP_TEXT_SIZES.body} fontWeight="semibold">
              {MARQUEE_PREFIX}
            </Text>
            <Text fontSize="xl" fontWeight="bold">
              {you.marquee_text || state.marquee_text || "…"}
            </Text>
            <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
              Waiting for clues…
            </Text>
          </Stack>
        </OnesEnoughCard>
      );
    } else {
      body = (
        <OnesEnoughCard>
          <Stack gap="3">
            <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
              Secret word
            </Text>
            <Text fontSize="2xl" fontWeight="bold">
              {you.secret_word}
            </Text>
            <Text fontSize={APP_TEXT_SIZES.helper}>
              Submit {you.clues_required} clue{you.clues_required === 1 ? "" : "s"} (
              {you.my_clues.length}/{you.clues_required})
            </Text>
            {you.my_clues.map((c) => (
              <Text key={c.clue_id} fontSize={APP_TEXT_SIZES.body}>
                ✓ {c.text}
              </Text>
            ))}
            {you.can_submit_clue ? (
              <HStack gap="2" align="flex-end">
                <Stack gap="1" flex="1">
                  <Input
                    value={clueDraft}
                    onChange={(e) => setClueDraft(sanitizeClueInput(e.target.value))}
                    placeholder="One word"
                    maxLength={64}
                    autoCapitalize="off"
                    autoCorrect="off"
                  />
                </Stack>
                <PondButton
                  disabled={busy || !clueDraft.trim()}
                  onClick={() => {
                    const text = clueDraft.trim();
                    void act({ type: "submit_clue", text }).then((next) => {
                      if (next) setClueDraft("");
                    });
                  }}
                >
                  Submit
                </PondButton>
              </HStack>
            ) : (
              <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                Waiting for other clue givers…
              </Text>
            )}
          </Stack>
        </OnesEnoughCard>
      );
    }
  }

  if (status === "comparing" && you) {
    if (you.role === "guesser") {
      body = (
        <OnesEnoughCard>
          <Stack gap="2">
            <Text fontSize={APP_TEXT_SIZES.body} fontWeight="semibold">
              {MARQUEE_PREFIX}
            </Text>
            <Text fontSize="xl" fontWeight="bold">
              {you.marquee_text || "…"}
            </Text>
            <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
              Clues are being checked…
            </Text>
          </Stack>
        </OnesEnoughCard>
      );
    } else {
      body = (
        <OnesEnoughCard>
          <Stack gap="3">
            <Text fontSize={APP_TEXT_SIZES.body}>
              Cancel identical or invalid clues. Confirm when you&apos;re happy with the board.
            </Text>
            <Stack gap="2">
              {you.comparing_clues.map((c) => {
                const author = playerName(session, c.player_id);
                return (
                  <HStack
                    key={c.clue_id}
                    justify="space-between"
                    gap="2"
                    px="2"
                    py="2"
                    borderWidth="1px"
                    borderRadius="md"
                    borderColor={c.cancelled ? "nautical.solid" : "border"}
                    opacity={c.cancelled ? 0.7 : 1}
                  >
                    <Stack gap="0" flex="1" minW={0}>
                      <Text fontWeight="semibold" truncate>
                        {c.text}
                      </Text>
                      <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
                        {author}
                        {c.auto_duplicate ? " · identical" : ""}
                      </Text>
                    </Stack>
                    <Switch.Root
                      checked={c.cancelled}
                      disabled={!you.can_toggle_cancel || busy}
                      onCheckedChange={() => {
                        if (you.can_toggle_cancel && !busy) {
                          void act({ type: "toggle_cancel", clue_id: c.clue_id });
                        }
                      }}
                    >
                      <Switch.HiddenInput />
                      <Switch.Control>
                        <Switch.Thumb />
                      </Switch.Control>
                      <Switch.Label fontSize={APP_TEXT_SIZES.helper}>Cancel</Switch.Label>
                    </Switch.Root>
                  </HStack>
                );
              })}
            </Stack>
            <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
              Confirmed:{" "}
              {state.confirmed_player_ids
                .map((id) => playerName(session, id))
                .join(", ") || "nobody yet"}
            </Text>
            <HStack gap="2">
              {you.can_confirm ? (
                <PondButton disabled={busy} onClick={() => void act({ type: "confirm_comparing" })}>
                  Confirm
                </PondButton>
              ) : null}
              {you.can_unconfirm ? (
                <PondButton
                  variant="outline"
                  disabled={busy}
                  onClick={() => void act({ type: "unconfirm_comparing" })}
                >
                  Unconfirm
                </PondButton>
              ) : null}
            </HStack>
          </Stack>
        </OnesEnoughCard>
      );
    }
  }

  if (status === "guessing" && you) {
    if (you.role === "guesser") {
      body = (
        <OnesEnoughCard>
          <Stack gap="3">
            <Text fontSize={APP_TEXT_SIZES.body}>Your clues (say one guess aloud):</Text>
            <SimpleGrid columns={2} gap="2">
              {you.remaining_clues.map((c) => (
                <Box
                  key={c.clue_id}
                  px="3"
                  py="3"
                  borderWidth="1px"
                  borderRadius="lg"
                  textAlign="center"
                  fontWeight="bold"
                  fontSize="lg"
                >
                  {c.text}
                </Box>
              ))}
            </SimpleGrid>
            <PondButton
              alignSelf="flex-start"
              variant="outline"
              disabled={!you.can_skip || busy}
              onClick={() => void act({ type: "skip_guess" })}
            >
              Skip
            </PondButton>
            <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
              Waiting for Yes/No votes ({state.guess_yes} yes · {state.guess_no} no — locks at{" "}
              {state.vote_lock_threshold})
            </Text>
          </Stack>
        </OnesEnoughCard>
      );
    } else {
      body = (
        <OnesEnoughCard>
          <Stack gap="4" align="center">
            <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
              Secret word
            </Text>
            <Text fontSize="2xl" fontWeight="bold">
              {you.secret_word}
            </Text>
            <Text fontSize={APP_TEXT_SIZES.body}>Was the guess correct?</Text>
            <HStack gap="4">
              <PondButton
                size="lg"
                colorPalette="green"
                disabled={!you.can_vote || busy}
                variant={you.my_vote === "yes" ? "solid" : "outline"}
                onClick={() => void act({ type: "vote_guess", vote: "yes" })}
                aria-label="Yes"
              >
                ✓ Yes
              </PondButton>
              <PondButton
                size="lg"
                colorPalette="red"
                disabled={!you.can_vote || busy}
                variant={you.my_vote === "no" ? "solid" : "outline"}
                onClick={() => void act({ type: "vote_guess", vote: "no" })}
                aria-label="No"
              >
                ✕ No
              </PondButton>
            </HStack>
            <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
              {state.guess_yes} yes · {state.guess_no} no (locks at {state.vote_lock_threshold})
            </Text>
          </Stack>
        </OnesEnoughCard>
      );
    }
  }

  if (status === "round_result") {
    const last = state.last_round;
    const nextName = playerName(
      session,
      state.is_final_round ? state.guesser_player_id : state.next_actor_player_id,
    );
    body = (
      <OnesEnoughCard>
        <Stack gap="3">
          <OnesEnoughBanner
            tone={
              last?.outcome === "success"
                ? "success"
                : last?.outcome === "fail"
                  ? "warning"
                  : "info"
            }
          >
            {outcomeLabel(last?.outcome ?? state.round_outcome)}
          </OnesEnoughBanner>
          {last?.secret_word ? (
            <Text fontSize={APP_TEXT_SIZES.body}>
              Word was <b>{last.secret_word}</b>
            </Text>
          ) : null}
          <Text fontSize={APP_TEXT_SIZES.body}>Team score: {scoreLine}</Text>
          {you?.can_advance ? (
            <PondButton disabled={busy} onClick={() => void act({ type: "next_round" })}>
              {you.advance_label}
            </PondButton>
          ) : (
            <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
              Waiting for {nextName} to continue…
            </Text>
          )}
        </Stack>
      </OnesEnoughCard>
    );
  }

  if (status === "ended") {
    const final = state.final;
    body = (
      <Stack gap="3">
        <OnesEnoughCard>
          <Stack gap="2">
            <Heading size="md">Final score</Heading>
            <Text fontSize="2xl" fontWeight="bold">
              {final
                ? formatTeamScore(final.points, final.rounds)
                : scoreLine}
            </Text>
            {final?.perfect ? (
              <OnesEnoughBanner tone="success">Perfect game!</OnesEnoughBanner>
            ) : null}
            <SimpleGrid columns={2} gap="2" pt="2">
              {session.players.map((p) => (
                <HStack key={p.id} gap="2">
                  <OnesEnoughAvatar player={p} />
                  <Text fontSize={APP_TEXT_SIZES.body}>{p.display_name}</Text>
                </HStack>
              ))}
            </SimpleGrid>
            <PondButton alignSelf="flex-start" onClick={() => navigate("/onesenough")}>
              Done
            </PondButton>
          </Stack>
        </OnesEnoughCard>
        {state.your_lifetime ? (
          <OnesEnoughCard>
            <Text fontWeight="semibold" mb="2">
              Your lifetime
            </Text>
            <OnesEnoughLifetimeStatsPanel />
          </OnesEnoughCard>
        ) : null}
      </Stack>
    );
  }

  return (
    <OnesEnoughShell>
      {header}
      {body}
      <OnesEnoughError message={error} />
    </OnesEnoughShell>
  );
}
