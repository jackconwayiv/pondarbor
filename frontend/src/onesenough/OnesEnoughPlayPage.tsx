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
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router";

import { useAppSession } from "../auth/AppSessionContext";
import PondButton from "../PondButton";
import { APP_TEXT_SIZES } from "../theme/typography";
import {
  OnesEnoughRoomNotFoundError,
  OnesEnoughSeatNotFoundError,
  clearPlayerToken,
  postOnesEnoughAction,
} from "./api";
import {
  OnesEnoughAvatar,
  OnesEnoughBanner,
  OnesEnoughCard,
  OnesEnoughError,
  OnesEnoughShell,
} from "./OnesEnoughBits";
import OnesEnoughAnimatedScore from "./OnesEnoughAnimatedScore";
import OnesEnoughLifetimeStatsPanel from "./OnesEnoughLifetimeStatsPanel";
import OnesEnoughProposePanel from "./OnesEnoughProposePanel";
import {
  CLUE_RULES_HELP,
  MARQUEE_PREFIX,
  formatTeamScore,
  outcomeLabel,
  sanitizeClueInput,
} from "./onesenoughUi";
import type { OnesEnoughAction, OnesEnoughSessionState } from "./types";
import { useOnesEnoughSeatTokens } from "./useOnesEnoughSeatTokens";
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
  const { playerToken, hostToken, reclaiming } = useOnesEnoughSeatTokens(roomCode);
  const [session, setSession] = useState<OnesEnoughSessionState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [clueDraft, setClueDraft] = useState("");
  const [helpOpen, setHelpOpen] = useState(false);
  const skipRefetchAtVersionRef = useRef(0);
  const { isAuthenticated, sessionUser } = useAppSession();
  const canSuggestInGame = isAuthenticated && !!sessionUser?.user?.is_approved;

  const secretWord = session?.state.you?.secret_word ?? null;
  const previousSecretRef = useRef<string | null>(null);
  useEffect(() => {
    if (previousSecretRef.current !== null && secretWord !== previousSecretRef.current) {
      setClueDraft("");
    }
    previousSecretRef.current = secretWord;
  }, [secretWord]);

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
                "No seat on this device. If you were already playing, sign in with the same account, or go back to One's Enough and tap Resume."}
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
          <Text className="onesenough-label" fontSize={APP_TEXT_SIZES.helper}>
            Round {state.round} / {state.round_count} · Team {scoreLine}
            {exhibition ? " · Exhibition" : ""}
          </Text>
          <Heading as="h1" className="onesenough-title">
            {status === "ended"
              ? "Game over"
              : `Guesser: ${playerName(session, state.guesser_player_id)}`}
          </Heading>
        </Stack>
        <PondButton
          className="onesenough-help"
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
            <WaitingPrompt
              canSuggest={canSuggestInGame}
              marquee={you.marquee_text || state.marquee_text || "…"}
            />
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
            <Box className="onesenough-secret">
              <Text as="span" className="onesenough-secret__label">
                Secret word
              </Text>
              <Text as="span" className="onesenough-secret__word">
                {you.secret_word}
              </Text>
            </Box>
            <Text className="onesenough-label" fontSize={APP_TEXT_SIZES.helper}>
              Submit {you.clues_required} clue{you.clues_required === 1 ? "" : "s"} (
              {you.my_clues.length}/{you.clues_required})
            </Text>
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
            {you.my_clues.length ? (
              <HStack gap="3" flexWrap="wrap">
                {you.my_clues.map((c) => (
                  <Box key={c.clue_id} className="onesenough-domino onesenough-domino--submitted">
                    <Text className="onesenough-domino__text">{c.text}</Text>
                  </Box>
                ))}
              </HStack>
            ) : null}
            <WordSkipControl
              session={session}
              you={you}
              busy={busy}
              onVote={() => void act({ type: "vote_skip_word" })}
            />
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
            <WaitingPrompt canSuggest={canSuggestInGame} marquee={you.marquee_text || "…"} />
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
            <Stack gap="3">
              {you.comparing_clues.map((c) => {
                const author = playerName(session, c.player_id);
                return (
                  <HStack
                    key={c.clue_id}
                    className={`onesenough-domino${c.cancelled ? " onesenough-domino--cancelled" : ""}`}
                    justify="space-between"
                    gap="2"
                  >
                    <Stack gap="0" flex="1" minW={0}>
                      <Text className="onesenough-domino__text">{c.text}</Text>
                      <Text className="onesenough-domino__meta">
                        {author}
                        {c.auto_duplicate ? (
                          <Text as="span" className="onesenough-tag">
                            identical
                          </Text>
                        ) : null}
                        {c.cancelled ? (
                          <Text as="span" className="onesenough-tag">
                            cancelled
                          </Text>
                        ) : null}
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
            <Text className="onesenough-confirmed" fontSize={APP_TEXT_SIZES.helper}>
              Confirmed:{" "}
              {state.confirmed_player_ids.length
                ? state.confirmed_player_ids.map((id, index) => (
                    <Text as="span" key={id} className="onesenough-confirmed__name">
                      {index > 0 ? ", " : ""}
                      <Text as="span" className="onesenough-confirmed__mark" aria-hidden>
                        ◆
                      </Text>{" "}
                      {playerName(session, id)}
                    </Text>
                  ))
                : "nobody yet"}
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
            <Text className="onesenough-label" fontSize={APP_TEXT_SIZES.body}>
              Your clues (say one guess aloud):
            </Text>
            <SimpleGrid className="onesenough-clue-grid" columns={2} gap="3" pr="1" pb="1">
              {you.remaining_clues.map((c) => (
                <Box key={c.clue_id} className="onesenough-domino">
                  <Text className="onesenough-domino__text">{c.text}</Text>
                </Box>
              ))}
            </SimpleGrid>
            <PondButton
              alignSelf="flex-start"
              variant="outline"
              disabled={!you.can_skip || busy}
              onClick={() => void act({ type: "skip_guess" })}
            >
              GIVE UP
            </PondButton>
            <Text
              key={`votes-${state.guess_yes}-${state.guess_no}`}
              className="onesenough-vote-count"
              fontSize={APP_TEXT_SIZES.helper}
              color="fg.muted"
            >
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
            <Box className="onesenough-secret" alignSelf="stretch">
              <Text as="span" className="onesenough-secret__label">
                Secret word
              </Text>
              <Text as="span" className="onesenough-secret__word">
                {you.secret_word}
              </Text>
            </Box>
            <Text className="onesenough-section-title" fontSize={APP_TEXT_SIZES.body}>
              Was the guess correct?
            </Text>
            <HStack gap="4">
              <PondButton
                className={`onesenough-vote onesenough-vote--yes${you.my_vote === "yes" ? " onesenough-vote--chosen" : ""}`}
                size="lg"
                disabled={!you.can_vote || busy}
                aria-pressed={you.my_vote === "yes"}
                onClick={() => void act({ type: "vote_guess", vote: "yes" })}
                aria-label="Yes"
              >
                <Text as="span" className="onesenough-vote__mark" aria-hidden>
                  ✓
                </Text>
                Yes
              </PondButton>
              <PondButton
                className={`onesenough-vote onesenough-vote--no${you.my_vote === "no" ? " onesenough-vote--chosen" : ""}`}
                size="lg"
                disabled={!you.can_vote || busy}
                aria-pressed={you.my_vote === "no"}
                onClick={() => void act({ type: "vote_guess", vote: "no" })}
                aria-label="No"
              >
                <Text as="span" className="onesenough-vote__mark" aria-hidden>
                  ✕
                </Text>
                No
              </PondButton>
            </HStack>
            <Text
              key={`votes-${state.guess_yes}-${state.guess_no}`}
              className="onesenough-vote-count"
              fontSize={APP_TEXT_SIZES.helper}
              color="fg.muted"
            >
              {state.guess_yes} yes · {state.guess_no} no (locks at {state.vote_lock_threshold})
            </Text>
            {you.guessing_clues?.length ? (
              <Stack gap="3" alignSelf="stretch">
                <Text className="onesenough-label" fontSize={APP_TEXT_SIZES.helper}>
                  Clues
                </Text>
                {you.guessing_clues.map((c) => (
                  <HStack
                    key={c.clue_id}
                    className={`onesenough-domino${c.cancelled ? " onesenough-domino--cancelled" : ""}`}
                    justify="space-between"
                    gap="2"
                  >
                    <Stack gap="0" flex="1" minW={0}>
                      <Text className="onesenough-domino__text">{c.text}</Text>
                      <Text className="onesenough-domino__meta">
                        {playerName(session, c.player_id)}
                        {c.player_id === you.player_id ? " (you)" : ""}
                        {c.cancelled ? (
                          <Text as="span" className="onesenough-tag">
                            cancelled
                          </Text>
                        ) : null}
                      </Text>
                    </Stack>
                  </HStack>
                ))}
              </Stack>
            ) : null}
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
            outcome
            tone={
              last?.outcome === "success"
                ? "success"
                : last?.outcome === "fail"
                  ? "warning"
                  : "info"
            }
          >
            <OutcomeWithDelta
              label={outcomeLabel(last?.outcome ?? state.round_outcome)}
              delta={last?.delta}
            />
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
          <OnesEnoughAnimatedScore
            key={`result-${state.round}`}
            points={state.team_points}
            rounds={state.round_count || 1}
            from={state.team_points - (last?.delta ?? 0)}
            delayMs={450}
          />
          {you?.can_advance ? (
            <PondButton
              className="onesenough-advance"
              alignSelf="flex-start"
              disabled={busy}
              onClick={() => void act({ type: "next_round" })}
            >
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
            <Heading as="h2" size="md">
              Final score
            </Heading>
            <OnesEnoughAnimatedScore
              key="final"
              points={final ? final.points : state.team_points}
              rounds={final ? final.rounds : state.round_count || 1}
              from={0}
              delayMs={250}
              perfect={!!final?.perfect}
            />
            {final?.perfect ? (
              <OnesEnoughBanner tone="success" outcome>
                Perfect game!
              </OnesEnoughBanner>
            ) : null}
            <SimpleGrid columns={2} gap="3" pt="2" pr="1">
              {session.players.map((p, index) => (
                <HStack
                  key={p.id}
                  className={`onesenough-seat${index % 4 === 1 || index % 4 === 2 ? " onesenough-seat--dark" : ""}`}
                  gap="2"
                  px="2"
                  py="2"
                  minW={0}
                >
                  <OnesEnoughAvatar player={p} />
                  <Text fontSize={APP_TEXT_SIZES.body} truncate>
                    {p.display_name}
                  </Text>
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
            <Text className="onesenough-section-title" mb="2">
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
      <Box
        key={`${status}-${state.round}-${you?.role ?? ""}`}
        className="onesenough-phase"
      >
        {body}
      </Box>
      <OnesEnoughError message={error} />
    </OnesEnoughShell>
  );
}

function WaitingPrompt({ canSuggest, marquee }: { canSuggest: boolean; marquee: string }) {
  return (
    <Box className="onesenough-marquee">
      <Text className="onesenough-marquee__prefix">{MARQUEE_PREFIX}</Text>
      {canSuggest ? (
        <Box mt="3" textAlign="left">
          <OnesEnoughProposePanel inGame />
        </Box>
      ) : (
        <Text className="onesenough-marquee__text">{marquee}</Text>
      )}
    </Box>
  );
}

function WordSkipControl({
  session,
  you,
  busy,
  onVote,
}: {
  session: OnesEnoughSessionState;
  you: NonNullable<OnesEnoughSessionState["state"]["you"]>;
  busy: boolean;
  onVote: () => void;
}) {
  const state = session.state;
  const exhibition = state.exhibition || session.is_exhibition;
  const voters = (state.word_skip_voter_ids ?? [])
    .filter((id) => id !== you.player_id)
    .map((id) => playerName(session, id));

  if (exhibition && you.word_skip_used) {
    return (
      <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
        You already skipped a secret word this round.
      </Text>
    );
  }
  if (!you.can_vote_skip_word) return null;

  return (
    <Stack gap="1" align="flex-start">
      <PondButton
        variant="outline"
        size="sm"
        disabled={busy}
        aria-pressed={you.my_word_skip_vote}
        onClick={onVote}
      >
        {you.my_word_skip_vote ? "Undo skip vote" : "Skip word"}
      </PondButton>
      {exhibition ? (
        <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
          You can skip the secret word once per round.
        </Text>
      ) : (
        <Text fontSize={APP_TEXT_SIZES.helper} color="fg.muted">
          Skip votes: {state.word_skip_votes ?? 0} / {state.word_skip_threshold ?? 2}
          {voters.length ? ` · ${voters.join(", ")} voted to skip` : ""}
        </Text>
      )}
    </Stack>
  );
}

function OutcomeWithDelta({ label, delta }: { label: string; delta: number | undefined }) {
  const match = label.match(/^(.*?)([+−-]\d+)$/);
  if (!match) return <>{label}</>;
  const suffix =
    delta == null ? match[2] : delta > 0 ? `+${delta}` : delta < 0 ? `−${Math.abs(delta)}` : "+0";
  return (
    <>
      {match[1]}
      <Text as="span" className="onesenough-delta">
        {suffix}
      </Text>
    </>
  );
}
